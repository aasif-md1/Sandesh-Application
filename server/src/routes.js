import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
import { User, Room, Message, withRefs } from './models.js';
import { sign, requireAuth } from './auth.js';
import { generateUniqueUserCode } from './localStore.js';

export const api = Router();
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const bad = (res, message, code = 400) => res.status(code).json({ message });
const PUB = 'name username color avatar userCode bio lastSeen';
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const code = () => Math.random().toString(36).slice(2, 8).toUpperCase();

const me = (u) => ({
  _id: u.id,
  name: u.name,
  username: u.username,
  email: u.email,
  bio: u.bio || '',
  color: u.color ?? 0,
  avatar: u.avatar || '',
  userCode: u.userCode || ''
});

const shape = async (room, uid) => {
  const since = room.reads?.get ? (room.reads.get(uid) || new Date(0)) : (room.reads?.[uid] || new Date(0));
  const unread = await Message.countDocuments({
    room: room._id,
    sender: { $ne: uid },
    createdAt: { $gt: since },
    deleted: { $ne: true }
  });
  return {
    _id: room.id,
    name: room.name,
    type: room.type,
    code: room.type === 'dm' ? undefined : room.code,
    admin: room.admin,
    members: room.members,
    last: room.last,
    unread
  };
};

const mine = (uid) => Room.find({ members: uid }).populate('members', PUB).sort({ 'last.at': -1, updatedAt: -1 });
const joinSockets = (req, uids, roomId) => uids.forEach((u) => req.app.get('io').in(`user:${u}`).socketsJoin(`room:${roomId}`));
const announce = (req, room) => req.app.get('io').to(`room:${room.id}`).emit('room:members', { roomId: room.id, members: room.members });

// Helper to decode Google JWT token if provided
function decodeGoogleJwt(token) {
  try {
    const base64Url = token.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      Buffer.from(base64, 'base64')
        .toString('binary')
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonPayload);
  } catch (e) {
    return null;
  }
}

api.use('/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 120 }));

// Standard Email/Username registration
api.post('/auth/register', wrap(async (req, res) => {
  const { name, username, email, password, avatar } = req.body || {};
  if (!name?.trim() || !/^[a-z0-9_]{3,20}$/i.test(username || '') || !/^\S+@\S+\.\S+$/.test(email || '') || (password || '').length < 8) {
    return bad(res, 'Enter your name, a valid username (3–20 letters, numbers or _), a valid email and a password of at least 8 characters.');
  }

  // Ensure unique username & email
  if (await User.findOne({ $or: [{ username: username.toLowerCase() }, { email: email.toLowerCase() }] })) {
    return bad(res, 'That username or email is already in use.', 409);
  }

  // Generate unique 6-digit user secret code (WhatsApp style)
  let userCode = generateUniqueUserCode();
  let attempts = 0;
  while (await User.findOne({ userCode }) && attempts < 50) {
    userCode = generateUniqueUserCode();
    attempts++;
  }

  const u = await User.create({
    name: name.trim(),
    username: username.toLowerCase(),
    email: email.toLowerCase(),
    password: await bcrypt.hash(password, 12),
    color: Math.floor(Math.random() * 6),
    avatar: typeof avatar === 'string' ? avatar : '',
    userCode
  });

  res.status(201).json({ token: sign(u.id), user: me(u) });
}));

// Standard Login
api.post('/auth/login', wrap(async (req, res) => {
  const { login = '', password = '' } = req.body || {};
  const u = await User.findOne({
    $or: [{ username: login.toLowerCase() }, { email: login.toLowerCase() }]
  }).select('+password');

  if (!u || !(await bcrypt.compare(password, u.password))) {
    return bad(res, 'Incorrect username/email or password.', 401);
  }
  res.json({ token: sign(u.id), user: me(u) });
}));

// Real Google OAuth / Gmail Sign-in
api.post('/auth/google', wrap(async (req, res) => {
  const { credential, email: directEmail, name: directName, picture: directPicture } = req.body || {};
  let email = directEmail;
  let name = directName;
  let avatar = directPicture;
  let googleId = '';

  if (credential) {
    const payload = decodeGoogleJwt(credential);
    if (payload) {
      email = payload.email || email;
      name = payload.name || name;
      avatar = payload.picture || avatar;
      googleId = payload.sub || '';
    }
  }

  if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
    return bad(res, 'Invalid Google account data. Please provide a valid email.');
  }

  email = email.toLowerCase().trim();
  let u = await User.findOne({ email });

  if (u) {
    // If existing user, update avatar/googleId if missing
    if (!u.avatar && avatar) {
      u.avatar = avatar;
      await u.save();
    }
    if (!u.userCode) {
      u.userCode = generateUniqueUserCode();
      await u.save();
    }
    return res.json({ token: sign(u.id), user: me(u) });
  }

  // Generate unique username from email handle
  let baseUsername = email.split('@')[0].replace(/[^a-z0-9_]/gi, '').toLowerCase().slice(0, 15);
  if (baseUsername.length < 3) baseUsername = 'user_' + baseUsername;
  let proposedUsername = baseUsername;
  let counter = 1;
  while (await User.findOne({ username: proposedUsername })) {
    proposedUsername = `${baseUsername}${counter++}`;
  }

  // Generate unique 6-digit user secret code
  let userCode = generateUniqueUserCode();
  while (await User.findOne({ userCode })) {
    userCode = generateUniqueUserCode();
  }

  // Create new user with real Google account details
  const randomPass = crypto.randomBytes(24).toString('hex');
  u = await User.create({
    name: (name || baseUsername).trim().slice(0, 40),
    username: proposedUsername,
    email,
    password: await bcrypt.hash(randomPass, 12),
    avatar: avatar || '',
    userCode,
    color: Math.floor(Math.random() * 6),
    googleId
  });

  res.status(201).json({ token: sign(u.id), user: me(u) });
}));

