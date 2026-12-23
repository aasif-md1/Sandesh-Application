import axios from 'axios';
import { io } from 'socket.io-client';

export const api = axios.create({ baseURL: '/api', timeout: 20000, headers: { 'X-Sandesh': '1' } });
export const socket = io('/', {
  autoConnect: false,
  ...(import.meta.env?.VITE_HOSTED === '1' && { path: '/api/live', addTrailingSlash: false, transports: ['websocket'] })
});
export const errMsg = e => e.response?.data?.message || 'Cannot reach Sandesh. Check your connection and try again.';

export function identify(user) {
  if (user) api.defaults.headers.common['X-Sandesh-User'] = user._id;
  else delete api.defaults.headers.common['X-Sandesh-User'];
  socket.auth = { uid: user?._id };
}
