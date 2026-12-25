import { LoadingScreen } from './Loading.jsx';
import {CredentialForm,CredentialWarning} from './CredentialForm.jsx';
import {useEffect,useRef,useState} from 'react';
import {android,usePhoneBack} from './mobile.js';
import {Check,Delete,Fingerprint,LockKeyhole} from 'lucide-react';
import {Modal,Logo} from './ui.jsx';
import {hasPin,configurePin,verifyPin,hasFingerprint,setFingerprint,verifyFingerprint,PinError,dropPinKey} from './devicePins.js';
import {confirmDevicePassword} from './vault.js';
import {touchTab} from './tabSession.js';
import './pinLock.css';

const labels = {app:'App PIN',chat:'Chat PIN'};
function PinForm({uid,kind,mode,done,legacyIdentity,action,initialReset=false,cancelReset}) {
  const [reset,setReset]=useState(initialReset);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError] = useState('');
  const alive=useRef(true);
  const controller=useRef();
  const biometricSetting=mode==='enableBio' || mode==='disableBio';
  useEffect(()=>{
    alive.current=true;
    controller.current=new AbortController();
    return ()=>{alive.current=false;controller.current.abort();};
  },[]);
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
        if (alive.current) { form.reset();if(cancelReset) return cancelReset();setReset(false);setNotice('PIN reset. Enter your new PIN.'); }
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
  return <CredentialForm key={String(reset)} clearError={()=>setError('')} className="stack pin-form" onSubmit={submit} autoComplete="off">
    {legacyIdentity && <label className="lbl">Previous Sandesh password
      <input className="inp" type="password" autoComplete="off" name="previous" required autoFocus/>
      <small>One-time check to move your existing locks to a PIN.</small>
    </label>}
    {reset ? <label className="lbl">Sandesh recovery key
      <input name="recovery" className="inp" type="password" autoComplete="off" required autoFocus/>
      <small>Use your original recovery key. You may need to sign in again.</small>
    </label> : mode!=='setup' && field('pin',mode==='verify'?label:'Current '+kind+' PIN',true)}
    {creating && <>
      {field('next','New '+kind+' PIN',mode==='setup' && !legacyIdentity)}
      {field('repeat','Confirm PIN',false)}
      <small>Use 6 digits. Keep your app and chat PINs different.{android && mode!=='setup' && ' Changing this PIN turns off its fingerprint unlock.'}</small>
    </>}
    {notice && <small role="status">{notice}</small>}
    <CredentialWarning>{error}</CredentialWarning>
    <button className="cta" disabled={busy}><LockKeyhole size={17}/>{busy?'Checking…':reset?'Reset PIN':action}</button>
    {mode!=='setup' && !biometricSetting && <button className="text-btn" type="button" disabled={busy}
      onClick={e=>{e.currentTarget.form.reset();setError('');if(cancelReset) cancelReset();else setReset(!reset);}}>
      {reset?'Back to PIN':'Forgot '+kind+' PIN?'}</button>}
  </CredentialForm>;
}

