import { LoadingScreen } from './Loading.jsx';
import {CredentialForm,CredentialWarning} from './CredentialForm.jsx';
import { lazy, Suspense, useEffect, useState } from 'react';
import { UserRound, Mail, BadgeCheck, LockKeyhole, Loader2, ArrowRight, Eye, EyeOff, ArrowLeft } from 'lucide-react';
import { retireLegacyAccounts } from './retireLegacyAccounts.js';
import { api, errMsg } from './api.js';
import { Logo } from './ui.jsx';
import RememberBrowser from './RememberBrowser.jsx';
import Landscape from './Landscape.jsx';

import CodeForm from './CodeForm.jsx';
import './signin.css';
import { EmailCodeError } from './clerkFlow.js';

const ClerkEmail = lazy(() => import('./ClerkEmail.jsx'));
const errorText = e => e instanceof EmailCodeError ? e.message : errMsg(e);
const valid = /^[a-z0-9_]{3,20}$/;
export function LoginStatus({ failed = false, onSignIn }) {
  if (!failed) return <LoadingScreen signIn label="Preparing sign-in">
    {onSignIn && <button type="button" className="text-btn" onClick={onSignIn}>Sign in with a password</button>}
  </LoadingScreen>;
  return <main className="boot" role="alert"><Logo size={48}/>
    Could not load sign-in.<button className="cta" onClick={() => location.reload()}>Try again</button>
    {onSignIn && <button type="button" className="text-btn" onClick={onSignIn}>Sign in with a password</button>}
  </main>;
}

export default function Auth({ onAuth, forgot }) {
  const [config, setConfig] = useState(null);
  const [mode, setMode] = useState(forgot ? 'reset' : new URLSearchParams(location.search).has('signup') ? 'create' : 'password');
  useEffect(() => {
    const controller = new AbortController();
    api.get('/config', { signal: controller.signal })
      .then(async ({ data }) => {
        if (controller.signal.aborted) return;
        await retireLegacyAccounts(data.clerkPublishableKey);
        if (controller.signal.aborted) return;
        setConfig(data);
      })
      .catch(() => { if (!controller.signal.aborted) setConfig({ failed: true }); });
    return () => controller.abort();
  }, []);
  if (!config || config.failed) return <LoginStatus failed={config?.failed}/>;
  if (mode === 'password') return <AuthForm mode={mode} setMode={setMode} onAuth={onAuth}/>;
  const props = { mode, setMode, onAuth };
  if (!config.clerkPublishableKey) return <AuthForm {...props}/>;
  const fallback = <LoginStatus onSignIn={() => setMode('password')}/>;
  return <Suspense fallback={fallback}>
    <ClerkEmail publishableKey={config.clerkPublishableKey} {...props}/>
  </Suspense>;
}

