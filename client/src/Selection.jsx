import { useEffect, useRef, useState, useMemo } from 'react';
import { Ellipsis, ListChecks, Pin, PinOff, Info, Check, Copy, CornerUpLeft, Forward, Loader2, Lock, PencilLine, Star, StarOff, Trash2, X } from 'lucide-react';
import { canEdit } from './MessageTiming.jsx';
import { Modal, Avatar, copyText } from './ui.jsx';
import { ForwardPicker, DeleteChoices } from './ChatTools.jsx';
import { usePhoneBack } from './mobile.js';
import { preview } from './inbox.js';
import { canEraseAll, pickedMessages, runSelection, togglePicked } from './selection.js';
import './selection.css';

const countLabel = n => n === 1 ? '1 message' : n + ' messages';

export function useMessageSelection({ msgs, stars, me, self, notify, reply, edit, start, batch, more, pin, pinned, quick }) {
  const [ids,setIds] = useState(() => new Set());
  const [dialog,setDialog] = useState(null);
  const [progress,setProgress] = useState(null);
  const job = useRef(null);
  const rows = useMemo(() => pickedMessages(msgs,ids), [msgs,ids]);
  const active = !!rows.length || !!progress;
  const available = useRef();
  available.current = new Set(rows.map(m=>m._id));
  const close = () => { if (!job.current) { setDialog(null); setIds(new Set()); } };
  const cancel = () => { if (job.current) job.current.stop = true; };
  usePhoneBack(27, active ? () => job.current ? cancel() : close() : null);
  useEffect(() => () => { if (job.current) job.current.stop = true; }, []);
  useEffect(() => {
    if (!active) return;
    const escape = e => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) {
        if (job.current) cancel(); else close();
      }
    };
    document.addEventListener('keydown',escape);
    return () => document.removeEventListener('keydown',escape);
  },[active]);
  useEffect(() => {
    if (rows.length !== ids.size && !job.current) {
      setIds(new Set(rows.map(m=>m._id)));
      setDialog(null);
    }
  },[rows,ids]);
  const toggle = id => {
    if (job.current) return;
    if (!ids.size) start();
    setIds(old => togglePicked(old,id));
  };
  const run = async (kind, destination) => {
    if (!rows.length || job.current) return;
    if (kind === 'everyone' && !canEraseAll(rows,me._id)) return;
    const work = {stop:false};
    job.current = work;
    const total = rows.length;
    const sending = kind === 'forward';
    setDialog(null);
    setProgress({kind,total,n:0});
    let n = 0;
    try {
      if (kind === 'local' || kind === 'star') {
        const ok = kind === 'local' ? await batch.remove(rows)
          : await batch.star(rows.map(m=>m._id),rows.every(m => stars.includes(m._id)));
        if (ok) { n = total; setIds(new Set()); }
      } else {
        const valid = m => !work.stop && available.current.has(m._id);
        // Pace large selections within the existing socket quotas, keeping
        // Back and Stop responsive while waiting for the next window.
        let windowStart = Date.now(), count = 0, media = 0;
        n = await runSelection(rows, async m => {
          const large = sending && !!(m.image || m.voice);
          while ((count >= (sending ? 20 : 36) || large && media >= 4) &&
                 Date.now()-windowStart < 10300 && valid(m)) {
            await new Promise(resolve=>setTimeout(resolve,180));
          }
          if (!valid(m)) return false;
          if (Date.now()-windowStart >= 10300) {
            count = media = 0;
            windowStart = Date.now();
          }
          count++;
          if (large) media++;
          return sending ? batch.forward(m,destination,()=>valid(m)) : batch.erase(m);
        },
        (m,i) => {
          setIds(old => { const next = new Set(old); next.delete(m._id); return next; });
          setProgress({kind,total,n:i});
        }, valid);
      }
      if (n === total && sending) notify(countLabel(n)+' queued to forward');
      if (n === total && kind === 'everyone') notify(countLabel(n)+' deleted');
      if (n !== total && (sending || kind === 'everyone')) {
        notify(n+' of '+total+(sending ? ' queued to forward' : ' deleted')+
          (work.stop ? '. Stopped.' : '. Check the chat before retrying.'));
      }
    } finally {
      job.current = null;
      setProgress(null);
    }
  };
  const allStarred = rows.every(m=>stars.includes(m._id));
  const copy = async () => {
    if (await copyText(rows.map(m=>m.text).join('\n'),notify)) close();
  };
  const header = active && <div className="pick-head" role="group" aria-label="Selected messages">
    <button className="ib" aria-label="Cancel selection" onClick={close} disabled={!!progress}><X/></button>
    <strong aria-live="polite"><span key={rows.length}>{rows.length}</span> selected</strong>
    {rows.length===1 && <button className="ib" disabled={!!progress} aria-label="Reply" onClick={()=>{close();reply(rows[0]);}}><CornerUpLeft/></button>}
    {rows.length>0 && rows.every(m=>m.text) && <button className="ib" aria-label="Copy selected text" disabled={!!progress} onClick={copy}><Copy/></button>}
    <button className="ib" disabled={!!progress} aria-label={allStarred?'Unstar selected':'Star selected'} onClick={()=>run('star')}>
      {allStarred?<StarOff/>:<Star/>}
    </button>
    <button className="ib" disabled={!!progress} aria-label="More actions" onClick={()=>setDialog('more')}><Ellipsis/></button>
  </div>;
  const footer = active && <div className="pick-footer">
    {progress ? <>
      <span role="status"><Loader2 size={18} className="spin"/>
        {progress.kind==='forward' ? 'Forwarding' : progress.kind==='star' ? 'Updating' : 'Deleting'} · {progress.n} of {progress.total}</span>
      {['forward','everyone'].includes(progress.kind) && progress.total>1 && <button onClick={cancel}>Stop</button>}
    </> : <>
      <button onClick={()=>setDialog('delete')}><Trash2/>Delete</button>
      {rows.length===1 && edit && canEdit(rows[0],me._id) &&
        <button className="pick-edit" onClick={()=>{ close(); edit(rows[0]); }}><PencilLine/>Edit</button>}
      <button className="pick-forward" onClick={()=>setDialog('forward')}><Forward/>Forward</button>
    </>}
  </div>;
  const dismiss = () => setDialog(null);
  const overlay = active && !progress && (dialog === 'more' ?
    <Modal title={rows.length===1?'Message actions':countLabel(rows.length)} onClose={dismiss}>
      {rows.length===1 && <div className="snippet message-summary">
        <b dir="auto">{rows[0].sender.name}</b>
        <p dir="auto">{preview(rows[0]).slice(0,160)}</p>
      </div>}
      {rows.length===1 && !self && <div className="quick-replies" role="group" aria-label="Quick replies">
        <small>Send a separate emoji reply</small>
        <div>{['👍','❤️','😂','😮','🙏','🔥'].map(emoji=><button key={emoji} aria-label={'Reply '+emoji}
          onClick={()=>{close();quick(rows[0],emoji);}}>{emoji}</button>)}</div>
      </div>}
      <div className="action-list">
        {rows.length===1 && <>
          <button onClick={()=>{ close();pin(rows[0]); }}>{pinned===rows[0]._id ? <PinOff/> : <Pin/>}
            {pinned===rows[0]._id?'Unpin message':'Pin on this device'}</button>
          <button onClick={()=>{close();more(rows[0]);}}><Info/>Message info & options</button>
          {rows[0].replyTo && !rows[0].replyTo.deleted && <button onClick={()=>{close();batch.original(rows[0].replyTo._id);}}>
            <CornerUpLeft/>Go to original</button>}
        </>}
        <button onClick={()=>{setIds(new Set(pickedMessages(msgs,new Set((msgs||[]).map(m=>m._id))).map(m=>m._id)));dismiss();}}>
          <ListChecks/>Select all loaded messages</button>
      </div>
    </Modal> : dialog === 'delete'
    ? <Modal title={rows.length === 1 ? 'Delete message?' : 'Delete '+rows.length+' messages?'} onClose={dismiss}>
        <DeleteChoices mine={canEraseAll(rows,me._id)} self={self} close={dismiss}
          removeHere={()=>run('local')} erase={()=>run('everyone')}/>
        {rows.length>1 && !canEraseAll(rows,me._id) && <p className="tool-note">To delete for everyone, select only messages you sent.</p>}
      </Modal>
    : dialog === 'forward' ? <ForwardPicker {...batch.picker} close={dismiss} count={rows.length}
        choose={destination => setDialog({destination})}/>
    : dialog?.destination ? <ConfirmForward rows={rows} room={dialog.destination} view={batch.picker.getView}
        close={dismiss} change={()=>setDialog('forward')} send={()=>run('forward',dialog.destination)}/> : null);
  return {active,ids,toggle,header,footer,overlay,close,single:rows.length===1 && !dialog && !progress ? rows[0] : null};
}

function ConfirmForward({rows,room,view,close,change,send}) {
  const { title, avatar, color, self } = view(room);
  return <Modal title={'Forward '+countLabel(rows.length)+'?'} onClose={close}>
    <button className="pick-destination" onClick={change}>
    <Avatar name={self ? view(room).peer.name : title} avatar={avatar} color={color} size={42}/>
      <b>{self ? 'Message yourself' : title}</b><span>Change</span>
    </button>
    <div className="pick-preview">
      {rows.map(m=><div key={m._id} dir="auto">{m.image ? 'Photo' + (m.text ? ' · '+m.text : '') : preview(m)}</div>)}
    </div>
    <p className="tool-note"><Lock size={13}/> Encrypted for this chat, in conversation order.</p>
    <button className="cta pick-confirm" onClick={send}><Forward size={19}/>Forward</button>
  </Modal>;
}

export function PickMark({checked}) {
  return <span className="pick-mark" aria-hidden="true">{checked && <Check size={15} strokeWidth={3}/>}</span>;
}
