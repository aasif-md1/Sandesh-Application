import { clustered, state } from './cloud.js';
import { createHistoryRelay } from './sync.js';
import { Room, Message, User } from './models.js';
import { readSession } from './auth.js';
import { curveId, validateEnvelope } from './encryption.js';
import { receiptStage, validId } from './media.js';
import { confirmViews } from './delivery.js';
import { wakePhones } from './push.js';

const roomNames = socket => [...socket.rooms].filter(key => key.startsWith('room:'));
const occupants = (io, name) => [...(io.sockets.adapter.rooms.get(name) || [])]
  .map(id => io.sockets.sockets.get(id)?.uid).filter(Boolean);

// Share only online user IDs, never sockets' authentication headers.
const online = members => state().distinct('onlineUser', {
  onlineUser: { $in: [...new Set(members.map(String))] }, expiresAt: { $gt: new Date() }
});
async function visible(ids) {
  if (!ids.length) return [];
  const users = await User.find({ $or: [...new Set(ids)].map(_id => ({ _id })), hideActivity: { $ne: true } }).select('_id');
  return users.map(u => String(u._id));
}

export async function syncPresence(io, id) {
  const key = 'room:' + id;
  if (!clustered) return io.to(key).emit('presence:room', await visible(occupants(io, key)));
  const room = await Room.findById(id).select('members');
  if (room) io.to(key).emit('presence:room', await visible(await online(room.members)));
}

export async function liveSnapshot(io, uid, { roomId, ids = [], curve }) {
  if (!Array.isArray(ids) || ids.length > 64 || !ids.every(validId) ||
      (ids.length && !validId(roomId)) || (curve != null && !curveId(curve))) {
    return { error: 'Invalid status request.' };
  }
  const rooms = await Room.find({ members: uid }).select('members');
  const peers = [...new Set(rooms.flatMap(r => r.members.map(String)))];
  const allowed = ids.length && rooms.some(r => String(r._id) === roomId);
  const [present, rows, pending] = await Promise.all([
    clustered ? online(peers) : peers.filter(id => io.sockets.adapter.rooms.has('user:' + id)),
    allowed ? Message.find({ room: roomId, sender: uid, deleted: { $ne: true },
      $or: ids.map(_id => ({ _id })) }).select('_id waitingFor unseenBy').lean() : [],
    curve ? Message.find({ pending: uid + ':' + curve }).select('_id').limit(1).lean() : [],
  ]);
  const receipts = rows.map(row => ({ roomId, messageId: String(row._id), receipt: receiptStage(row) }))
    .filter(r => r.receipt);
  return { online: await visible(present), receipts, pending: !!pending.length };
}

