const express = require("express");
const http = require("http");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const dotenv = require("dotenv");
const { Server } = require("socket.io");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

dotenv.config();

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || "dev_secret_change_me";
const CLIENT_URL = process.env.CLIENT_URL || "http://localhost:5173";
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 25);
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "data.json");
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, "uploads");

app.use(cors({ origin: CLIENT_URL }));
app.use(express.json());

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
app.use("/uploads", express.static(UPLOAD_DIR));

function loadData() {
  try {
    const raw = fs.readFileSync(DATA_FILE, "utf-8");
    return JSON.parse(raw);
  } catch {
    return {
      users: [],
      publicMessages: [],
      directMessages: {},
      groups: [],
      groupMessages: {},
    };
  }
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const data = {
      users: [...users.values()],
      publicMessages,
      directMessages: Object.fromEntries(directMessages.entries()),
      groups: [...groups.values()].map((g) => ({
        ...g,
        members: [...g.members],
      })),
      groupMessages: Object.fromEntries(groupMessages.entries()),
    };
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
  }, 250);
}

const persisted = loadData();
function normalizeUsername(value) {
  return typeof value === "string" ? value.trim() : "";
}

function findStoredUsername(rawUsername) {
  const normalized = normalizeUsername(rawUsername);
  if (!normalized) return null;
  if (users.has(normalized)) return normalized;
  const lower = normalized.toLowerCase();
  for (const key of users.keys()) {
    if (key.toLowerCase() === lower) return key;
  }
  return null;
}

function mapPersistedUsers(inputUsers) {
  const mapped = new Map();
  (inputUsers || []).forEach((u) => {
    const safeName = normalizeUsername(u.username);
    if (!safeName || !u.passwordHash) return;
    if (!mapped.has(safeName)) {
      mapped.set(safeName, { username: safeName, passwordHash: u.passwordHash });
    }
  });
  return mapped;
}

const users = new Map(
  mapPersistedUsers(persisted.users),
);
const publicMessages = persisted.publicMessages || [];
const directMessages = new Map(Object.entries(persisted.directMessages || {}));
const groups = new Map(
  (persisted.groups || []).map((g) => [
    g.id,
    { id: g.id, name: g.name, createdBy: g.createdBy, members: new Set(g.members || []) },
  ]),
);
const groupMessages = new Map(Object.entries(persisted.groupMessages || {}));
const onlineUsers = new Set();

function roomForDirect(a, b) {
  return [a, b].sort().join(":");
}

function serializeGroupsFor(username) {
  return [...groups.values()]
    .filter((group) => group.members.has(username))
    .map((group) => ({
      id: group.id,
      name: group.name,
      createdBy: group.createdBy,
      members: [...group.members],
    }));
}

function emitPresence() {
  io.emit("users:online", [...onlineUsers]);
}

function createToken(user) {
  return jwt.sign({ username: user.username }, JWT_SECRET, { expiresIn: "7d" });
}

function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.replace("Bearer ", "");

  if (!token) {
    return res.status(401).json({ error: "Missing token" });
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    next();
  } catch (error) {
    return res.status(401).json({ error: "Invalid token" });
  }
}

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const safeExt = path.extname(file.originalname || "").slice(0, 10);
      cb(null, `${crypto.randomUUID()}${safeExt}`);
    },
  }),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 },
});

app.post("/upload", authMiddleware, upload.single("file"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "No file uploaded" });
  }
  const fileUrl = `/uploads/${req.file.filename}`;
  return res.json({
    url: fileUrl,
    filename: req.file.originalname,
    mimetype: req.file.mimetype,
    size: req.file.size,
  });
});

app.post("/auth/signup", async (req, res) => {
  const username = normalizeUsername(req.body.username);
  const { password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: "Username and password are required" });
  }

  if (findStoredUsername(username)) {
    return res.status(409).json({ error: "Username already exists" });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = { username, passwordHash };
  users.set(username, user);
  io.emit("users:list", [...users.keys()]);
  scheduleSave();

  return res.status(201).json({
    token: createToken(user),
    username: user.username,
  });
});

app.post("/auth/login", async (req, res) => {
  const { password } = req.body;
  const requestedUsername = normalizeUsername(req.body.username);

  if (!requestedUsername || !password) {
    return res.status(400).json({ error: "Username and password are required" });
  }

  const resolvedUsername = findStoredUsername(requestedUsername);
  const user = resolvedUsername ? users.get(resolvedUsername) : null;
  if (!user) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  const isValid = await bcrypt.compare(password, user.passwordHash);
  if (!isValid) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  return res.json({
    token: createToken(user),
    username: user.username,
  });
});

