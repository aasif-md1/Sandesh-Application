import { preview } from './inbox.js';
import init, { Account, Session } from '@dtelecom/vodozemac-wasm';
import { get, setMany, del } from 'idb-keyval';
import { createMessage, readSignature, verify } from 'openpgp';
import { bytes, from64, hex, random, signature, to64, trustedKey, validateContent } from './crypto.js';

const browserStore = {
  get, setMany, del,
  lock: (name, run) => navigator.locks.request(name, run)
};
const decoder = new TextDecoder('utf-8', { fatal: true });
const newKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const importKey = raw => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function pack(key, context, data) {
  const iv = random(12);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bytes(context) }, key, bytes(data));
  const blob = new Uint8Array(12 + ciphertext.byteLength);
  blob.set(iv);
  blob.set(new Uint8Array(ciphertext), 12);
  return blob;
}

export async function unpack(key, context, blob) {
  const data = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: blob.subarray(0, 12), additionalData: bytes(context)
  }, key, blob.subarray(12));
  return JSON.parse(decoder.decode(data));
}

export async function checkProof(key, data, proof) {
  const result = await verify({
    message: await createMessage({ binary: bytes(data) }),
    signature: await readSignature({ binarySignature: from64(proof) }),
    verificationKeys: key, expectSigned: true
  });
  if (result.signatures.length !== 1 || !await result.signatures[0].verified) throw new Error('Invalid signature.');
}

const binding = (uid, d) => ['sandesh-device-v2', uid, d.curve, d.keys];
const signed = (context, boxes, ciphertext) => ['sandesh-send-v2', ...context,
  boxes.map(b => [b.to, b.session, b.type, b.body]), ciphertext];

