import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let DB_FILE;
let store;

export function loadLocalStore() {
  DB_FILE = process.env.LOCAL_STORE_PATH || path.join(__dirname, '..', 'data', 'store.json');
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  store = fs.existsSync(DB_FILE)
    ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))
    : { users: [], rooms: [], messages: [] };
  if (!['users', 'rooms', 'messages'].every(key => Array.isArray(store[key]))) {
    throw new Error('Invalid local store');
  }
}

function persist() {
  // Single-process development store. Never truncate the last good copy.
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store), { mode: 0o600, flush: true });
  fs.renameSync(tmp, DB_FILE);
}

export function reserveLocalCode(code) {
  const issued = store.issuedCodes ??= [];
  if (issued.includes(code) || store.users.some(u => u.userCode === code)) return false;
  issued.push(code);
  persist();
  return true;
}

function uniqueUser(item) {
  if (store.users.some(u => u._id !== item._id && ['username', 'email', 'userCode', 'googleSubject', 'gmailKey', 'encryptionId']
    .some(key => item[key] && item[key] === u[key]))) {
    throw Object.assign(new Error('Duplicate account'), { code: 11000 });
  }
}

function idGen() {
  return crypto.randomBytes(12).toString('hex');
}

function matches(doc, filter = {}) {
  for (const [key, val] of Object.entries(filter)) {
    if (key === '$or') {
      if (!Array.isArray(val) || !val.some(sub => matches(doc, sub))) return false;
      continue;
    }
    if (key === '$and') {
      if (!Array.isArray(val) || !val.every(sub => matches(doc, sub))) return false;
      continue;
    }
    const docVal = key.split('.').reduce((v, part) => v?.[part], doc);
    if (val instanceof RegExp) {
      if (!val.test(String(docVal || ''))) return false;
      continue;
    }
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      if (!Object.keys(val).length || Object.keys(val).some(k => !['$exists', '$ne', '$gte', '$gt', '$lt', '$all', '$size'].includes(k))) return false;
      if ('$exists' in val && (docVal !== undefined) !== val.$exists) return false;
      if ('$ne' in val) {
        if (Array.isArray(docVal)) {
          if (docVal.map(String).includes(String(val.$ne))) return false;
        } else if (String(docVal) === String(val.$ne)) return false;
      }
      if ('$gte' in val && !(new Date(docVal) >= new Date(val.$gte))) return false;
      if ('$gt' in val) {
        if (key === '_id' ? docVal <= val.$gt : new Date(docVal).getTime() <= new Date(val.$gt).getTime()) return false;
      }
      if ('$lt' in val) {
        if (key === '_id' ? docVal >= val.$lt : new Date(docVal) >= new Date(val.$lt)) return false;
      }
      if ('$all' in val) {
        if (!Array.isArray(docVal)) return false;
        const s = new Set(docVal.map(String));
        if (!val.$all.every(v => s.has(String(v)))) return false;
      }
      if ('$size' in val) {
        if (!Array.isArray(docVal) || docVal.length !== val.$size) return false;
      }
      continue;
    }
    if (Array.isArray(docVal)) {
      if (!docVal.map(String).includes(String(val))) return false;
    } else {
      if (String(docVal ?? '') !== String(val ?? '')) return false;
    }
  }
  return true;
}

function projectFields(obj, fieldsStr) {
  if (!fieldsStr) return obj;
  const fields = fieldsStr.trim().split(/\s+/);
  const out = { _id: obj._id, id: obj.id };
  fields.forEach(f => {
    if (f && f in obj) out[f] = obj[f];
  });
  return out;
}

class UserDoc {
  constructor(data) {
    Object.assign(this, data);
    this.id = String(this._id);
    Object.defineProperty(this, 'initial', { value: { ...data } });
  }
  async save() {
    this.updatedAt = new Date().toISOString();
    const idx = store.users.findIndex(u => String(u._id) === String(this._id));
    if (idx !== -1) {
      const changes = Object.fromEntries(Object.entries(this).filter(([k, v]) => this.initial[k] !== v));
      const updated = { ...store.users[idx], ...changes };
      uniqueUser(updated);
      store.users[idx] = updated;
      Object.assign(this, updated);
      persist();
    }
    return this;
  }
}

