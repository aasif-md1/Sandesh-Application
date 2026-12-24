import {useState, useRef, useEffect} from 'react';
import {Modal} from './ui.jsx';
import {confirmDevicePassword} from './vault.js';
import {LockKeyhole} from 'lucide-react';

export function ChatAccess({gate, identity, close, confirm}) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const title = {open:'Unlock chat', lock:'Lock chat', remove:'Remove chat lock'}[gate.mode];
  return <Modal title={title} onClose={close}>
    <form className="stack chat-access" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const input = event.currentTarget.elements.password;
      setBusy(true);
      try {
        await confirmDevicePassword(identity,input.value);
        input.value = '';
        if (alive.current && !document.hidden) await confirm();
      } catch {
        input.value = '';
        setError('Check your Sandesh password for this device and try again.');
        input.focus();
      } finally { if (alive.current) setBusy(false); }
    }}>
      <p className="tool-note"><LockKeyhole size={18}/> {gate.mode === 'remove'
        ? 'Anyone using Sandesh on this device will be able to open this chat.'
        : 'Previews stay hidden on this device. The chat locks again when you leave it or switch apps.'}</p>
      <label className="lbl">Sandesh password
        <input className="inp" type="password" name="password" autoFocus required autoComplete="off" maxLength={256}/>
      </label>
      {error && <small role="alert">{error}</small>}
      <button disabled={busy} className="cta">{busy ? 'Checking…' : title}</button>
    </form>
  </Modal>;
}
