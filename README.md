# Are You Free (Auth + Socket.io + React)

Full-stack chat application with:
- Node.js + Express backend
- Socket.io real-time messaging
- JWT authentication (signup/login)
- React frontend (responsive UI)

## Project Structure

- `backend` - API, auth, and Socket.io server
- `frontend` - React client app

## Quick Run (Local)

### 1) Backend

```bash
cd backend
copy .env.example .env
npm install
npm run dev
```

Backend runs on `http://localhost:5000`.

### 2) Frontend

```bash
cd frontend
copy .env.example .env
npm install
npm run dev
```

Frontend runs on `http://localhost:5173`.

## Environment Variables

### `backend/.env`

- `PORT=5000`
- `JWT_SECRET=replace_with_a_secure_secret`
- `CLIENT_URL=http://localhost:5173`

### `frontend/.env`

- `VITE_API_URL=http://localhost:5000`

## Deploy Fast (Render + Vercel)

### Backend on Render

1. Push project to GitHub.
2. Create a new **Web Service** in Render from `backend`.
3. Build command: `npm install`
4. Start command: `npm start`
5. Add env vars:
   - `PORT=5000`
   - `JWT_SECRET=<strong-secret>`
   - `CLIENT_URL=<your-vercel-frontend-url>`
6. Deploy and copy backend URL.

### Frontend on Vercel

1. Import `frontend` project in Vercel.
2. Add env var:
   - `VITE_API_URL=<your-render-backend-url>`
3. Deploy.
4. Update Render `CLIENT_URL` with the final Vercel URL and redeploy backend once.

## Notes

- This implementation uses in-memory storage for users/messages.
- For production persistence, replace with MongoDB/PostgreSQL.