class RoomDoc {
  constructor(data) {
    Object.assign(this, data);
    this.id = String(this._id);
    this.joinedAt = new Map(Object.entries(data.joinedAt || {}));
    if (!this.reads) this.reads = {};
    if (this.reads && !(this.reads instanceof Map)) {
      const orig = this.reads;
      this.reads = new Map(Object.entries(orig));
    }
  }
  async populate(pathStr, selectStr) {
    if (pathStr === 'members') {
      const populatedMembers = (this.members || []).map(mId => {
        const u = store.users.find(u => String(u._id) === String(mId?._id || mId));
        return u ? projectFields(new UserDoc(u), selectStr) : mId;
      });
      this.members = populatedMembers;
    }
    return this;
  }
  async deleteOne() {
    store.rooms = store.rooms.filter(r => String(r._id) !== String(this._id));
    persist();
    return { acknowledged: true, deletedCount: 1 };
  }
}

class MessageDoc {
  constructor(data) {
    Object.assign(this, data);
    this.id = String(this._id);
  }
}

function populateMessage(msg) {
  const clone = { ...msg };
  const sender = store.users.find(u => String(u._id) === String(msg.sender?._id || msg.sender));
  if (sender) clone.sender = projectFields(sender, 'name username color avatar publicKey');
  if (msg.replyTo) {
    const rep = store.messages.find(m => String(m._id) === String(msg.replyTo?._id || msg.replyTo));
    clone.replyTo = null;
    if (rep && rep.room === msg.room) {
      const repSender = store.users.find(u => String(u._id) === String(rep.sender?._id || rep.sender));
      clone.replyTo = {
        _id: rep._id,
        deleted: rep.deleted,
        sender: repSender ? { name: repSender.name } : null
      };
    }
  }
  return clone;
}

export const LocalUser = {
  findOne(filter) {
    const raw = store.users.find(u => matches(u, filter));
    const doc = raw ? new UserDoc(raw) : null;
    const chain = {
      select(sel) { return chain; },
      then(resolve) { resolve(doc); }
    };
    return chain;
  },
  findById(id) {
    const raw = store.users.find(u => String(u._id) === String(id));
    const doc = raw ? new UserDoc(raw) : null;
    const chain = {
      select(sel) { return chain; },
      then(resolve) { resolve(doc); }
    };
    return chain;
  },
  async create(data) {
    const _id = idGen();
    const now = new Date().toISOString();
    const userCode = data.userCode;
    const item = { _id, id: _id, avatar: '', bio: '', ...data, userCode, createdAt: now, updatedAt: now };
    uniqueUser(item);
    store.users.push(item);
    persist();
    return new UserDoc(item);
  },
  find(filter = {}) {
    const list = store.users.filter(u => matches(u, filter));
    let fields = null;
    let lim = null;
    const chain = {
      select(f) { fields = f; return chain; },
      limit(l) { lim = l; return chain; },
      then(resolve) {
        let res = list.map(u => new UserDoc(u));
        if (fields) res = res.map(u => projectFields(u, fields));
        if (lim !== null) res = res.slice(0, lim);
        resolve(res);
      }
    };
    return chain;
  },
  async updateOne(filter, update) {
    const doc = store.users.find(u => matches(u, filter));
    if (!doc) return { matchedCount: 0, modifiedCount: 0 };
    if (update.$set) uniqueUser({ ...doc, ...update.$set });
    if (update.$set) Object.assign(doc, update.$set);
    else if (!update.$unset) Object.assign(doc, update);
    for (const field of Object.keys(update.$unset || {})) delete doc[field];
    doc.updatedAt = new Date().toISOString();
    persist();
    return { matchedCount: 1, modifiedCount: 1 };
  }
};

