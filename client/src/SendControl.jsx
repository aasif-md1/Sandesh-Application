import { useEffect, useRef, useState } from 'react';
import { Loader2, SendHorizontal } from 'lucide-react';

export function SendControl({onSend, onSchedule, busy, disabled, input}) {
  const press = useRef(null);
  const suppress = useRef(false);
  const [holding,setHolding] = useState(false);
  const latest = useRef();
  latest.current = {onSchedule,disabled};
  function stop(cancel=false) {
    if (!press.current) return;
    clearTimeout(press.current.timer);
    press.current=null;
    if (cancel) suppress.current=true;
    setHolding(false);
  }
  useEffect(()=>{
    const cancel=()=>stop(true);
    window.addEventListener('blur',cancel);
    document.addEventListener('visibilitychange',cancel);
    return ()=>{
      window.removeEventListener('blur',cancel);
      document.removeEventListener('visibilitychange',cancel);
      clearTimeout(press.current?.timer);
    };
  },[]);
  useEffect(()=>{ if (disabled || !onSchedule) stop(true); },[disabled,!!onSchedule]);
  function begin(e) {
    if (e.button!==0 || e.isPrimary===false) return;
    if (document.activeElement===input.current) e.preventDefault();
    suppress.current=false;
    if (!onSchedule || disabled) return;
    try { e.currentTarget.setPointerCapture?.(e.pointerId); }
    catch { /* A WebView can lose capture while its keyboard is changing. */ }
    setHolding(true);
    press.current={x:e.clientX,y:e.clientY,id:e.pointerId,timer:setTimeout(()=>{
      stop(true);
      if (!latest.current.disabled) latest.current.onSchedule?.();
    },3000)};
  }
  return <button type="button" className={'send'+(holding?' send-hold':'')}
    aria-label="Send" title={onSchedule ? 'Send · Hold 3 seconds to schedule' : 'Send'}
    aria-description={onSchedule ? 'Hold for three seconds to schedule, or press Shift and Enter on this button.' : undefined}
    disabled={disabled} onPointerDown={begin}
    onPointerMove={e=>{const p=press.current;if (p?.id===e.pointerId && Math.hypot(e.clientX-p.x,e.clientY-p.y)>28) stop(true);}}
    onPointerUp={()=>stop()} onPointerCancel={()=>stop(true)} onLostPointerCapture={()=>stop(true)}
    onMouseDown={e=>{if(document.activeElement===input.current)e.preventDefault();}}
    onContextMenu={e=>e.preventDefault()}
    onKeyDown={e=>{if(e.key==='Enter' && e.shiftKey && onSchedule){e.preventDefault();onSchedule();}}}
    onClick={()=>{if (suppress.current) {suppress.current=false;return;} onSend();}}>
    {busy ? <Loader2 className="spin" size={20}/> : <SendHorizontal size={20} strokeWidth={1.8}/>}
    {holding && <svg className="hold-track" viewBox="0 0 44 44" aria-hidden="true">
      <circle cx="22" cy="22" r="20" fill="none" pathLength="1"/>
    </svg>}
  </button>;
}