app.get("/messages", authMiddleware, (req, res) => {
  res.json(publicMessages);
});

const io = new Server(server, {
  cors: {
    origin: CLIENT_URL,
  },
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error("Unauthorized"));
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    socket.user = payload;
    return next();
  } catch (error) {
    return next(new Error("Unauthorized"));
  }
});

io.on("connection", (socket) => {
  const username = socket.user.username;
  socket.join(`user:${username}`);
  onlineUsers.add(username);

  io.emit("users:list", [...users.keys()]);
  socket.emit("users:online", [...onlineUsers]);
  socket.emit("message:history", publicMessages);
  socket.emit("groups:list", serializeGroupsFor(username));
  emitPresence();

  socket.on("message:history:request", () => {
    socket.emit("message:history", publicMessages);
  });

  socket.on("message:send", ({ text, attachment }) => {
    const safeText = typeof text === "string" ? text.trim() : "";
    if (!safeText && !attachment) return;
    const message = {
      id: Date.now().toString(),
      text: safeText,
      username,
      timestamp: new Date().toISOString(),
      attachment: attachment || null,
    };
    publicMessages.push(message);
    scheduleSave();
    io.emit("message:new", message);
  });

  socket.on("dm:history", ({ withUser }) => {
    if (!withUser || !users.has(withUser)) {
      return;
    }
    const room = roomForDirect(username, withUser);
    socket.emit("dm:history", {
      withUser,
      messages: directMessages.get(room) || [],
    });
  });

  const handleDirectSend = ({ to, text, attachment }) => {
    const safeText = typeof text === "string" ? text.trim() : "";
    if (!to || !users.has(to) || (!safeText && !attachment)) return;
    const room = roomForDirect(username, to);
    const message = {
      id: Date.now().toString(),
      text: safeText,
      username,
      to,
      timestamp: new Date().toISOString(),
      attachment: attachment || null,
    };
    if (!directMessages.has(room)) {
      directMessages.set(room, []);
    }
    directMessages.get(room).push(message);
    scheduleSave();
    io.to(`user:${username}`).to(`user:${to}`).emit("dm:new", message);
  };

  socket.on("dm:send", ({ to, text }) => {
    handleDirectSend({ to, text, attachment: null });
  });

  socket.on("dm:send:v2", handleDirectSend);

  socket.on("group:create", ({ name, members }) => {
    if (!name || typeof name !== "string") {
      return;
    }
    const id = `g_${Date.now()}`;
    const memberSet = new Set(
      [username, ...(Array.isArray(members) ? members : [])].filter((m) => users.has(m)),
    );
    const group = {
      id,
      name: name.trim() || "New Group",
      createdBy: username,
      members: memberSet,
    };
    groups.set(id, group);
    groupMessages.set(id, []);
    scheduleSave();

    [...memberSet].forEach((member) => {
      io.to(`user:${member}`).emit("groups:list", serializeGroupsFor(member));
    });
  });

  socket.on("group:history", ({ groupId }) => {
    const group = groups.get(groupId);
    if (!group || !group.members.has(username)) {
      return;
    }
    socket.emit("group:history", {
      groupId,
      messages: groupMessages.get(groupId) || [],
    });
  });

  const handleGroupSend = ({ groupId, text, attachment }) => {
    const group = groups.get(groupId);
    const safeText = typeof text === "string" ? text.trim() : "";
    if (!group || !group.members.has(username) || (!safeText && !attachment)) return;
    const message = {
      id: Date.now().toString(),
      text: safeText,
      username,
      groupId,
      timestamp: new Date().toISOString(),
      attachment: attachment || null,
    };
    groupMessages.get(groupId).push(message);
    scheduleSave();
    [...group.members].forEach((member) => {
      io.to(`user:${member}`).emit("group:new", message);
    });
  };

  socket.on("group:send", ({ groupId, text }) => {
    handleGroupSend({ groupId, text, attachment: null });
  });

  socket.on("group:send:v2", handleGroupSend);

  socket.on("disconnect", () => {
    const stillOnline = [...io.of("/").sockets.values()].some(
      (client) => client.user?.username === username,
    );
    if (!stillOnline) {
      onlineUsers.delete(username);
      emitPresence();
    }
  });
});
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
