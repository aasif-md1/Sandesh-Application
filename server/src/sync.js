import { authorizeDevice, curveId } from './encryption.js';
import { readSession, unlockTag } from './auth.js';
import { clustered, state } from './cloud.js';
import { Session, User } from './models.js';

const failed = { error: 'History transfer unavailable. Start again on the receiving device.' };
const linked = (user, curve) => user?.devices?.some(d => d.curve === curve);

// A single short-lived rendezvous per account. The server only forwards
// ciphertext, with one outstanding chunk and an acknowledgement from disk.
export function createHistoryRelay(io) {
  const active = new Map();
  return (s, handle) => {
    const { uid } = s;
    const room = 'user:' + uid;
    const current = job => job && active.get(uid) === job;
    function finish(job, success = false) {
      if (!current(job)) return;
      active.delete(uid);
      clearTimeout(job.timer);
      io.to(room).emit('sync:closed', { id: job.offer.id, success });
    }
    function arm(job, ms) {
      clearTimeout(job.timer);
      job.timer = setTimeout(() => finish(job), ms);
      job.timer.unref();
    }
    async function authenticate(action, { id, curve, pub, proof, authorization }) {
      if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id) || !curveId(curve) ||
          typeof pub !== 'string' || !/^[A-Za-z0-9+/]{87}=$/.test(pub) ||
          typeof proof !== 'string' || !proof.length || proof.length > 1024) return;
      const user = await User.findById(uid);
      if (!linked(user, curve) || user.devices.length < 2) return;
      const packet = { id, curve, pub, proof };
      await authorizeDevice(user, unlockTag(s.session), action, curve, JSON.stringify(packet), authorization);
      if (s.connected) return packet;
    }
    if (clustered) return sharedRelay(io, s, handle, authenticate);
    handle('sync:request', async data => {
      const offer = await authenticate('sync:request', data);
      if (!offer || active.has(uid)) return failed;
      const job = { target: s, offer, seq: 0 };
      active.set(uid, job);
      arm(job, 180000);
      s.to(room).emit('sync:offer', offer);
    });
    handle('sync:ready', () => {
      const job = active.get(uid);
      if (job && !job.source && s !== job.target) s.emit('sync:offer', job.offer);
    });
    handle('sync:accept', async data => {
      const job = active.get(uid);
      if (!job || job.target === s || job.source || data.id !== job.offer.id || data.curve === job.offer.curve) return failed;
      const response = await authenticate('sync:accept', data);
      if (!response || !current(job) || job.source) return failed;
      job.source = s;
      job.curve = response.curve;
      job.deadline = Date.now() + 1800000;
      io.to(room).except([s.id, job.target.id]).emit('sync:closed', { id: data.id, success: false });
      try {
        const result = await job.target.timeout(15000).emitWithAck('sync:accepted', response);
        if (result?.ok && current(job)) {
          arm(job, 90000);
          return;
        }
      } catch { /* receiver left */ }
      finish(job);
      return failed;
    });
    handle('sync:chunk', async ({ id, seq, last, blob }) => {
      const job = active.get(uid);
      if (!job || job.source !== s || job.offer.id !== id || job.busy || job.seq !== seq ||
          typeof last !== 'boolean' || typeof blob !== 'string' || blob.length < 40 || blob.length > 3800000) return failed;
      job.busy = true;
      try {
        const user = await User.findById(uid);
        if (Date.now() < job.deadline && linked(user, job.curve) && linked(user, job.offer.curve) &&
            await readSession(job.target.handshake.headers) && current(job)) {
          const result = await job.target.timeout(45000).emitWithAck('sync:receive', { id, seq, last, blob });
          if (result?.ok && current(job)) {
            job.seq++;
            job.busy = false;
            if (last) finish(job, true);
            else arm(job, 90000);
            return;
          }
        }
      } catch { /* interrupted transfer */ }
      finish(job);
      return failed;
    });
    function stop(id) {
      const job = active.get(uid);
      if (job && (!id || id === job.offer.id) && (s === job.target || s === job.source)) finish(job);
    }
    handle('sync:cancel', ({ id }) => stop(id));
    s.on('disconnect', () => stop());
  };
}

