import axios from 'axios';

export const api = axios.create({ baseURL: '/api', timeout: 20000, headers: { 'X-Sandesh': '1' } });

// A mobile network may still be waking up. Only retry the two idempotent
// startup reads, never sign-in, verification, mutations or a rejected session.
export async function startupRead(path, signal) {
  if (import.meta.env?.VITE_SANDESH_ANDROID === '1' && (path === '/me' || path === '/config')) {
    try {
      return await api.get(path, { signal, timeout: 7500 });
    } catch (error) {
      if (signal?.aborted || axios.isCancel(error) || !error.isAxiosError ||
          (error.response && ![502, 503, 504].includes(error.response.status))) throw error;
      await new Promise(resolve => setTimeout(resolve, 650));
    }
  }
  return api.get(path, { signal });
}
export function errMsg(e) {
  if (e.response?.data?.message) return e.response.data.message;
  if (globalThis.navigator?.onLine === false) return 'You’re offline. Reconnect and try again.';
  if (e.code === 'ECONNABORTED' || e.code === 'ETIMEDOUT') return 'The connection timed out. Please try again.';
  if (e.response?.status === 429) return 'Too many requests. Wait a moment and try again.';
  if (e.response?.status >= 500) return 'Sandesh is temporarily unavailable. Please try again.';
  return 'Cannot reach Sandesh. Check your connection and try again.';
}

// Keep the transport in the signed-in bundle, but disconnect synchronously
// on lock or logout even before React runs the chat view's cleanup.
let live;
export function attachLive(socket) {
  live = socket;
  live.auth = { uid: api.defaults.headers.common['X-Sandesh-User'] };
  return live;
}
export function disconnectLive() { live?.disconnect(); }

export function identify(user) {
  if (user) api.defaults.headers.common['X-Sandesh-User'] = user._id;
  else delete api.defaults.headers.common['X-Sandesh-User'];
  if (live) live.auth = { uid: user?._id };
}