export function attachSockets(io) {
  const attachHistory = createHistoryRelay(io);
  const usage = new Map();
  setInterval(() => {
    for (const [uid, item] of usage) if (Date.now() - item.start > 10000) usage.delete(uid);
  }, 60000).unref();
  io.use(async (s, next) => {
    try {
      const session = await readSession(s.handshake.headers);
      if (!session || s.handshake.auth?.uid !== session.uid) return next(new Error('unauthorized'));
      s.uid = session.uid;
      s.session = session;
      next();
    } catch { next(new Error('unavailable')); }
  });

  io.on('connection', async s => {
    const uid = s.uid;
    const userKey = 'user:' + uid;
    const ttl = setTimeout(() => s.disconnect(true), s.session.expiresAt - Date.now());
    s.join(userKey);
    s.join('session:' + s.session.id);
    const presenceId = 'online:' + s.id;
    // Expire orphaned worker records. Refresh only after a real client pong.
    const expires = () => new Date(Date.now() + 32000);
    let lastPong = 0;
    function heartbeat(packet) {
      if (packet.type !== 'pong' || Date.now() - lastPong < 7000 || !s.connected) return;
      lastPong = Date.now();
      state().updateOne({ _id: presenceId }, { $set: { expiresAt: expires() } })
        .catch(() => console.warn('Presence refresh failed'));
    }
    async function offline(rooms) {
      if (clustered) {
        await state().deleteOne({ _id: presenceId });
        if ((await online([uid])).length) return;
      }
      const lastSeen = new Date();
      const saved = await User.updateOne({ _id: uid, hideActivity: { $ne: true } }, { $set: { lastSeen } });
      if (saved.matchedCount && rooms.length) s.to(rooms).emit('presence', { uid, online: false, lastSeen });
    }
    s.on('disconnecting', () => {
      clearTimeout(ttl);
      s.conn.off('packet', heartbeat);
      if (!clustered && io.sockets.adapter.rooms.get(userKey)?.size !== 1) return;
      offline(roomNames(s)).catch(() => console.warn('Presence cleanup failed'));
    });

    const has = id => validId(id) && s.connected && s.rooms.has('room:' + id);
    const member = async id => has(id) && await Room.exists({ _id: id, members: uid });
    const ready = (async () => {
      if (clustered) {
        await state().insertOne({ _id: presenceId, onlineUser: uid, expiresAt: expires() });
        if (!s.connected) return state().deleteOne({ _id: presenceId });
        s.conn.on('packet', heartbeat);
      }
      const rooms = await Room.find({ members: uid }).select(clustered ? '_id members' : '_id');
      if (!s.connected) return;
      for (const room of rooms) s.join('room:' + room.id);
      const names = roomNames(s);
      const list = clustered ? await online(rooms.flatMap(room => room.members))
        : [...new Set(names.flatMap(name => occupants(io, name)))];
      if (!s.connected) return;
      const shared = await visible(list);
      s.emit('presence:list', shared);
      if (names.length && shared.includes(uid)) s.to(names).emit('presence', { uid, online: true });
    })().catch(() => s.conn.close());

    // Share quotas across tabs and reconnects for each signed-in account.
    function handle(event, fn) {
      s.on(event, async (payload, callback) => {
        const ack = typeof callback === 'function' ? callback : () => {};
        try {
          let used = usage.get(uid);
          if (!used || Date.now() - used.start > 10000) {
            used = { start: Date.now(), actions: 0, chunks: 0, sends: 0, large: 0 };
            usage.set(uid, used);
          }
          if ((event === 'sync:chunk' ? ++used.chunks > 600 : ++used.actions > 100) || (event === 'message:send' &&
            (++used.sends > 25 || (payload?.ciphertext?.length > 50000 && ++used.large > 4)))) {
            return ack({ error: 'Please slow down and try again.' });
          }
          await ready;
          if (!s.connected || s.session.expiresAt <= new Date() || !await readSession(s.handshake.headers)) return s.disconnect(true);
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return ack({ error: 'Invalid request.' });
          const result = await fn(payload);
          ack(result || { ok: true });
        } catch (err) {
          ack({ error: err.photoError ? err.message : 'Could not complete this action. Please try again.' });
        }
      });
    }

    attachHistory(s, handle);

    // A broadcast can be lost during reconnects or between server workers.
    // Reconcile metadata only, limited to this member and their own outgoing messages.
    let lastSync = 0;
    handle('live:sync', payload => {
      if (Date.now() - lastSync < 1000) return { retry: true };
      lastSync = Date.now();
      return liveSnapshot(io, uid, payload);
    });

    handle('message:send', async payload => {
      const { roomId, messageId, ciphertext, replyTo } = payload;
      if (!has(roomId) || !validId(messageId) || typeof ciphertext !== 'string') {
        return { error: 'An encrypted message is required.' };
      }
      const room = await Room.findOne({ _id: roomId, members: uid }).populate('members', 'publicKey devices');
      if (!room || !await validateEnvelope(uid, room, payload)) {
        return { error: 'Could not verify the message or recipients. Refresh the chat and try again.' };
      }
      if (replyTo != null) {
        const reply = await Message.findById(replyTo);
        const joined = room.joinedAt?.get(uid);
        if (!reply || reply.deleted || String(reply.room) !== roomId ||
            (joined && new Date(reply.createdAt) < new Date(joined))) {
          return { error: 'Original message unavailable.' };
        }
      }
      if (!has(roomId)) return { error: 'Chat unavailable.' };
      // Freeze the addressed devices. A later link gets history only through
      // an approved device-to-device transfer.
      const pending = room.members.flatMap(m => m.devices.map(d => m._id + ':' + d.curve));
      const others = room.members.map(m => String(m._id)).filter(id => id !== uid);
      const m = await Message.create({ pending, _id: messageId, room: roomId, sender: uid, ciphertext,
        ...(others.length && { waitingFor: others, unseenBy: [...others] }),
        ratchet: payload.ratchet, replyTo: replyTo || undefined });
      const last = { messageId, text: 'Encrypted message', at: m.createdAt, by: uid };
      const members = room.members.map(m => String(m._id));
      const result = await Room.updateOne({ _id: roomId, members: { $all: members, $size: members.length } },
        { $set: { last, ['reads.' + uid]: m.createdAt } });
      if (!result.matchedCount) {
        await Message.deleteMany({ _id: m.id, room: roomId });
        return { error: 'Chat unavailable.' };
      }
      // The cross-worker adapter persists broadcasts briefly. Never put a
      // message envelope there. Each browser pulls its authenticated queue.
      io.to('room:' + roomId).emit('message:available', { roomId, messageId });
      wakePhones(others, pending).catch(e => console.warn('Phone wake unavailable', e.status || 'network'));
      return { ok: true, createdAt: m.createdAt };
    });

    handle('message:delete', async ({ messageId }) => {
      const m = validId(messageId) && await Message.findById(messageId);
      const roomId = String(m?.room);
      if (!m || String(m.sender) !== uid || !await member(roomId)) return { error: 'Cannot delete this message.' };
      await Message.findOneAndUpdate({ _id: messageId, sender: uid, room: roomId },
        { $set: { deleted: true, pending: [], waitingFor: null, unseenBy: null, text: '', image: null, ciphertext: null, archive: null, ratchet: null, replyTo: null } });
      const last = { messageId, text: 'Message deleted', at: m.createdAt, by: uid };
      const result = await Room.updateOne({ _id: roomId, $or: [
        { 'last.messageId': messageId }, { 'last.by': uid, 'last.at': new Date(m.createdAt).toISOString() }
      ] }, { $set: { last } });
      io.to('room:' + roomId).emit('message:deleted', { roomId, messageId, last: result.matchedCount ? last : undefined });
    });

    handle('typing', async ({ roomId, on }) => {
      if (typeof on === 'boolean' && await member(roomId) && await User.findOne({ _id: uid, hideActivity: { $ne: true } }).select('_id')) s.to('room:' + roomId).emit('typing', { roomId, uid, on });
    });
    // Inbox "mark as read" and chat opens don't prove that a bubble was seen.
    handle('message:viewed', async ({ roomId, ids }) => {
      if (!Array.isArray(ids) || !ids.length || ids.length > 40 || !ids.every(validId) ||
          !await member(roomId)) return { error: 'Invalid message selection.' };
      if (!await User.findOne({ _id: uid, hideActivity: { $ne: true } }).select('_id')) return;
      await confirmViews(io, uid, roomId, ids);
    });

    handle('read', async ({ roomId }) => {
      if (await member(roomId)) {
        await Room.updateOne({ _id: roomId, members: uid }, { $set: { ['reads.' + uid]: new Date().toISOString() } });
        s.to(userKey).emit('room:read', roomId);
      }
    });
  });
}