// Both locks start on the keypad. Only a fingerprint button starts a scan.
function Unlock({uid,kind,done,signOut}) {
  const [digits,setDigits]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState('');
  const [bio,setBio]=useState(false);
  const [reset,setReset]=useState(false);
  const [confirmExit,setConfirmExit]=useState(false);
  const input=useRef();
  const attempt=useRef(null);
  const active=useRef(false);
  const app=kind==='app';
  const label=labels[kind];
  usePhoneBack(55,reset ? ()=>setReset(false) : confirmExit ? ()=>setConfirmExit(false) : null);
  async function unlock(pin) {
    if ((!pin && !bio) || attempt.current || !active.current || document.hidden) return;
    const task=new AbortController();
    attempt.current=task;
    setBusy(pin?'pin':'scan');
    setError('');
    if (!pin) setDigits('');
    try {
      if (pin) await verifyPin(uid,kind,pin);
      else await verifyFingerprint(uid,kind,task.signal);
      if (!task.signal.aborted && !document.hidden && active.current &&
          !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        setBusy('success');
        await new Promise(resolve=>setTimeout(resolve,240));
      }
      if (task.signal.aborted || document.hidden || !active.current) {
        if (app) dropPinKey();
        return;
      }
      await done();
    } catch (e) {
      if (!task.signal.aborted) {
        setDigits('');
        setError(e instanceof PinError ? e.message : 'Could not unlock. Please try again.');
      }
    } finally {
      if (attempt.current===task) {
        attempt.current=null;
        if (active.current) setBusy('');
      }
    }
  }
  useEffect(()=>{
    active.current=true;
    if (!android) input.current?.focus({preventScroll:true});
    const visibility=()=>{
      if (!document.hidden) return;
      attempt.current?.abort();
      setDigits('');
      setError('');
      setConfirmExit(false);
    };
    document.addEventListener('visibilitychange',visibility);
    return ()=>{
      active.current=false;
      document.removeEventListener('visibilitychange',visibility);
      attempt.current?.abort();
    };
  },[uid,kind,reset,confirmExit]);
  useEffect(()=>{
    let stale=false;
    if (android && !reset) hasFingerprint(uid,kind).then(v=>{if(!stale) setBio(v);}).catch(()=>{});
    return ()=>{stale=true;};
  },[uid,kind,reset]);
  function enter(value) {
    if (attempt.current || document.hidden) return;
    const next=value.replace(/\D/g,'').slice(0,6);
    setDigits(next);
    setError('');
    if (next.length===6) unlock(next);
  }
  if (reset) return <div className="lock-recovery">
    <h2>Reset {kind} PIN</h2>
    <PinForm {...{uid,kind,done}} mode="verify" initialReset cancelReset={()=>{setBio(false);setReset(false);}}/>
  </div>;
  if (confirmExit) return <div className="lock-recovery">
    <h2>Sign out of Sandesh?</h2>
    <p>You’ll need to sign in again to access this account.</p>
    <button className="cta" onClick={signOut}>Sign out</button>
    <button className="text-btn" onClick={()=>setConfirmExit(false)}>Back to unlock</button>
  </div>;
  const success=busy==='success';
  return <div className={'unlock'+(success?' unlocked':'')} data-scope={kind} aria-busy={!!busy}>
    {app && <div className="unlock-brand"><Logo size={35} decorative/>Sandesh</div>}
    <div className="unlock-center">
      <button type="button" className={'unlock-mark'+(bio?' biometric':'')} disabled={!bio || !!busy}
        aria-label={bio?'Use fingerprint':label} onClick={()=>unlock()}>
        {success ? <Check size={42}/> : bio ? <Fingerprint size={52} strokeWidth={1.55}/> : <LockKeyhole size={34} strokeWidth={1.6}/>}
      </button>
      {app && <h2>Sandesh is locked</h2>}
      <p aria-live="polite">{success?'Unlocked':busy==='scan'?'Waiting for fingerprint…':busy?'Checking PIN…':bio?'Tap the fingerprint or enter your '+kind+' PIN':'Enter your '+kind+' PIN'}</p>
      <label className={'unlock-dots'+(error?' invalid':'')}>
        <input ref={input} type="password" aria-label={label} autoComplete="off" inputMode="none"
          maxLength={6} value={digits} readOnly={!!busy} onChange={e=>enter(e.target.value)}
          onKeyDown={e=>{ if(e.key==='Enter' && digits.length<6) setError('Enter all 6 digits of your PIN.'); }}/>
        {[0,1,2,3,4,5].map(i=><i aria-hidden="true" key={i} className={digits.length>i?'filled':''}/>)}
      </label>
      <div className="unlock-feedback"><CredentialWarning>{error}</CredentialWarning></div>
    </div>
    <div className="unlock-pad" role="group" aria-label={label+' keypad'}>
      {[1,2,3,4,5,6,7,8,9,'bio',0,'erase'].map(n=>n==='bio' && !bio ? <span key={n}/> :
        <button key={n} type="button" disabled={!!busy || (n==='erase' && !digits)}
          className={typeof n==='string'?'pad-action':''}
          aria-label={n==='erase'?'Delete digit':n==='bio'?'Scan fingerprint':String(n)}
          onClick={()=>n==='bio'?unlock():enter(n==='erase'?digits.slice(0,-1):digits+n)}>
          {n==='erase'?<Delete size={25}/>:n==='bio'?<Fingerprint size={28}/>:n}
        </button>)}
    </div>
    <div className="unlock-links">
      <button type="button" className="text-btn" disabled={!!busy} onClick={()=>{setDigits('');setError('');setReset(true);}}>Forgot {kind} PIN?</button>
      {app && <button type="button" className="text-btn" disabled={!!busy} onClick={()=>{setDigits('');setError('');setConfirmExit(true);}}>Sign out</button>}
    </div>
  </div>;
}

export function PinDialog({uid,kind,mode,action,close,done,legacyIdentity,allowBio}) {
  if (allowBio && mode==='verify') return <Modal title="Locked chats" onClose={close}>
    <Unlock {...{uid,kind,done}}/>
  </Modal>;
  const title=mode==='setup'?'Create '+kind+' PIN':mode==='change'?'Change '+kind+' PIN':action;
  return <Modal title={title} onClose={close}>
    {mode==='enableBio' ? <p className="tool-note">Any strong biometric registered on this phone can unlock {kind==='app'?'Sandesh':'your locked chats'}. Your {kind} PIN will still work.</p>
      : kind==='chat' && <p className="tool-note">One chat PIN protects Locked chats on this device. Leaving the section locks it again.</p>}
    <PinForm {...{uid,kind,mode,done,legacyIdentity}} action={mode==='change'?'Save PIN':action}/>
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
  if(state==='loading') return <LoadingScreen label="Checking app lock"/>;
  return <main className="boot pin-boot unlock-page">
    {state==='locked' ? <Unlock uid={uid} kind="app" signOut={signOut} done={()=>{
      touchTab(); onPolicy(true); setState('open');
    }}/> : <><Logo size={56}/><p role="alert">Could not check your app lock.</p><button className="cta" onClick={()=>location.reload()}>Try again</button></>}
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
