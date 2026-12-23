import { useEffect, useRef, useState } from 'react';
import { Download, Upload, HardDrive } from 'lucide-react';
import DriveBackup from './DriveBackup.jsx';
import { createBackup, restoreBackup } from './backup.js';

export default function HistoryStorage({ identity, transport, refresh, drive }) {
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const [persistent, setPersistent] = useState(false);
  const input = useRef();
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    navigator.storage?.persisted?.().then(setPersistent).catch(() => {});
    return () => { alive.current = false; };
  }, []);
  async function run(file) {
    if (busy) return;
    setBusy(file ? 'Restoring…' : 'Preparing backup…');
    setStatus('');
    try {
      if (file) {
        const { count, skipped } = await restoreBackup(identity, transport, file, () => alive.current);
        if (!alive.current) return;
        refresh();
        drive.schedule();
        setStatus(count + ' messages restored. ' + skipped + ' already saved or unavailable.');
      } else {
        const { data, count, skipped } = await createBackup(identity, transport, () => alive.current);
        if (!alive.current) return;
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
        link.download = 'Sandesh-' + new Date().toISOString().slice(0, 10) + '.sandesh';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        setStatus(count + ' messages in backup. ' + skipped + ' unavailable. Check your Downloads.');
      }
    } catch (e) {
      setStatus(file ? 'Could not finish restoring. Check your account, file and free storage. You can retry safely.'
        : /^(History exceeds|No readable|Backup is too)/.test(e.message) ? e.message : 'Could not create a backup. Check your connection and storage.');
    } finally { setBusy(''); }
  }
  return <><DriveBackup drive={drive}/><section className="stack">
    <b>Chat storage</b>
    <small>The server removes new message content once all linked browsers have saved it. Clearing site data can erase your only copy.</small>
    {navigator.storage?.persist && (persistent ? <small>Persistent browser storage enabled.</small> :
      <button className="cta slim" onClick={async () => {
        const ok = await navigator.storage.persist().catch(() => false);
        setPersistent(ok);
        setStatus(ok ? 'Browser storage protected from automatic cleanup.' : 'Your browser did not grant persistent storage. Save a backup instead.');
      }}><HardDrive size={16} /> Request persistent storage</button>)}
    <b>Encrypted backup</b>
    <small>Save readable chats, photos and voice notes to a file (up to 32 MB). Restore with the same account. Keep your recovery key separate from the file. Backups keep copies even after a message is deleted.</small>
    <button className="cta slim" disabled={!!busy} onClick={() => run()}><Download size={16} /> Download backup</button>
    <input hidden type="file" ref={input} accept=".sandesh" onChange={e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) run(file);
    }} />
    <button className="cta slim" disabled={!!busy} onClick={() => input.current.click()}><Upload size={16} /> Restore from file</button>
    {(busy || status) && <small role="status">{busy || status}</small>}
  </section></>;
}
