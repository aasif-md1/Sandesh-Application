import axios from 'axios';
import { io } from 'socket.io-client';
export const api = axios.create({ baseURL: '/api' });
api.interceptors.request.use((c) => { const t = localStorage.getItem('sandesh_token'); if (t) c.headers.Authorization = `Bearer ${t}`; return c; });
export const errMsg = (e) => e.response?.data?.message || 'Cannot reach the server. Make sure the backend is running.';
export const socket = io('/', { autoConnect: false, auth: (cb) => cb({ token: localStorage.getItem('sandesh_token') }) });
