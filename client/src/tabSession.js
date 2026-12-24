import { get, set, del } from 'idb-keyval';

export const idleLimit = 5 * 60 * 1000;
// Keep boolean true compatible with older five-minute preferences.
export function lockDelay(policy) {
  if (policy === 'immediate') return 0;
  return [1, 3, 5].includes(policy) ? policy * 60000 : idleLimit;
}
const ticket = 'sandesh:resume:v2';
const activity = 'sandesh:activity:v2';
const lockKey = 'sandesh:lock:v2';
const preference = 'sandesh:remember-browser';
let generation = 0;
let pinRelock = false;
// An in-page lock is different from a restored browser tab. Never persist
// this exception to the shared-computer setting.
export function allowPinRelock() { pinRelock = true; }

// Only a preference, an idle timestamp and a lock revision go in localStorage.
// The sealed ticket lives in IndexedDB or, for a shared computer, in this tab.
export function remembersBrowser() {
  try { return window.localStorage.getItem(preference) !== 'off'; }
  catch { return false; }
}

export function rememberBrowserChoice(remember) {
  try { window.localStorage.setItem(preference, remember ? 'on' : 'off'); }
  catch { /* No persistent storage. */ }
}

function revision() {
  try { return window.localStorage.getItem(lockKey) || ''; }
  catch { return null; }
}

function discardLocal() {
  generation++;
  pinRelock = false;
  try {
    window.sessionStorage.removeItem(ticket);
    window.sessionStorage.removeItem('sandesh:tab:v1');
    window.sessionStorage.removeItem('sandesh:activity:v1');
  } catch { /* Storage disabled. */ }
}

export function clearTab(sessionChanged = false) {
  discardLocal();
  // Invalidate synchronously, even if the window closes during deletion.
  try {
    const reason = sessionChanged ? 'session:' : 'lock:';
    window.localStorage.setItem(lockKey, reason + crypto.randomUUID());
    window.localStorage.removeItem(activity);
  } catch { /* Deletion below still runs. */ }
  return del(ticket).catch(() => {});
}

export function listenForLock(onLock) {
  function receive(event) {
    if (event.key !== lockKey && event.key !== null) return;
    discardLocal();
    onLock(!event.key || event.newValue?.startsWith('session:') === true);
  }
  window.addEventListener('storage', receive);
  return () => window.removeEventListener('storage', receive);
}

export function touchTab() {
  const time = Date.now();
  try { window.localStorage.setItem(activity, String(time)); } catch { /* Use in-memory timer. */ }
  return time;
}

export function lastActivity() {
  try {
    const time = Number(window.localStorage.getItem(activity));
    if (time > 0 && time <= Date.now()) return time;
  } catch { /* No stored deadline. */ }
  return 0;
}

export function resumeGuard() {
  const start = generation;
  const version = revision();
  return { version, current: () => start === generation && version === revision() };
}

export async function saveUnlock(guard, value) {
  if (!guard.current()) return;
  const sealed = { ...value, version: guard.version };
  touchTab();
  if (remembersBrowser() && guard.version !== null) {
    await set(ticket, sealed);
    window.sessionStorage.removeItem(ticket);
  } else {
    window.sessionStorage.setItem(ticket, JSON.stringify(sealed));
    await del(ticket);
  }
}

export async function readUnlock(guard) {
  const persistent = remembersBrowser() && guard.version !== null;
  const samePage = pinRelock;
  pinRelock = false;
  if (!persistent && !samePage &&
      window.performance.getEntriesByType?.('navigation')[0]?.type !== 'reload') {
    // A browser can restore sessionStorage when reopening a closed tab.
    window.sessionStorage.removeItem(ticket);
    return null;
  }
  const saved = persistent ? await get(ticket) : JSON.parse(window.sessionStorage.getItem(ticket));
  return guard.current() && saved?.version === guard.version ? saved : null;
}
