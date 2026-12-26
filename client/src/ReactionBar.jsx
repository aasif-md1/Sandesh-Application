import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EmojiPicker, useOutsidePicker } from './EmojiPicker.jsx';
import { Plus } from 'lucide-react';
import { Modal } from './ui.jsx';
import { choices, undo } from './reactions.js';

export function useReactions(transport,room,me,msgs,queue,version,notify) {
  const [snapshot,setSnapshot]=useState({version,data:{}});
  const previous=useRef(snapshot.data);
  const targets=useMemo(()=>(msgs || []).filter(m=>!m.deleted && !m.inaccessible).map(m=>m._id).join(','),[msgs]);
  useEffect(()=>{
    if (!targets || !transport.reactions) return;
    let live=true;
    transport.reactions(room,targets.split(',')).then(data=>{
      if (live) setSnapshot({version,data});
    }).catch(()=>{if (live) notify('Could not load reactions on this device.');});
    return ()=>{live=false;};
  },[transport,room,targets,version]);
  // Keep the currently displayed reaction while the ACK moves it from
  // the send queue into encrypted storage.
  const saved=snapshot.version===version ? snapshot.data : previous.current;
  const visible=useMemo(()=>{
    if (!queue.length) return saved;
    const result={...saved};
    for (const item of queue) {
      const id=item.quote._id;
      result[id]={...result[id],[me]:{emoji:item.text===undo ? null : item.text}};
    }
    return result;
  },[saved,queue,me]);
  useLayoutEffect(()=>{previous.current=visible;},[visible]);
  return visible;
}

export function ReactionBar({value,choose,reply,close}) {
  const [expanded,setExpanded]=useState(false);
  const root=useRef();
  useOutsidePicker(root,target=>{
    // Outside a floating selection, the parent dialog handles dismissal.
    if (expanded || !root.current?.closest('.react-float')) return;
    if (!target?.closest('.row.picking,.pick-head,.pick-footer')) close();
  });
  if (expanded) return <EmojiPicker reaction value={value} reply={reply} choose={choose}
    onClose={target=>{
      setExpanded(false);
      if (target && !target.closest('.row.picking,.pick-head,.pick-footer,.modal')) close?.();
    }}/>;
  return <div ref={root} className="react-bar" role="group" aria-label="React to message">
    <div>{choices.map(emoji=><button key={emoji} type="button" aria-pressed={emoji===value}
      aria-label={(emoji===value?'Remove ':'React with ')+emoji} onClick={()=>choose(emoji)}>{emoji}</button>)}
      <button type="button" className="more-emojis" aria-label="More reactions"
        onClick={()=>setExpanded(true)}><Plus size={19}/></button>
    </div>
  </div>;
}

export function FloatingReactions({box,id,children}) {
  const bar=useRef();
  useLayoutEffect(()=>{
    const list=box.current, node=bar.current;
    const bubble=list.querySelector('[data-message="'+id+'"] .bub');
    if (!bubble) return;
    function place() {
      const r=bubble.getBoundingClientRect(), bounds=list.getBoundingClientRect();
      node.hidden=r.bottom<bounds.top || r.top>bounds.bottom;
      if (node.hidden) return;
      node.style.maxHeight=Math.max(48,bounds.height-10)+'px';
      const x=bubble.closest('.mine') ? r.right-node.offsetWidth : r.left;
      const above=r.top-node.offsetHeight-9;
      const y=above>=bounds.top ? above : r.bottom+9;
      node.style.left=Math.max(6,Math.min(window.innerWidth-node.offsetWidth-6,x))+'px';
      node.style.top=Math.max(bounds.top,Math.min(bounds.bottom-node.offsetHeight-5,y))+'px';
    }
    place();
    const observer=new ResizeObserver(place);
    [node,list,bubble].forEach(el=>observer.observe(el));
    list.addEventListener('scroll',place,{passive:true});
    window.addEventListener('resize',place);
    return ()=>{
      observer.disconnect();
      list.removeEventListener('scroll',place);
      window.removeEventListener('resize',place);
    };
  },[box,id]);
  return createPortal(<div className="react-float" ref={bar}>{children}</div>,document.body);
}

export function ReactionChip({entries,me,open}) {
  const visible=Object.values(entries).filter(item=>item.emoji);
  if (!visible.length) return null;
  const emojis=[...new Set(visible.map(item=>item.emoji))].slice(0,3);
  return <button className="reaction-chip" data-own={!!entries[me]?.emoji}
    aria-label={'View reactions, '+visible.length+' '+emojis.join(' ')} onClick={open}>
    {emojis.map(emoji=><span key={emoji}>{emoji}</span>)}{visible.length>1 && <b>{visible.length}</b>}
  </button>;
}

export function ReactionDetails({entries,me,members,close,choose}) {
  return <Modal title="Reactions" onClose={close}>
    <ReactionBar close={close} value={entries[me]?.emoji} choose={choose}/>
    <div className="react-people">
      {Object.entries(entries).map(([id,{emoji}])=>emoji && (id===me ?
        <button key={id} onClick={()=>choose(emoji)}><span>You<small>Tap to remove</small></span><b>{emoji}</b></button>
        : <div key={id}><span dir="auto">{members.find(m=>m._id===id)?.name || 'Former member'}</span><b>{emoji}</b></div>))}
    </div>
  </Modal>;
}
