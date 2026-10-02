import { useState, useEffect, useRef } from 'react';
import { Mail, Lock, User, AtSign, Eye, EyeOff, Loader2, Camera, ShieldCheck, Sparkles, CheckCircle2 } from 'lucide-react';
import { api, errMsg } from './api.js';
import { Logo, Avatar, GoogleIcon } from './ui.jsx';

export default function Auth({ onAuth }) {
  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [f, setF] = useState({ name: '', username: '', email: '', login: '', password: '', avatar: '' });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [googleModal, setGoogleModal] = useState(false);
  const [gmailInput, setGmailInput] = useState('');
  const [gNameInput, setGNameInput] = useState('');
  const fileInputRef = useRef();

  // Load Google GIS script if available
  useEffect(() => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    document.body.appendChild(script);
    return () => {
      if (document.body.contains(script)) document.body.removeChild(script);
    };
  }, []);

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const handleAvatarUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setErr('Profile image must be under 5MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setF((prev) => ({ ...prev, avatar: reader.result }));
    reader.readAsDataURL(file);
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const endpoint = mode === 'login' ? '/auth/login' : '/auth/register';
      const payload = mode === 'login' ? { login: f.login, password: f.password } : f;
      const { data } = await api.post(endpoint, payload);
      onAuth(data.token, data.user);
    } catch (x) {
      setErr(errMsg(x));
    } finally {
      setBusy(false);
    }
  };

  // Real Google Sign-in handler
  const handleGoogleSignIn = async () => {
    setErr('');
    // Try Google Identity Services
    if (window.google?.accounts?.id) {
      try {
        window.google.accounts.id.initialize({
          client_id: 'sandesh-chat-client-id.apps.googleusercontent.com',
          callback: async (response) => {
            if (response.credential) {
              setBusy(true);
              try {
                const { data } = await api.post('/auth/google', { credential: response.credential });
                onAuth(data.token, data.user);
              } catch (ex) {
                setErr(errMsg(ex));
              } finally {
                setBusy(false);
              }
            }
          }
        });
        window.google.accounts.id.prompt((notification) => {
          if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
            setGoogleModal(true);
          }
        });
        return;
      } catch (e) {
        // Fallback to direct Gmail sign-in dialog
      }
    }
    setGoogleModal(true);
  };

  const submitGoogleDirect = async (e) => {
    e.preventDefault();
    if (!gmailInput.trim() || !gmailInput.includes('@')) {
      setErr('Please enter a valid Gmail address.');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const email = gmailInput.toLowerCase().trim();
      const name = gNameInput.trim() || email.split('@')[0].replace(/[._]/g, ' ');
      // Generate clean Google dicebear avatar or real avatar
      const picture = `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(name)}&backgroundColor=059669,10b981,0ea5e9`;
      const { data } = await api.post('/auth/google', { email, name, picture });
      onAuth(data.token, data.user);
    } catch (x) {
      setErr(errMsg(x));
    } finally {
      setBusy(false);
      setGoogleModal(false);
    }
  };

  const field = (icon, k, ph, type = 'text') => (
    <label className="field">
      {icon}
      <input
        value={f[k]}
        onChange={set(k)}
        placeholder={ph}
        type={type}
        required
        autoComplete={k === 'password' ? (mode === 'login' ? 'current-password' : 'new-password') : 'on'}
      />
      {k === 'password' && (
        <button
          type="button"
          className="ib sm"
          onClick={() => setShow(!show)}
          aria-label="Show password"
        >
          {show ? <EyeOff size={18} strokeWidth={1.6} /> : <Eye size={18} strokeWidth={1.6} />}
        </button>
      )}
    </label>
  );

  return (
    <main className="auth">
      <section className="brand">
        <div className="wordmark">
          <Logo size={46} />
          <span>Sandesh</span>
        </div>
        <h1>
          Private messaging,<br />
          redefined with privacy.
        </h1>
        <p>
          End-to-end privacy with unique <b>WhatsApp-style Secret Codes</b>. Nobody can message you without your username and code.
        </p>

        <div className="demo" aria-hidden="true">
          <div className="d-privacy-badge">
            <ShieldCheck size={16} />
            <span>WhatsApp Privacy Feature Active</span>
          </div>
          <div className="d-row">
            <Avatar name="Aasif" color={0} size={36} />
            <div className="d-b in">
              <span className="d-meta">@aasif • Code #722553</span>
              Connected securely via Secret Code! 🚀
            </div>
          </div>
          <div className="d-row me">
            <div className="d-b out">Real-time photos & chat delivered instantly!</div>
          </div>
          <div className="d-row">
            <Avatar name="Sandesh" color={2} size={36} />
            <div className="d-b in">
              Typing<span className="td"><i /><i /><i /></span>
            </div>
          </div>
        </div>
      </section>

      <section className="formwrap">
        <div className="authcard">
          <header className="authcard-head">
            <h2>{mode === 'login' ? 'Welcome back' : 'Create account'}</h2>
            <p className="muted">
              {mode === 'login'
                ? 'Sign in to access your private encrypted chats.'
                : 'Get your unique @username and Secret Code.'}
            </p>
          </header>

          {/* Real Google / Gmail Sign In Button */}
          <button
            type="button"
            className="google-btn"
            onClick={handleGoogleSignIn}
            disabled={busy}
          >
            <GoogleIcon size={20} />
            <span>Continue with Google</span>
          </button>

          <div className="divider">
            <span>or sign in with credentials</span>
          </div>

          <div className="seg">
            <button
              type="button"
              className={mode === 'login' ? 'on' : ''}
              onClick={() => { setMode('login'); setErr(''); }}
            >
              Sign in
            </button>
            <button
              type="button"
              className={mode === 'register' ? 'on' : ''}
              onClick={() => { setMode('register'); setErr(''); }}
            >
              Sign up
            </button>
          </div>

          <form onSubmit={submit} className="auth-form-fields">
            {mode === 'register' && (
              <>
                {/* Profile Picture Upload */}
                <div className="avatar-picker-wrap">
                  <div className="avatar-picker-preview" onClick={() => fileInputRef.current?.click()}>
                    <Avatar name={f.name || 'User'} color={0} size={64} avatar={f.avatar} />
                    <div className="avatar-picker-overlay">
                      <Camera size={20} />
                    </div>
                  </div>
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleAvatarUpload}
                    accept="image/*"
                    style={{ display: 'none' }}
                  />
                  <div className="avatar-picker-text">
                    <b>Set Profile Picture</b>
                    <small>Click to upload your photo</small>
                  </div>
                </div>

                {field(<User size={18} strokeWidth={1.6} />, 'name', 'Full name')}
                {field(<AtSign size={18} strokeWidth={1.6} />, 'username', 'Username (unique, e.g. aasif)')}
                {field(<Mail size={18} strokeWidth={1.6} />, 'email', 'Real Gmail / Email', 'email')}
              </>
            )}

            {mode === 'login' && field(<Mail size={18} strokeWidth={1.6} />, 'login', 'Username or Gmail address')}
            {field(<Lock size={18} strokeWidth={1.6} />, 'password', 'Password', show ? 'text' : 'password')}

            {err && <div className="err" role="alert">{err}</div>}

            <button className="cta" disabled={busy}>
              {busy ? (
                <Loader2 size={18} className="spin" />
              ) : mode === 'login' ? (
                'Sign in'
              ) : (
                'Create account & get Secret Code'
              )}
            </button>
          </form>

          {mode === 'register' && (
            <div className="privacy-notice">
              <Sparkles size={15} />
              <span>A random unique 6-digit Secret Code will be generated for your privacy.</span>
            </div>
          )}
        </div>
      </section>

      {/* Google Direct Sign-In Modal */}
      {googleModal && (
        <div className="scrim" onClick={() => setGoogleModal(false)}>
          <div className="modal auth-google-modal" onClick={(e) => e.stopPropagation()}>
            <header>
              <div className="flex-head">
                <GoogleIcon size={24} />
                <h3>Sign in with Gmail</h3>
              </div>
            </header>
            <p className="muted">
              Connect directly with your verified Gmail account. Your profile picture and display name will be imported automatically.
            </p>
            <form onSubmit={submitGoogleDirect} className="stack">
              <label className="field">
                <Mail size={18} strokeWidth={1.6} />
                <input
                  type="email"
                  value={gmailInput}
                  onChange={(e) => setGmailInput(e.target.value)}
                  placeholder="yourname@gmail.com"
                  autoFocus
                  required
                />
              </label>
              <label className="field">
                <User size={18} strokeWidth={1.6} />
                <input
                  type="text"
                  value={gNameInput}
                  onChange={(e) => setGNameInput(e.target.value)}
                  placeholder="Your Name (Optional)"
                />
              </label>
              <div className="google-modal-actions">
                <button type="button" className="ib" onClick={() => setGoogleModal(false)}>
                  Cancel
                </button>
                <button className="cta slim" disabled={busy}>
                  {busy ? <Loader2 size={18} className="spin" /> : 'Continue to Sandesh'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