export function AuthForm({ onAuth, provider, mode, setMode }) {
  const [username, setUsername] = useState('');
  const [held, setHeld] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [delivery, setDelivery] = useState(null);
  const [legacy, setLegacy] = useState(false);
  const [err, setErr] = useState('');
  const [retry, setRetry] = useState(0);
  const create = mode === 'create';
  const passwordLogin = mode === 'password';
  const recovery = mode === 'reset';
  const link = mode === 'link';
  const reserved = held?.username === username ? held : null;

  useEffect(() => {
    if (!create || !valid.test(username) || delivery) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.post('/auth/chat-code', { username }, { signal: controller.signal });
        if (!controller.signal.aborted) setHeld({ username, ...data });
      } catch (e) {
        if (!controller.signal.aborted) setHeld({ username, error: errMsg(e) });
      }
    }, 600);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [username, create, delivery, retry]);

  function reset(next) {
    setMode(next);
    setPassword('');
    setVisible(false);
    setDelivery(null);
    setLegacy(false);
    setHeld(null);
    setErr('');
  }

  async function signIn() {
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      const { passwordProof } = await import('./vault.js');
      const proof = await passwordProof(username, password);
      const { data } = await api.post('/auth/browser', proof);
      onAuth(data.user, password);
    } catch (e) {
      setErr(e.isAxiosError ? errMsg(e) : 'Check your username and password, or sign in with a Gmail code.');
    } finally { setBusy(false); }
  }

  async function send(resend = false) {
    if (busy) return;
    setErr('');
    setBusy(true);
    try {
      const browser = recovery && !resend ? await (await import('./vault.js')).browserId() : undefined;
      const { data } = await api.post(resend ? '/auth/otp/resend' : '/auth/otp/send',
        resend ? {} : { email, username, mode, browser, reservation: reserved?.reservation }, { timeout: 45000 });
      const now = Date.now();
      if (data.provider === 'clerk') {
        if (!provider) throw new EmailCodeError('Reload Sandesh to continue.');
        await provider.send(email, resend);
      }
      setDelivery({ expires: now + data.expiresIn * 1000, retry: now + data.retryAfter * 1000 });
      setVisible(false);
    } catch (e) {
      const status = e.response?.status;
      if (resend && ([410, 503].includes(status) || !e.isAxiosError)) {
        setDelivery(null);
        setHeld(null);
      }
      if (resend && status === 429) {
        const delay = Number(e.response.headers['retry-after']) || 60;
        setDelivery(current => ({ ...current, retry: Date.now() + delay * 1000 }));
      }
      if (!resend && (status === 410 || !e.isAxiosError)) { setHeld(null); setRetry(i => i + 1); }
      setErr(errorText(e));
    } finally { setBusy(false); }
  }

  async function verify(fields) {
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      const proof = provider && !legacy ? await provider.verify(fields.otp) : fields;
      const { data } = await api.post(legacy ? '/auth/otp/link' : '/auth/otp/verify', proof);
      if (data.needsLegacyPassword) return setLegacy(true);
      onAuth(data.user, create ? password : recovery ? { reset: true, wrappedRecovery: data.wrappedRecovery } : undefined);
    } catch (e) {
      if ([410, 404, 409].includes(e.response?.status)) reset(mode);
      setErr(errorText(e));
    } finally { setBusy(false); }
  }

  return <AuthShell verifying={delivery && !legacy}>
        {(!delivery && (link || recovery || mode === 'login') || legacy) && <button className="otp-back" disabled={busy} onClick={() => reset('password')}>
          <ArrowLeft size={17}/>Back to sign in
        </button>}
        {legacy ? <>
          <header className="authcard-head"><h2>Link your account</h2>
            <p>Gmail verified. Confirm your old Sandesh password once to keep your chats. This replaces your previous sign-in.</p>
          </header>
          <CredentialForm clearError={()=>setErr('')} onSubmit={e => { e.preventDefault(); verify({ legacyPassword: e.currentTarget.elements.old.value }); }}>
            <label className="lbl">Old Sandesh password
              <input className="inp" name="old" type="password" autoComplete="current-password" required maxLength={72}/>
            </label>
            <CredentialWarning>{err}</CredentialWarning>
            <button className="cta" disabled={busy}>Link account</button>
          </CredentialForm>
        </> : delivery ? <CodeForm key={delivery.expires} email={email} delivery={delivery} onResend={() => send(true)}
          onVerify={verify} busy={busy} error={err} clearError={() => setErr('')}
          onEdit={() => reset(mode)} recovery={recovery}/> : <>
          <header className="authcard-head">
            <h2>{create ? 'Create your account' : link ? 'Link old account' : recovery ? 'Reset password' : passwordLogin ? 'Welcome back' : 'Sign in with Gmail'}</h2>
            <p>{link ? 'Use your original Sandesh username and verify your Gmail.' : recovery ? 'Enter your registered Gmail to verify your account and set a new password on this browser.' : passwordLogin ? 'Use the password you set on this browser.' : 'We’ll send a 6-digit code to your Gmail address.'}</p>
          </header>
          <CredentialForm clearError={()=>setErr('')} onSubmit={e => { e.preventDefault(); passwordLogin ? signIn() : send(); }}>
            {(create || link || passwordLogin) && <div className="auth-input">
              <label htmlFor="username">Username</label>
              <div className="field">
                <UserRound size={18} aria-hidden="true"/>
                <input id="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required
                  minLength={3} maxLength={20} pattern="[a-z0-9_]{3,20}" placeholder={create ? 'Choose a username' : 'Enter your username'}
                  value={username} disabled={busy} onChange={e => {
                    setUsername(e.target.value.trim().toLowerCase().replace(/^@/, '')); setHeld(null); setErr('');
                  }}/>
              </div>
              {create && <div className="chat-code-line" role="status">
                {reserved?.userCode ? <><BadgeCheck size={16}/>Your chat code <b>#{reserved.userCode}</b></>
                  : reserved?.error ? <>{reserved.error}<button type="button" onClick={() => { setHeld(null); setRetry(i => i + 1); }}>Retry</button></>
                  : valid.test(username) ? 'Reserving a chat code…' : '3–20 letters, numbers or underscores'}
              </div>}
            </div>}
            {!passwordLogin && <div className="auth-input">
              <label htmlFor="email">Gmail address</label>
              <div className="field"><Mail size={18}/>
                <input id="email" autoComplete="email" type="email" placeholder={create ? 'Enter your Gmail address' : 'Enter your registered Gmail'} required
                  pattern="[a-z0-9]+(\.[a-z0-9]+)*@gmail\.com" title="Enter a Gmail address ending in @gmail.com"
                  value={email} onChange={e => { setEmail(e.target.value.trim().toLowerCase()); setErr(''); }} autoCapitalize="none"
                  maxLength={254} disabled={busy}/>
              </div>
            </div>}
            {(create || passwordLogin) && <div className="auth-input">
              <div className="password-line"><label htmlFor="password">Sandesh password</label>
                {passwordLogin && <button type="button" disabled={busy} onClick={() => reset('reset')}>Forgot password?</button>}
              </div>
              <div className="field"><LockKeyhole size={18}/>
                <input id="password" type={visible ? 'text' : 'password'} required value={password}
                  onChange={e => setPassword(e.target.value)} disabled={busy} minLength={12} maxLength={256}
                  autoComplete={create ? "new-password" : "current-password"} placeholder={create ? 'Create a password' : 'Enter your password'}/>
                <button className="ib sm" type="button" aria-label={visible ? 'Hide password' : 'Show password'}
                  onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
              </div>
              {create && <small className="auth-note">Use 12+ characters for this browser. Never enter your Google password.</small>}
            </div>}
            {(create || passwordLogin) && <RememberBrowser disabled={busy}/>}
            <CredentialWarning>{err}</CredentialWarning>
            {provider && !passwordLogin && <div id="clerk-captcha"/>}
            <button className="cta" disabled={busy || (create && !reserved?.reservation)}>
              {busy ? <Loader2 className="spin" size={19} aria-label={passwordLogin ? "Signing in" : "Sending code"}/> : <>{create ? 'Continue' : passwordLogin ? 'Sign in' : 'Send verification code'} <ArrowRight size={18}/></>}
            </button>
          </CredentialForm>
          {passwordLogin && <>
            <div className="login-divider">or</div>
            <button type="button" className="gmail-login" disabled={busy} onClick={() => reset('login')}><Mail size={18}/>Sign in with a Gmail code</button>
          </>}
          {!link && !recovery && <p className="switch-auth">{create ? 'Already have an account?' : 'New to Sandesh?'}{' '}
            <button disabled={busy} onClick={() => reset(create ? 'password' : 'create')}>{create ? 'Sign in' : 'Create account'}</button>
          </p>}
          {mode === 'login' && <button className="text-btn" disabled={busy} onClick={() => reset('link')}>Link old account</button>}
        </>}
  </AuthShell>;
}

export function AuthShell({ verifying, children }) {
  return <main className="auth">
    <section className="brand">
      <div className="wordmark"><Logo size={40} decorative />Sandesh</div>
      <div className="brand-copy">
        <h1>From here<br /><span>to home.</span></h1>
        <p>Private chats, voice notes and photos for the people you miss.</p>
      </div>
      <Landscape />
    </section>
    <section className="formwrap">
      <div className={verifying ? "authcard verifying" : "authcard"}>
        <div className="mobile-scene"><Landscape compact /></div>
        <div className="wordmark mobile-brand"><Logo size={34} decorative />Sandesh</div>
        {children}
      </div>
    </section>
  </main>;
}
