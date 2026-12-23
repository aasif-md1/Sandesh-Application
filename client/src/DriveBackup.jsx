import { useCallback, useEffect, useRef, useState } from 'react';
import { Cloud, CloudDownload, CloudUpload } from 'lucide-react';
import { scope, driveFiles, restoreDrive, uploadDrive } from './drive.js';
import { api } from './api.js';

let googleLoader;
function loadGoogle() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return googleLoader ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = resolve;
    script.onerror = () => { googleLoader = null; reject(new Error('network')); };
    document.head.append(script);
  });
}

function authorize({ clientId, offline }, email) {
  return new Promise((resolve, reject) => {
    const common = {
      client_id: clientId, scope, include_granted_scopes: false, login_hint: email,
      error_callback: () => reject(new Error('popup')),
      callback: reply => {
        if (reply.error) return reject(new Error('denied'));
        if (offline && reply.code) return resolve({ code: reply.code });
        if (!reply.access_token || !reply.scope?.split(' ').includes(scope)) return reject(new Error('denied'));
        resolve({ access: reply.access_token, seconds: Number(reply.expires_in) });
      }
    };
    const oauth = window.google.accounts.oauth2;
    if (offline) oauth.initCodeClient({ ...common, ux_mode: 'popup' }).requestCode();
    else oauth.initTokenClient(common).requestAccessToken({ prompt: '' });
  });
}

const errors = {
  account: 'Choose the Gmail account you use for Sandesh.',
  denied: 'Drive access is unavailable. Check app permissions and Google Drive API setup.',
  reconnect: 'Google authorization expired. Reconnect Drive to resume.',
  popup: 'Allow the Google popup and try again in your browser.',
  empty: 'No backup found for this Sandesh account on this Drive.',
  full: 'Google Drive is full. Free up space and retry.',
  size: 'A backup part exceeds the file limit.',
  incomplete: 'The upload did not finish. Previous backups are safe.'
};
const minute = 60000;
const exchange = async body => {
  try {
    return (await api.post('/me/drive/token', body, { headers: { 'X-Requested-With': 'XMLHttpRequest' } })).data;
  } catch (e) { throw new Error(e.response?.status === 400 ? 'reconnect' : 'network'); }
};

