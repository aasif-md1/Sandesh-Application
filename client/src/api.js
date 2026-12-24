import axios from 'axios';
import { io } from 'socket.io-client';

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
export const socket = io('/', {
  autoConnect: false,
  reconnectionDelay: 500,
  reconnectionDelayMax: 4000,
  ...(import.meta.env?.VITE_HOSTED === '1' && { path: '/api/live', addTrailingSlash: false, transports: ['websocket'] })
});
export const errMsg = e => e.response?.data?.message || 'Cannot reach Sandesh. Check your connection and try again.';

export function identify(user) {
  if (user) api.defaults.headers.common['X-Sandesh-User'] = user._id;
  else delete api.defaults.headers.common['X-Sandesh-User'];
  socket.auth = { uid: user?._id };
}
