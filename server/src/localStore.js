import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_FILE = path.join(__dirname, '..', 'data', 'store.json');

let store = {
  users: [],
  rooms: [],
  messages: []
};

// Load existing data
try {
  if (fs.existsSync(DB_FILE)) {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    store = JSON.parse(raw);
  }
} catch (err) {
  console.warn('Failed to load store.json, starting with empty store:', err.message);
}

// Generate unique 6-digit user code
export function generateUniqueUserCode() {
  let code = '';
  let attempts = 0;
  do {
    code = String(Math.floor(100000 + Math.random() * 900000));
    attempts++;
  } while (store.users.some(u => u.userCode === code) && attempts < 100);
  return code;
}

// Ensure all existing users have a unique code
store.users.forEach(u => {
  if (!u.userCode) {
    u.userCode = generateUniqueUserCode();
  }
});

let saveTimer = null;
function persist() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.writeFileSync(DB_FILE, JSON.stringify(store, null, 2), 'utf-8');
    } catch (e) {
      console.error('Error saving store.json:', e.message);
    }
  }, 100);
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
    const docVal = doc[key];
    if (val instanceof RegExp) {
      if (!val.test(String(docVal || ''))) return false;
      continue;
    }
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      if ('$ne' in val) {
        if (Array.isArray(docVal)) {
          if (docVal.map(String).includes(String(val.$ne))) return false;
        } else if (String(docVal) === String(val.$ne)) return false;
      }
      if ('$gt' in val) {
        if (new Date(docVal).getTime() <= new Date(val.$gt).getTime()) return false;
      }
      if ('$lt' in val) {
        if (new Date(docVal).getTime() >= new Date(val.$lt).getTime()) return false;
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
  }
  async save() {
    this.updatedAt = new Date().toISOString();
    const idx = store.users.findIndex(u => String(u._id) === String(this._id));
    if (idx !== -1) {
      store.users[idx] = { ...this };
      persist();
    }
    return this;
  }
}

class RoomDoc {
  constructor(data) {
    Object.assign(this, data);
    this.id = String(this._id);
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
  if (sender) clone.sender = projectFields(sender, 'name username color avatar userCode');
  if (msg.replyTo) {
    const rep = store.messages.find(m => String(m._id) === String(msg.replyTo?._id || msg.replyTo));
    if (rep) {
      const repSender = store.users.find(u => String(u._id) === String(rep.sender?._id || rep.sender));
      clone.replyTo = {
        _id: rep._id,
        text: rep.text,
        image: rep.image,
        deleted: rep.deleted,
        sender: repSender ? { name: repSender.name, avatar: repSender.avatar } : null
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
    const userCode = data.userCode || generateUniqueUserCode();
    const item = { _id, id: _id, avatar: '', bio: '', ...data, userCode, createdAt: now, updatedAt: now };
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
    if (update.$set) Object.assign(doc, update.$set);
    else Object.assign(doc, update);
    doc.updatedAt = new Date().toISOString();
    persist();
    return { matchedCount: 1, modifiedCount: 1 };
  }
};

export const LocalRoom = {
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
    if (update.$addToSet) {
      for (const [k, v] of Object.entries(update.$addToSet)) {
        if (!Array.isArray(doc[k])) doc[k] = [];
        if (!doc[k].map(String).includes(String(v))) doc[k].push(v);
      }
    }
    if (update.$set) {
      for (const [k, v] of Object.entries(update.$set)) {
        if (k.startsWith('reads.')) {
          const uid = k.split('.')[1];
          if (!doc.reads) doc.reads = {};
          doc.reads[uid] = v;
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
  async countDocuments(filter = {}) {
    return store.messages.filter(m => matches(m, filter)).length;
  },
  async create(data) {
    const _id = idGen();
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
      populate(opt) { return chain; },
      lean() {
        return {
          then(resolve) {
            let res = [...list];
            if (sortOpt && sortOpt.createdAt === -1) {
              res.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            }
            if (lim !== null) res = res.slice(0, lim);
            resolve(res.map(populateMessage));
          }
        };
      },
      then(resolve) {
        let res = [...list];
        if (sortOpt && sortOpt.createdAt === -1) {
          res.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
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
