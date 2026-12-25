import { Skeleton } from './Loading.jsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, ChevronLeft, ChevronRight, Images, Loader2, SwitchCamera, X, Zap, ZapOff } from 'lucide-react';
import { android, listenGallery, shelfCommand, usePhoneBack } from './mobile.js';
import { encodePhoto } from './photos.js';
import './picker.css';

function Lens({ close, onPhoto, openGallery, strip, busy }) {
  const video = useRef();
  const [front,setFront] = useState(false);
  const [error,setError] = useState('');
  const [ready,setReady] = useState(false);
  const [light,setLight] = useState(null);
  const [attempt,retry] = useState(0);
  useEffect(() => {
    let alive = true, stream;
    const stop = () => stream?.getTracks().forEach(t => t.stop());
    const hide = () => { if (document.hidden && stream) { stop(); close(); } };
    document.addEventListener('visibilitychange', hide);
    setReady(false);
    setLight(null);
    setError('');
    (async () => {
      stream = await navigator.mediaDevices.getUserMedia({ audio:false, video:{
        facingMode:{ideal:front?'user':'environment'},width:{ideal:1920},height:{ideal:1440}
      }});
      if (!alive) return stop();
      if (document.hidden) { stop(); return close(); }
      const track = stream.getVideoTracks()[0];
      const v = video.current;
      v.srcObject = stream;
      v.muted = true;
      await v.play();
      if (!alive) return;
      if (track.getCapabilities?.().torch) setLight(false);
      const show = () => { if (alive && v.videoWidth) setReady(true); };
      if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(show);
      else show();
    })().catch(() => {
      stop();
      if (alive) setError('Couldn’t start the camera. Check access or choose a photo.');
    });
    return () => { alive = false; stop(); document.removeEventListener('visibilitychange',hide); };
  }, [front,attempt]);
  const torch = async () => {
    const track = video.current.srcObject?.getVideoTracks()[0];
    if (!track) return;
    try { await track.applyConstraints({advanced:[{torch:!light}]}); setLight(!light); }
    catch { setLight(null); }
  };
  const take = () => {
    const v = video.current;
    if (!v?.videoWidth || !ready || busy) return;
    // Match the visible cover area, including a mirrored selfie preview.
    const w = v.videoWidth, h = v.videoHeight;
    const ratio = v.clientWidth / v.clientHeight;
    const sw = Math.min(w,h*ratio), sh = Math.min(h,w/ratio);
    const frame = document.createElement('canvas');
    const scale = Math.min(1,1920 / Math.max(sw,sh));
    frame.width = Math.round(sw * scale);
    frame.height = Math.round(sh * scale);
    const ctx = frame.getContext('2d');
    if (front) { ctx.translate(frame.width,0); ctx.scale(-1,1); }
    ctx.drawImage(v,(w-sw)/2,(h-sh)/2,sw,sh,0,0,frame.width,frame.height);
    try { onPhoto([encodePhoto(frame)]); } catch (e) { setError(e.message); }
  };
  return <div className="lens">
    <div className="lens-view">
      <video ref={video} muted playsInline autoPlay disablePictureInPicture controls={false}
        style={{opacity:ready ? 1 : 0,transform:front?'scaleX(-1)':undefined}}/>
      {!ready && !error && <Skeleton kind="camera" count={1} label="Starting camera"/>}
      {error && <div className="lens-error" role="alert">{error}
        <button onClick={() => retry(i => i+1)}>Try again</button></div>}
      <div className="lens-top">
        <button autoFocus aria-label="Close camera" onClick={close}><X/></button>
        {light !== null && <button onClick={torch} aria-label="Torch" aria-pressed={light}>{light?<Zap fill="currentColor"/>:<ZapOff/>}</button>}
      </div>
      {strip}
    </div>
    <div className="lens-controls">
      <button onClick={openGallery} aria-label="Open gallery"><Images/></button>
      <button className="capture-photo" disabled={!ready || busy} onClick={take} aria-label="Take photo"/>
      <button aria-label="Switch camera" onClick={() => setFront(v=>!v)}><SwitchCamera/></button>
    </div>
  </div>;
}