let ready;
export function createTransport(identity, pin, request, store = browserStore) {
  const { uid } = identity;
  const scope = 'sandesh:olm:' + uid + ':' + identity.key.getFingerprint();
  const snippet = id => scope + ':snippet:' + id;
  const history = id => scope + ':message:' + id;
  const lock = run => store.lock(scope, run);
  let device, needsHistory = false;

  // The ratchet and readable local history have independent, device-only keys.
  // Every tab reads the latest committed state inside the same exclusive lock.
  async function load() {
    const record = await store.get(scope);
    if (!record) return null;
    return { record, state: await unpack(record.key, scope, record.blob) };
  }

  async function save({ record, state }, id, proof, content, roomId) {
    const blob = await pack(record.key, scope, state);
    const entries = [[scope, { ...record, blob }]];
    if (id) {
      entries.push([history(id), await pack(record.historyKey, [history(id), proof], content)]);
      entries.push([snippet(id), await pack(record.historyKey, [snippet(id), roomId], preview(content).slice(0, 120))]);
    }
    await store.setMany(entries);
  }

  // A directory entry is public. Require a separate login-bound signature
  // for mutations so a copied entry cannot re-enroll an unlinked browser.
  async function authorize(action, curve, proof = null) {
    const { tag } = await request('/me/encryption');
    return signature(identity.key, ['sandesh-manage-v2', uid, tag, action, curve, proof]);
  }

  async function unlink(curve) {
    const authorization = await authorize('unlink', curve);
    await request('/me/devices/' + encodeURIComponent(curve), { authorization }, 'DELETE');
  }

  async function start() {
    if (typeof init === 'function') await (ready ??= init());
    return lock(async () => {
      let local = await load();
      const registered = await request('/me/devices');
      if (!local) {
        const account = new Account();
        try {
          const curve = JSON.parse(account.identityKeys()).curve25519;
          local = {
            record: { key: await newKey(), historyKey: await newKey() },
            state: { curve, account: account.pickle(), sessions: {}, preferred: {} }
          };
        } finally { account.free(); }
      }
      const { state } = local;
      device = state.curve;
      const current = registered.find(d => d.curve === device);
      if (!current && state.enrolled) throw new Error('This browser was unlinked. Use a linked browser.');
      if (!state.pending && current?.left > 8) return;
      if (!state.pending) {
        const account = Account.fromPickle(state.account);
        try {
          account.generateOneTimeKeys(32);
          const keys = Object.values(JSON.parse(account.oneTimeKeys()).curve25519);
          account.markKeysAsPublished();
          state.account = account.pickle();
          state.pending = { curve: device, keys };
          state.pending.proof = await signature(identity.key, binding(uid, state.pending));
          // Persist private prekeys before advertising their public halves.
          await save(local);
        } finally { account.free(); }
      }
      const authorization = await authorize('publish', device, state.pending.proof);
      await request('/me/devices', { ...state.pending, authorization });
      if (!state.enrolled && registered.some(d => d.curve !== device)) needsHistory = true;
      state.enrolled = true;
      delete state.pending;
      await save(local);
    });
  }

  async function recipients(room, state) {
    const base = '/rooms/' + room._id;
    const directory = await request(base + '/devices');
    const members = new Map(room.members.map(m => [m._id, m]));
    const targets = new Map();
    if (directory.length !== members.size || !members.has(uid)) throw new Error('Members changed. Reload the chat.');
    for (const entry of directory) {
      const member = members.get(entry.uid);
      if (!member || !entry.devices.length) throw new Error('Waiting for all members to link a browser.');
      members.delete(entry.uid);
      const key = await trustedKey(identity, member, pin);
      for (const d of entry.devices) {
        await checkProof(key, binding(entry.uid, d), d.proof);
        if (targets.has(d.curve)) throw new Error('Duplicate device.');
        const slot = room._id + ':' + d.curve;
        targets.set(d.curve, { uid: entry.uid, key, slot, session: state.preferred[slot] });
      }
    }
    if (targets.get(state.curve)?.uid !== uid) throw new Error('This browser was unlinked.');
    targets.delete(state.curve);
    const missing = [...targets.keys()].filter(c => !targets.get(c).session);
    while (missing.length) {
      const curves = missing.splice(0, 256);
      const claims = await request(base + '/prekeys', { curves });
      for (const d of claims) {
        const peer = targets.get(d.curve);
        if (!curves.includes(d.curve) || !Number.isInteger(d.index) || !d.keys[d.index]) throw new Error('Missing prekey.');
        await checkProof(peer.key, binding(peer.uid, d), d.proof);
        peer.prekey = d.keys[d.index];
      }
    }
    return targets;
  }

  function seal(room, { text = '', image = null, voice = null, replyTo = null }) {
    return lock(async () => {
      validateContent(text, image, voice);
      const local = await load();
      const { state } = local;
      const peers = await recipients(room, state);
      const roomId = room._id;
      const messageId = hex(random(12));
      const context = [uid, roomId, messageId, replyTo, state.curve];
      const content = voice ? { text, image, voice } : { text, image };
      const raw = random(32);
      const ciphertext = to64(await pack(await importKey(raw), ['sandesh-olm-v2', ...context], content));
      const boxes = [];
      const account = Account.fromPickle(state.account);
      try {
        for (const [to, peer] of peers) {
          if (!peer.session && !peer.prekey) throw new Error('Missing device prekey.');
          const session = peer.session ? Session.fromPickle(state.sessions[peer.session])
            : account.createOutboundSession(to, peer.prekey);
          try {
            const id = session.sessionId();
            const { type, body } = JSON.parse(session.encrypt(JSON.stringify([...context, to, to64(raw)])));
            boxes.push({ to, session: id, type, body });
            state.sessions[id] = session.pickle();
            state.preferred[peer.slot] = id;
          } finally { session.free(); }
        }
      } finally { raw.fill(0); account.free(); }
      const proof = await signature(identity.key, signed(context, boxes, ciphertext));
      // Commit the advanced chains before any packet can go on the wire.
      await save(local, messageId, proof, content, roomId);
      return { roomId, messageId, replyTo, ciphertext, ratchet: { v: 2, device: state.curve, boxes, proof } };
    });
  }

  function open(row) {
    return lock(async () => {
      const { device: sender, boxes, proof, v } = row.ratchet;
      if (v !== 2) throw new Error('Unsupported format.');
      const context = [row.sender._id, row.room, row._id, row.replyTo?._id ?? null, sender];
      const key = await trustedKey(identity, row.sender, pin);
      await checkProof(key, signed(context, boxes, row.ciphertext), proof);
      const cached = await store.get(history(row._id));
      if (cached) {
        const { historyKey } = await store.get(scope);
        return unpack(historyKey, [history(row._id), proof], cached);
      }
      const local = await load();
      const { state } = local;
      const box = boxes.find(b => b.to === state.curve);
      if (!box) return { inaccessible: true, text: 'Sync history from a linked device in Settings → Account', image: null };
      let account, inbound, session, plaintext;
      try {
        if (Object.hasOwn(state.sessions, box.session)) {
          session = Session.fromPickle(state.sessions[box.session]);
          plaintext = session.decrypt(box.type, box.body);
        } else {
          if (box.type !== 0) throw new Error('Missing session.');
          account = Account.fromPickle(state.account);
          inbound = account.createInboundSession(box.body);
          if (inbound.senderIdentityKey !== sender) throw new Error('Sender device mismatch.');
          session = inbound.takeSession();
          plaintext = inbound.plaintext;
          state.account = account.pickle();
        }
        if (session.sessionId() !== box.session) throw new Error('Session mismatch.');
        const parts = JSON.parse(plaintext);
        const raw = from64(parts.pop());
        if (raw.length !== 32 || JSON.stringify(parts) !== JSON.stringify([...context, state.curve])) {
          throw new Error('Message context mismatch.');
        }
        const dataKey = await importKey(raw);
        raw.fill(0);
        const content = await unpack(dataKey, ['sandesh-olm-v2', ...context], from64(row.ciphertext));
        validateContent(content.text, content.image, content.voice);
        state.sessions[box.session] = session.pickle();
        state.preferred[row.room + ':' + sender] = box.session;
        await save(local, row._id, proof, content, row.room);
        return { text: content.text, image: content.image, ...(content.voice ? { voice: content.voice } : {}) };
      } finally { session?.free(); inbound?.free(); account?.free(); }
    });
  }

  // Walk the account's visible history. Messages already addressed to the
  // receiver must go through its own ratchet when opened.
  async function* historyPages(target, running) {
    for (const room of await request('/rooms')) {
      let cursor = '';
      while (running()) {
        const page = await request('/rooms/' + room._id + '/messages' + cursor);
        let items = [], skipped = 0;
        for (const row of page) {
          if (!running()) return;
          const r = row.ratchet;
          if (row.deleted || r?.v !== 2 || r.device === target || r.boxes.some(b => b.to === target)) continue;
          let content;
          try { content = await open(row); } catch { skipped++; continue; }
          if (content.inaccessible) { skipped++; continue; }
          const item = { id: row._id, room: room._id, proof: r.proof, content };
          if (content.image || content.voice) yield { items: [item], skipped: 0 };
          else items.push(item);
        }
        if (items.length || skipped) yield { items, skipped };
        if (page.length < 40) break;
        cursor = '?before=' + encodeURIComponent(page[0].createdAt) + '&beforeId=' + page[0]._id;
      }
      if (!running()) return;
    }
  }

  function importHistory(items) {
    return lock(async () => {
      if (!Array.isArray(items) || items.length > 40) throw new Error('Invalid history batch.');
      const { historyKey } = await store.get(scope);
      const entries = [];
      const seen = new Set();
      for (const { id, room, proof, content } of items) {
        if (typeof id !== 'string' || typeof room !== 'string' || !/^[a-f0-9]{24}$/.test(id) ||
            !/^[a-f0-9]{24}$/.test(room) || typeof proof !== 'string' || proof.length > 1024 ||
            !proof || seen.has(id)) throw new Error('Invalid history item.');
        seen.add(id);
        const { text, image, voice } = content;
        validateContent(text, image, voice);
        if (await store.get(history(id))) continue;
        // As with a normal receive, open() still requires the matching
        // signed envelope. Never import another device's session state.
        entries.push([history(id), await pack(historyKey, [history(id), proof], { text, image, ...(voice ? { voice } : {}) })]);
        entries.push([snippet(id), await pack(historyKey, [snippet(id), room], preview(content).slice(0, 120))]);
      }
      if (entries.length) await store.setMany(entries);
      return entries.length / 2;
    });
  }

  // Photos can be several MB. Only decrypt the active room's background,
  // independently of the small inbox preference record.
  function wallpaper(room, value) {
    return lock(async () => {
      const id = scope + ':wall:' + room;
      if (value === null) {
        await store.del(id);
        return null;
      }
      const { historyKey } = await store.get(scope);
      if (value === undefined) {
        const blob = await store.get(id);
        return blob ? unpack(historyKey, id, blob) : null;
      }
      await store.setMany([[id, await pack(historyKey, id, value)]]);
      return value;
    });
  }

  // Only IDs and flags are needed to organize the inbox. Keep even this
  // metadata encrypted on this browser. Read-modify-write under the tab lock.
  function organizer(change) {
    return lock(async () => {
      const { historyKey } = await store.get(scope);
      const id = scope + ':organizer';
      const saved = await store.get(id);
      const data = saved ? await unpack(historyKey, id, saved) : {};
      if (change) {
        change(data);
        await store.setMany([[id, await pack(historyKey, id, data)]]);
      }
      return data;
    });
  }

  // Index the small preview separately so opening the inbox never loads all
  // the latest photos, voice notes or ratchets. The server supplies only IDs.
  async function previews(rooms) {
    const { historyKey } = await store.get(scope);
    return Promise.all(rooms.map(async r => {
      const id = r.last?.messageId;
      if (!id || r.last.text !== 'Encrypted message') return r;
      try {
        const blob = await store.get(snippet(id));
        if (!blob) return r;
        const text = await unpack(historyKey, [snippet(id), r._id], blob);
        return { ...r, last: { ...r.last, text } };
      } catch { return r; }
    }));
  }

  function forget(id) {
    return lock(() => Promise.all([store.del(history(id)), store.del(snippet(id))]));
  }

  return { start, seal, open, unlink, organizer, previews, forget, wallpaper, historyPages, importHistory, authorize,
    get needsHistory() { return needsHistory; }, get device() { return device; } };
}
