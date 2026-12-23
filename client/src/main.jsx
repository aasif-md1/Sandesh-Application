import { Component, useEffect, useState, lazy, Suspense, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { api, identify, socket, errMsg } from './api.js';
import { useSettings } from './settings.js';
import Auth, { AuthShell } from './Auth.jsx';
import { del } from 'idb-keyval';
import { Logo } from './ui.jsx';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/bricolage-grotesque';
import './styles.css';
import './messaging.css';
import './launch.css';

const Encryption = lazy(() => import('./Encryption.jsx'));
const Chat = lazy(() => import('./Chat.jsx'));

function Launch() {
  const [done, setDone] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (done) return;
    const root = document.getElementById('session');
    root.inert = true;
    // Allow the sign-in form to load under the animation. Never block on a slow API.
    const timer = setTimeout(() => setDone(true), 2600);
    return () => { clearTimeout(timer); root.inert = false; };
  }, [done]);
  if (done) return null;
  return <div className="launch" aria-hidden="true" onAnimationEnd={event => {
    if (event.animationName === 'launch-fade') setDone(true);
  }}>
    <div className="launch-brand">
      <div className="launch-bird"><Logo size={86} decorative /></div>
      <span>Sandesh</span>
    </div>
  </div>;
}

function App() {
  const [me, setMe] = useState(null);
  const [forgot, setForgot] = useState(false);
  const [identity, setIdentity] = useState(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [settings, setSettings] = useSettings();
  const initialPassword = useRef();
  const enter = (user, password) => {
    if (user) setForgot(false);
    initialPassword.current = password;
    setIdentity(null);
    identify(user);
    setMe(user);
    setReady(true);
  };
  const lock = () => {
    initialPassword.current = undefined;
    socket.disconnect();
    setIdentity(null);
  };
  useEffect(() => {
    if (!identity || !settings.autoLock) return;
    const interval = 5 * 60 * 1000;
    let deadline = Date.now() + interval, timer;
    function check() {
      clearTimeout(timer);
      if (Date.now() >= deadline) return lock();
      timer = setTimeout(check, deadline - Date.now());
    }
    function activity(event) {
      if (!event.isTrusted || document.hidden) return;
      if (Date.now() < deadline) deadline = Date.now() + interval;
      check();
    }
    const events = ['keydown', 'pointerdown', 'wheel', 'touchstart'];
    events.forEach(type => window.addEventListener(type, activity, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    check();
    return () => {
      clearTimeout(timer);
      events.forEach(type => window.removeEventListener(type, activity, true));
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
    };
  }, [identity, settings.autoLock]);
  const expire = () => {
    del('sandesh:unlock').catch(() => {});
    socket.disconnect();
    enter(null);
  };
  const restore = async () => {
    setError('');
    try { enter((await api.get('/me')).data); }
    catch (e) {
      if (e.response?.status === 401) expire();
      else setError(errMsg(e));
    }
  };
  useEffect(() => {
    try { localStorage.removeItem('sandesh_token'); } catch { /* storage disabled */ }
    const interceptor = api.interceptors.response.use(r => r, e => {
      if (e.response?.status === 401 && !e.config.url.startsWith('/auth/')) expire();
      return Promise.reject(e);
    });
    const disconnected = reason => { if (reason === 'io server disconnect') expire(); };
    const authError = e => { if (e.message === 'unauthorized') expire(); };
    socket.on('disconnect', disconnected);
    socket.on('connect_error', authError);
    restore();
    return () => {
      api.interceptors.response.eject(interceptor);
      socket.off('disconnect', disconnected);
      socket.off('connect_error', authError);
    };
  }, []);
  const logout = async (everywhere = false, revoked = false) => {
    if (revoked) return expire();
    try { await api.post(everywhere ? '/me/sign-out-all' : '/auth/logout'); expire(); }
    catch { window.alert('Could not sign out. Check your connection and try again.'); }
  };
  if (!ready && error) return <AuthShell>
    <header className="authcard-head"><h2>Getting Sandesh ready</h2><p role="alert">{error}</p></header>
    <button className="cta" onClick={restore}>Try again</button>
  </AuthShell>;
  if (!ready) return <main className="boot"><Logo size={56} />
    Opening Sandesh…
  </main>;
  if (!me) return <Auth onAuth={enter} forgot={forgot} />;
  if (!window.isSecureContext || !crypto.subtle) {
    return <main className="boot">Encryption requires HTTPS or localhost.<button onClick={() => logout()}>Sign out</button></main>;
  }
  return <Suspense fallback={<main className="boot">Opening Sandesh…</main>}>
    {identity?.uid === me._id
      ? <Chat key={me._id} identity={identity} me={me} setMe={setMe} settings={settings} setSettings={setSettings} onLogout={logout} onLock={lock} />
      : <Encryption key={me._id} me={me} onForgot={async () => { setForgot(true); await logout(); }} initialPassword={initialPassword} onUnlock={setIdentity} logout={logout} />}
  </Suspense>;
}
class AppBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="boot">
      <Logo size={52} />
      <h2>Sandesh couldn’t open this screen</h2>
      <p role="alert">Reload to try again. Keep your browser data so you can still read your chats.</p>
      <button className="cta" onClick={() => window.location.reload()}>Reload Sandesh</button>
    </main>;
  }
}

// Vite can re-evaluate this entry when a shared module is replaced.
const root = import.meta.hot?.data.root ?? createRoot(document.getElementById('root'));
if (import.meta.hot) import.meta.hot.data.root = root;
root.render(<AppBoundary><div id="session"><App /></div><Launch /></AppBoundary>);