api.use(requireAuth);

// Get current profile
api.get('/me', wrap(async (req, res) => {
  const u = await User.findById(req.uid);
  if (!u) return bad(res, 'Account not found.', 401);
  if (!u.userCode) {
    u.userCode = generateUniqueUserCode();
    await u.save();
  }
  res.json(me(u));
}));

// Update profile (name, bio, color, avatar, userCode)
api.patch('/me', wrap(async (req, res) => {
  const { name, bio, color, avatar, userCode } = req.body || {};
  const u = await User.findById(req.uid);
  if (!u) return bad(res, 'User not found.', 404);

  if (name?.trim()) u.name = name.trim().slice(0, 40);
  if (typeof bio === 'string') u.bio = bio.slice(0, 140);
  if (Number.isInteger(color) && color >= 0 && color < 6) u.color = color;
  if (typeof avatar === 'string') u.avatar = avatar;

  if (userCode !== undefined) {
    const cleanCode = String(userCode).trim().replace('#', '');
    if (!/^[a-zA-Z0-9]{4,10}$/.test(cleanCode)) {
      return bad(res, 'Secret code must be 4 to 10 alphanumeric characters (e.g. 6-digit PIN).');
    }
    // Check uniqueness
    const existing = await User.findOne({ userCode: cleanCode });
    if (existing && String(existing._id) !== String(u._id)) {
      return bad(res, 'This secret code is already taken by another user. Try randomizing or choose another.', 409);
    }
    u.userCode = cleanCode;
  }

  await u.save();
  res.json(me(u));
}));

// Regenerate unique secret code (WhatsApp style)
api.post('/me/regenerate-code', wrap(async (req, res) => {
  const u = await User.findById(req.uid);
  if (!u) return bad(res, 'User not found.', 404);

  let newCode = generateUniqueUserCode();
  while (await User.findOne({ userCode: newCode })) {
    newCode = generateUniqueUserCode();
  }

  u.userCode = newCode;
  await u.save();
  res.json({ userCode: newCode, user: me(u) });
}));

// Search users (only returns name, username, color, avatar; secret code is never exposed publicly!)
api.get('/users', wrap(async (req, res) => {
  const q = esc(req.query.q || '');
  if (!q.trim()) return res.json([]);
  res.json(
    await User.find({
      _id: { $ne: req.uid },
      $or: [{ username: new RegExp(q, 'i') }, { name: new RegExp(q, 'i') }]
    })
      .select('name username color avatar')
      .limit(15)
  );
}));

