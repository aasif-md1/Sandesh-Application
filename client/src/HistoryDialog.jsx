import { useLayoutEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, ShieldCheck, Laptop, Smartphone } from 'lucide-react';
import { Modal } from './ui.jsx';
import './history.css';

export default function HistoryDialog({ sync, controller }) {
  // A request can arrive while a message menu or media library owns focus.
  const [deferred, setDeferred] = useState(() => !!document.querySelector('[role="dialog"]'));
  useLayoutEffect(() => {
    if (!deferred) return;
    const check = () => { if (!document.querySelector('[role="dialog"]')) setDeferred(false); };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true });
    check();
    return () => observer.disconnect();
  }, [deferred]);
  const [value, setValue] = useState('');
  if (deferred) return null;
  const { state, code, count, skipped, receiving, mismatch } = sync;
  const close = () => controller.dismiss();
  const busy = state === 'receiving' || state === 'sending';
  return <Modal title={state === 'approve' ? 'Share chat history?' : 'Sync chat history'} onClose={close}>
    <div className="history-dialog">
      <div className="history-symbol" aria-hidden="true">
        {state === 'done' ? <CheckCircle2 size={38} /> : <><Smartphone size={27} /><ArrowRight size={16} /><Laptop size={32} /></>}
      </div>
      {state === 'connecting' && <p role="status">Preparing a secure connection…</p>}
      {state === 'waiting' && <>
        <h3>Open Sandesh on your old device</h3>
        <p>Enter this code there to bring your messages, photos and voice notes here. Keep both screens open.</p>
        <output className="history-code">{code.slice(0,4)} {code.slice(4)}</output>
        <small>Valid for 3 minutes. Never send this code to anyone. You can also sync later or restore a Google Drive backup in Settings → Account.</small>
      </>}
      {state === 'approve' && <form onSubmit={e => { e.preventDefault(); controller.approve(value); }}>
        <p>Another device wants a copy of your chats. Continue only if you started this sync yourself.</p>
        <label>Enter the code shown on your new device
          <input className="inp history-code" inputMode="numeric" autoComplete="off" placeholder="0000 0000"
            value={value} onChange={e => setValue(e.target.value.replace(/\D/g, '').slice(0, 8))} />
        </label>
        {mismatch && <small role="alert" className="err">Code didn’t match. Check your new device.</small>}
        <button className="cta" disabled={value.length !== 8}><ShieldCheck size={18} /> Approve transfer</button>
      </form>}
      {busy && <div role="status"><h3>{receiving ? 'Saving' : 'Sending'} chat history…</h3>
        <p>{count} messages {receiving ? 'added' : 'sent'}. Keep both devices open.</p></div>}
      {state === 'done' && <>
        <h3>Sync complete</h3>
        <p>{count} {count === 1 ? 'message' : 'messages'} {receiving ? 'added on this device' : 'sent securely'}.</p>
        {skipped > 0 && <small>{skipped} unavailable on the sending device. Try syncing from another linked device that has those messages.</small>}
      </>}
      {state === 'failed' && <>
        <h3>Sync interrupted</h3><p>Messages already saved are safe. Keep both devices online and start a new sync on the receiving device.</p>
        {receiving && <button className="cta" onClick={controller.request}>Try again</button>}
      </>}
      <button className="text-btn" onClick={close}>{state === 'waiting' ? 'Sync later' : busy ? 'Stop transfer' : state === 'approve' ? 'Not now' : 'Done'}</button>
    </div>
  </Modal>;
}