// Mounted with the unlocked chat, independently of the settings panel.
export function useDriveBackup({ identity, transport, email, started, refresh, notify }) {
  const [view, set] = useState({ ready: false });
  const [config, setConfig] = useState(null);
  const busy = useRef(false);
  const active = useRef(false);
  const credentials = useRef(null);
  const job = useRef();
  const timer = useRef();
  const report = patch => { if (active.current) set(v => ({ ...v, ...patch })); };
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  async function prepare() {
    report({ busy: true, message: '' });
    try {
      const [response] = await Promise.all([api.get('/me/drive'), loadGoogle()]);
      if (active.current) setConfig(response.data);
    } catch { report({ message: 'Google could not load. Check your connection and try again.' }); }
    finally { report({ busy: false }); }
  }

  const run = useCallback(async (action, consent) => {
    if (busy.current || !active.current) return;
    busy.current = true;
    const controller = new AbortController();
    job.current = controller;
    const live = () => active.current && !controller.signal.aborted;
    const auto = action === 'auto';
    const restoring = action === 'restore';
    report({ busy: true, message: restoring ? 'Checking encrypted backups…' : 'Checking Google Drive…' });
    try {
      // Start the popup synchronously from the button's trusted click.
      const reply = consent ? await authorize(consent, email) : null;
      const state = await transport.driveState();
      if (!live() || (auto && !state.enabled)) return;
      let token = credentials.current;
      if (reply || !token || token.expires < Date.now() + minute) {
        if (!reply && !state.grant) throw new Error('reconnect');
        const issued = reply?.access ? reply : await exchange(reply || { grant: state.grant });
        token = { access: issued.access, expires: Date.now() + issued.seconds * 1000, grant: issued.grant };
      }
      if (!live()) return;
      const drive = driveFiles(token.access, controller.signal);
      await drive.verify(email);
      if (!live()) return;
      credentials.current = token;
      if (!restoring) {
        await transport.driveState(old => ({ ...old, enabled: true, grant: token.grant }));
        report({ enabled: true, connected: true, offline: !!token.grant, message: 'Backing up encrypted messages…' });
      }
      const perform = async () => {
        if (!live()) return;
        if (restoring) {
          const result = await restoreDrive(identity, transport, drive, live);
          if (!live()) return;
          refreshRef.current();
          report({ message: result.count + ' restored · ' + result.skipped + ' existing or unavailable' +
            (result.failed ? ' · ' + result.failed + ' unreadable files' : '') });
        } else {
          const current = await transport.driveState();
          if (!current.enabled || !live()) return;
          const { count, total, index, skipped } = await uploadDrive(identity, transport, drive, current.index, live);
          if (!live()) return;
          const checked = Date.now();
          await transport.driveState(old => old.enabled ? { ...old, checked, total, index, skipped } : old);
          report({ checked, total, skipped, message: count ? count + ' new messages backed up.' :
            total ? 'Backup is up to date.' : 'Waiting for your first message.' });
        }
      };
      await navigator.locks.request('sandesh-drive-' + identity.uid, { signal: controller.signal }, perform);
    } catch (err) {
      if (!live()) return;
      const message = errors[err.message] || 'Drive could not finish. Check your connection and retry.';
      if (['account', 'reconnect', 'denied'].includes(err.message)) {
        credentials.current = null;
        report({ connected: false });
      }
      report({ message });
      if (auto) notify('Drive backup paused. Check Settings → Account.');
    } finally {
      busy.current = false;
      report({ busy: false });
    }
  }, [identity, transport, email]);

  const schedule = useCallback(() => {
    if (!active.current || timer.current) return;
    timer.current = setTimeout(async () => {
      timer.current = null;
      const state = await transport.driveState().catch(() => null);
      if (state?.enabled && (state.grant || credentials.current)) {
        if (busy.current) schedule();
        else run('auto');
      }
    }, minute);
  }, [run, transport]);

  useEffect(() => {
    if (!started) return;
    active.current = true;
    transport.driveState().then(state => {
      const { enabled, checked, total, skipped, grant } = state;
      report({ ready: true, enabled, checked, total, skipped, offline: !!grant,
        connected: !!grant, message: enabled && !grant ? errors.reconnect : '' });
      if (enabled && grant) schedule();
    }).catch(() => report({ ready: true, message: 'Check browser storage access.' }));
    const periodic = setInterval(schedule, 6 * 60 * minute);
    const expiry = setInterval(() => {
      const c = credentials.current;
      if (c && !c.grant && c.expires <= Date.now() && !busy.current) {
        credentials.current = null;
        report({ connected: false, message: errors.reconnect });
      }
    }, minute);
    window.addEventListener('online', schedule);
    return () => {
      active.current = false;
      credentials.current = null;
      job.current?.abort();
      clearTimeout(timer.current);
      timer.current = null;
      clearInterval(periodic);
      clearInterval(expiry);
      window.removeEventListener('online', schedule);
    };
  }, [started, run, schedule, transport]);

  async function stop() {
    job.current?.abort();
    credentials.current = null;
    try {
      await transport.driveState(() => ({}));
      setConfig(null);
      set({ ready: true, enabled: false, message: 'Paused on this browser. Backups remain in Google Drive.' });
    } catch { report({ message: 'Could not update browser storage. Try again.' }); }
  }
  return { view, config, prepare, run, stop, schedule };
}

export default function DriveBackup({ drive }) {
  const { view: v, config, prepare, run, stop } = drive;
  const consent = v.connected ? null : config;
  return <section className="stack drive-backup">
    <b><Cloud size={18} aria-hidden="true" /> Google Drive</b>
    <small>Only encrypted copies go to Sandesh’s private folder in your Google Drive. Backups use your available space and can outlive deleted messages.</small>
    <small>Keep your recovery key outside Drive. On a new phone, unlock the same account and choose Restore from Drive.</small>
    {v.enabled && <div className="drive-summary"><strong>{v.connected ? v.offline ? 'Automatic backup' : 'Session backup' : 'Reconnect to resume'}</strong>
      <small>{v.offline ? 'While Sandesh is open and unlocked' : 'While this tab is unlocked and Google permission is active'}</small>
      {v.checked && <small>{v.total} saved · Last checked {new Date(v.checked).toLocaleString()}</small>}
      {!!v.skipped && <small>{v.skipped} unavailable on this device. Sync from a linked browser.</small>}
    </div>}
    {!v.connected && !config ? <button className="cta slim" disabled={!v.ready || v.busy} onClick={prepare}>Set up Google Drive</button> : <>
      <button className="cta slim" disabled={v.busy} onClick={() => run('backup', consent)}>
        <CloudUpload size={16}/>{v.connected ? 'Back up now' : config?.offline ? 'Enable automatic backup' : 'Enable for this session'}
      </button>
      <button className="drive-secondary" disabled={v.busy} onClick={() => run('restore', consent)}>
        <CloudDownload size={16}/> Restore from Drive
      </button>
      {!v.connected && !config?.offline && <small>Automatic uploads stop when Google access expires or you close this tab. Reconnect to resume.</small>}
    </>}
    {v.message && <small role="status">{v.message}</small>}
    {v.enabled && <button className="text-btn" disabled={v.busy} onClick={stop}>Turn off on this browser</button>}
  </section>;
}
