import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { bindPhone } from './auth.js';
import { Types } from 'mongoose';
import { Message, Room, User, localMode, withRefs } from './models.js';
import { curveId } from './encryption.js';
import { validId, presentMessage, receiptStage, safeImage } from './media.js';

// Remove a recipient only on durable receipt or explicit withdrawal from
// the device/room. Mongo rechecks the predicate under the document lock.
export async function settle(targets, { ids, room, savedBy, revisions } = {}) {
  if (!targets.length || ids?.length === 0) return;
  // A delayed ACK for a previous version cannot remove the replacement.
  const match = ids && { $or: ids.map(id => ({
    _id: localMode ? id : new Types.ObjectId(id),
    ...(savedBy && (revisions?.[id] ? { 'ratchet.proof': revisions[id] } : { editedAt: { $exists: false } }))
  })) };
  if (localMode) {
    return Message.settle(targets, match || (room ? { room } : {}), savedBy);
  }
  const filter = { pending: { $in: targets }, deleted: { $ne: true } };
  if (ids) Object.assign(filter, match);
  if (room) filter.room = new Types.ObjectId(room);
  // One atomic update also handles racing final receipts and repeated ACKs.
  const complete = { $eq: [{ $size: '$pending' }, 0] };
  await Message.collection.updateMany(filter, [
    { $set: {
      pending: { $setDifference: ['$pending', targets] },
      ...(savedBy && { waitingFor: { $cond: [
        { $isArray: '$waitingFor' }, { $setDifference: ['$waitingFor', [savedBy]] }, '$$REMOVE'
      ] } })
    } },
    { $set: {
      delivered: complete,
      pending: { $cond: [complete, '$$REMOVE', '$pending'] },
      ciphertext: { $cond: [complete, '$$REMOVE', '$ciphertext'] },
      ratchet: { $cond: [complete, { v: 2, proof: '$ratchet.proof' }, '$ratchet'] }
    } }
  ]);
}

const matchingIds = ids => ({ $or: ids.map(_id => ({ _id })) });

// Notify only the original author's devices. Never broadcast recipient IDs,
// device identifiers or individual group read activity.
async function notifyAuthors(io, candidates, onlyRead = false) {
  if (!candidates.length) return;
  const rows = await Message.find({
    ...matchingIds(candidates.map(r => String(r._id))), deleted: { $ne: true },
    waitingFor: { $size: 0 }, ...(onlyRead && { unseenBy: { $size: 0 } })
  }).select('sender room waitingFor unseenBy').lean();
  const batches = new Map();
  for (const row of rows) {
    const author = String(row.sender?._id || row.sender);
    if (!batches.has(author)) batches.set(author, []);
    batches.get(author).push({ roomId: String(row.room), messageId: String(row._id), receipt: receiptStage(row) });
  }
  for (const [author, batch] of batches) io.to('user:' + author).emit('message:receipts', batch);
}

export async function confirmViews(io, uid, room, ids) {
  const filter = { ...matchingIds(ids), room, unseenBy: uid, deleted: { $ne: true } };
  const candidates = await Message.find(filter).select('_id').lean();
  if (!candidates.length) return;
  if (localMode) await Message.confirmViews(filter, uid);
  else await Message.updateMany(filter, { $pull: { unseenBy: uid } }, { timestamps: false });
  await notifyAuthors(io, candidates, true);
}

export async function delivery(req, res) {
  const { curve, token, saved = [], pull = false, after, revisions = {} } = req.body ?? {};
  if (!curveId(curve) || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) ||
      !Array.isArray(saved) || saved.length > 40 || !saved.every(validId) ||
      !revisions || typeof revisions !== 'object' || Array.isArray(revisions) ||
      !Object.entries(revisions).every(([id,value]) => saved.includes(id) && typeof value === 'string' && value.length <= 1024) ||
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
  if (req.body.bindPhone === true && req.phoneCurve !== curve) await bindPhone(req.sessionId, curve);
  if (saved.length) {
    const candidates = await Message.find({ ...matchingIds(saved), pending: target, waitingFor: req.uid }).select('_id').lean();
    await settle([target], { ids: saved, savedBy: req.uid, revisions });
    await notifyAuthors(req.app.get('io'), candidates);
  }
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

// A locked phone can receive encrypted envelopes without access to decryption
// keys. The receipt only changes the indicator. Never settle the durable queue
// or mark a view here: both still require the regular client.
export async function background(req, res) {
  const { received = [], pull = true } = req.body ?? {};
  const { uid, phoneCurve: curve } = req;
  if (!Array.isArray(received) || received.length > 8 || typeof pull !== 'boolean' ||
      !received.every(r => validId(r?.id) && typeof r.ticket === 'string' && /^[a-f0-9]{64}$/.test(r.ticket))) {
    return res.sendStatus(400);
  }
  if (!curveId(curve)) return res.sendStatus(403);
  const user = await User.findById(uid).select('devices');
  const key = user?.devices?.find(d => d.curve === curve)?.deliveryHash;
  if (!key) return res.sendStatus(403);
  const ticket = id => createHmac('sha256', key).update('phone:' + req.sessionId + ':' + id).digest();
  const filter = { pending: uid + ':' + curve, waitingFor: uid, deleted: { $ne: true } };
  if (received.length) {
    if (received.some(r => !timingSafeEqual(ticket(r.id), Buffer.from(r.ticket, 'hex')))) return res.sendStatus(403);
    const match = { ...filter, ...matchingIds(received.map(r => r.id)) };
    const candidates = await Message.find(match).select('_id').lean();
    if (candidates.length) {
      if (localMode) await Message.confirmViews(match, uid, 'waitingFor');
      else await Message.updateMany(match, { $pull: { waitingFor: uid } }, { timestamps: false });
      await notifyAuthors(req.app.get('io'), candidates);
    }
  }
  if (!pull) return res.json({ rows: [] });
  // Only a bound phone requesting contact previews needs sender metadata.
  // Nothing about the contact or message is put in the push payload.
  const contacts=req.body?.includeSender===true;
  const query=Message.find(filter).select('room createdAt ciphertext ratchet sender')
    .sort({ createdAt: 1, _id: 1 }).limit(8);
  if (contacts) query.populate('sender','name avatar');
  const page=await query.lean();
  const rows = [], memberships = new Map();
  let bytes = 0;
  for (const row of page) {
    const room = String(row.room), id = String(row._id);
    if (!memberships.has(room)) memberships.set(room, await Room.findOne({ _id: room, members: uid }).select('joinedAt type name'));
    const membership = memberships.get(room), joined = membership?.joinedAt?.get(uid);
    if (!membership || (joined && new Date(row.createdAt) < new Date(joined)) || !row.ciphertext) continue;
    const item = { room, id, ciphertext: row.ciphertext, ratchet: row.ratchet, ticket: ticket(id).toString('hex') };
    if (contacts && row.sender?.name) {
      item.contact={sender:String(row.sender._id),name:row.sender.name,avatar:safeImage(row.sender.avatar),
        group:membership.type==='dm'?'':membership.name,at:new Date(row.createdAt).getTime()};
    }
    bytes += Buffer.byteLength(JSON.stringify(item));
    if (rows.length && bytes > 3900000) break;
    rows.push(item);
  }
  res.json({ rows, more: page.length === 8 || rows.length < page.length });
}
