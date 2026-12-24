import { get, set, setMany } from 'idb-keyval';

const enc = new TextEncoder();
const random = n => crypto.getRandomValues(new Uint8Array(n));
const name = (uid,kind) => 'sandesh:local-lock:v1:'+uid+':'+kind;
const ticket = 'sandesh:resume:v2';
const aad = (uid,kind) => enc.encode(name(uid,kind));
let current;
export function dropPinKey() { current = null; }
export async function hasPin(uid,kind) { return !!(await get(name(uid,kind)))?.sealed; }
export class PinError extends Error {}

async function derive(uid,kind,pin,record) {
  const material = await crypto.subtle.sign('HMAC',record.device,enc.encode(name(uid,kind)+':'+pin));
  const key = await crypto.subtle.importKey('raw',material,'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt:record.salt,iterations:600000,hash:'SHA-256'},
    key,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function decrypt(uid,kind,pin,record) {
  const key = await derive(uid,kind,pin,record);
  return crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv,additionalData:aad(uid,kind)},key,record.sealed);
}

async function check(uid,kind,pin,record) {
  const wait = Math.ceil(((record.until || 0) - Date.now())/1000);
  if (wait>0) throw new PinError('Try again in '+wait+' seconds.');
  let raw;
  try { raw = await decrypt(uid,kind,pin,record); }
  catch {
    const failures = (record.failures || 0)+1;
    const delay = failures<5 ? 0 : Math.min(3600,30*2**(failures-5));
    await set(name(uid,kind),{...record,failures,until:Date.now()+delay*1000});
    throw new PinError(delay ? 'Try again in '+delay+' seconds.' : 'Incorrect '+kind+' PIN.');
  }
  if (record.failures) await set(name(uid,kind),{...record,failures:0,until:0});
  return raw;
}
const exclusive = (uid,fn) => navigator.locks.request(name(uid,'settings'),fn);
const importSecret = raw => crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);

export function verifyPin(uid,kind,pin) {
  return exclusive(uid,async()=>{
    const saved = await get(name(uid,kind));
    if (!saved?.sealed) throw new PinError('Lock settings changed. Reopen Sandesh.');
    const raw = await check(uid,kind,pin,saved);
    if (kind==='app') current = {uid,key:await importSecret(raw)};
  });
}

async function wrap(uid,value,key) {
  const iv = random(12);
  const bytes = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(uid,'resume')},key,enc.encode(JSON.stringify(value)));
  return {locked:true,version:value.version,nonce:[...iv],body:[...new Uint8Array(bytes)]};
}
async function unwrap(uid,value,key) {
  const bytes = await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(value.nonce),additionalData:aad(uid,'resume')},
    key,new Uint8Array(value.body));
  return JSON.parse(new TextDecoder().decode(bytes));
}
export async function protectResume(uid,value) {
  if (!await hasPin(uid,'app')) return value;
  if (current?.uid!==uid) throw new Error('Locked');
  return wrap(uid,value,current.key);
}
export async function openResume(uid,value) {
  if (!value) return null;
  if (!await hasPin(uid,'app')) return value.locked ? null : value;
  if (!value.locked || current?.uid!==uid) return null;
  return unwrap(uid,value,current.key);
}

// The PIN protects a device-specific secret. Changing a PIN rotates the
// wrapping key without changing the identity, ratchet or message history.
export function configurePin(uid,kind,mode,oldPin,nextPin,code) {
  return exclusive(uid, async()=>{
    const slot = name(uid,kind);
    const saved = await get(slot);
    const removing = mode==='disable';
    if ((mode==='setup') === !!saved?.sealed) throw new PinError('Lock settings changed. Please reopen this screen.');
    let raw;
    if (mode==='reset') {
      // Only the user's independent recovery key can replace a forgotten PIN.
      const {api} = await import('./api.js');
      const {recoveryKey,unlockIdentity} = await import('./crypto.js');
      const {data} = await api.get('/me/encryption');
      try { await unlockIdentity(uid,data,await recoveryKey(code)); }
      catch { throw new PinError('Check your Sandesh recovery key.'); }
      raw = random(32);
    } else if (saved?.sealed) raw = await check(uid,kind,oldPin,saved);
    else raw = random(32);
    let next = null;
    if (!removing) {
      if (!/^\d{6}$/.test(nextPin) || /^(\d)\1+$/.test(nextPin) || '0123456789012345'.includes(nextPin) ||
          '9876543210987654'.includes(nextPin)) throw new PinError('Choose six digits without a simple sequence or repetition.');
      if (nextPin===oldPin) throw new PinError('Choose a new PIN.');
      const other = kind==='app' ? 'chat' : 'app';
      const otherRecord = await get(name(uid,other));
      if (otherRecord?.sealed) {
        let same = false;
        try { await decrypt(uid,other,nextPin,otherRecord); same=true; }
        catch (e) { if (e.name!=='OperationError') throw e; }
        if (same) throw new PinError('Your app PIN and chat PIN must be different.');
      }
      const device = await crypto.subtle.generateKey({name:'HMAC',hash:'SHA-256'},false,['sign']);
      next = {device,salt:random(16),iv:random(12)};
      const key = await derive(uid,kind,nextPin,next);
      next.sealed = await crypto.subtle.encrypt({name:'AES-GCM',iv:next.iv,additionalData:aad(uid,kind)},key,raw);
    }
    if (kind!=='app') return set(slot,next);
    const key = await importSecret(raw);
    const entries = [[slot,next]];
    const convert = value => !value || mode==='reset' ? null : removing
      ? (value.locked ? unwrap(uid,value,key) : value)
      : (value.locked ? value : wrap(uid,value,key));
    const persistent = await get(ticket);
    if (persistent) entries.push([ticket, await convert(persistent)]);
    const temporary = window.sessionStorage.getItem(ticket);
    const converted = temporary && await convert(JSON.parse(temporary));
    await setMany(entries);
    current = removing ? null : {uid,key};
    if (mode==='reset') window.sessionStorage.removeItem(ticket);
    else if (converted) window.sessionStorage.setItem(ticket,JSON.stringify(converted));
    window.localStorage.setItem(name(uid,'change'),crypto.randomUUID());
  });
}

export function broadcastLock(uid) {
  dropPinKey();
  window.localStorage.setItem(name(uid,'change'),crypto.randomUUID());
}
export function listenPinLock(uid,callback) {
  const listener = e=>{ if (e.key===name(uid,'change')) { dropPinKey(); callback(); } };
  window.addEventListener('storage',listener);
  return ()=>window.removeEventListener('storage',listener);
}
