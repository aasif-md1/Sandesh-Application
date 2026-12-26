import { preview } from './inbox.js';
import init, { Account, Session } from '@dtelecom/vodozemac-wasm';
import { get, getMany, setMany, del } from 'idb-keyval';
import { isReaction, mergeReaction } from './reactions.js';
import { createMessage, readSignature, verify } from 'openpgp';
import { bytes, from64, hex, random, signature, to64, trustedKey, validateContent } from './crypto.js';

const browserStore = {
  get, getMany, setMany, del,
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

export async function checkProof(key, data, proof, responseDate) {
  // A sleeping phone may lag the API clock. Only use the same-origin HTTPS
  // response time within five minutes, never a timestamp from a message.
  const now = Date.now();
  const server = typeof responseDate === 'string' ? Date.parse(responseDate) : NaN;
  const date = new Date(server > now && server - now <= 300000 ? server : now);
  const result = await verify({
    message: await createMessage({ binary: bytes(data) }),
    signature: await readSignature({ binarySignature: from64(proof) }),
    verificationKeys: key, expectSigned: true, date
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
  let device, deliveryToken, needsHistory = false;

  // The ratchet and readable local history have independent, device-only keys.
  // Every tab reads the latest committed state inside the same exclusive lock.
  async function load() {
    const record = await store.get(scope);
    if (!record) return null;
    return { record, state: await unpack(record.key, scope, record.blob) };
  }

  const contextOf = (room, from, reply) => JSON.stringify([room, from, reply ?? null]);

  async function save({ record, state }, id, proof, content, roomId, from, reply) {
    const blob = await pack(record.key, scope, state);
    const entries = [[scope, { ...record, blob }]];
    if (id) {
      entries.push([history(id), await pack(record.historyKey, [history(id), proof], {
        ...content, binding: contextOf(roomId, from, reply)
      })]);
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

  async function registerDelivery() {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(deliveryToken));
    const hash = hex(new Uint8Array(digest));
    const authorization = await authorize('delivery', device, hash);
    await request('/me/delivery/register', { curve: device, hash, authorization });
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
      if (!state.deliveryToken) {
        state.deliveryToken = hex(random(32));
        await save(local);
      }
      deliveryToken = state.deliveryToken;
      if (!state.pending && current?.left > 8) {
        if (!current.receipts) await registerDelivery();
        return;
      }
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
      if (!current?.receipts) await registerDelivery();
    });
  }

  async function recipients(room, state, isolated) {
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
        targets.set(d.curve, { uid: entry.uid, key, slot, session: isolated ? undefined : state.preferred[slot] });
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

  function seal(room, { text = '', image = null, voice = null, replyTo = null }, { editId, scheduled = false, reaction = false } = {}) {
    return lock(async () => {
      validateContent(text, image, voice);
      const local = await load();
      const { state } = local;
      const peers = await recipients(room, state, scheduled);
      const roomId = room._id;
      const messageId = editId || hex(random(12));
      const context = [uid, roomId, messageId, replyTo, state.curve];
      const content = voice ? { text, image, voice } : { text, image };
      if (reaction) {
        if (!replyTo || editId || scheduled || image || voice || !isReaction(text)) throw new Error('Invalid reaction.');
        content.reaction=true;
      }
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
            if (!scheduled) state.preferred[peer.slot] = id;
          } finally { session.free(); }
        }
      } finally { raw.fill(0); account.free(); }
      const proof = await signature(identity.key, signed(context, boxes, ciphertext));
      // Commit the advanced chains before any packet can go on the wire.
      if (editId) {
        // Stage an encrypted edit separately. A rejected edit must never
        // overwrite the local original, even across a restart.
        await save(local);
        await store.setMany([[history(editId)+':edit', await pack(local.record.historyKey, [history(editId), proof],
          { ...content, binding: contextOf(roomId,uid,replyTo) })]]);
      } else await save(local, messageId, proof, content, roomId, uid, replyTo);
      return { roomId, messageId, replyTo, ciphertext, ...(reaction && {reaction:true}), ratchet: { v: 2, device: state.curve, boxes, proof } };
    });
  }

  function open(row, responseDate) {
    return lock(async () => {
      const { device: sender, boxes, proof, v } = row.ratchet;
      if (v !== 2) throw new Error('Unsupported format.');
      const context = [row.sender._id, row.room, row._id, row.replyTo?._id ?? null, sender];
      const key = await trustedKey(identity, row.sender, pin);
      if (!row.delivered) await checkProof(key, signed(context, boxes, row.ciphertext), proof, responseDate);
      const cached = await store.get(history(row._id));
      const { historyKey } = await store.get(scope);
      const read = blob => unpack(historyKey, [history(row._id), proof], blob);
      let verified;
      if (cached) {
        try { verified = await read(cached); }
        catch (err) {
          if (!row.editedAt || row.delivered) throw err;
          // A new signed revision has a different authenticated proof.
        }
      }
      if (verified) {
        const { binding, ...content } = verified;
        // After delivery the authenticated local copy is authoritative. Never
        // display a cached message under a different room, sender or reply.
        if ((row.delivered || binding) && binding !== contextOf(row.room, row.sender._id, row.replyTo?._id)) {
          throw new Error('Local message context changed.');
        }
        if (!binding) {
          // Upgrade a previous browser version's copy only after verifying
          // the original signed envelope and decrypting its local record.
          const bound = { ...content, binding: contextOf(row.room, row.sender._id, row.replyTo?._id) };
          await store.setMany([[history(row._id), await pack(historyKey, [history(row._id), proof], bound)]]);
        }
        return content;
      }
      const local = await load();
      const { state } = local;
      const edited = row.editedAt && !row.delivered;
      if (edited && sender === state.curve && row.sender._id === uid) {
        const staged = await store.get(history(row._id)+':edit');
        const {binding, ...content} = await read(staged);
        if (binding !== contextOf(row.room, uid, row.replyTo?._id)) throw new Error('Edit context changed.');
        await save(local,row._id,proof,content,row.room,uid,row.replyTo?._id);
        await store.del(history(row._id)+':edit');
        return content;
      }
      const box = boxes?.find(b => b.to === state.curve);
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
        if (edited) {
          const id = scope + ':organizer';
          const blob = await store.get(id);
          const flags = blob && await unpack(historyKey,id,blob);
          if (flags?.[row.room]?.removed?.includes(row._id)) {
            const removed = { text:'', image:null, removedHere:true };
            await save(local,row._id,proof,removed,row.room,row.sender._id,row.replyTo?._id);
            return removed;
          }
        }
        await save(local, row._id, proof, content, row.room, row.sender._id, row.replyTo?._id);
        return { text: content.text, image: content.image, ...(content.voice ? { voice: content.voice } : {}) };
      } finally { session?.free(); inbound?.free(); account?.free(); }
    });
  }

  // Receipts are independent of read indicators. No ACK for a failed
  // decrypt, missing keys, a failed IndexedDB commit, or an absent copy.
  async function receive(onSaved = () => {}, running = () => true) {
    const credentials = { curve: device, token: deliveryToken };
    let after, skipped = 0;
    do {
      const page = await request('/me/delivery', { ...credentials, pull: true, after });
      const saved = [], revisions = {};
      for (const row of page.rows) {
        if (!running()) return skipped;
        try {
          const content = await open(row);
          if (content.inaccessible) { skipped++; continue; }
          // Re-open the committed record before relinquishing the server copy.
          const { historyKey } = await store.get(scope);
          const blob = await store.get(history(row._id));
          const disk = await unpack(historyKey, [history(row._id), row.ratchet.proof], blob);
          if (disk.binding !== contextOf(row.room, row.sender._id, row.replyTo?._id)) { skipped++; continue; }
          if (row.reaction || disk.reaction) {
            if (row.reaction && disk.reaction===true && row.replyTo && !row.replyTo.deleted && isReaction(disk.text)) {
              await recordReaction(row.room,row.replyTo._id,row.sender._id,disk.text,row.createdAt,row._id);
              onSaved(row,{reaction:true});
            }
            saved.push(row._id);
            continue;
          }
          saved.push(row._id);
          if (row.editedAt) revisions[row._id] = row.ratchet.proof;
          if (!disk.removedHere) onSaved(row, content);
        } catch { skipped++; }
      }
      if (saved.length && running()) await request('/me/delivery', { ...credentials, saved, revisions });
      after = page.next;
    } while (after && running());
    return skipped;
  }

  // Walk the account's visible history. Messages already addressed to the
  // receiver must go through its own ratchet when opened.
  async function* historyRows(running) {
    for (const room of await request('/rooms')) {
      let cursor = '';
      while (running()) {
        const page = await request('/rooms/' + room._id + '/messages' + cursor);
        if (!page.length) break;
        yield page;
        cursor = '?before=' + encodeURIComponent(page[0].createdAt) + '&beforeId=' + page[0]._id;
      }
      if (!running()) return;
    }
  }

  async function* historyPages(target, running, alreadySaved) {
    for await (const page of historyRows(running)) {
      const items = [];
      let skipped = 0;
      for (const row of page) {
        if (!running()) return;
        const r = row.ratchet;
        if (row.deleted || r?.v !== 2 || r.device === target || r.boxes?.some(b => b.to === target)) continue;
        if (alreadySaved?.(row._id, r.proof)) continue;
        let content;
        try { content = await open(row); } catch { skipped++; continue; }
        if (content.removedHere) continue;
        if (content.inaccessible) { skipped++; continue; }
        const item = { id: row._id, room: row.room, from: row.sender._id, reply: row.replyTo?._id, proof: r.proof, content };
        if (content.image || content.voice) yield { items: [item], skipped: 0 };
        else items.push(item);
      }
      if (items.length || skipped) yield { items, skipped };
    }
  }

  function importHistory(items) {
    return lock(async () => {
      if (!Array.isArray(items) || items.length > 40) throw new Error('Invalid history batch.');
      const { historyKey } = await store.get(scope);
      const entries = [];
      const seen = new Set();
      for (const { id, room, from, reply, proof, content } of items) {
        if (typeof id !== 'string' || typeof room !== 'string' || !/^[a-f0-9]{24}$/.test(id) ||
            !/^[a-f0-9]{24}$/.test(room) || typeof proof !== 'string' || proof.length > 1024 ||
            !proof || seen.has(id)) throw new Error('Invalid history item.');
        seen.add(id);
        const { text, image, voice } = content;
        validateContent(text, image, voice);
        if (await store.get(history(id))) continue;
        // The approved transfer authenticates the source's previously
        // verified context. Never transfer another browser's ratchet state.
        entries.push([history(id), await pack(historyKey, [history(id), proof], {
          text, image, ...(voice ? { voice } : {}), ...(from ? { binding: contextOf(room, from, reply) } : {})
        })]);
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

  // Keep the account-bound Google grant and backup index off the server.
  function driveState(change) {
    return lock(async () => {
      const id = scope + ':drive';
      const { historyKey } = await store.get(scope);
      const sealed = await store.get(id);
      const state = sealed ? await unpack(historyKey, id, sealed) : {};
      if (change) await store.setMany([[id, await pack(historyKey, id, change(state))]]);
      return state;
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

  // Keep only the authenticated binding so a concurrent delivery can still
  // finish its acknowledgement without bringing the message back.
  function removeHere(room, input, singleProof) {
    const rows = Array.isArray(input) ? input : [{_id:input,localProof:singleProof}];
    return lock(async () => {
      const { historyKey } = await store.get(scope);
      const key = scope + ':organizer';
      const previous = await store.get(key);
      const data = previous ? await unpack(historyKey, key, previous) : {};
      const flags = data[room] ||= {};
      const ids = new Set(rows.map(m=>m._id));
      flags.removed = [...new Set([...(flags.removed || []), ...ids])];
      if (ids.has(flags.pinnedMessage)) delete flags.pinnedMessage;
      flags.stars = flags.stars?.filter(star => !ids.has(star));
      const entries = [[key, await pack(historyKey, key, data)]];
      for (const {_id:id,localProof:proof} of rows) {
        entries.push([reactionSlot(id),null]);
        entries.push([snippet(id), await pack(historyKey, [snippet(id), room], '')]);
        const saved = await store.get(history(id));
        if (!saved) continue;
        const context = [history(id), proof];
        const { binding } = await unpack(historyKey, context, saved);
        entries.push([history(id), await pack(historyKey, context, {binding, removedHere:true})]);
      }
      // A single IndexedDB transaction covers the entire selection.
      await store.setMany(entries);
      return data;
    });
  }

  function forget(id) {
    return lock(() => Promise.all([store.del(history(id)), store.del(snippet(id)), store.del(history(id)+':edit'),store.del(reactionSlot(id))]));
  }

  const reactionSlot = id => scope+':reactions:'+id;
  function recordReaction(room,id,from,text,at,eventId) {
    return lock(async()=>{
      const {historyKey}=await store.get(scope);
      const prefs=await store.get(scope+':organizer');
      if (prefs && (await unpack(historyKey,scope+':organizer',prefs))[room]?.removed?.includes(id)) return;
      const slot=reactionSlot(id);
      const blob=await store.get(slot);
      const old=blob ? await unpack(historyKey,[slot,room],blob) : {};
      const next=mergeReaction(old,from,text,at,eventId);
      if (next!==old) await store.setMany([[slot,await pack(historyKey,[slot,room],next)]]);
    });
  }
  async function reactions(room,ids) {
    const slots=ids.map(reactionSlot);
    const {historyKey}=await store.get(scope);
    const blobs=store.getMany ? await store.getMany(slots) : await Promise.all(slots.map(k=>store.get(k)));
    const map={};
    await Promise.all(blobs.map(async(blob,i)=>{
      if(blob) map[ids[i]]=await unpack(historyKey,[slots[i],room],blob);
    }));
    return map;
  }

  async function scheduledText({messageId,roomId,proof}) {
    const { historyKey } = await store.get(scope);
    const key = history(messageId);
    const content = await unpack(historyKey,[key,proof],await store.get(key));
    if (content.binding !== contextOf(roomId,uid,null)) throw new Error('Invalid schedule.');
    return content.text;
  }

  // The queue has its own short write lock. Enqueuing must never wait for
  // a directory request or prekey refill in the ratchet's network lock.
  const index = scope + ':outbox:v1';
  const outbox = {
    run: fn => store.lock(index+':drain',fn),
    async put(entry) {
      const {historyKey} = await store.get(scope);
      const key = index+':'+entry.key;
      const blob = await pack(historyKey,key,entry);
      return store.lock(index,async()=>{
        const ids = await store.get(index) || [];
        if (!ids.includes(entry.key)) ids.push(entry.key);
        await store.setMany([[key,blob],[index,ids]]);
      });
    },
    async list() {
      return store.lock(index,async()=>{
        const {historyKey} = await store.get(scope);
        const ids = await store.get(index) || [];
        return Promise.all(ids.map(async id=>{
          const key = index+':'+id;
          return unpack(historyKey,key,await store.get(key));
        }));
      });
    },
    remove(id) {
      return store.lock(index,async()=>{
        const ids = await store.get(index) || [];
        const key = index+':'+id;
        await store.setMany([[index,ids.filter(x=>x!==id)],[key,null]]);
        await store.del(key);
      });
    }
  };
  return { start, outbox, reactions, saveOwnReaction:(packet,text,at)=>recordReaction(packet.roomId,packet.replyTo,uid,text,at,packet.messageId), scheduledText, driveState, seal, open, receive, unlink, organizer, previews, forget, removeHere, wallpaper, historyRows, historyPages, importHistory, authorize,
    bindPhone: () => request('/me/delivery', { curve: device, token: deliveryToken, bindPhone: true }),
    get needsHistory() { return needsHistory; }, get device() { return device; } };
}
