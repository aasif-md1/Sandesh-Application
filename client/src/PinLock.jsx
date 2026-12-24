import {useEffect,useRef,useState} from 'react';
import {android} from './mobile.js';
import {Fingerprint,LockKeyhole} from 'lucide-react';
import {Modal,Logo} from './ui.jsx';
import {hasPin,configurePin,verifyPin,hasFingerprint,setFingerprint,verifyFingerprint,PinError,dropPinKey} from './devicePins.js';
import {confirmDevicePassword} from './vault.js';
import {touchTab} from './tabSession.js';
import './pinLock.css';

const labels = {app:'App PIN',chat:'Chat PIN'};
function PinForm({uid,kind,mode,done,legacyIdentity,action,allowBio=false}) {
  const [reset,setReset]=useState(false);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError] = useState('');
  const alive=useRef(true);
  const controller=useRef();
  const [fingerprint,showFingerprint]=useState(false);
  const biometricSetting=mode==='enableBio' || mode==='disableBio';
  const scan=async()=>{
    if (busy || document.hidden) return;
    setBusy(true); setError('');
    const signal=controller.current.signal;
    try {
      await verifyFingerprint(uid,kind,signal);
      if (!signal.aborted && !document.hidden) await done();
      else if (kind==='app') dropPinKey();
    } catch(e) {
      if(!signal.aborted) setError(e instanceof PinError ? e.message : 'Use your PIN to continue.');
    } finally { if (!signal.aborted) setBusy(false); }
  };
  useEffect(()=>{
    alive.current=true;
    const task=new AbortController();
    controller.current=task;
    if (allowBio && mode==='verify' && android) {
      hasFingerprint(uid,kind).then(enabled=>{
        if (!enabled || task.signal.aborted) return;
        showFingerprint(true);
        scan();
      }).catch(()=>{});
    }
    return ()=>{alive.current=false;task.abort();};
  },[uid,kind,allowBio,mode]);
  const label=labels[kind];
  const creating = reset || mode==='setup' || mode==='change';
  const submit=async e=>{
    e.preventDefault();
    if (busy) return;
    const form=e.currentTarget;
    const data=new FormData(form);
    const next=data.get('next');
    if (creating && next!==data.get('repeat')) return setError('PINs don’t match. Enter both again.');
    setBusy(true); setError(''); setNotice('');
    try {
      if (legacyIdentity) {
        try { await confirmDevicePassword(legacyIdentity,data.get('previous')); }
        catch { throw new PinError('Check your previous Sandesh password.'); }
      }
      if (!alive.current || document.hidden) return;
      if (reset) {
        await configurePin(uid,kind,'reset',null,next,data.get('recovery'));
        if (alive.current) { form.reset();showFingerprint(false);setReset(false);setNotice('PIN reset. Enter your new PIN.'); }
        return;
      }
      if (biometricSetting) {
        const pin=data.get('pin');
        form.reset();
        await setFingerprint(uid,kind,pin,mode==='enableBio',controller.current.signal);
      } else if (mode==='verify') await verifyPin(uid,kind,data.get('pin'));
      else await configurePin(uid,kind,mode,data.get('pin'),next);
      form.reset();
      if (alive.current && !document.hidden) await done();
      else if (kind==='app') dropPinKey();
    } catch(e) {
      setError(e instanceof PinError ? e.message : 'Could not access local lock storage. Please try again.');
      form.reset();
      form.querySelector('input')?.focus();
    } finally { if (alive.current) setBusy(false); }
  };
  const field = (name,text,autoFocus) => <label className="lbl">{text}
    <input className="inp pin-digits" type="password" name={name} inputMode="numeric" autoComplete="off"
      minLength={6} maxLength={6} pattern="[0-9]{6}" autoFocus={autoFocus} required/>
  </label>;
  return <form className="stack pin-form" onSubmit={submit} autoComplete="off">
    {legacyIdentity && <label className="lbl">Previous Sandesh password
      <input className="inp" type="password" autoComplete="off" name="previous" required autoFocus/>
      <small>One-time check to move your existing locks to a PIN.</small>
    </label>}
    {reset ? <label className="lbl">Sandesh recovery key
      <input name="recovery" className="inp" type="password" autoComplete="off" required autoFocus/>
      <small>Use your original recovery key. You may need to sign in again.</small>
    </label> : mode!=='setup' && field('pin',mode==='verify'?label:'Current '+kind+' PIN',!(android && allowBio))}
    {creating && <>
      {field('next','New '+kind+' PIN',mode==='setup' && !legacyIdentity)}
      {field('repeat','Confirm PIN',false)}
      <small>Use 6 digits. Keep your app and chat PINs different.{android && mode!=='setup' && ' Changing this PIN turns off its fingerprint unlock.'}</small>
    </>}
    {notice && <small role="status">{notice}</small>}
    {error && <small role="alert">{error}</small>}
    <button className="cta" disabled={busy}><LockKeyhole size={17}/>{busy?'Checking…':reset?'Reset PIN':action}</button>
    {!reset && fingerprint && <button type="button" className="fingerprint-action" disabled={busy} onClick={scan}>
      <Fingerprint size={21}/>Use fingerprint
    </button>}
    {mode!=='setup' && !biometricSetting && <button className="text-btn" type="button" disabled={busy}
      onClick={e=>{e.currentTarget.form.reset();setError('');setReset(!reset);}}>
      {reset?'Back to PIN':'Forgot '+kind+' PIN?'}</button>}
  </form>;
}

