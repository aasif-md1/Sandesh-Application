import {useState, useEffect} from 'react';
import {PinDialog} from './PinLock.jsx';
import {hasPin} from './devicePins.js';

export function ChatAccess({gate, identity, close, confirm, legacy}) {
  const [mode,setMode] = useState(null);
  useEffect(()=>{
    let alive=true;
    hasPin(identity.uid,'chat').then(exists=>{
      if (alive) setMode(exists?'verify':'setup');
    }).catch(()=>{ if (alive) setMode('error'); });
    return ()=>{alive=false;};
  },[identity.uid]);
  if (!mode) return null;
  if (mode==='error') return <button className="toast" onClick={close}>Chat lock unavailable. Tap to close.</button>;
  return <PinDialog uid={identity.uid} kind="chat" mode={mode}
    legacyIdentity={mode==='setup' && legacy ? identity : null}
    allowBio={gate.mode==='folder' || gate.mode==='open'}
    action={{folder:'Unlock chats',open:'Unlock chat',lock:'Lock chat',remove:'Remove chat lock'}[gate.mode]}
    close={close} done={confirm}/>;
}
