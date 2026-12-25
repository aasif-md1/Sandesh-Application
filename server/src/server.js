import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { createAdapter } from '@socket.io/mongo-adapter';
import { clustered, state } from './cloud.js';
import { Server } from 'socket.io';
import { publishableKey } from './clerk.js';
import { api } from './routes.js';
import { previewEmail } from './verification-email.js';
import { prepareSchedules, checkDue } from './scheduled.js';
import { attachSockets } from './socket.js';
import { useLocalStore, User, Room, Message, Session } from './models.js';

const hosted = process.env.VERCEL === '1';
const MONGODB_URI = process.env.MONGODB_URI || process.env.MONGODB_URL;
const { PORT = 5000, CLIENT_URL = 'http://localhost:5173', STORE } = process.env;
const production = hosted || process.env.NODE_ENV === 'production';
const origins = new Set([new URL(CLIENT_URL).origin]);
if (!production && origins.has('http://localhost:5173')) origins.add('http://127.0.0.1:5173');
if (production && (!CLIENT_URL.startsWith('https://') || (!MONGODB_URI && !hosted) || STORE === 'local')) {
  throw new Error('Production requires an HTTPS CLIENT_URL and MONGODB_URI');
}

const app = express();
app.set('query parser', 'simple');
if (hosted) app.set('trust proxy', 1);
app.use(helmet(), (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self), payment=(), usb=(), display-capture=()');
  const origin = req.get('Origin');
  if ((origin && !origins.has(origin)) || (req.method !== 'GET' && req.get('X-Sandesh') !== '1')) {
    return res.status(403).json({ message: 'Request blocked.' });
  }
  next();
});
const server = http.createServer(app);
const io = new Server(server, {
  ...(hosted && { path: '/api/live', addTrailingSlash: false, transports: ['websocket'] }),
  allowRequest: (req, cb) => cb(null, (!hosted || storageReady) && ((!production && !req.headers.origin) || origins.has(req.headers.origin))),
  pingInterval: 8000,
  pingTimeout: 20000,
  maxHttpBufferSize: 4 * 1024 * 1024
});
app.set('io', io);
if (!production && process.env.NODE_ENV !== 'test') {
  app.get('/api/preview/verification-email', (req, res) => {
    const { theme, logo } = req.query;
    const media = theme === 'dark' ? 'all' : theme === 'light' ? 'not all' : '(prefers-color-scheme:dark)';
    res.type('html').send(previewEmail(logo === 'fallback' ? 'fallback' : logo === 'png')
      .replace('(prefers-color-scheme:dark)', media)
      .replace('<title>', '<title>Preview · '));
  });
}
let storageReady = false;
app.get('/api/health', (_req, res) => {
  const ready = storageReady && (STORE === 'local' || mongoose.connection.readyState === 1);
  res.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'starting' });
});
app.use('/api', (_req, res, next) => {
  if (!storageReady) return res.status(503).json({ message: 'Sign-in is temporarily unavailable while we connect the account service. Please try again shortly.' });
  next();
}, api);
app.use((err, _req, res, _next) => {
  if (err.code === 11000) return res.status(409).json({ message: 'Already in use. Choose another or retry.' });
  if (err.photoError) return res.status(400).json({ message: err.message });
  const status = err.status === 413 ? 413 : err.status >= 400 && err.status < 500 ? 400 : 500;
  if (status === 500) console.error('Request failed', err.name);
  res.status(status).json({ message: status === 413 ? 'Upload too large.' : status === 400 ? 'Invalid request.' : 'Please try again later.' });
});
async function start() {
  if (hosted && (!MONGODB_URI || !publishableKey)) return;
  if (STORE === 'local' || (!MONGODB_URI && !production && !STORE)) {
    useLocalStore();
    console.log('Using local development storage.');
  } else {
    const uri = MONGODB_URI || 'mongodb://127.0.0.1:27017/sandesh';
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: production ? 10000 : 3500,
      ...(hosted && { dbName: 'sandesh', maxPoolSize: 6, minPoolSize: 0, maxIdleTimeMS: 30000 })
    });
    if (clustered) {
      const events = mongoose.connection.db.collection('sandesh_events');
      await Promise.all([
        state().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
        state().createIndex({ onlineUser: 1, expiresAt: 1 }, { partialFilterExpression: { onlineUser: { $exists: true } } }),
        events.createIndex({ createdAt: 1 }, { expireAfterSeconds: 90 })
      ]);
      io.adapter(createAdapter(events, { addCreatedAtField: true }));
    }
    await Promise.all([User, Room, Message, Session].map(model => model.init()));
    console.log('Connected to MongoDB.');
  }
  await prepareSchedules();
  attachSockets(io);
  if (!hosted) setInterval(()=>checkDue(io), 2500).unref();
  storageReady = true;
  if (!hosted) server.listen(Number(PORT), production ? '0.0.0.0' : '127.0.0.1', () => {
    console.log('Sandesh API listening on ' + server.address().port);
  });
}
if (hosted) await start();
else start().catch(err => {
  console.error('Startup failed. Check storage and configuration.', err.name);
  process.exit(1);
});

export { io };
export default server;