export function PinDialog({uid,kind,mode,action,close,done,legacyIdentity,allowBio}) {
  const title=mode==='setup'?'Create '+kind+' PIN':mode==='change'?'Change '+kind+' PIN':action;
  return <Modal title={title} onClose={close}>
    {mode==='enableBio' ? <p className="tool-note">Any strong biometric registered on this phone can unlock {kind==='app'?'Sandesh':'your locked chats'}. Your {kind} PIN will still work.</p>
      : kind==='chat' && <p className="tool-note">One chat PIN protects Locked chats on this device. Leaving the section locks it again.</p>}
    <PinForm {...{uid,kind,mode,done,legacyIdentity,allowBio}} action={mode==='change'?'Save PIN':action}/>
  </Modal>;
}

export function AppGate({uid,children,onPolicy,signOut,managed}) {
  const [state,setState]=useState('loading');
  useEffect(()=>{
    let alive=true;
    hasPin(uid,'app').then(enabled=>{
      if (!alive) return;
      if (!enabled && managed) onPolicy(false);
      setState(enabled?'locked':'open');
    }).catch(()=>{ if(alive) setState('error'); });
    return ()=>{alive=false;};
  },[uid]);
  if(state==='open') return children;
  return <main className="boot pin-boot">
    <Logo size={64}/>
    {state==='error' ? <p>Could not check your app lock. Reopen Sandesh.</p> :
      state==='locked' ? <>
        <h2>Sandesh is locked</h2>
        <PinForm uid={uid} kind="app" mode="verify" allowBio action="Unlock Sandesh" done={()=>{
          touchTab(); onPolicy(true); setState('open');
        }}/>
        <button className="text-btn" onClick={signOut}>Sign out</button>
      </> : <span>Opening Sandesh…</span>}
  </main>;
}

export function LockSettings({me,s,set,onLock,notify}) {
  const [config,setConfig]=useState(null);
  const [pins,setPins]=useState(null);
  const uid=me._id;
  const refresh=()=>Promise.all([hasPin(uid,'app'),hasPin(uid,'chat'),hasFingerprint(uid,'app'),hasFingerprint(uid,'chat')])
    .then(([app,chat,appBio,chatBio])=>setPins({app,chat,appBio,chatBio})).catch(()=>notify('Could not load lock settings.'));
  useEffect(()=>{refresh();},[uid]);
  if(!pins) return <small>Checking locks…</small>;
  const open=(kind,mode,action,lock=false)=>setConfig({kind,mode,action,lock});
  const fingerprintRow=kind=>{
    const enabled=pins[kind+'Bio'];
    const name=kind==='app'?'app':'locked chats';
    return android && pins[kind] && <button className="panel-link" role="switch" aria-checked={enabled}
      onClick={()=>open(kind,enabled?'disableBio':'enableBio',enabled?'Turn off fingerprint':'Enable fingerprint')}>
      <Fingerprint size={21}/><span><b>Fingerprint for {name}</b>
        <small>{enabled?'Use fingerprint or your '+kind+' PIN':'Confirm your '+kind+' PIN to enable'}</small></span>
      <span className={'sw'+(enabled?' on':'')}><i/></span>
    </button>;
  };
  return <>
    <button className="panel-link" role="switch" aria-checked={pins.app} onClick={()=>open('app',pins.app?'disable':'setup',pins.app?'Turn off app lock':'Enable app lock')}>
      <LockKeyhole size={20}/><span><b>App lock</b><small>{pins.app?(pins.appBio?'Fingerprint or app PIN on restart':'App PIN required on restart'):'Create a separate app PIN'}</small></span>
      <span className={'sw'+(pins.app?' on':'')}><i/></span>
    </button>
    {pins.app && <div className="lock-delay">
      <div role="group" aria-label="Lock delay">
        {['immediate',1,3,5].map(value=><button key={value} aria-pressed={s.lockMinutes===value}
          onClick={()=>set({lockMinutes:value})}>{value==='immediate'?'Immediately':value+' min'}</button>)}
      </div>
      <small>{s.lockMinutes==='immediate'?'Locks when you leave Sandesh.':'Locks after '+s.lockMinutes+(s.lockMinutes===1?' minute':' minutes')+' of inactivity.'} Unsent drafts clear on lock.</small>
    </div>}
    {fingerprintRow('app')}
    {fingerprintRow('chat')}
    <div className="pin-actions">
      {pins.app && <button onClick={()=>open('app','change','Change app PIN')}>Change app PIN</button>}
      {pins.chat && <button onClick={()=>open('chat','change','Change chat PIN')}>Change chat PIN</button>}
    </div>
    {onLock && <button className="cta slim" onClick={()=>pins.app?onLock():open('app','setup','Set PIN and lock',true)}>Lock Sandesh now</button>}
    {config && <PinDialog {...config} uid={uid} close={()=>setConfig(null)} done={()=>{
      setConfig(null);
      if(config.mode.endsWith('Bio')) {
        refresh();
        notify(config.mode==='enableBio'?'Fingerprint enabled':'Fingerprint turned off');
        return;
      }
      if(config.kind==='app') set({autoLock:config.mode!=='disable',pinPolicy:true});
      refresh();
      if(config.lock) onLock(true);
      else notify(config.mode==='disable'?'App lock off':'PIN saved on this device');
    }}/>}
  </>;
}

export function UpgradeLock({uid,done,signOut}) {
  return <main className="boot pin-boot">
    <h2>Create your app PIN</h2>
    <p>Your previous app lock needs a separate PIN on this device.</p>
    <PinForm uid={uid} mode="setup" kind="app" action="Set app PIN" done={()=>{touchTab();done();}}/>
    <button className="text-btn" onClick={signOut}>Sign out</button>
  </main>;
}
