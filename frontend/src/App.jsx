import { useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";

function App() {
  const [mode, setMode] = useState("login");
  const [credentials, setCredentials] = useState({ username: "", password: "" });
  const [error, setError] = useState("");
  const [auth, setAuth] = useState(() => {
    const token = localStorage.getItem("token");
    const username = localStorage.getItem("username");
    if (!token || !username) {
      return null;
    }
    return { token, username };
  });
  const [messages, setMessages] = useState([]);
  const [messageText, setMessageText] = useState("");
  const [file, setFile] = useState(null);
  const [users, setUsers] = useState([]);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [groups, setGroups] = useState([]);
  const [activeChat, setActiveChat] = useState({ type: "global", id: "global" });
  const [groupName, setGroupName] = useState("");
  const [groupMembers, setGroupMembers] = useState([]);
  const activeChatRef = useRef(activeChat);
  const activeChatLabel =
    activeChat.type === "global"
      ? "Global Chat"
      : activeChat.type === "dm"
        ? `Chat with ${activeChat.id}`
        : `Group: ${groups.find((group) => group.id === activeChat.id)?.name || "Unknown"}`;

  useEffect(() => {
    activeChatRef.current = activeChat;
  }, [activeChat]);

  const socket = useMemo(() => {
    if (!auth?.token) {
      return null;
    }
    return io(API_URL, {
      auth: { token: auth.token },
    });
  }, [auth]);

  useEffect(() => {
    if (!socket) {
      return;
    }

    socket.on("message:history", (history) => {
      setMessages(history);
    });

    socket.on("message:new", (message) => {
      if (activeChatRef.current.type === "global") {
        setMessages((prev) => [...prev, message]);
      }
    });

    socket.on("users:list", setUsers);
    socket.on("users:online", setOnlineUsers);
    socket.on("groups:list", setGroups);

    socket.on("dm:history", ({ withUser, messages: dmMessages }) => {
      if (activeChatRef.current.type === "dm" && activeChatRef.current.id === withUser) {
        setMessages(dmMessages);
      }
    });

    socket.on("dm:new", (message) => {
      if (
        activeChatRef.current.type === "dm" &&
        (activeChatRef.current.id === message.username ||
          activeChatRef.current.id === message.to)
      ) {
        setMessages((prev) => [...prev, message]);
      }
    });

    socket.on("group:history", ({ groupId, messages: groupHistory }) => {
      if (activeChatRef.current.type === "group" && activeChatRef.current.id === groupId) {
        setMessages(groupHistory);
      }
    });

    socket.on("group:new", (message) => {
      if (
        activeChatRef.current.type === "group" &&
        activeChatRef.current.id === message.groupId
      ) {
        setMessages((prev) => [...prev, message]);
      }
    });

    socket.on("connect_error", () => {
      setError("Session expired, please log in again.");
      handleLogout();
    });

    return () => {
      socket.disconnect();
    };
  }, [socket]);

  useEffect(() => {
    if (!socket) {
      return;
    }
    if (activeChat.type === "global") {
      socket.emit("message:history:request");
      return;
    }
    if (activeChat.type === "dm") {
      setMessages([]);
      socket.emit("dm:history", { withUser: activeChat.id });
      return;
    }
    if (activeChat.type === "group") {
      setMessages([]);
      socket.emit("group:history", { groupId: activeChat.id });
    }
  }, [activeChat, socket]);

  async function handleAuthSubmit(event) {
    event.preventDefault();
    setError("");

    try {
      const response = await fetch(`${API_URL}/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(credentials),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Authentication failed");
      }

      localStorage.setItem("token", data.token);
      localStorage.setItem("username", data.username);
      setAuth({ token: data.token, username: data.username });
      setCredentials({ username: "", password: "" });
    } catch (submitError) {
      setError(submitError.message);
    }
  }

  function handleLogout() {
    localStorage.removeItem("token");
    localStorage.removeItem("username");
    setAuth(null);
    setMessages([]);
    setUsers([]);
    setGroups([]);
    setOnlineUsers([]);
  }

  async function uploadSelectedFile() {
    if (!file) return null;
    const form = new FormData();
    form.append("file", file);
    const response = await fetch(`${API_URL}/upload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${auth.token}` },
      body: form,
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "Upload failed");
    }
    return data;
  }

  function handleSendMessage(event) {
    event.preventDefault();
    if (!socket || (!messageText.trim() && !file)) {
      return;
    }
    (async () => {
      try {
        const attachment = file ? await uploadSelectedFile() : null;
        const payload = { text: messageText, attachment };
        if (activeChat.type === "global") {
          socket.emit("message:send", payload);
        } else if (activeChat.type === "dm") {
          socket.emit("dm:send:v2", { to: activeChat.id, ...payload });
        } else if (activeChat.type === "group") {
          socket.emit("group:send:v2", { groupId: activeChat.id, ...payload });
        }
        setMessageText("");
        setFile(null);
      } catch (sendError) {
        setError(sendError.message);
      }
    })();
  }

  function handleCreateGroup(event) {
    event.preventDefault();
    if (!socket || !groupName.trim()) {
      return;
    }
    socket.emit("group:create", { name: groupName, members: groupMembers });
    setGroupName("");
    setGroupMembers([]);
  }

  if (!auth) {
    return (
      <main className="container auth-container">
        <h1 className="brand-title">
          <img src="/logo_icon.svg" alt="App logo" />
          <span>Are You Free</span>
        </h1>
        <p className="subtitle">Login or sign up to join the room.</p>
        <form className="card auth-form" onSubmit={handleAuthSubmit}>
          <input
            required
            placeholder="Username"
            value={credentials.username}
            onChange={(event) =>
              setCredentials((prev) => ({ ...prev, username: event.target.value }))
            }
          />
          <input
            required
            type="password"
            placeholder="Password"
            value={credentials.password}
            onChange={(event) =>
              setCredentials((prev) => ({ ...prev, password: event.target.value }))
            }
          />
          {error ? <p className="error">{error}</p> : null}
          <button type="submit">
            {mode === "login" ? "Login" : "Create account"}
          </button>
        </form>
        <button
          className="link-btn"
          onClick={() => setMode((prev) => (prev === "login" ? "signup" : "login"))}
        >
          {mode === "login"
            ? "New user? Sign up"
            : "Already have an account? Login"}
        </button>
      </main>
    );
  }

  return (
    <main className="container chat-container">
      <header className="chat-header card">
        <h2 className="brand-title small">
          <img src="/logo_icon.svg" alt="App logo" />
          <span>Welcome, {auth.username}</span>
        </h2>
        <button onClick={handleLogout}>Logout</button>
      </header>

      <section className="chat-main">
        <aside className="card sidebar">
          <button onClick={() => setActiveChat({ type: "global", id: "global" })}>
            Global Chat
          </button>
          <h3>Direct Messages</h3>
          {users
            .filter((user) => user !== auth.username)
            .map((user) => (
              <button
                key={user}
                className={activeChat.type === "dm" && activeChat.id === user ? "active" : ""}
                onClick={() => setActiveChat({ type: "dm", id: user })}
              >
                {user} {onlineUsers.includes(user) ? "●" : ""}
              </button>
            ))}
          <h3>Groups</h3>
          {groups.map((group) => (
            <button
              key={group.id}
              className={activeChat.type === "group" && activeChat.id === group.id ? "active" : ""}
              onClick={() => setActiveChat({ type: "group", id: group.id })}
            >
              {group.name}
            </button>
          ))}
          <form className="group-form" onSubmit={handleCreateGroup}>
            <input
              placeholder="New group name"
              value={groupName}
              onChange={(event) => setGroupName(event.target.value)}
            />
            <select
              multiple
              value={groupMembers}
              onChange={(event) =>
                setGroupMembers(
                  [...event.target.selectedOptions].map((option) => option.value),
                )
              }
            >
              {users
                .filter((user) => user !== auth.username)
                .map((user) => (
                  <option key={user} value={user}>
                    {user}
                  </option>
                ))}
            </select>
            <button type="submit">Create Group</button>
          </form>
        </aside>

        <div className="chat-panel">
          <div className="card chat-title">{activeChatLabel}</div>
          <section className="card messages">
            {messages.map((msg) => (
              <article
                className={`message ${msg.username === auth.username ? "mine" : ""}`}
                key={msg.id}
              >
                <p className="meta">
                  <strong>{msg.username}</strong>
                  <span>{new Date(msg.timestamp).toLocaleTimeString()}</span>
                </p>
                {msg.text ? <p>{msg.text}</p> : null}
                {msg.attachment ? (
                  <div className="attachment">
                    {msg.attachment.mimetype?.startsWith("image/") ? (
                      <img
                        src={`${API_URL}${msg.attachment.url}`}
                        alt={msg.attachment.filename}
                      />
                    ) : msg.attachment.mimetype?.startsWith("video/") ? (
                      <video controls src={`${API_URL}${msg.attachment.url}`} />
                    ) : (
                      <a
                        href={`${API_URL}${msg.attachment.url}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {msg.attachment.filename}
                      </a>
                    )}
                  </div>
                ) : null}
              </article>
            ))}
          </section>

          <form className="card send-form" onSubmit={handleSendMessage}>
            <input
              placeholder="Type a message..."
              value={messageText}
              onChange={(event) => setMessageText(event.target.value)}
            />
            <input
              type="file"
              onChange={(event) => setFile(event.target.files?.[0] || null)}
            />
            <button type="submit">Send</button>
          </form>
        </div>
      </section>
    </main>
  );
}

export default App;
