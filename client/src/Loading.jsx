import { useEffect, useState } from 'react';
import './loading.css';

const widths = [68, 46, 58, 38, 55, 79, 42, 66, 54, 47];
export function Skeleton({ kind='list', count=8, label='Loading chats' }) {
  return <div className={'sk sk-'+kind} role="status" aria-label={label} aria-busy="true">
    {widths.slice(0,count).map((w,i)=><div aria-hidden="true" key={i} style={{'--w':w+'%'}}>
      <i/><span><i/><i/></span><i/>
    </div>)}
  </div>;
}

export function LoadingScreen({ signIn=false, label='Opening chats', children }) {
  const [slow,setSlow]=useState(false);
  const [stalled,setStalled]=useState(false);
  useEffect(()=>{
    const id=setTimeout(()=>setSlow(true),4500);
    const limit=setTimeout(()=>setStalled(true),15000);
    return ()=>{clearTimeout(id);clearTimeout(limit);};
  },[]);
  return <main className={'loading-screen'+(signIn?' sk-login':'')}>
    <section>
      <div className="sk-title" aria-hidden="true"><i/><i/></div>
      {!signIn && <div className="sk-search" aria-hidden="true"/>}
      <Skeleton kind={signIn?'form':'list'} label={label} count={signIn?3:10}/>
      {children}
    </section>
    {!signIn && <aside><Skeleton kind="messages" count={6} label="Preparing your inbox"/></aside>}
    {slow && <div className="sk-wait" role="status">{label}…
      {stalled && <button type="button" className="text-btn" onClick={()=>location.reload()}>Reload</button>}
    </div>}
  </main>;
}

export function LoadError({ message, retry }) {
  return <div className="load-error" role="alert">
    <span>{message}</span><button type="button" onClick={retry}>Try again</button>
  </div>;
}
