import { bytes, from64, hex, random, signature, to64 } from './crypto.js';
import { checkProof, pack, unpack } from './ratchet.js';

const ecdh = { name: 'ECDH', namedCurve: 'P-256' };
const offerData = (uid, p) => ['sandesh-history-request-v1', uid, p.id, p.curve, p.pub];
const transcript = (uid, offer, response) => ['sandesh-history-transfer-v1', ...offerData(uid, offer), response.curve, response.pub];
const digest = value => crypto.subtle.digest('SHA-256', bytes(value));
const codeFor = async data => String(new DataView(await digest(data)).getUint32(0) % 100000000).padStart(8, '0');

async function ephemeral() {
  const pair = await crypto.subtle.generateKey(ecdh, false, ['deriveBits']);
  return { privateKey: pair.privateKey, pub: to64(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))) };
}

async function transferKey(privateKey, peer, context) {
  const publicKey = await crypto.subtle.importKey('raw', from64(peer), ecdh, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256));
  try {
    const key = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
    return await crypto.subtle.deriveKey({
      name: 'HKDF', hash: 'SHA-256', salt: await digest(context), info: bytes(['sandesh-history-chunks-v1'])
    }, key, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  } finally { shared.fill(0); }
}

// This controller owns one live transfer. No ephemeral secret, approval
// code, or encrypted transfer stream is persisted by either endpoint.
export function historySync(identity, transport, socket, display, refresh) {
  const { uid, key } = identity;
  let current, disposed = false, asked = false, checking;
  const deleted = new Set();
  const live = job => !disposed && job && current === job;
  function show(job, state, extra = {}) {
    if (!live(job)) return;
    job.state = state;
    display({ state, count: job.count, skipped: job.skipped, receiving: job.receiving, ...extra });
  }
  function end(job, state) {
    if (!live(job)) return;
    job.secret = job.key = null;
    if (state) show(job, state);
    else display(null);
    current = null;
    deleted.clear();
    if (job.receiving && job.count && !disposed) refresh();
  }
  function stop(job, state) {
    if (!live(job)) return;
    if (socket.connected && (job.receiving || job.state === 'sending')) socket.emit('sync:cancel', { id: job.id });
    end(job, state);
  }
  async function send(job, event, data) {
    if (!live(job) || !socket.connected) throw new Error('Transfer stopped.');
    const ack = await socket.timeout(60000).emitWithAck(event, data);
    if (!ack?.ok) throw new Error('Transfer failed.');
  }
  async function announce(job, event, packet, context) {
    const proof = await signature(key, context);
    const signed = { ...packet, proof };
    const authorization = await transport.authorize(event, packet.curve, JSON.stringify(signed));
    await send(job, event, { ...signed, authorization });
  }
  async function request() {
    if (disposed || current) return;
    const job = current = { id: hex(random(16)), receiving: true, count: 0, skipped: 0 };
    show(job, 'connecting');
    try {
      const { privateKey, pub } = await ephemeral();
      job.secret = privateKey;
      job.offer = { id: job.id, curve: transport.device, pub };
      const context = offerData(uid, job.offer);
      job.code = await codeFor(context);
      show(job, 'waiting', { code: job.code });
      await announce(job, 'sync:request', job.offer, context);
      if (!live(job) && socket.connected) socket.emit('sync:cancel', { id: job.id });
    } catch { stop(job, 'failed'); }
  }
  async function offer(packet) {
    if (disposed || current || packet.curve === transport.device) return;
    checking = packet;
    try {
      const context = offerData(uid, packet);
      await checkProof(key.toPublic(), context, packet.proof);
      const code = await codeFor(context);
      if (disposed || current || !socket.connected || checking !== packet) return;
      const job = current = { id: packet.id, offer: packet, code, count: 0, skipped: 0, attempts: 0 };
      show(job, 'approve');
    } catch { /* Ignore unauthenticated prompts. */ }
  }
  async function approve(code) {
    const job = current;
    if (job?.state !== 'approve') return;
    if (code !== job.code) {
      if (++job.attempts >= 3) return end(job, 'failed');
      return show(job, 'approve', { mismatch: true });
    }
    show(job, 'sending');
    try {
      const { id, offer } = job;
      const { privateKey, pub } = await ephemeral();
      const response = { id, curve: transport.device, pub };
      const context = transcript(uid, offer, response);
      const transfer = await transferKey(privateKey, offer.pub, context);
      await announce(job, 'sync:accept', response, context);
      let seq = 0;
      async function chunk(items, last) {
        const blob = to64(await pack(transfer, [context, seq, last], { items, skipped: job.skipped }));
        await send(job, 'sync:chunk', { id, seq, last, blob });
        seq++;
        job.count += items.length;
        if (!last) show(job, 'sending');
      }
      for await (const batch of transport.historyPages(offer.curve, () => live(job))) {
        job.skipped += batch.skipped;
        await chunk(batch.items, false);
      }
      if (live(job)) await chunk([], true);
    } catch { stop(job, 'failed'); }
  }
  async function accepted(response, ack) {
    const job = current;
    if (job?.state !== 'waiting' || response.id !== job.id || response.curve === transport.device) return ack({ ok: false });
    try {
      job.context = transcript(uid, job.offer, response);
      await checkProof(key.toPublic(), job.context, response.proof);
      job.key = await transferKey(job.secret, response.pub, job.context);
      job.secret = null;
      job.seq = 0;
      show(job, 'receiving');
      ack({ ok: !!live(job) });
    } catch { ack({ ok: false }); stop(job, 'failed'); }
  }
  async function receive({ id, seq, last, blob }, ack) {
    const job = current;
    if (job?.state !== 'receiving' || job.id !== id || seq !== job.seq || job.busy || job.complete) return ack({ ok: false });
    job.busy = true;
    try {
      const data = await unpack(job.key, [job.context, seq, last], from64(blob));
      if (!live(job) || !Number.isSafeInteger(data.skipped) || data.skipped < job.skipped) throw new Error('Invalid batch.');
      job.count += await transport.importHistory(data.items.filter(item => !deleted.has(item.id)));
      job.skipped = data.skipped;
      job.seq++;
      job.complete = last === true;
      job.busy = false;
      show(job, 'receiving');
      ack({ ok: !!live(job) });
    } catch { ack({ ok: false }); stop(job, 'failed'); }
  }
  function ready() {
    if (!asked && transport.needsHistory) {
      asked = true;
      request();
    } else socket.emit('sync:ready', {});
  }
  const events = {
    connect: ready,
    disconnect: () => { checking = null; end(current, 'failed'); },
    'message:deleted': ({ messageId }) => { if (current) deleted.add(messageId); },
    'sync:offer': offer, 'sync:accepted': accepted, 'sync:receive': receive,
    'sync:closed': ({ id, success }) => {
      if (checking?.id === id) checking = null;
      if (!current || current.id !== id) return;
      if (current.state === 'approve') return end(current);
      end(current, success && (current.complete || current.state === 'sending') ? 'done' : 'failed');
    }
  };
  Object.entries(events).forEach(([event, listener]) => socket.on(event, listener));
  if (socket.connected) ready();
  return {
    request, approve,
    dismiss() { if (current) stop(current); else display(null); },
    dispose() {
      Object.entries(events).forEach(([event, listener]) => socket.off(event, listener));
      disposed = true;
      current = null;
    }
  };
}
