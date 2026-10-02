# Sandesh — real-time chat (MERN + Socket.io)

Private chats, public rooms and invite-only rooms with live messages, typing, presence and unread counts.

## Run
1. Start MongoDB locally, or use an Atlas URI.
2. `server/.env` (copy from `.env.example`): set `MONGODB_URI` and a long random `JWT_SECRET`.
3. From this folder:
   ```
   npm run install:all
   npm run dev
   ```
   Web: http://localhost:5173 · API: http://localhost:5000
4. Open two browsers (or one normal + one private window), create two accounts, and chat.

## Features
Sign up / sign in (JWT, bcrypt) · direct messages · public and private rooms (invite code) · live messages (Socket.io) · typing indicator · online / last seen · unread badges · reply, delete · emoji · load earlier messages · profile editing · settings: theme (light / dark / system), 5 accent colours, text size, wallpaper, Enter-to-send, sound and desktop notifications.

## Structure
`server/src`: `server.js` (app + Socket.io), `routes.js` (REST), `socket.js` (real-time events), `models.js`, `auth.js`.
`client/src`: `Auth.jsx`, `Chat.jsx`, `NewChat.jsx`, `Settings.jsx`, `ui.jsx`, `settings.js`, `styles.css`.

## Deploy
Server on Render (set `MONGODB_URI`, `JWT_SECRET`, `CLIENT_URL`), client on Vercel (build `npm run build` in `client`, and point `/api` and `/socket.io` to the server URL via a rewrite or by changing the base URLs in `client/src/api.js`).