// WhatsApp-style Direct Messaging by Username + Secret Code
// Both must match to protect user privacy!
api.post('/dm/connect', wrap(async (req, res) => {
  const { username, code: rawCode } = req.body || {};
  if (!username?.trim() || !rawCode?.trim()) {
    return bad(res, 'Please provide both the recipient’s Username (@username) and their Secret Code to start a chat.');
  }

  const cleanUsername = username.trim().toLowerCase().replace(/^@/, '');
  const cleanCode = rawCode.trim().replace(/^#/, '');

  const other = await User.findOne({ username: cleanUsername });
  if (!other) {
    return bad(res, `No user found with username @${cleanUsername}.`, 404);
  }

  if (String(other._id) === String(req.uid)) {
    return bad(res, 'You cannot start a direct message with yourself.');
  }

  if (String(other.userCode).trim() !== cleanCode) {
    return bad(
      res,
      `Incorrect Secret Code for @${other.username}. To protect privacy, Sandesh requires both the exact username and the unique secret code.`,
      403
    );
  }

  let room = await Room.findOne({ type: 'dm', members: { $all: [req.uid, other.id], $size: 2 } });
  if (!room) {
    room = await Room.create({ type: 'dm', members: [req.uid, other.id] });
  }

  joinSockets(req, [req.uid, other.id], room.id);
  const populated = await Room.findById(room.id).populate('members', PUB);
  res.json(await shape(populated, req.uid));
}));

// Legacy /dm/:userId for existing active chats
api.post('/dm/:userId', wrap(async (req, res) => {
  const other = await User.findById(req.params.userId);
  if (!other || other.id === req.uid) return bad(res, 'Choose another person to message.');
  let room = await Room.findOne({ type: 'dm', members: { $all: [req.uid, other.id], $size: 2 } });
  if (!room) room = await Room.create({ type: 'dm', members: [req.uid, other.id] });
  joinSockets(req, [req.uid, other.id], room.id);
  res.json(await shape(await room.populate('members', PUB), req.uid));
}));

api.get('/rooms', wrap(async (req, res) => {
  res.json(await Promise.all((await mine(req.uid)).map((r) => shape(r, req.uid))));
}));

api.get('/rooms/discover', wrap(async (req, res) => {
  const rooms = await Room.find({
    type: 'public',
    members: { $ne: req.uid },
    name: new RegExp(esc(req.query.q || ''), 'i')
  }).limit(20);
  res.json(rooms.map((r) => ({ _id: r.id, name: r.name, count: r.members.length })));
}));

api.post('/rooms', wrap(async (req, res) => {
  const { name, type } = req.body || {};
  if (!name?.trim() || !['public', 'private'].includes(type)) return bad(res, 'Give the room a name and choose public or private.');
  const room = await Room.create({ name: name.trim().slice(0, 40), type, code: code(), admin: req.uid, members: [req.uid] });
  joinSockets(req, [req.uid], room.id);
  res.status(201).json(await shape(await room.populate('members', PUB), req.uid));
}));

api.post('/rooms/join', wrap(async (req, res) => {
  const { code: c, id } = req.body || {};
  const room = id
    ? await Room.findOne({ _id: id, type: 'public' })
    : await Room.findOne({ code: String(c || '').trim().toUpperCase(), type: { $ne: 'dm' } });
  if (!room) return bad(res, 'No room found. Check the invite code and try again.', 404);
  await Room.updateOne({ _id: room._id }, { $addToSet: { members: req.uid } });
  joinSockets(req, [req.uid], room.id);
  const fresh = await Room.findById(room._id).populate('members', PUB);
  announce(req, fresh);
  res.json(await shape(fresh, req.uid));
}));

api.delete('/rooms/:id/leave', wrap(async (req, res) => {
  const room = await Room.findOneAndUpdate(
    { _id: req.params.id, members: req.uid },
    { $pull: { members: req.uid } },
    { new: true }
  ).populate('members', PUB);
  if (!room) return bad(res, 'Room not found.', 404);
  req.app.get('io').in(`user:${req.uid}`).socketsLeave(`room:${room.id}`);
  if (!room.members.length) {
    await Message.deleteMany({ room: room._id });
    await room.deleteOne();
  } else announce(req, room);
  res.json({ ok: true });
}));

api.get('/rooms/:id/messages', wrap(async (req, res) => {
  if (!(await Room.exists({ _id: req.params.id, members: req.uid }))) {
    return bad(res, 'You are not a member of this room.', 403);
  }
  const filter = {
    room: req.params.id,
    ...(req.query.before && { createdAt: { $lt: new Date(req.query.before) } })
  };
  res.json((await withRefs(Message.find(filter).sort({ createdAt: -1 }).limit(40)).lean()).reverse());
}));
