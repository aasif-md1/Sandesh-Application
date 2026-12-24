import {protectResume,openResume} from './devicePins.js';
import { clearTab, lockDelay, lastActivity, readUnlock, resumeGuard, saveUnlock } from './tabSession.js';
import { get, setMany, update, del } from 'idb-keyval';
import { fingerprint, recoveryKey, unlockIdentity, to64, from64, hex, signature } from './crypto.js';

export async function pin(owner, peer, value) {
  const slot = 'sandesh:pin:' + owner + ':' + peer;
  const known = await get(slot);
  if (!known) await update(slot, old => old || value);
  if ((known || await get(slot)) !== value) {
    throw new Error('Safety number changed. Sending blocked. Verify the account with your contact.');
  }
}

const slot = uid => 'sandesh:device-password:v1:' + uid;
const encoder = new TextEncoder();
const random = n => crypto.getRandomValues(new Uint8Array(n));
const context = (uid, publicKey, iv) => ({
  name: 'AES-GCM', iv,
  additionalData: encoder.encode(JSON.stringify(['sandesh-device-password-v1', uid, publicKey]))
});

async function derive(password, salt) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) throw new Error('Invalid device password.');
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}

export async function sealCode(uid, publicKey, code, password) {
  const salt = random(16);
  const iv = random(12);
  const key = await derive(password, salt);
  const ciphertext = await crypto.subtle.encrypt(context(uid, publicKey, iv), key, encoder.encode(code));
  return { salt, iv, ciphertext };
}

export async function openCode(uid, publicKey, sealed, password) {
  const key = await derive(password, sealed.salt);
  const bytes = await crypto.subtle.decrypt(context(uid, publicKey, sealed.iv), key, sealed.ciphertext);
  return new TextDecoder().decode(bytes);
}

// Re-check the existing local password without changing login or resume state.
export async function confirmDevicePassword(identity, password) {
  const sealed = await get(slot(identity.uid));
  await openCode(identity.uid, identity.publicKey, sealed, password);
}

export async function hasDevicePassword(uid, record) {
  // Retire the old automatic unlock cache. The encrypted copy survives sign-out.
  await del('sandesh:unlock');
  const sealed = await get(slot(uid));
  if (!record.publicKey && (record.backup || sealed || await get('sandesh:pin:' + uid + ':' + uid))) {
    throw new Error('Your existing encryption identity is missing.');
  }
  return !!sealed;
}

const loginSlot = username => 'sandesh:login:v1:' + username;
const resetSlot = uid => 'sandesh:reset-key:v1:' + uid;
const browserSlot = 'sandesh:browser-id:v1';

export async function browserId() {
  const existing = await get(browserSlot);
  if (existing) return existing;
  const candidate = hex(random(32));
  await update(browserSlot, old => old || candidate);
  return get(browserSlot);
}

export async function passwordProof(username, password) {
  const item = await get(loginSlot(username));
  if (!item) throw new Error('Use a Gmail code to set up this browser.');
  const token = await openCode(item.uid, 'login:' + username, item.sealed, password);
  return { username, browser: await browserId(), token };
}

// Gmail recovery requires both this browser's non-exportable key and
// ciphertext released by the server only after a fresh reset verification.
export async function wrapRecovery(uid, code, key) {
  const iv = random(12);
  const data = await crypto.subtle.encrypt(context(uid, 'reset-v1', iv), key, encoder.encode(code));
  return to64(new Uint8Array([...iv, ...new Uint8Array(data)]));
}

export async function recoverHere(uid, wrapped, key) {
  if (!wrapped) return '';
  key ??= await get(resetSlot(uid));
  if (!key) return '';
  const blob = from64(wrapped);
  const plain = await crypto.subtle.decrypt(context(uid, 'reset-v1', blob.slice(0,12)), key, blob.slice(12));
  return new TextDecoder().decode(plain);
}

async function rememberBrowser(me, record, password, code, identity) {
  const uid = me._id;
  const browser = await browserId();
  const key = await get(resetSlot(uid)) || await crypto.subtle.generateKey({name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
  const wrappedRecovery = await wrapRecovery(uid, code, key);
  const token = hex(random(32));
  const loginHash = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token))));
  const sealed = await sealCode(uid, 'login:' + me.username, token, password);
  const vault = await sealCode(uid, record.publicKey, code, password);
  const authorization = await signature(identity.key, ['sandesh-manage-v2', uid, record.tag,
    'browser-login', browser, [loginHash, wrappedRecovery]]);
  const { api } = await import('./api.js');
  await api.post('/me/browser', { browser, loginHash, wrappedRecovery, authorization });
  await setMany([[slot(uid), vault], [loginSlot(me.username), { uid, sealed, refreshedFor: record.tag }], [resetSlot(uid), key]]);
}

async function resumeCipher(uid, record, iv, version) {
  if (!record.resumeTag || !record.publicKey) throw new Error('No session');
  const [vault, key] = await Promise.all([get(slot(uid)), get(resetSlot(uid))]);
  if (!vault || !key || key.extractable) throw new Error('No device key');
  const binding = ['sandesh-resume-v2', uid, record.resumeTag, record.publicKey, to64(vault.iv), version];
  return [{ name: 'AES-GCM', iv, additionalData: encoder.encode(JSON.stringify(binding)) }, key];
}

export async function resumeDevice(me, record, autoLock) {
  const uid = me._id;
  try {
    const guard = resumeGuard();
    const saved = await openResume(uid,await readUnlock(guard));
    if (!saved) return null;
    const locked = () => {
      if (!guard.current()) return true;
      if (!autoLock || Date.now() < lastActivity() + lockDelay(autoLock)) return false;
      clearTab();
      return true;
    };
    if (locked()) return null;
    const [algorithm, key] = await resumeCipher(uid, record, from64(saved.iv), guard.version);
    const raw = await crypto.subtle.decrypt(algorithm, key, from64(saved.data));
    const identity = await unlockIdentity(uid, record, await recoveryKey(new TextDecoder().decode(raw)));
    await pin(uid, uid, await fingerprint(record.publicKey));
    return locked() ? null : identity;
  } catch {
    // A stale or damaged ticket cannot replace a normal password unlock.
    return null;
  }
}

export async function unlockDevice(me, record, password, recovery) {
  const guard = resumeGuard();
  const uid = me._id;
  const code = recovery ?? await openCode(uid, record.publicKey, await get(slot(uid)), password);
  const identity = await unlockIdentity(uid, record, await recoveryKey(code));
  await pin(uid, uid, await fingerprint(record.publicKey));
  const login = await get(loginSlot(me.username));
  if (recovery || login?.uid !== uid || (record.refreshLogin && login.refreshedFor !== record.tag)) {
    await rememberBrowser(me, record, password, code, identity);
  }
  try {
    const iv = random(12);
    const [algorithm, key] = await resumeCipher(uid, record, iv, guard.version);
    const data = await crypto.subtle.encrypt(algorithm, key, encoder.encode(code));
    await saveUnlock(guard, await protectResume(uid,{ iv: to64(iv), data: to64(new Uint8Array(data)),version:guard.version }));
  } catch { /* Optional browser resume must never prevent a password unlock. */ }
  if (!guard.current()) throw new Error('Browser locked during unlock');
  return identity;
}

export async function changeDevicePassword(me, data, current, replacement) {
  const code = await openCode(me._id, data.publicKey, await get(slot(me._id)), current);
  await unlockDevice(me, data, replacement, code);
}
