import { LoadingScreen } from './Loading.jsx';
import {CredentialForm,CredentialWarning} from './CredentialForm.jsx';
import { useState, useEffect } from 'react';
import { LockKeyhole, ShieldCheck, Download, Copy, Loader2 } from 'lucide-react';
import { api, errMsg } from './api.js';
import { newRecoveryCode, makeIdentity, recoveryKey, fingerprint } from './crypto.js';
import { hasDevicePassword, resumeDevice, unlockDevice, pin, recoverHere } from './vault.js';
import { Logo } from './ui.jsx';
import RememberBrowser from './RememberBrowser.jsx';

export default function Encryption({ me, autoLock, onUnlock, logout, initialPassword, onForgot }) {
  const [request] = useState(() => initialPassword.current?.reset ? initialPassword.current : undefined);
  const [preset, setPreset] = useState(() => typeof initialPassword.current === 'string' ? initialPassword.current : undefined);
  const [recovered, setRecovered] = useState(false);
  const [attempt,retry] = useState(0);
  const [record, setRecord] = useState(null);
  const [code, setCode] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [hasPassword, setHasPassword] = useState(false);
  const [reset, setReset] = useState(!!request?.reset);
  const setup = !hasPassword || reset;
  const creating = record && !record.publicKey;
  const uid = me._id;

  useEffect(() => {
    initialPassword.current = undefined;
    let active = true;
    (async () => {
      const { data } = await api.get('/me/encryption');
      if (!active) return;
      const local = await hasDevicePassword(uid, data);
      if (!active) return;
      if (local && !request && !preset) {
        const identity = await resumeDevice(me, data, autoLock);
        if (!active) return;
        if (identity) return onUnlock(identity);
      }
      if (local && request?.reset && request.wrappedRecovery) {
        const recovery = await recoverHere(uid, request.wrappedRecovery).catch(() => '');
        if (!active) return;
        if (recovery) { setCode(recovery); setRecovered(true); }
      }
      if (local && preset) {
        try {
          const identity = await unlockDevice(me, data, preset);
          if (active) onUnlock(identity);
          return;
        } catch {
          if (!active) return;
          setError('Check your Sandesh password or use your recovery key.');
          setPreset(undefined);
        }
      }
      setHasPassword(local);
      if (!data.publicKey) setCode(newRecoveryCode());
      setRecord(data);
    })().catch(e => {
      if (active) setError(e.isAxiosError ? errMsg(e) : 'Cannot open encrypted storage. Check browser storage and your account identity.');
    });
    return () => { active = false; };
  }, [uid, attempt]);

  async function submit(e) {
    e.preventDefault();
    if (busy || !record || (creating && !saved)) return;
    const values = new FormData(e.currentTarget);
    const password = preset || values.get('devicePassword');
    if (setup && !preset && password !== values.get('confirmation')) return setError('Passwords do not match.');
    setBusy(true);
    setError('');
    try {
      let current = record;
      if (creating) {
        const bundle = await makeIdentity(uid, await recoveryKey(code));
        await api.post('/me/encryption', bundle);
        current = { ...bundle, tag: record.tag, resumeTag: record.resumeTag };
        setRecord(current);
      }
      onUnlock(await unlockDevice(me, current, password, setup ? code : undefined));
    } catch (e) {
      setError(e.isAxiosError ? errMsg(e) : creating
        ? 'Setup could not finish. Reload with your saved key and try again.'
        : setup ? 'Check your recovery key and make sure site storage is enabled.'
        : 'Cannot unlock. Check your device password or use your recovery key.');
    } finally { setBusy(false); }
  }

  function saveFile() {
    const file = new Blob(['Sandesh recovery key for @' + me.username + '\n' + code +
      '\n\nKeep this private. Never share it or send it in a chat.\n'], { type: 'text/plain' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = 'Sandesh-recovery-' + me.username + '.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  if (!record && !error) return <LoadingScreen label="Opening encrypted storage"/>;
  return <main className="key-page">
    <section className="key-card">
      <div className="wordmark"><Logo size={34} decorative />Sandesh</div>
      {record ? <CredentialForm clearError={()=>setError('')} key={String(setup)} onSubmit={submit} className="stack" autoComplete="off">
        <span className="key-user"><LockKeyhole size={16} /> @{me.username}</span>
        <h1>{creating ? 'Save your recovery key' : reset ? 'Set a new password' : 'Unlock your chats'}</h1>
        {creating ? <>
          <p>New messages and photos are encrypted on your device. Save this recovery key privately. It restores your identity and older archives. Sync chats to another linked device before clearing site data.</p>
          <code className="recovery-code" translate="no">{code}</code>
          <div className="key-actions">
            <button type="button" onClick={async () => {
              try { await navigator.clipboard.writeText(code); setCopied(true); }
              catch { setError('Select and copy the recovery key above.'); }
            }}><Copy size={16} />{copied ? 'Copied' : 'Copy key'}</button>
            <button type="button" onClick={saveFile}><Download size={16} />Save file</button>
          </div>
          <p className="key-warning">You’ll need this key after changing devices or clearing site data. Store it separately from your Google Drive backup. Never share it.</p>
          <label className="key-saved"><input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} />
            I saved my recovery key in a safe place.</label>
        </> : recovered ? <p>Gmail verified. Choose a new password for this browser. Your chats and recovery key stay the same.</p> : setup && <>
          <p>{request?.reset ? 'Gmail verified. This browser has no active recovery setup. Enter your saved recovery key to keep your encrypted chats.' : 'Enter your saved recovery key. Then open Settings → Account to restore from Google Drive or sync from a linked device.'}</p>
          <label className="lbl">Recovery key
            <input className="inp" name="recovery" type="password" autoComplete="off" value={code} maxLength={100}
              onChange={e => setCode(e.target.value)} placeholder="Paste your saved key" required />
          </label>
          <small className="muted">This key stays in your browser. Check your password manager or your Sandesh recovery file.</small>
        </>}
        {preset ? <small className="muted">Your Sandesh password will protect this key on this browser. <button className="text-btn" type="button" onClick={() => setPreset(undefined)}>Change password</button></small> : <>
        <label className="lbl">{setup ? 'New password for this browser' : 'Device password'}
          <input className="inp" name="devicePassword" type="password" autoComplete="off"
            minLength={12} maxLength={256} placeholder={setup ? 'At least 12 characters' : 'Enter your Sandesh device password'} required/>
        </label>
        {setup && <>
          <label className="lbl">Confirm device password
            <input className="inp" name="confirmation" type="password" autoComplete="off" minLength={12} maxLength={256} required/>
          </label>
          <small className="muted">Use a unique password, different from your Google password. Only an encrypted copy of your key is kept in this browser.</small>
        </>}
        </>}
        <RememberBrowser disabled={busy}/>
        <CredentialWarning>{error}</CredentialWarning>
        <button className="cta" disabled={busy || (setup && !code) || (creating && !saved)}>
          {busy ? <Loader2 className="spin" size={18} /> : <ShieldCheck size={18} />}
          {creating ? 'Enable encryption' : setup ? 'Save and unlock chats' : 'Unlock chats'}
        </button>
        {hasPassword && !reset && <button className="text-btn" type="button" disabled={busy} onClick={onForgot}>Forgot password? Verify with Gmail</button>}
        {hasPassword && <button className="text-btn" type="button" disabled={busy}
          onClick={() => { setReset(!reset); setRecovered(false); setError(''); setCode(''); }}>
          {reset ? 'Use device password' : 'Use saved recovery key'}
        </button>}
      </CredentialForm> : null}
      {!record && <CredentialWarning>{error}</CredentialWarning>}
      {!record && error && <button className="cta" onClick={() => { setError(''); retry(n=>n+1); }}>Retry</button>}
      <button className="text-btn" onClick={() => logout()} disabled={busy}>Sign out</button>
    </section>
  </main>;
}

function NumberRow({ member, owner }) {
  const [value, setValue] = useState('');
  useEffect(() => {
    let active = true;
    if (member.publicKey) fingerprint(member.publicKey).then(async v => {
      await pin(owner, member._id, v);
      if (active) setValue(v.toUpperCase().match(/.{4}/g).join(' '));
    }).catch(() => { if (active) setValue('Safety number changed or unavailable. Do not send messages.'); });
    return () => { active = false; };
  }, [owner, member._id, member.publicKey]);
  return <div><b>@{member.username}</b><code>{member.publicKey ? value : 'Encryption setup pending'}</code></div>;
}

export function SafetyNumbers({ members, owner }) {
  const [open, setOpen] = useState(false);
  return <details className="safety-numbers" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Verify safety numbers</summary>
    <p>Compare each number with its owner in person or on a trusted call. If a number differs, stop messaging. Never exchange recovery keys.</p>
    {open && members.map(m => <NumberRow key={m._id} member={m} owner={owner} />)}
  </details>;
}
