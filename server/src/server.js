import 'dotenv/config';
import http from 'http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { api } from './routes.js';
import { attachSockets } from './socket.js';

const { PORT = 5000, MONGODB_URI = 'mongodb://127.0.0.1:27017/sandesh', CLIENT_URL = 'http://localhost:5173' } = process.env;
const app = express();
app.use(helmet(), cors({ origin: CLIENT_URL }), express.json({ limit: '25mb' }), express.urlencoded({ limit: '25mb', extended: true }));
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: CLIENT_URL },
  maxHttpBufferSize: 25e6 // 25 MB buffer for socket.io image uploads
});
app.set('io', io);
app.use('/api', api);
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ message: 'Something went wrong on our side. Please try again.' });
});
attachSockets(io);

mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 2000 })
  .then(() => {
    console.log(`Connected to MongoDB at ${MONGODB_URI}`);
    server.listen(PORT, () => console.log(`Sandesh API running on :${PORT}`));
  })
  .catch((e) => {
    console.log(`⚠️ Local MongoDB is not running (${e.message}).`);
    console.log(`✓ Started Sandesh API using local JSON database store at server/data/store.json`);
    server.listen(PORT, () => console.log(`Sandesh API running on :${PORT}`));
  });
