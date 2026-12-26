import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { usePhoneBack } from './mobile.js';
import './emojiPicker.css';

const Grid=lazy(()=>import('./EmojiGrid.jsx'));

// Close on outside taps without eating the next action, including the send key.
export function useOutsidePicker(root,close,toggle) {
  const latest=useRef();
  latest.current=close;
  useEffect(()=>{
    function outside(e) {
      if (root.current && !root.current.contains(e.target) && !toggle?.current?.contains(e.target))
        latest.current(e.target);
    }
    const escape=e=>{
      if (root.current && e.key==='Escape' && !root.current.closest('.modal .react-bar')) { e.stopPropagation(); latest.current(); }
    };
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('keydown',escape,true);
    return ()=>{
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('keydown',escape,true);
    };
  },[root,toggle]);
}

export function EmojiPicker({choose,value,reply,onClose,toggle,reaction=false}) {
  const root=useRef();
  const [asReply,setReply]=useState(false);
  useOutsidePicker(root,onClose,toggle);
  usePhoneBack(55,()=>onClose());
  return <section ref={root} className="emoji-panel" aria-label="Emoji picker">
    <div className="emoji-head">
      {reply ? <nav aria-label="Choose how to send an emoji">
        <button type="button" aria-pressed={!asReply} onClick={()=>setReply(false)}>React</button>
        <button type="button" aria-pressed={asReply} onClick={()=>setReply(true)}>Emoji reply</button>
      </nav> : <strong>{reaction?'React':'Emoji'}</strong>}
      <button type="button" aria-label="Close emoji picker" onClick={()=>onClose()}><X size={18}/></button>
    </div>
    <Suspense fallback={<div className="emoji-wait" role="status">Loading emojis…</div>}>
      <Grid active={asReply?null:value} pick={asReply?reply:choose} mode={asReply?'Reply with':reaction?'React with':'Insert'}/>
    </Suspense>
  </section>;
}