// A Vercel connection can land on any worker. Keep the rendezvous and
// sequence lock in MongoDB, without copying socket handshakes or cookies.
function sharedRelay(io, socket, handle, authenticate) {
  const { uid, id: sid } = socket;
  const room = 'user:' + uid;
  const _id = 'transfer:' + uid;
  const live = () => ({ _id, expiresAt: { $gt: new Date() } });
  const expiry = ms => new Date(Date.now() + ms);
  const valid = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);

  async function close(filter, success = false) {
    const job = await state().findOneAndDelete({ _id, ...filter });
    if (job) io.to(room).emit('sync:closed', { id: job.offer.id, success });
    return !!job;
  }
  async function deliver(job, event, packet, timeout) {
    if (!await Session.exists({ _id: job.targetSession, uid, expiresAt: { $gt: new Date() },
      provider: { $in: ['otp', 'password'] } })) return false;
    const replies = await io.to(job.target).timeout(timeout).emitWithAck(event, packet);
    return replies.length === 1 && replies[0]?.ok;
  }
  handle('sync:request', async data => {
    const offer = await authenticate('sync:request', data);
    if (!offer) return failed;
    await state().deleteOne({ _id, expiresAt: { $lte: new Date() } });
    try {
      await state().insertOne({ _id, target: sid, targetSession: socket.session.id, offer,
        source: null, busy: false, seq: 0, expiresAt: expiry(180000) });
    } catch (err) {
      if (err.code === 11000) return failed;
      throw err;
    }
    if (!socket.connected) return close({ target: sid });
    socket.to(room).emit('sync:offer', offer);
  });
  handle('sync:ready', async () => {
    const job = await state().findOne({ ...live(), source: null, target: { $ne: sid } });
    if (job && socket.connected) socket.emit('sync:offer', job.offer);
  });
  handle('sync:accept', async data => {
    const response = await authenticate('sync:accept', data);
    if (!response) return failed;
    const match = { 'offer.id': response.id, source: sid };
    const job = await state().findOneAndUpdate({ ...live(), 'offer.id': response.id,
      'offer.curve': { $ne: response.curve }, source: null, target: { $ne: sid } },
      { $set: { source: sid, curve: response.curve, deadline: expiry(1800000), busy: true, expiresAt: expiry(90000) } },
      { returnDocument: 'after' });
    if (!job) return failed;
    io.to(room).except([sid, job.target]).emit('sync:closed', { id: response.id, success: false });
    try {
      if (await deliver(job, 'sync:accepted', response, 15000) &&
          (await state().updateOne({ ...live(), ...match }, { $set: { busy: false } })).matchedCount) return;
    } catch { /* Target disconnected or stopped acknowledging. */ }
    await close(match);
    return failed;
  });
  handle('sync:chunk', async ({ id, seq, last, blob }) => {
    if (!valid(id) || !Number.isSafeInteger(seq) || typeof last !== 'boolean' ||
        typeof blob !== 'string' || blob.length < 40 || blob.length > 3800000) return failed;
    const match = { 'offer.id': id, source: sid, seq };
    const job = await state().findOneAndUpdate({ ...live(), ...match, busy: false, deadline: { $gt: new Date() } },
      { $set: { busy: true } }, { returnDocument: 'after' });
    if (!job) return failed;
    try {
      const user = await User.findById(uid);
      if (linked(user, job.curve) && linked(user, job.offer.curve) &&
          await deliver(job, 'sync:receive', { id, seq, last, blob }, 45000)) {
        if (last) return (await close(match, true)) ? undefined : failed;
        const update = await state().updateOne({ ...live(), ...match },
          { $inc: { seq: 1 }, $set: { busy: false, expiresAt: expiry(90000) } });
        if (update.matchedCount) return;
      }
    } catch { /* Do not advance the sequence until the target confirms persistence. */ }
    await close(match);
    return failed;
  });
  const participant = { $or: [{ target: sid }, { source: sid }] };
  handle('sync:cancel', async ({ id }) => {
    if (id && !valid(id)) return failed;
    await close({ ...participant, ...(id && { 'offer.id': id }) });
  });
  socket.on('disconnect', () => close(participant).catch(() => {}));
}
