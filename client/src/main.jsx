import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from './api.js';
import { useSettings } from './settings.js';
import Auth from './Auth.jsx';
import Chat from './Chat.jsx';
import './styles.css';

function App() {
  const [me, setMe] = useState(null);
  const [ready, setReady] = useState(!localStorage.getItem('sandesh_token'));
  const [settings, setSettings] = useSettings();
  useEffect(() => { if (!ready) api.get('/me').then((r) => setMe(r.data)).catch(() => localStorage.removeItem('sandesh_token')).finally(() => setReady(true)); }, []);
  const logout = () => { localStorage.removeItem('sandesh_token'); setMe(null); };
  if (!ready) return <div className="boot" />;
  return me ? <Chat me={me} setMe={setMe} settings={settings} setSettings={setSettings} onLogout={logout} /> : <Auth onAuth={(token, user) => { localStorage.setItem('sandesh_token', token); setMe(user); }} />;
}
createRoot(document.getElementById('root')).render(<App />);
