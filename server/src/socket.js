import { Room, Message, User, withRefs } from './models.js';
import { verify } from './auth.js';

const online = new Map();
export function attachSockets(io) {
  io.use((s, next) => {
    try { s.uid = verify(s.handshake.auth?.token); next(); }
    catch { next(new Error('unauthorized')); }
  });
  io.on('connection', async (s) => {
    const uid = s.uid, has = (id) => s.rooms.has(`room:${id}`);
    s.join(`user:${uid}`);
    (await Room.find({ members: uid }).select('_id')).forEach((r) => s.join(`room:${r.id}`));
    online.set(uid, (online.get(uid) || 0) + 1);
    s.emit('presence:list', [...online.keys()]);
    if (online.get(uid) === 1) s.broadcast.emit('presence', { uid, online: true });

    s.on('message:send', async ({ roomId, text, image, replyTo } = {}, ack) => {
      try {
        text = String(text || '').trim().slice(0, 2000);
        image = typeof image === 'string' && (image.startsWith('data:image/') || image.startsWith('http://') || image.startsWith('https://')) ? image : undefined;
        if ((!text && !image) || !has(roomId)) return ack?.({ error: 'Message was not sent.' });
        const m = await Message.create({ room: roomId, sender: uid, text, image, replyTo: replyTo || undefined });
        const lastPreview = text || '📷 Photo';
        await Room.updateOne({ _id: roomId }, { $set: { last: { text: lastPreview, at: m.createdAt, by: uid }, [`reads.${uid}`]: m.createdAt } });
        io.to(`room:${roomId}`).emit('message:new', await withRefs(Message.findById(m.id)).lean());
        ack?.({ ok: true });
      } catch { ack?.({ error: 'Message was not sent.' }); }
    });

    s.on('message:delete', async ({ messageId } = {}) => {
      const m = await Message.findOneAndUpdate({ _id: messageId, sender: uid }, { deleted: true, text: '', image: null });
      if (m) io.to(`room:${m.room}`).emit('message:deleted', { roomId: String(m.room), messageId });
    });

    s.on('typing', ({ roomId, on } = {}) => has(roomId) && s.to(`room:${roomId}`).emit('typing', { roomId, uid, on: !!on }));
    s.on('read', async ({ roomId } = {}) => {
      if (has(roomId)) await Room.updateOne({ _id: roomId }, { $set: { [`reads.${uid}`]: new Date() } });
    });

    s.on('disconnect', async () => {
      const n = (online.get(uid) || 1) - 1;
      if (n > 0) return online.set(uid, n);
      online.delete(uid);
      const lastSeen = new Date();
      await User.updateOne({ _id: uid }, { lastSeen });
      io.emit('presence', { uid, online: false, lastSeen });
    });
  });
}
