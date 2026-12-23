import { createHash, timingSafeEqual } from 'node:crypto';
import { Types } from 'mongoose';
import { Message, Room, User, localMode, withRefs } from './models.js';
import { curveId } from './encryption.js';
import { validId, presentMessage } from './media.js';

// Remove a recipient only on durable receipt or explicit withdrawal from
// the device/room. Mongo rechecks the predicate under the document lock.
export async function settle(targets, { ids, room } = {}) {
  if (!targets.length || ids?.length === 0) return;
  if (localMode) {
    return Message.settle(targets, ids ? { $or: ids.map(_id => ({ _id })) } : room ? { room } : {});
  }
  const filter = { pending: { $in: targets }, deleted: { $ne: true } };
  if (ids) filter._id = { $in: ids.map(id => new Types.ObjectId(id)) };
  if (room) filter.room = new Types.ObjectId(room);
  // One atomic update also handles racing final receipts and repeated ACKs.
  const complete = { $eq: [{ $size: '$pending' }, 0] };
  await Message.collection.updateMany(filter, [
    { $set: { pending: { $setDifference: ['$pending', targets] } } },
    { $set: {
      delivered: complete,
      pending: { $cond: [complete, '$$REMOVE', '$pending'] },
      ciphertext: { $cond: [complete, '$$REMOVE', '$ciphertext'] },
      ratchet: { $cond: [complete, { v: 2, proof: '$ratchet.proof' }, '$ratchet'] }
    } }
  ]);
}

export async function delivery(req, res) {
  const { curve, token, saved = [], pull = false, after } = req.body ?? {};
  if (!curveId(curve) || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) ||
      !Array.isArray(saved) || saved.length > 40 || !saved.every(validId) ||
      typeof pull !== 'boolean' || (after != null && (!validId(after.id) ||
        typeof after.at !== 'string' || !Number.isFinite(Date.parse(after.at))))) {
    return res.status(400).json({ message: 'Invalid delivery request.' });
  }
  const user = await User.findById(req.uid).select('devices');
  const hash = user?.devices?.find(d => d.curve === curve)?.deliveryHash;
  if (!hash || !timingSafeEqual(Buffer.from(hash, 'hex'), createHash('sha256').update(token).digest())) {
    return res.status(403).json({ message: 'Check your linked browser.' });
  }
  const target = req.uid + ':' + curve;
  if (saved.length) await settle([target], { ids: saved });
  if (!pull) return res.json({ ok: true });

  // Catch up offline browsers oldest first, even for unopened conversations.
  // Advance past unreadable rows without acknowledging or starving later ones.
  const filter = { pending: target };
  if (after) {
    const date = new Date(after.at);
    filter.$or = [{ createdAt: { $gt: date } }, { createdAt: date.toISOString(), _id: { $gt: after.id } }];
  }
  const page = await withRefs(Message.find(filter).sort({ createdAt: 1, _id: 1 }).limit(8)).lean();
  const rows = [];
  let last, size = 0;
  const memberships = new Map();
  for (const row of page) {
    const room = String(row.room);
    if (!memberships.has(room)) {
      memberships.set(room, await Room.findOne({ _id: room, members: req.uid }).select('joinedAt'));
    }
    const membership = memberships.get(room);
    const joined = membership?.joinedAt?.get(req.uid);
    if (membership && (!joined || new Date(row.createdAt) >= new Date(joined))) {
      const item = presentMessage(row);
      size += Buffer.byteLength(JSON.stringify(item));
      if (rows.length && size > 3900000) break;
      rows.push(item);
    }
    last = row;
  }
  const next = last && (page.length === 8 || last !== page.at(-1)) ? { at: last.createdAt, id: last._id } : null;
  res.json({ rows, next });
}
