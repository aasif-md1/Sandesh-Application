import { useEffect, useState } from 'react';
import { ShieldCheck, Cloud, Loader2 } from 'lucide-react';
import { useSettings } from './settings.js';
import { Logo } from './ui.jsx';
import { api } from './api.js';
import { authorize, loadGoogle, errors } from './googleDriveAuth.js';
import { driveFiles } from './drive.js';

// Standalone diagnostic. Never mount chat, open the vault or request offline access.
export default function DriveCheck() {
  useSettings();
  const [config, setConfig] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    api.get('/drive/client').then(r => setConfig(r.data)).catch(() => setError('Could not load Drive settings. Reload to retry.'));
  }, []);

  async function test() {
    setBusy(true);
    setError('');
    try {
      if (!window.google?.accounts?.oauth2) {
        setMessage('Loading Google…');
        await loadGoogle();
        if (!navigator.userActivation?.isActive) {
          setMessage('Google is ready. Continue to choose your account.');
          return;
        }
      }
      setMessage('Waiting for Google permission…');
      const { access } = await authorize({ clientId: config.clientId, offline: false });
      const drive = driveFiles(access, new AbortController().signal);
      setMessage('Encrypting a test message…');
      await drive.checkBackup(setMessage);
      setDone(true);
      setMessage('Upload, restore and signature check passed. The test file was removed.');
    } catch (e) {
      setMessage('');
      setError(errors[e.message] || 'Could not verify the round trip. Check your connection and try again.');
    } finally { setBusy(false); }
  }

  return <main className="key-page">
    <section className="key-card">
      <div className="wordmark"><Logo size={34} decorative />Sandesh</div>
      <div className="stack">
        <h2>{done ? 'Drive test passed' : 'Test encrypted backup'}</h2>
        <p>Use a sample message to check Google Drive. Sandesh will upload it to its private app folder, read it back and remove the test file.</p>
        <small className="muted">Your chats and existing backups stay untouched. This check won’t turn on automatic backups.</small>
        {error && <p role="alert" className="err">{error}</p>}
        {message && <div className="key-user" role="status">
          {done ? <ShieldCheck size={22}/> : busy && <Loader2 className="spin" size={18}/>}
          {message}
        </div>}
        {!done && <button className="cta" disabled={!config || busy} onClick={test}><Cloud size={18}/>Continue with Google Drive</button>}
        {done && <p>To back up chats, open Settings → Account → Google Drive in Sandesh.</p>}
        <a className="text-btn" href="/" hidden={busy}>Open Sandesh</a>
      </div>
    </section>
  </main>;
}
