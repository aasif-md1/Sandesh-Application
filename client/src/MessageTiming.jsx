import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, Clock3, ChevronRight, Check, Loader2, Trash2 } from 'lucide-react';
import { format } from 'date-fns';
import { Modal } from './ui.jsx';
import './messageTiming.css';

const day = 86400000;
const dateInput = time => format(new Date(time), "yyyy-MM-dd'T'HH:mm");
const label = time => format(new Date(time), 'EEE, d MMM · HH:mm');
const tomorrow = () => new Date().setHours(33,0,0,0);
const later = () => Date.now() + 3600000;

export function canEdit(m, uid) {
  return m.sender._id === uid && !m.deleted && !m.inaccessible && !m.archived && !!m.localProof &&
    !!m.text && !m.image && !m.voice && Date.now() - Date.parse(m.createdAt) <= 900000;
}

export function useSchedule(socket, roomId, transport) {
  const [items,setItems] = useState([]);
  const current = useRef(0);
  const load = useCallback(async () => {
    if (!socket.connected) return;
    const version = ++current.current;
    try {
      const response = await socket.timeout(12000).emitWithAck('schedule:list',{roomId});
      if (!response?.ok || current.current !== version) return;
      const data = await Promise.all(response.items.map(async item => ({
        ...item, text:await transport.scheduledText(item).catch(()=>null)
      })));
      if (current.current === version) setItems(data);
    } catch { /* Refresh on reconnect or on returning to the chat. */ }
  },[socket,roomId,transport]);
  useEffect(()=>{
    const changed = e => { if (e.roomId === roomId) load(); };
    const resume = () => { if (!document.hidden) load(); };
    socket.on('connect',load);
    socket.on('schedule:changed',changed);
    document.addEventListener('visibilitychange',resume);
    load();
    return () => {
      current.current++;
      socket.off('connect',load);
      socket.off('schedule:changed',changed);
      document.removeEventListener('visibilitychange',resume);
    };
  },[load,socket,roomId]);
  useEffect(()=>{
    const next = items.find(item=>item.status !== 'failed');
    if (!next) return;
    const timer = setTimeout(load,Math.max(15000,next.sendAt-Date.now()+1500));
    return ()=>clearTimeout(timer);
  },[load,items]);
  return {items,load};
}

export function ScheduleBar({items,open}) {
  if (!items.length) return null;
  const failed = items.filter(item=>item.status === 'failed').length;
  return <button className="schedule-bar" onClick={open}>
    <CalendarClock size={17}/><strong>{items.length} scheduled</strong>
    <span>{failed ? failed+' not sent' : label(items[0].sendAt)}</span><ChevronRight size={16}/>
  </button>;
}

export function TimingDialog({timing,items,close,submit}) {
  const editing = timing.mode === 'edit';
  const list = timing.mode === 'list';
  const [text,setText] = useState(timing.message?.text || timing.text || '');
  const [when,setWhen] = useState(()=>dateInput(later()));
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [confirm,setConfirm] = useState(null);
  const sendAt = new Date(when).getTime();
  const run = async payload => {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await submit(payload);
      if (list) setConfirm(null);
      else close();
    } catch (err) { setError(err.message || 'Please reconnect and try again.'); }
    finally { setBusy(false); }
  };
  const save = event => {
    event.preventDefault();
    if (!editing && (!Number.isFinite(sendAt) || sendAt < Date.now()+5000 || sendAt > Date.now()+6*day)) {
      setError('Choose a future time within the next six days.'); return;
    }
    run({text:text.trim(),sendAt,original:timing.message});
  };
  return <Modal title={editing ? 'Edit message' : list ? 'Scheduled messages' : 'Schedule message'}
    onClose={()=>{ if (!busy) close(); }}>
    {list ? <div className="schedule-list">
      {!items.length && <p>No messages waiting to send.</p>}
      {items.map(item=><article key={item.messageId}>
        <strong><Clock3 size={15}/>{label(item.sendAt)}</strong>
        <p>{item.text || 'Preview available on the device you scheduled it from.'}</p>
        {item.status==='failed' && <p role="alert">Not sent. Check the chat and linked devices before trying again.</p>}
        {item.status==='sending' ? <small>Sending…</small> : confirm === item.messageId ?
          <div><button disabled={busy} onClick={()=>setConfirm(null)}>Keep</button>
            <button disabled={busy} onClick={()=>run({cancel:item.messageId})}>
              {item.status==='failed' ? 'Remove' : 'Cancel send'}</button></div> :
          <button disabled={busy} onClick={()=>setConfirm(item.messageId)}><Trash2 size={15}/>
            {item.status==='failed' ? 'Remove' : 'Cancel schedule'}</button>}
      </article>)}
    </div> : <form className="timing-form" onSubmit={save}>
      <textarea disabled={busy} aria-label={editing ? 'Edit text' : 'Scheduled text'} rows={3}
        value={text} onChange={e=>setText(e.target.value)} maxLength={2000}/>
      {editing ? <small>You can edit this text for 15 minutes after sending. Others will see an “Edited” label.</small> : <>
        <label>Send at · local time
          <input type="datetime-local" value={when} required disabled={busy}
            min={dateInput(Date.now())} max={dateInput(Date.now()+6*day)} onChange={e=>setWhen(e.target.value)}/>
        </label>
        <div>{[[later,'In 1 hour'],[tomorrow,'Tomorrow 09:00']].map(([time,title])=>
          <button type="button" key={title} aria-pressed={when === dateInput(time())}
            disabled={busy} onClick={()=>setWhen(dateInput(time()))}>{title}</button>)}</div>
        <small>Schedule up to six days ahead. The message stays encrypted and can send even when this device is offline.</small>
      </>}
      <button className="cta" disabled={busy || !text.trim() || (editing && text.trim()===timing.message.text)}>
        {busy ? <Loader2 className="spin" size={18}/> : editing ? <Check size={18}/> : <CalendarClock size={18}/>}
        {editing ? 'Save changes' : 'Schedule message'}
      </button>
    </form>}
    {error && <p role="alert" className="timing-alert">{error}</p>}
  </Modal>;
}
