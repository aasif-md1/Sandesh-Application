import { clustered, rateStore } from './cloud.js';
import { attachDrive, driveOAuth } from './drive.js';
import { submitPacket } from './publish.js';
import { settle, confirmViews } from './delivery.js';
import { attachDevices } from './devices.js';
import { deliverArchive } from './history.js';
import { enrollment, authorizeDevice } from './encryption.js';
import { Router, json } from 'express';
import { attachGmail } from './gmail.js';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { User, Room, Message, withRefs, nextCode, localMode } from './models.js';
import { Types } from 'mongoose';
import { endSession, startSession, requireAuth, revokeSessions, getBrowser, saveBrowser } from './auth.js';
import { photo, safeImage, presentMessage, validId } from './media.js';
import { syncPresence, liveSnapshot } from './socket.js';

export const api = Router();
const wrap = fn => (req, res, next) => fn(req, res, next).catch(next);
const bad = (res, message, code = 400) => res.status(code).json({ message });
const clean = value => typeof value === 'string' ? value.trim() : '';
const PUB = 'name username color avatar bio lastSeen publicKey';
const search = q => new RegExp(clean(q).slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
const limit = (count, opts = {}) => rateLimit({
  ...(clustered && { store: rateStore() }),
  windowMs: 15 * 60 * 1000, limit: count, standardHeaders: true, legacyHeaders: false,
  message: { message: 'Too many attempts. Please try again later.' }, ...opts
});
const myProfile = u => ({
  hideActivity: !!u.hideActivity,
  _id: u.id, name: u.name, username: u.username, email: u.email, bio: u.bio || '',
  color: u.color ?? 0, avatar: safeImage(u.avatar), userCode: u.userCode, emailVerified: !!(u.emailVerifiedAt || u.googleSubject)
});

async function signIn(req, res, user, status = 200) {
  await startSession(req, res, user.id, res.locals.authProvider);
  res.status(status).json({ user: myProfile(user), wrappedRecovery: res.locals.wrappedRecovery });
}

api.use(limit(1200));
// The standalone round-trip test needs only Google's public JS client ID.
api.get('/drive/client', (_req, res) => res.json({ clientId: driveOAuth().config.clientId }));
api.post('/auth/logout', wrap(async (req, res) => {
  await endSession(req, res);
  res.sendStatus(204);
}));
api.use('/auth', limit(65));
const smallBody = json({ limit: '16kb', inflate: false });
const profileBody = json({ limit: '720kb', inflate: false });
api.post(['/auth/register', '/auth/login'], (_req, res) => bad(res, 'Use Gmail verification to continue.', 410));
attachGmail(api, { wrap, limit, smallBody, signIn });

const hexKey = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
api.post('/auth/browser', limit(15), smallBody, wrap(async (req, res) => {
  const { username, browser, token } = req.body || {};
  const denied = () => bad(res, 'Check your username and password, or use a Gmail code on a new browser.', 401);
  if (req.body?.password !== undefined || !hexKey(browser) || !hexKey(token) || typeof username !== 'string' || !/^[a-z0-9_]{3,20}$/.test(username)) return denied();
  const user = await User.findOne({ username });
  if (!user?.publicKey || (!user.emailVerifiedAt && !user.googleSubject)) return denied();
  const grant = await getBrowser(user.id, browser);
  const hash = createHash('sha256').update(token).digest();
  if (!grant || !timingSafeEqual(hash, Buffer.from(grant.loginHash, 'hex'))) return denied();
  res.locals.authProvider = 'password';
  await signIn(req, res, user);
}));

api.use(requireAuth);
api.get('/me', wrap(async (req, res) => {
  const u = await User.findById(req.uid);
  if (!u) return bad(res, 'Account not found.', 401);
  if (!u.userCode) {
    u.userCode = await nextCode();
    await u.save();
  }
  res.json(myProfile(u));
}));

api.patch('/me', limit(40), profileBody, wrap(async (req, res) => {
  const { name, bio, avatar, color } = req.body || {};
  const u = await User.findById(req.uid);
  if (!u) return bad(res, 'Account not found.', 401);
  if (name !== undefined) {
    if (!clean(name) || clean(name).length > 40) return bad(res, 'Enter a display name of up to 40 characters.');
    u.name = name.trim();
  }
  if (typeof bio === 'string') u.bio = bio.trim().slice(0, 140);
  if (Number.isInteger(color) && color >= 0 && color < 6) u.color = color;
  if (avatar !== undefined && avatar !== u.avatar) u.avatar = avatar === '' ? '' : await photo(avatar, true);
  await u.save();
  res.json(myProfile(u));
}));

// A signed envelope may be retried after a lost response or process restart.
api.post('/messages', limit(60,{windowMs:10000}), json({limit:'4mb',inflate:false}), wrap(async(req,res)=>{
  const result = await submitPacket(req.app.get('io'),req.uid,req.body);
  res.status(result.ok ? 200 : 409).json(result);
}));

api.use(smallBody);
api.post('/me/seen',limit(90,{windowMs:60000}),wrap(async(req,res)=>{
  const {roomId,ids} = req.body || {};
  if (!validId(roomId) || !Array.isArray(ids) || !ids.length || ids.length>40 || !ids.every(validId))
    return bad(res,'Invalid message selection.');
  const room = await Room.findOne({_id:roomId,members:req.uid}).select('joinedAt reads');
  if (!room) return res.sendStatus(403);
  const joined = room.joinedAt?.get(req.uid);
  const rows = await Message.find({room:roomId,$or:ids.map(_id=>({_id})),deleted:{$ne:true},reaction:{$ne:true}}).select('_id sender createdAt').lean();
  const incoming = rows.filter(m=>String(m.sender?._id || m.sender)!==req.uid && (!joined || new Date(m.createdAt)>=new Date(joined)));
  if (!incoming.length) return bad(res,'Messages no longer available.',404);
  const io = req.app.get('io');
  if (await User.findOne({_id:req.uid,hideActivity:{$ne:true}}).select('_id'))
    await confirmViews(io,req.uid,roomId,incoming.map(m=>String(m._id)));
  // Do not mark messages that arrived after this notification as read.
  const at = new Date(Math.max(...incoming.map(m=>+new Date(m.createdAt)))).toISOString();
  const field = 'reads.'+req.uid;
  await Room.updateOne({_id:roomId,members:req.uid,$or:[{[field]:{$lt:at}},{[field]:{$exists:false}}]},{$set:{[field]:at}});
  io.to('user:'+req.uid).emit('rooms:refresh');
  res.json({ok:true});
}));
api.patch('/me/activity', limit(30), wrap(async (req, res) => {
  const hidden = req.body?.hidden;
  if (typeof hidden !== 'boolean') return bad(res, 'Choose your activity preference.');
  await User.updateOne({ _id: req.uid }, { $set: { hideActivity: hidden }, ...(hidden && { $unset: { lastSeen: 1 } }) });
  const targets = (await Room.find({ members: req.uid }).select('_id')).map(r => 'room:' + r.id);
  const io = req.app.get('io');
  if (targets.length && hidden) io.to(targets).emit('presence', { uid: req.uid, online: false });
  if (targets.length && !hidden) {
    await Promise.all(targets.map(target => syncPresence(io, target.slice(5))));
  }
  io.to('user:' + req.uid).emit('activity:changed', hidden);
  res.json({ hidden });
}));
attachDevices(api, wrap, limit);
api.post('/me/live', wrap(async (req, res) => {
  const result = await liveSnapshot(req.app.get('io'), req.uid, req.body || {});
  res.status(result.error ? 400 : 200).json(result);
}));
attachDrive(api, limit);
api.post('/me/browser', limit(15), wrap(async (req, res) => {
  const { browser, loginHash, wrappedRecovery, authorization } = req.body || {};
  if (!hexKey(browser) || !hexKey(loginHash) || typeof wrappedRecovery !== 'string' ||
      !/^[A-Za-z0-9+/]{120,172}={0,2}$/.test(wrappedRecovery)) return bad(res, 'Invalid browser settings.');
  try {
    await authorizeDevice(await User.findById(req.uid), req.unlockTag, 'browser-login', browser,
      [loginHash, wrappedRecovery], authorization);
  } catch { return bad(res, 'Unlock your chats before enabling browser sign-in.', 403); }
  await saveBrowser(req.uid, browser, loginHash, wrappedRecovery);
  res.sendStatus(204);
}));
api.get('/me/encryption', wrap(async (req, res) => {
  const user = await User.findById(req.uid).select('+keyBackup');
  if (!user) return bad(res, 'Account not found.', 401);
  res.json({ publicKey: user.publicKey, backup: user.keyBackup, tag: req.unlockTag, resumeTag: req.resumeTag, refreshLogin: req.loginProvider === 'otp' });
}));

api.post('/me/encryption', limit(10), wrap(async (req, res) => {
  let record;
  try { record = await enrollment(req.uid, req.body); }
  catch { return bad(res, 'Invalid encryption identity.'); }
  const saved = await User.updateOne({ _id: req.uid, publicKey: { $exists: false } }, { $set: record });
  if (!saved.matchedCount) return bad(res, 'Encryption already set up. Reload and use your recovery key.', 409);
  const rooms = await Room.find({ members: req.uid }).select('_id');
  const targets = rooms.map(room => 'room:' + room.id);
  if (targets.length) req.app.get('io').to(targets).emit('rooms:refresh');
  res.status(201).json({ ok: true });
}));

api.post('/me/sign-out-all', wrap(async (req, res) => {
  await revokeSessions(req, res);
  res.sendStatus(204);
}));

api.post('/me/regenerate-code', limit(10), wrap(async (req, res) => {
  const u = await User.findById(req.uid);
  if (!u) return bad(res, 'Account not found.', 401);
  u.userCode = await nextCode();
  await u.save();
  res.json({ userCode: u.userCode, user: myProfile(u) });
}));

function unreadRange(room, uid) {
  const since = Math.max(new Date(room.joinedAt?.get(uid) || 0), new Date(room.reads?.get(uid) || 0));
  return { room: room._id, reaction: { $ne:true }, createdAt: { $gt: new Date(since) } };
}

const shape = async (room, uid, counts) => {
  const joined = new Date(room.joinedAt?.get(uid) || 0);
  const unread = counts ? counts.get(room.id) || 0 : await Message.countDocuments({
    ...unreadRange(room, uid), sender: { $ne: uid }, deleted: { $ne: true }
  });
  return {
    _id: room.id, name: room.name, type: room.type, admin: room.admin,
    code: room.type === 'public' || (room.type === 'private' && String(room.admin) === uid) ? room.code : undefined,
    members: room.members, last: room.last?.at && new Date(room.last.at) >= joined ? room.last : undefined, unread
  };
};
const joinSockets = (io, users, id) => {
  for (const uid of users) io.in('user:' + uid).socketsJoin('room:' + id);
  syncPresence(io, id).catch(() => console.warn('Presence update failed'));
};
const announce = (io, room) => io.to('room:' + room.id).emit('room:members', {
  roomId: room.id, members: room.members, admin: room.admin
});

const invites = limit(30);
const perUser = limit(15, { keyGenerator: req => req.uid });
// A one-member DM has no invitation, administrator or join/leave path. Derive
// both the owner and the unique index key exclusively from the session.
api.post('/dm/self', perUser, wrap(async (req, res) => {
  const dmKey = 'self:' + req.uid;
  let room = await Room.findOne({ dmKey });
  if (!room) {
    try { room = await Room.create({ type: 'dm', dmKey, members: [req.uid] }); }
    catch (err) {
      if (err.code !== 11000) throw err;
      room = await Room.findOne({ dmKey });
    }
  }
  if (room?.type !== 'dm' || room.members.length !== 1 || String(room.members[0]) !== req.uid)
    return bad(res, 'Could not open your personal chat.', 409);
  const io = req.app.get('io');
  joinSockets(io, [req.uid], room.id);
  res.json(await shape(await Room.findById(room.id).populate('members', PUB), req.uid));
}));

api.post('/dm/connect', invites, perUser, wrap(async (req, res) => {
  const username = clean(req.body?.username).toLowerCase().replace(/^@/, '');
  const code = clean(req.body?.code).replace(/^#/, '');
  if (!/^[a-z0-9_]{3,20}$/.test(username) || !/^[a-z0-9]{4,10}$/i.test(code)) {
    return bad(res, 'Enter a valid username and chat code.');
  }
  const other = await User.findOne({ username, userCode: code });
  if (!other || other.id === req.uid) return bad(res, 'Check the username and chat code.', 403);
  const members = [req.uid, other.id].sort();
  const dmKey = members.join(':');
  let room = await Room.findOne({ type: 'dm', members: { $all: members, $size: 2 } });
  if (!room) {
    try { room = await Room.create({ type: 'dm', dmKey, members }); }
    catch (err) {
      if (err.code !== 11000) throw err;
      room = await Room.findOne({ dmKey });
    }
  }
  const io = req.app.get('io');
  joinSockets(io, members, room.id);
  io.to('user:' + other.id).emit('rooms:refresh');
  res.json(await shape(await Room.findById(room.id).populate('members', PUB), req.uid));
}));

api.get('/rooms', wrap(async (req, res) => {
  const rooms = await Room.find({ members: req.uid }).populate('members', PUB).sort({ 'last.at': -1, updatedAt: -1 });
  // Bound work per query and use the room/date history index for each range.
  // Avoid a separate database round trip per conversation on every refresh.
  const counts = localMode ? null : new Map();
  if (counts) {
    for (let i = 0; i < rooms.length; i += 100) {
      const ranges = rooms.slice(i, i+100).map(room => unreadRange(room, req.uid));
      const totals = await Message.aggregate([
        { $match: { $or: ranges, sender: { $ne: new Types.ObjectId(req.uid) }, deleted: { $ne: true } } },
        { $group: { _id: '$room', n: { $sum: 1 } } }
      ]);
      for (const row of totals) counts.set(String(row._id), row.n);
    }
  }
  res.json(await Promise.all(rooms.map(r => shape(r, req.uid, counts))));
}));

api.get('/rooms/discover', wrap(async (req, res) => {
  const rooms = await Room.find({ type: 'public', members: { $ne: req.uid }, name: search(req.query.q) }).limit(20);
  res.json(rooms.map(r => ({ _id: r.id, name: r.name, count: r.members.length })));
}));

api.post('/rooms', limit(40), wrap(async (req, res) => {
  const name = clean(req.body?.name);
  const type = req.body?.type;
  if (!name || name.length > 40 || !['public', 'private'].includes(type)) return bad(res, 'Choose a name and room type.');
  const code = randomBytes(8).toString('hex').toUpperCase();
  const room = await Room.create({ name, type, code, admin: req.uid, members: [req.uid] });
  joinSockets(req.app.get('io'), [req.uid], room.id);
  res.status(201).json(await shape(await room.populate('members', PUB), req.uid));
}));

api.post('/rooms/join', invites, perUser, wrap(async (req, res) => {
  const id = req.body?.id;
  const code = clean(req.body?.code).toUpperCase();
  if (id !== undefined ? !validId(id) : !/^[A-Z0-9]{6,16}$/.test(code)) return bad(res, 'Check the room or invite code.');
  const room = await Room.findOne(id ? { _id: id, type: 'public' } : { code, type: { $ne: 'dm' } });
  if (!room) return bad(res, 'Room not found. Check your invite.', 404);
  if (room.members.some(member => String(member) === req.uid)) {
    return res.json(await shape(await room.populate('members', PUB), req.uid));
  }
  if (room.members.length >= 256) return bad(res, 'This room is full.', 409);
  const self = await User.findById(req.uid);
  if (!self?.publicKey) return bad(res, 'Set up encryption before joining.', 403);
  const joined = await Room.updateOne({
    _id: room._id, members: { $size: room.members.length, $ne: req.uid }, ...(id ? { type: 'public' } : { code })
  }, { $addToSet: { members: req.uid }, $set: { ['joinedAt.' + req.uid]: new Date().toISOString() } });
  if (!joined.matchedCount) return bad(res, 'This invite is no longer valid.', 404);
  const fresh = await Room.findById(room._id).populate('members', PUB);
  if (!fresh) return bad(res, 'Room not found.', 404);
  const io = req.app.get('io');
  joinSockets(io, [req.uid], room.id);
  announce(io, fresh);
  res.json(await shape(fresh, req.uid));
}));

api.post('/rooms/:id/rotate-invite', limit(20), wrap(async (req, res) => {
  const roomId = req.params.id;
  if (!validId(roomId)) return bad(res, 'Invalid room.');
  const code = randomBytes(8).toString('hex').toUpperCase();
  const result = await Room.updateOne({ _id: roomId, members: req.uid, admin: req.uid, type: 'private' },
    { $set: { code } });
  if (!result.matchedCount) return bad(res, 'Only the room admin can change the invite.', 403);
  req.app.get('io').to('user:' + req.uid).emit('room:invite', { roomId, code });
  res.json({ code });
}));

api.delete('/rooms/:id/leave', wrap(async (req, res) => {
  if (!validId(req.params.id)) return bad(res, 'Invalid room.');
  const existing = await Room.findOne({ _id: req.params.id, members: req.uid, type: { $ne: 'dm' } });
  if (!existing) return bad(res, 'Room not found.', 404);
  const remaining = existing.members.filter(id => String(id) !== req.uid);
  const changes = {};
  if (existing.type === 'private') changes.code = randomBytes(8).toString('hex').toUpperCase();
  if (String(existing.admin) === req.uid && remaining.length) changes.admin = remaining[0];
  const room = await Room.findOneAndUpdate(
    { _id: existing._id, members: { $all: existing.members, $size: existing.members.length } },
    { $pull: { members: req.uid }, $set: changes,
      $unset: { ['reads.' + req.uid]: 1, ['joinedAt.' + req.uid]: 1 } },
    { returnDocument: 'after' }
  );
  if (!room) return bad(res, 'Room not found.', 404);
  const io = req.app.get('io');
  io.in('user:' + req.uid).socketsLeave('room:' + room.id);
  io.to('user:' + req.uid).emit('room:left', room.id);
  if (!room.members.length) {
    const removed = await Room.deleteOne({ _id: room._id, members: { $size: 0 } });
    if (removed.deletedCount) await Message.deleteMany({ room: room._id });
  } else {
    const leaving = await User.findById(req.uid).select('devices');
    await settle(leaving.devices.map(d => req.uid + ':' + d.curve), { room: room.id });
    if (room.type === 'private') {
      io.to('user:' + room.admin).emit('room:invite', { roomId: room.id, code: room.code });
    }
    announce(io, await room.populate('members', PUB));
  }
  res.json({ ok: true });
}));

api.get('/rooms/:id/messages', wrap(async (req, res) => {
  const room = req.params.id;
  const membership = validId(room) && await Room.findOne({ _id: room, members: req.uid }).select('joinedAt');
  if (!membership) {
    return bad(res, 'You are not a member of this room.', 403);
  }
  const filter = { room, reaction: { $ne:true } };
  const joined = membership.joinedAt?.get(req.uid);
  if (joined) filter.$and = [{ createdAt: { $gte: new Date(joined) } }];
  const { before, beforeId } = req.query;
  if (req.query.ids!==undefined) {
    const ids=typeof req.query.ids==='string' ? req.query.ids.split(',') : [];
    if (!ids.length || ids.length>8 || !ids.every(validId) || before!==undefined)
      return bad(res,'Invalid notification selection.');
    filter.$or=ids.map(_id=>({_id}));
  }
  if (before !== undefined) {
    if (typeof before !== 'string' || !Number.isFinite(Date.parse(before)) || (beforeId && !validId(beforeId))) {
      return bad(res, 'Invalid message cursor.');
    }
    const date = new Date(before);
    if (beforeId) filter.$or = [{ createdAt: { $lt: date } }, { createdAt: date.toISOString(), _id: { $lt: beforeId } }];
    else filter.createdAt = { $lt: date };
  }
  const page = Message.find(filter).select('+waitingFor +unseenBy').sort({ createdAt: -1, _id: -1 }).limit(41);
  const rows = await withRefs(page, room).lean();
  const output = [];
  let bytes = 0;
  for (const row of rows) {
    const item = presentMessage(await deliverArchive(row, req.uid), req.uid);
    bytes += Buffer.byteLength(JSON.stringify(item));
    if (output.length === 40 || (output.length && bytes > 3900000)) break;
    output.push(item);
  }
  res.set('X-Sandesh-More', output.length < rows.length ? '1' : '0');
  res.json(output.reverse());
}));