export const LocalRoom = {
  async deleteOne(filter) {
    const index = store.rooms.findIndex(room => matches(room, filter));
    if (index < 0) return { deletedCount: 0 };
    store.rooms.splice(index, 1);
    persist();
    return { deletedCount: 1 };
  },
  findOne(filter) {
    const raw = store.rooms.find(r => matches(r, filter));
    let popField = null;
    let popSelect = null;
    const chain = {
      populate(path, select) {
        popField = path; popSelect = select; return chain;
      },
      select(s) { return chain; },
      async then(resolve) {
        if (!raw) return resolve(null);
        const doc = new RoomDoc(raw);
        if (popField) await doc.populate(popField, popSelect);
        resolve(doc);
      }
    };
    return chain;
  },
  findById(id) {
    const raw = store.rooms.find(r => String(r._id) === String(id));
    let popField = null;
    let popSelect = null;
    const chain = {
      populate(path, select) {
        popField = path; popSelect = select; return chain;
      },
      select(s) { return chain; },
      async then(resolve) {
        if (!raw) return resolve(null);
        const doc = new RoomDoc(raw);
        if (popField) await doc.populate(popField, popSelect);
        resolve(doc);
      }
    };
    return chain;
  },
  async create(data) {
    const _id = idGen();
    const now = new Date().toISOString();
    const item = { _id, id: _id, ...data, reads: {}, createdAt: now, updatedAt: now };
    if (store.rooms.some(r => (data.dmKey && r.dmKey === data.dmKey) || (data.code && r.code === data.code))) {
      throw Object.assign(new Error('Duplicate room'), { code: 11000 });
    }
    store.rooms.push(item);
    persist();
    return new RoomDoc(item);
  },
  find(filter = {}) {
    let list = store.rooms.filter(r => matches(r, filter));
    let popField = null;
    let popSelect = null;
    let sortOpt = null;
    let lim = null;
    const chain = {
      populate(path, select) {
        popField = path; popSelect = select; return chain;
      },
      sort(opt) { sortOpt = opt; return chain; },
      limit(l) { lim = l; return chain; },
      select(s) { return chain; },
      async then(resolve) {
        let res = list.map(r => new RoomDoc(r));
        if (popField) {
          for (const r of res) await r.populate(popField, popSelect);
        }
        if (sortOpt) {
          res.sort((a, b) => {
            const timeA = new Date(a.last?.at || a.updatedAt || 0).getTime();
            const timeB = new Date(b.last?.at || b.updatedAt || 0).getTime();
            return timeB - timeA;
          });
        }
        if (lim !== null) res = res.slice(0, lim);
        resolve(res);
      }
    };
    return chain;
  },
  async updateOne(filter, update) {
    const doc = store.rooms.find(r => matches(r, filter));
    if (!doc) return { matchedCount: 0, modifiedCount: 0 };
    if (update.$set?.code && store.rooms.some(r => r.code === update.$set.code)) {
      throw Object.assign(new Error('Duplicate invite'), { code: 11000 });
    }
    if (update.$addToSet) {
      for (const [k, v] of Object.entries(update.$addToSet)) {
        if (!Array.isArray(doc[k])) doc[k] = [];
        if (!doc[k].map(String).includes(String(v))) doc[k].push(v);
      }
    }
    if (update.$set) {
      for (const [k, v] of Object.entries(update.$set)) {
        if (k.startsWith('reads.') || k.startsWith('joinedAt.')) {
          const [field, uid] = k.split('.');
          doc[field] ??= {};
          doc[field][uid] = v;
        } else {
          doc[k] = v;
        }
      }
    }
    doc.updatedAt = new Date().toISOString();
    persist();
    return { matchedCount: 1, modifiedCount: 1 };
  },
  async findOneAndUpdate(filter, update, opts = {}) {
    const doc = store.rooms.find(r => matches(r, filter));
    if (!doc) return null;
    if (update.$set) Object.assign(doc, update.$set);
    if (update.$unset) {
      for (const k of Object.keys(update.$unset)) {
        const [field, uid] = k.split('.');
        if (field === 'reads' || field === 'joinedAt') delete doc[field]?.[uid];
      }
    }
    if (update.$pull) {
      for (const [k, v] of Object.entries(update.$pull)) {
        if (Array.isArray(doc[k])) {
          doc[k] = doc[k].filter(item => String(item) !== String(v));
        }
      }
    }
    doc.updatedAt = new Date().toISOString();
    persist();
    return new RoomDoc(doc);
  },
  async exists(filter) {
    const found = store.rooms.some(r => matches(r, filter));
    return found ? { _id: true } : null;
  }
};

