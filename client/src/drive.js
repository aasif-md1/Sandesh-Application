import { makeIdentity, newRecoveryCode, recoveryKey, unlockIdentity } from './crypto.js';
import { encryptItems, decryptItems } from './backup.js';

export const scope = 'https://www.googleapis.com/auth/drive.appdata';
const base = 'https://www.googleapis.com';
const encoder = new TextEncoder();
const hash = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))),
  b => b.toString(16).padStart(2, '0')).join('');
const gmail = value => {
  const match = typeof value === 'string' && /^([^@+]+)(?:\+[^@]*)?@gmail\.com$/i.exec(value.trim());
  return match ? match[1].replace(/\./g, '').toLowerCase() : null;
};
const bytes = 4 * 1024 * 1024;
const check = active => { if (!active()) throw new Error('Cancelled'); };

// Only opaque file names, encrypted batches and Drive credentials go to Google.
// File IDs and progress stay in the encrypted browser store.
export function driveFiles(access, signal, send = fetch) {
  async function call(path, init = {}) {
    const reply = await send(base + path, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
      cache: 'no-store', credentials: 'omit', redirect: 'error',
      headers: { ...init.headers, Authorization: 'Bearer ' + access } });
    if (!reply.ok) {
      const why = (await reply.json().catch(() => null))?.error?.errors?.[0]?.reason;
      if (why === 'accessNotConfigured') throw new Error('disabled');
      throw new Error(why === 'storageQuotaExceeded' ? 'full' : reply.status === 401 ? 'reconnect'
        : reply.status === 403 ? 'denied' : 'network');
    }
    return reply;
  }
  return {
    async verify(email) {
      const about = await (await call('/drive/v3/about?fields=user(emailAddress)')).json();
      if (!gmail(email) || gmail(about.user?.emailAddress) !== gmail(email)) throw new Error('account');
    },
    async list(prefix) {
      const files = [];
      let next;
      do {
        const query = new URLSearchParams({ spaces: 'appDataFolder', pageSize: '100',
          fields: 'nextPageToken,files(id,name,size,version)', q: "trashed = false and name contains '" + prefix + "'" });
        if (next) query.set('pageToken', next);
        const page = await (await call('/drive/v3/files?' + query)).json();
        files.push(...page.files.filter(f => f.name.startsWith(prefix) && f.name.endsWith('.sandesh')));
        next = page.nextPageToken;
      } while (next);
      return files;
    },
    async upload(name, data) {
      if (data.byteLength > bytes) throw new Error('size');
      const boundary = 'sandesh_' + crypto.randomUUID();
      const meta = { name, parents: ['appDataFolder'], mimeType: 'application/octet-stream' };
      const body = new Blob(['--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
        JSON.stringify(meta), '\r\n--' + boundary + '\r\nContent-Type: application/octet-stream\r\n\r\n',
        data, '\r\n--' + boundary + '--\r\n']);
      const reply = await call('/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,version', {
        method: 'POST', body, headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }
      });
      const file = await reply.json();
      if (!file.id || file.name !== name || Number(file.size) !== data.byteLength) throw new Error('incomplete');
      return file;
    },
    // A fresh throwaway identity isolates the check from every actual backup.
    // Never accept a caller-supplied file ID for cleanup.
    async checkBackup(progress = () => {}) {
      const uid = crypto.randomUUID();
      const wrapping = await recoveryKey(newRecoveryCode());
      const bundle = await makeIdentity(uid, wrapping);
      const writer = await unlockIdentity(uid, bundle, wrapping);
      const item = { id: crypto.randomUUID(), text: 'Sandesh test ' + crypto.randomUUID() };
      const data = await encryptItems(writer, [item]);
      const name = 'probe-' + crypto.randomUUID() + '.tmp';
      progress('Uploading encrypted sample…');
      const file = await this.upload(name, data);
      try {
        progress('Restoring and checking the signature…');
        const reader = await unlockIdentity(uid, bundle, wrapping);
        const items = await decryptItems(reader, await this.download(file));
        if (items.size !== 1 || items.get(item.id)?.text !== item.text) throw new Error('incomplete');
      } finally {
        progress('Removing test file…');
        try { await call('/drive/v3/files/' + encodeURIComponent(file.id), { method: 'DELETE' }); }
        catch { throw new Error('cleanup'); }
      }
    },
    async download(file) {
      if (!file.size || Number(file.size) > bytes) throw new Error('size');
      const blob = await (await call('/drive/v3/files/' + encodeURIComponent(file.id) + '?alt=media')).blob();
      if (blob.size !== Number(file.size)) throw new Error('incomplete');
      return blob;
    }
  };
}

const batchKey = file => file.id + ':' + file.version;
const itemKey = item => item.id + ':' + item.proof;
const prefixFor = async identity => 'sd1-' + (await hash(identity.publicKey)).slice(0, 32) + '-';

export async function uploadDrive(identity, transport, drive, previous = {}, active = () => true) {
  const prefix = await prefixFor(identity);
  const files = await drive.list(prefix);
  const index = {};
  const existing = new Set();
  for (const file of files) {
    check(active);
    const key = batchKey(file);
    const entries = previous[key] || [...(await decryptItems(identity, await drive.download(file))).values()].map(itemKey);
    index[key] = entries;
    for (const id of entries) existing.add(id);
  }
  let count = 0, skipped = 0, size = 0, batch = [];
  async function flush() {
    if (!batch.length) return;
    const data = await encryptItems(identity, batch);
    check(active);
    const file = await drive.upload(prefix + crypto.randomUUID() + '.sandesh', data);
    index[batchKey(file)] = batch.map(itemKey);
    count += batch.length;
    batch = [];
    size = 0;
  }
  for await (const page of transport.historyPages(null, active, (id, proof) => existing.has(id + ':' + proof))) {
    skipped += page.skipped;
    for (const item of page.items) {
      const key = itemKey(item);
      if (existing.has(key)) continue;
      const length = encoder.encode(JSON.stringify(item)).length + 1;
      if (batch.length >= 200 || size + length > bytes - 65536) await flush();
      existing.add(key);
      batch.push(item);
      size += length;
    }
  }
  check(active);
  await flush();
  return { count, skipped, index, total: existing.size };
}

export async function restoreDrive(identity, transport, drive, active = () => true) {
  const files = await drive.list(await prefixFor(identity));
  if (!files.length) throw new Error('empty');
  const eligible = new Map();
  for await (const page of transport.historyRows(active)) {
    for (const row of page) {
      if (row.deleted || row.ratchet?.v !== 2 || row.ratchet.boxes?.some(b => b.to === transport.device)) continue;
      eligible.set(row._id, { proof: row.ratchet.proof, room: row.room, from: row.sender?._id, reply: row.replyTo?._id });
    }
  }
  let count = 0, skipped = 0, failed = 0;
  for (const file of files) {
    check(active);
    const blob = await drive.download(file);
    let items;
    try { items = await decryptItems(identity, blob); } catch { failed++; continue; }
    const matching = [...items.values()].filter(item => {
      const row = eligible.get(item.id);
      return row && row.proof === item.proof && row.room === item.room && row.from === item.from && row.reply === item.reply;
    });
    let added = 0;
    for (let i = 0; i < matching.length; i += 40) {
      check(active);
      added += await transport.importHistory(matching.slice(i, i + 40));
    }
    count += added;
    skipped += items.size - added;
  }
  check(active);
  return { count, skipped, failed };
}
