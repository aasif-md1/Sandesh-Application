import mongoose from 'mongoose';
import { LocalUser, LocalRoom, LocalMessage } from './localStore.js';

const { Schema, model } = mongoose;
const ref = (to) => ({ type: Schema.Types.ObjectId, ref: to });

const MongoUser = model('User', new Schema({
  name: String,
  bio: { type: String, default: '' },
  avatar: { type: String, default: '' },
  color: { type: Number, default: 0 },
  userCode: { type: String, unique: true, sparse: true },
  lastSeen: Date,
  username: { type: String, unique: true, lowercase: true, trim: true },
  email: { type: String, unique: true, lowercase: true, trim: true },
  password: { type: String, select: false },
  googleId: String,
}, { timestamps: true }));

const MongoRoom = model('Room', new Schema({
  name: String,
  type: { type: String, enum: ['public', 'private', 'dm'] },
  code: { type: String, unique: true, sparse: true },
  admin: ref('User'),
  members: [ref('User')],
  reads: { type: Map, of: Date, default: {} },
  last: { text: String, at: Date, by: String },
}, { timestamps: true }));

const MongoMessage = model('Message', new Schema({
  room: { ...ref('Room'), index: true },
  sender: ref('User'),
  text: String,
  image: String,
  replyTo: ref('Message'),
  deleted: Boolean,
}, { timestamps: true }));

const isMongoActive = () => mongoose.connection.readyState === 1;

export const User = new Proxy(MongoUser, {
  get(target, prop) {
    if (isMongoActive()) return target[prop];
    return LocalUser[prop] ?? target[prop];
  }
});

export const Room = new Proxy(MongoRoom, {
  get(target, prop) {
    if (isMongoActive()) return target[prop];
    return LocalRoom[prop] ?? target[prop];
  }
});

export const Message = new Proxy(MongoMessage, {
  get(target, prop) {
    if (isMongoActive()) return target[prop];
    return LocalMessage[prop] ?? target[prop];
  }
});

export const withRefs = (q) => {
  if (q && typeof q.populate === 'function') {
    return q
      .populate('sender', 'name username color avatar userCode')
      .populate({
        path: 'replyTo',
        select: 'text image deleted sender',
        populate: { path: 'sender', select: 'name avatar' }
      });
  }
  return q;
};