export const LocalMessage = {
  settle(targets, filter, savedBy) {
    let changed = false;
    for (const row of store.messages) {
      if (!row.pending?.some(t => targets.includes(t)) || !matches(row, filter)) continue;
      changed = true;
      row.pending = row.pending.filter(t => !targets.includes(t));
      if (savedBy && row.waitingFor) row.waitingFor = row.waitingFor.filter(id => id !== savedBy);
      if (!row.pending.length) {
        delete row.pending;
        delete row.ciphertext;
        row.ratchet = { v: 2, proof: row.ratchet.proof };
        row.delivered = true;
      }
    }
    if (changed) persist();
  },
  async countDocuments(filter = {}) {
    return store.messages.filter(m => matches(m, filter)).length;
  },
  async confirmViews(filter, uid, field = 'unseenBy') {
    for (const row of store.messages) {
      if (matches(row, filter)) row[field] = row[field].filter(id => id !== uid);
    }
    persist();
  },
  async create(data) {
    const _id = data._id;
    if (store.messages.some(m => m._id === _id)) throw Object.assign(new Error('Duplicate message'), { code: 11000 });
    const now = new Date().toISOString();
    const item = { _id, id: _id, ...data, deleted: false, createdAt: now, updatedAt: now };
    store.messages.push(item);
    persist();
    return new MessageDoc(item);
  },
  findById(id) {
    const raw = store.messages.find(m => String(m._id) === String(id));
    const chain = {
      populate() { return chain; },
      lean() {
        return Promise.resolve(raw ? populateMessage(raw) : null);
      },
      then(resolve) {
        resolve(raw ? new MessageDoc(raw) : null);
      }
    };
    return chain;
  },
  find(filter = {}) {
    let list = store.messages.filter(m => matches(m, filter));
    let sortOpt = null;
    let lim = null;
    const chain = {
      sort(opt) { sortOpt = opt; return chain; },
      limit(l) { lim = l; return chain; },
      select() { return chain; },
      populate(opt) { return chain; },
      lean() {
        return {
          then(resolve) {
            let res = [...list];
            if (sortOpt?.createdAt === 1) {
              res.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt) || a._id.localeCompare(b._id));
            } else if (sortOpt && sortOpt.createdAt === -1) {
              res.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt) || b._id.localeCompare(a._id));
            }
            if (lim !== null) res = res.slice(0, lim);
            resolve(res.map(populateMessage));
          }
        };
      },
      then(resolve) {
        let res = [...list];
        if (sortOpt && sortOpt.createdAt === -1) {
          res.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt) || b._id.localeCompare(a._id));
        }
        if (lim !== null) res = res.slice(0, lim);
        resolve(res.map(populateMessage));
      }
    };
    return chain;
  },
  async findOneAndUpdate(filter, update) {
    const doc = store.messages.find(m => matches(m, filter));
    if (!doc) return null;
    if (update.$set) Object.assign(doc, update.$set);
    else Object.assign(doc, update);
    doc.updatedAt = new Date().toISOString();
    persist();
    return new MessageDoc(doc);
  },
  async deleteMany(filter = {}) {
    const initial = store.messages.length;
    store.messages = store.messages.filter(m => !matches(m, filter));
    persist();
    return { deletedCount: initial - store.messages.length };
  }
};

// The development store is single-process. All schedule changes are synchronous.
export function localScheduled(filter, update) {
  const jobs = store.scheduled ??= [];
  const rows = jobs.filter(row => matches(row,filter));
  if (!update) return structuredClone(rows);
  if (update.insert) {
    if (rows.length) throw new Error('Already scheduled');
    jobs.push(update.insert);
  } else if (!rows.length) return null;
  else if (update.remove) jobs.splice(jobs.indexOf(rows[0]),1);
  else Object.assign(rows[0], update.set);
  persist();
  return structuredClone(rows[0] || update.insert);
}
