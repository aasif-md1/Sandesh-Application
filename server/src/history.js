import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createMessage, encrypt, readKey } from 'openpgp';
import { fileURLToPath } from 'node:url';
import { User, Message } from './models.js';

const keyFile = fileURLToPath(new URL('../data/history.dpapi', import.meta.url));
let cached;

function windowsProtect(input, mode) {
  if (process.platform !== 'win32') throw new Error('Configure HISTORY_KEY before migration');
  const script = `$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$data=[Convert]::FromBase64String([Console]::In.ReadToEnd())
$result=[System.Security.Cryptography.ProtectedData]::${mode}($data,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Write([Convert]::ToBase64String($result))`;
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { input: input.toString('base64'), windowsHide: true, timeout: 15000 });
  if (run.status !== 0 || !run.stdout?.length) throw new Error('Windows history key unavailable');
  return Buffer.from(run.stdout.toString(), 'base64');
}

export function historyKey(create = false) {
  if (cached) return cached;
  if (process.env.HISTORY_KEY) {
    cached = Buffer.from(process.env.HISTORY_KEY, 'base64');
  } else {
    if (create && !existsSync(keyFile)) {
      const key = randomBytes(32);
      const wrapped = windowsProtect(key, 'Protect');
      if (!windowsProtect(wrapped, 'Unprotect').equals(key)) throw new Error('History key round trip failed');
      writeFileSync(keyFile, wrapped, { flag: 'wx', mode: 0o600, flush: true });
    }
    cached = windowsProtect(readFileSync(keyFile), 'Unprotect');
  }
  if (cached.length !== 32) { cached = null; throw new Error('Invalid history key'); }
  return cached;
}

export function protect(data, aad, key = historyKey()) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  return Buffer.concat([iv, cipher.update(data), cipher.final(), cipher.getAuthTag()]).toString('base64');
}

export function recover(blob, aad, key = historyKey()) {
  const bytes = Buffer.from(blob, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(aad));
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]);
}

export const context = row => JSON.stringify(['sandesh-history-v1', String(row.room), String(row._id),
  String(row.sender?._id || row.sender), String(row.replyTo?._id || row.replyTo || '')]);

export function archiveMessage(row, members) {
  const aad = context(row);
  const key = randomBytes(32);
  const data = Buffer.from(JSON.stringify({ text: row.text ?? '', image: row.image ?? null }));
  const audience = [...new Set(members.map(String))].sort();
  const archive = {
    audience, payload: protect(data, aad, key),
    escrow: protect(key, aad + JSON.stringify(audience))
  };
  if (!readArchive(row, archive).equals(data)) throw new Error('Verification failed');
  return archive;
}

const dataKey = (row, archive) => recover(archive.escrow, context(row) + JSON.stringify(archive.audience));
export function readArchive(row, archive) {
  return recover(archive.payload, context(row), dataKey(row, archive));
}

// Bind historical access to the original roster. Until everyone enrolls, the
// server can unwrap the archive. Never return escrow or a clear key to clients.
export async function deliverArchive(row, uid) {
  const archive = row.archive;
  if (!archive) return row;
  delete row.archive;
  if (row.deleted || !archive.audience.includes(uid)) return { ...row, historyUnavailable: true };
  let wrapped = archive.wrapped;
  if (!wrapped) {
    const users = await Promise.all(archive.audience.map(id => User.findById(id).select('publicKey')));
    if (!users.some(u => u?.id === uid && u.publicKey)) return { ...row, historyUnavailable: true };
    const keys = await Promise.all(users.filter(u => u?.publicKey).map(u =>
      readKey({ binaryKey: new Uint8Array(Buffer.from(u.publicKey, 'base64')) })));
    wrapped = Buffer.from(await encrypt({
      message: await createMessage({ binary: new Uint8Array(dataKey(row, archive)) }),
      encryptionKeys: keys, format: 'binary', config: { aeadProtect: true }
    })).toString('base64');
    if (keys.length === archive.audience.length) {
      await Message.findOneAndUpdate({ _id: row._id, deleted: { $ne: true }, 'archive.escrow': archive.escrow },
        { $set: { archive: { audience: archive.audience, payload: archive.payload, wrapped } } });
    }
  }
  return { ...row, archive: { payload: archive.payload, wrapped } };
}