export function MediaPicker({ initialCamera, recent, close, browse, onPhoto }) {
  const [camera,setCamera] = useState(initialCamera);
  const [status,setStatus] = useState(android ? 'loading':'web');
  const [entries,setEntries] = useState([]);
  const [selected,setSelected] = useState([]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const ready = useRef(onPhoto);
  ready.current = onPhoto;
  const back = useCallback(() => {
    if (camera !== initialCamera) setCamera(initialCamera);
    else close();
  },[camera, initialCamera,close]);
  usePhoneBack(65,back);
  useEffect(() => {
    if (!android) return;
    let photos = [], chunks = [];
    const timer = setTimeout(() => setStatus(s=>s==='loading' ? 'unavailable':s),6000);
    const dispose = listenGallery(data => {
      clearTimeout(timer);
      if (data.startsWith('thumb:')) {
        const [,id,jpeg] = data.split(':');
        setEntries(old => [...old,{id,src:'data:image/jpeg;base64,'+jpeg}]);
      } else if (data.startsWith('chunk:')) chunks.push(data.slice(6));
      else if (data === 'photo') { photos.push('data:image/jpeg;base64,'+chunks.join('')); chunks=[]; }
      else if (data === 'ready') { ready.current(photos); photos=[]; }
      else if (data === 'failed') {
        setError('Couldn’t open that photo. Try the system picker.');
        setBusy(false); photos=[]; chunks=[];
      } else setStatus(data);
    });
    return () => { clearTimeout(timer); dispose(); };
  },[]);
  const pick = ids => {
    if (busy || !ids.length) return;
    setBusy(true);
    setError('');
    shelfCommand('select:'+ids.join(','));
  };
  const toggle = id => {
    setError('');
    if (selected.includes(id)) setSelected(selected.filter(key=>key!==id));
    else if (selected.length < 4) setSelected([...selected,id]);
    else setError('Choose up to four photos.');
  };
  const previews = entries.map(({id,src},i) => {
    const order = selected.indexOf(id);
    return <button key={id} disabled={busy} aria-label={'Photo '+(i+1)} aria-pressed={order!==-1}
      onClick={() => camera ? pick([id]) : toggle(id)}>
      <img src={src} alt="" loading="lazy"/>{order!==-1 && <b>{order+1}</b>}
    </button>;
  });
  const grant = () => {
    setStatus('loading');
    shelfCommand('grant');
  };
  const needsAccess = status === 'permission' || status === 'denied';
  const strip = <div className="lens-roll">
    {previews.length ? previews : needsAccess ?
      <button className="enable-roll" onClick={grant}><Images size={18}/> Show recent photos</button> : null}
  </div>;
  return createPortal(<div className="media-picker" role="dialog" aria-modal="true" aria-label={camera?'Camera':'Gallery'}
    onKeyDown={e => { if (e.key === 'Escape') back(); }}>
    {camera ? <Lens close={back} busy={busy} strip={strip} openGallery={() => setCamera(false)} onPhoto={onPhoto}/> :
      <div className="gallery-sheet">
        <header>
          <button autoFocus aria-label="Close gallery" onClick={back}>{initialCamera?<ChevronLeft/>:<X/>}</button>
          <strong>{selected.length ? selected.length+' selected' : 'Gallery'}</strong>
          <button disabled={busy} onClick={browse}>Browse</button>
        </header>
        <div className="gallery-scroll">
          {needsAccess && <div className="gallery-grant">
            <Images size={26}/><strong>Your recent photos</strong>
            <p>Give Sandesh photo access to see thumbnails here, or use Browse to pick individual photos.</p>
            <button onClick={grant}>{status === 'denied' ? 'Try again' : 'Allow photo access'}</button>
          </div>}
          {status === 'loading' && !previews.length && <Skeleton kind="media" count={9} label="Opening gallery"/>}
          {status === 'unavailable' && <p>Use Browse to choose photos on this device.</p>}
          {status === 'done' && !previews.length && <p>No photos available. Take a photo or use Browse.</p>}
          <div className="gallery-grid">
            <button className="camera-cell" disabled={busy} onClick={()=>setCamera(true)}><Camera size={28}/>Camera</button>
            {!android && <button className="camera-cell" disabled={busy} onClick={browse}><Images size={26}/>Choose photos</button>}
            {previews}
          </div>
          {!!recent.length && <><h3>In this chat</h3><div className="gallery-grid">
            {recent.map(m => <button key={m._id} disabled={busy || !!selected.length} onClick={()=>onPhoto([m.image])}>
              <img src={m.image} loading="lazy" alt="Edit and share photo"/></button>)}
          </div></>}
        </div>
        {!!selected.length && <footer><div>{selected.map(id => <button key={id} disabled={busy}
          aria-label="Remove selection" onClick={()=>toggle(id)}><img alt="" src={entries.find(p=>p.id===id)?.src}/><X size={13}/></button>)}</div>
          <button className="gallery-next" onClick={()=>pick(selected)} disabled={busy}>Next <ChevronRight size={18}/></button>
        </footer>}
      </div>}
    {busy && <div className="gallery-busy"><Loader2 className="spin"/> Preparing photos…</div>}
    {error && <button className="gallery-error" role="alert" onClick={()=>setError('')}>{error}<X size={16}/></button>}
  </div>,document.body);
}
