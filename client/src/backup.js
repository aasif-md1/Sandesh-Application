import { createMessage, encrypt, readMessage, decrypt } from 'openpgp';

const max = 32 * 1024 * 1024;
const config = { v6Keys: true, aeadProtect: true, maxDecompressedMessageSize: max };
const format = 'sandesh-history-backup-v1';

// A user-requested offline file, signed and encrypted to this account.
// No passwords, local keys, delivery tokens or live ratchet state are exported.
export async function createBackup(identity, transport, active = () => true) {
  const items = [];
  let size = 0, skipped = 0;
  for await (const page of transport.historyPages(null, active)) {
    skipped += page.skipped;
    for (const item of page.items) {
      size += new TextEncoder().encode(JSON.stringify(item)).length + 1;
      if (size > max - 65536) throw new Error('History exceeds the 32 MB backup limit. Use linked browser sync.');
      items.push(item);
    }
  }
  if (!active()) throw new Error('Cancelled');
  if (!items.length) throw new Error('No readable messages to back up on this browser.');
  const data = await encryptItems(identity, items);
  return { data, count: items.length, skipped };
}

export async function encryptItems(identity, items) {
  const binary = new TextEncoder().encode(JSON.stringify({ format, uid: identity.uid, items }));
  const data = await encrypt({
    message: await createMessage({ binary }), format: 'binary', config,
    encryptionKeys: identity.key.toPublic(), signingKeys: identity.key
  });
  if (data.length > max) throw new Error('Backup is too large. Use linked browser sync.');
  return data;
}

export async function decryptItems(identity, file) {
  if (!file.size || file.size > max) throw new Error('Invalid backup size');
  const message = await readMessage({ binaryMessage: new Uint8Array(await file.arrayBuffer()), config });
  const result = await decrypt({
    message, format: 'binary', config, decryptionKeys: identity.key,
    verificationKeys: identity.key.toPublic(), expectSigned: true
  });
  if (result.signatures.length !== 1 || !await result.signatures[0].verified || result.data.length > max) {
    throw new Error('Invalid backup');
  }
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(result.data));
  if (data.format !== format || data.uid !== identity.uid || !Array.isArray(data.items)) throw new Error('Wrong account');
  const items = new Map(data.items.map(item => [item.id, item]));
  if (items.size !== data.items.length) throw new Error('Duplicate item');
  return items;
}

export async function restoreBackup(identity, transport, file, active = () => true) {
  const items = await decryptItems(identity, file);
  let count = 0;
  // A backup must never resurrect a tombstone or overwrite a newer local copy.
  for await (const page of transport.historyRows(active)) {
    const batch = [];
    for (const row of page) {
      const item = items.get(row._id);
      if (!item || row.deleted || row.ratchet?.v !== 2 || item.proof !== row.ratchet.proof ||
          item.room !== row.room || item.from !== row.sender?._id || item.reply !== row.replyTo?._id) continue;
      if (row.ratchet.boxes?.some(b => b.to === transport.device)) continue;
      batch.push(item);
    }
    if (batch.length && active()) count += await transport.importHistory(batch);
  }
  return { count, skipped: items.size - count };
}
