import mongoose from 'mongoose';
import { randomInt } from 'node:crypto';
import { LocalUser, LocalRoom, LocalMessage, loadLocalStore, reserveLocalCode } from './localStore.js';

const { Schema, model } = mongoose;
const ref = (to) => ({ type: Schema.Types.ObjectId, ref: to });

const MongoUser = model('User', new Schema({
  name: String,
  bio: { type: String, default: '' },
  avatar: { type: String, default: '' },
  color: { type: Number, default: 0 },
  userCode: { type: String, unique: true, sparse: true },
  lastSeen: Date,
  hideActivity: { type: Boolean, default: false },
  publicKey: String,
  deviceVersion: String,
  devices: { type: [Schema.Types.Mixed], default: [] },
  encryptionId: { type: String, unique: true, sparse: true },
  keyBackup: { type: String, select: false },
  username: { type: String, unique: true, lowercase: true, trim: true },
  email: { type: String, unique: true, lowercase: true, trim: true },
  gmailKey: { type: String, unique: true, sparse: true },
  emailVerifiedAt: Date,
  password: { type: String, select: false },
  // Legacy googleId values were unverified. Only trust newly verified subjects.
  googleSubject: { type: String, unique: true, sparse: true },
}, { timestamps: true }));

const MongoRoom = model('Room', new Schema({
  name: String,
  dmKey: { type: String, unique: true, sparse: true },
  type: { type: String, enum: ['public', 'private', 'dm'] },
  code: { type: String, unique: true, sparse: true },
  admin: ref('User'),
  members: [ref('User')],
  reads: { type: Map, of: Date, default: {} },
  joinedAt: { type: Map, of: Date, default: {} },
  last: { messageId: String, text: String, at: Date, by: String },
}, { timestamps: true }));

const messageSchema = new Schema({
  room: { ...ref('Room'), index: true },
  sender: ref('User'),
  text: String,
  image: String,
  ciphertext: String,
  archive: Schema.Types.Mixed,
  ratchet: Schema.Types.Mixed,
  pending: { type: [String], default: undefined, select: false },
  // Account-level indicators are independent of device-level queue cleanup.
  waitingFor: { type: [String], default: undefined, select: false },
  unseenBy: { type: [String], default: undefined, select: false },
  delivered: Boolean,
  replyTo: ref('Message'),
  deleted: Boolean,
}, { timestamps: true });
messageSchema.index({ room: 1, createdAt: -1, _id: -1 });
messageSchema.index({ pending: 1, createdAt: 1, _id: 1 }, { partialFilterExpression: { pending: { $exists: true } } });
const MongoMessage = model('Message', messageSchema);

export const Session = model('Session', new Schema({
  _id: String,
  provider: { type: String, required: true, enum: ['otp', 'password', 'browser', 'firebase'] },
  loginHash: String,
  phoneCurve: String,
  pushToken: { type: String, select: false },
  wrappedRecovery: String,
  uid: { ...ref('User'), required: true },
  expiresAt: { type: Date, expires: 0, required: true }
}));

// All historical chat codes had six digits. Never recycle numbers from the
// new eight-digit namespace, even when a reservation expires or a code rotates.
const IssuedCode = model('IssuedCode', new Schema({ _id: String }, { versionKey: false }));
export async function nextCode() {
  for (let attempt = 0; attempt < 32; attempt++) {
    const code = String(randomInt(10000000, 100000000));
    if (localMode) {
      if (reserveLocalCode(code)) return code;
      continue;
    }
    try {
      await IssuedCode.create({ _id: code });
      if (!await User.exists({ userCode: code })) return code;
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  throw new Error('Code unavailable');
}

// Bind once at startup. A database outage must never switch data sources.
export let User = MongoUser;
export let Room = MongoRoom;
export let Message = MongoMessage;
export let localMode = false;
export function useLocalStore() {
  if (process.env.NODE_ENV === 'production') throw new Error('Local storage is development only');
  loadLocalStore();
  localMode = true;
  User = LocalUser;
  Room = LocalRoom;
  Message = LocalMessage;
}

export const withRefs = (query, room) => query
  .populate('sender', 'name username color avatar publicKey')
  .populate({
    path: 'replyTo',
    match: room ? { room } : undefined,
    select: 'deleted sender',
    populate: { path: 'sender', select: 'name' }
  });
