import { useLayoutEffect, useSyncExternalStore } from 'react';

export const android = import.meta.env?.VITE_SANDESH_ANDROID === '1';
const stack = new Set();

// Use explicit layer priority because React mounts child effects before parents.
export function usePhoneBack(priority, handle) {
  useLayoutEffect(() => {
    if (!android || !handle) return;
    const entry = { priority, handle };
    stack.add(entry);
    return () => stack.delete(entry);
  }, [priority, handle]);
}

// The native gesture area should match the bar only while it is on screen.
let dockVisible = false;
function showDock(visible) {
  if (dockVisible === visible) return;
  dockVisible = visible;
  port?.postMessage(visible ? 'dock:on' : 'dock:off');
}

export function usePhoneDock(ref) {
  useLayoutEffect(() => {
    if (!android) return;
    const observer = new ResizeObserver(([entry]) => showDock(entry.contentRect.height > 0));
    observer.observe(ref.current);
    showDock(ref.current.offsetHeight > 0);
    return () => { observer.disconnect(); showDock(false); };
  }, [ref]);
}

let shelfListener;
export const shelfCommand = command => port?.postMessage('shelf:' + command);
export function listenGallery(listener) {
  shelfListener = listener;
  shelfCommand('list');
  return () => {
    if (shelfListener !== listener) return;
    shelfListener = null;
    shelfCommand('close');
  };
}

let port;
const biometricRequests = new Map();
export function phoneBiometric(payload, signal) {
  if (!android || signal?.aborted) return Promise.resolve('cancel');
  return new Promise(resolve => {
    const id = crypto.randomUUID();
    let posted = false;
    const post = () => {
      if (posted || !port) return;
      port.postMessage('bio:' + JSON.stringify({...payload,id}));
      posted = true;
    };
    const finish = result => {
      clearTimeout(timeout);
      biometricRequests.delete(id);
      signal?.removeEventListener('abort',cancel);
      resolve(result);
    };
    const cancel = () => {
      if (posted) port.postMessage('bio:' + JSON.stringify({id,op:'cancel'}));
      finish('cancel');
    };
    const timeout = setTimeout(cancel,65000);
    biometricRequests.set(id,{post,finish});
    signal?.addEventListener('abort',cancel,{once:true});
    post();
  });
}
let save, pendingRoom;
export function takeNotice(user,rooms) {
  if (!pendingRoom || pendingRoom.user!==user || !rooms.some(r=>r._id===pendingRoom.room)) return;
  const id=pendingRoom.room;
  pendingRoom=null;
  return id;
}
if (android) {
  document.documentElement.dataset.platform = 'android';
  window.sandeshBack = () => {
    const top = [...stack].sort((a, b) => b.priority - a.priority)[0];
    if (!top) return false;
    top.handle();
    return true;
  };
  const theme = () => port?.postMessage('theme:' + document.documentElement.dataset.theme);
  new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  window.addEventListener('message', event => {
    if (event.data !== 'sandesh:android' || event.ports.length !== 1 || event.source || port) return;
    port = event.ports[0];
    port.onmessage = async ({ data }) => {
      if (typeof data === 'string' && data.startsWith('bio:')) {
        const [,id,...parts] = data.split(':');
        biometricRequests.get(id)?.finish(parts.join(':'));
        return;
      }
      if (typeof data === 'string' && data.startsWith('shelf:')) {
        shelfListener?.(data.slice(6));
        return;
      }
      if (typeof data === 'string' && data.startsWith('open:')) {
        pendingRoom=JSON.parse(data.slice(5));
        window.dispatchEvent(new Event('sandesh-notice'));
        return;
      }
      if (typeof data === 'string' && data.startsWith('alerts:')) {
        alertsState = data.slice(7);
        subscribers.forEach(listener => listener());
        return;
      }
      if (!save) return;
      if (data === 'read') {
        const { blob, offset } = save;
        if (offset >= blob.size) return port.postMessage('abort');
        try {
          const part = new Uint8Array(await blob.slice(offset, offset + 24576).arrayBuffer());
          save.offset += part.length;
          port.postMessage('data:' + btoa(String.fromCharCode(...part)));
        } catch { port.postMessage('abort'); }
      } else {
        save.resolve(data === 'saved');
        save = null;
      }
    };
    biometricRequests.forEach(r=>r.post());
    theme();
    if (shelfListener) shelfCommand('list');
    if (dockVisible) port.postMessage('dock:on');
    if (alertsProfile) port.postMessage('alerts:' + JSON.stringify(alertsProfile));
  });
}

export async function saveFileToDevice(blob, name) {
  if (!android) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    return true;
  }
  if (!port || save) return false;
  return new Promise(resolve => {
    save = { blob, resolve, offset: 0 };
    port.postMessage('save:' + blob.size + ':' + name);
  });
}

// The alerts channel only receives identifiers for deduplication and muting.
// No message text, media, names, recovery keys or session credentials.
let alertsProfile;
let alertsState = 'off';
const subscribers = new Set();

export function phoneBound(user) {
  if (android && alertsProfile?.user === user) port?.postMessage('alerts:' + JSON.stringify({ type: 'bound', user }));
}
export function suspendPhone() {
  if (android) port?.postMessage('alerts:{"type":"suspend"}');
}
export function syncPhoneAlerts(user, prefs, active, policy) {
  if (!android) return;
  alertsProfile = user ? {
    type: 'profile', user, active, policy,
    muted: Object.keys(prefs).filter(id => prefs[id]?.muted || prefs[id]?.locked)
  } : { type: 'logout' };
  port?.postMessage('alerts:' + JSON.stringify(alertsProfile));
}

export function notifyPhone(ids) {
  if (!android || !ids.length || !alertsProfile?.user) return;
  port?.postMessage('alerts:' + JSON.stringify({ type: 'incoming', user: alertsProfile.user, ids }));
}

export function openAlertSettings() {
  port?.postMessage('alerts:{"type":"settings"}');
}

export function changePhoneAlerts(enabled) {
  port?.postMessage('alerts:' + JSON.stringify({ type: enabled ? 'enable' : 'disable' }));
}

export function useAlertState() {
  return useSyncExternalStore(listener => {
    subscribers.add(listener);
    return () => subscribers.delete(listener);
  }, () => alertsState, () => 'off');
}
