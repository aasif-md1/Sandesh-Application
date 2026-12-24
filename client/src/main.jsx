import { dropPinKey, broadcastLock, listenPinLock } from './devicePins.js';
import { syncPhoneAlerts } from './mobile.js';
import { Component, useEffect, useState, lazy, Suspense, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { api, identify, socket, errMsg, startupRead } from './api.js';
import { useSettings } from './settings.js';
import Auth, { AuthShell } from './Auth.jsx';
import { allowPinRelock, clearTab, lastActivity, touchTab, lockDelay, listenForLock, resumeGuard } from './tabSession.js';
import { del } from 'idb-keyval';
import { Logo } from './ui.jsx';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/bricolage-grotesque';
import './styles.css';
import './messaging.css';
import './mobile.css';
import Launch from './Launch.jsx';

const AppGate = lazy(() => import('./PinLock.jsx').then(m=>({default:m.AppGate})));
const UpgradeLock = lazy(() => import('./PinLock.jsx').then(m=>({default:m.UpgradeLock})));
const Encryption = lazy(() => import('./Encryption.jsx'));
const DriveCheck = lazy(() => import('./DriveCheck.jsx'));
const Chat = lazy(() => import('./Chat.jsx'));

function App() {
  const [me, setMe] = useState(null);
  const [forgot, setForgot] = useState(false);
  const [identity, setIdentity] = useState(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [settings, setSettings] = useSettings();
  const initialPassword = useRef();
  const [gateVersion,setGateVersion] = useState(0);
  const policy = settings.autoLock && (settings.lockMinutes ?? 5);
  const previousAutoLock = useRef(policy);
  const session = useRef(null);
  const openChats = identity => {
    session.current = resumeGuard();
    setIdentity(identity);
  };
  const enter = (user, password, restoring = false) => {
    if (!restoring || !user) syncPhoneAlerts(null);
    dropPinKey();
    if (!restoring) clearTab(true);
    session.current = resumeGuard();
    if (user) setForgot(false);
    initialPassword.current = password;
    setIdentity(null);
    identify(user);
    setMe(user);
    setReady(true);
  };
  const closeChats = () => {
    initialPassword.current = undefined;
    socket.disconnect();
    setIdentity(null);
  };
  const lock = () => {
    allowPinRelock();
    closeChats();
    try { broadcastLock(me._id); } catch { clearTab(); }
    session.current = resumeGuard();
    setGateVersion(v=>v+1);
  };
  useEffect(()=> {
    if (!me) return;
    return listenPinLock(me._id,()=>{
      allowPinRelock();
      closeChats();
      setGateVersion(v=>v+1);
    });
  },[me?._id]);
  useEffect(() => listenForLock(sessionChanged => {
    dropPinKey();
    setGateVersion(v=>v+1);
    closeChats();
    // Never request a different account's encryption record under a stale user ID.
    if (sessionChanged) {
      enter(null, undefined, true);
      session.current = null;
    } else session.current = resumeGuard();
  }), []);
  useEffect(() => {
    if (!identity || !settings.pinPolicy) return;
    const previous = previousAutoLock.current;
    previousAutoLock.current = policy;
    if (!policy) return;
    const idleLimit = lockDelay(policy);
    if (!idleLimit) {
      const hide = () => { if (document.hidden) lock(); };
      document.addEventListener('visibilitychange', hide);
      window.addEventListener('pagehide', lock);
      hide();
      return () => {
        document.removeEventListener('visibilitychange', hide);
        window.removeEventListener('pagehide', lock);
      };
    }
    let deadline = ((previous && lastActivity()) || touchTab()) + idleLimit, timer;
    function check() {
      clearTimeout(timer);
      deadline = Math.max(deadline, lastActivity() + idleLimit);
      if (Date.now() >= deadline) return lock();
      timer = setTimeout(check, deadline - Date.now());
    }
    function activity(event) {
      if (!event.isTrusted || document.hidden) return;
      if (Date.now() < Math.max(deadline, lastActivity() + idleLimit)) deadline = touchTab() + idleLimit;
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
  }, [identity, policy, settings.pinPolicy]);
  const expire = () => {
    del('sandesh:unlock').catch(() => {});
    socket.disconnect();
    // An old request may finish after a different tab has already signed in.
    if (session.current?.current()) clearTab(true);
    enter(null, undefined, true);
    session.current = null;
  };
  const restore = async () => {
    setError('');
    session.current = resumeGuard();
    try {
      const { data } = await startupRead('/me');
      if (session.current) enter(data, undefined, true);
    }
    catch (e) {
      // The response interceptor already handles expired sessions.
      if (e.response?.status !== 401) setError(errMsg(e));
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
      ? settings.autoLock && !settings.pinPolicy
        ? <UpgradeLock uid={me._id} done={()=>setSettings({pinPolicy:true})} signOut={()=>logout()}/>
        : <Chat key={me._id} identity={identity} me={me} setMe={setMe} settings={settings} setSettings={setSettings} onLogout={logout} onLock={lock} />
      : <AppGate key={me._id+':'+gateVersion} uid={me._id} managed={settings.pinPolicy} signOut={()=>logout()}
          onPolicy={enabled=>setSettings({autoLock:enabled,pinPolicy:true})}>
        <Encryption key={me._id} autoLock={settings.pinPolicy ? false : policy} me={me} onForgot={async () => { setForgot(true); await logout(); }} initialPassword={initialPassword} onUnlock={openChats} logout={logout} />
      </AppGate>}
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
const testingDrive = new URLSearchParams(location.search).has('drive-test');
root.render(<AppBoundary>{testingDrive
  ? <Suspense fallback={<main className="boot">Opening Drive test…</main>}><DriveCheck /></Suspense>
  : <><div id="session"><App /></div><Launch /></>}
</AppBoundary>);
