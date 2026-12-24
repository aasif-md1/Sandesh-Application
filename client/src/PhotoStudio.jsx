import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Check, ChevronLeft, Crop, FlipHorizontal2, Loader2, Pencil,
  Redo2, RotateCw, SendHorizontal, SlidersHorizontal, Smile, SwitchCamera, Trash2, Type, Undo2, X } from 'lucide-react';
import { usePhoneBack } from './mobile.js';
import { aspectBox, cropBox, ink, renderPhoto } from './photoEdits.js';
import { encodePhoto } from './photos.js';
import './studio.css';

const colors = ['#ffffff','#111827','#fd5b64','#ffcb47','#20d4a0','#48acff','#bc85ff'];
const filters = [['Mono','grayscale(1)'],['Warm','sepia(.32) saturate(1.18)'],['Vivid','saturate(1.45) contrast(1.06)'],['Bright','brightness(1.18)'],['Soft','contrast(.85) brightness(1.08)']];
const stickers = ['❤️','😂','🥰','😎','🙌','✨','🔥','🌻','🎉','👍','📍','🫶'];
const tools = [['crop', Crop, 'Crop'], ['pen', Pencil, 'Draw'], ['text',Type,'Text'], ['emoji', Smile,'Stickers'], ['filter',SlidersHorizontal,'Filters']];
const inset = {x:.06, y:.06, w:.88, h:.88};
const unit = n => Math.min(1, Math.max(0, n));

function Icon({ label, icon: IconType, ...props }) {
  return <button type="button" aria-label={label} title={label} {...props}><IconType size={21} strokeWidth={1.85}/></button>;
}

export function CameraView({ onPhoto, close }) {
  const video = useRef();
  const [front, setFront] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  usePhoneBack(65, close);
  useEffect(() => {
    let alive = true, stream;
    const stop = () => stream?.getTracks().forEach(t => t.stop());
    const hide = () => { if (document.hidden && stream) { stop(); close(); } };
    document.addEventListener('visibilitychange', hide);
    setReady(false);
    setError('');
    (async () => {
      stream = await navigator.mediaDevices.getUserMedia({ audio:false, video:{
        facingMode: { ideal:front ? 'user' : 'environment' }, width:{ideal:1920}, height:{ideal:1440}
      }});
      if (!alive) return stop();
      if (document.hidden) { stop(); return close(); }
      video.current.srcObject = stream;
      await video.current.play();
    })().catch(() => {
      stop();
      if (alive) setError('Camera unavailable. Check camera permission or choose a photo from your gallery.');
    });
    return () => { alive = false; stop(); document.removeEventListener('visibilitychange',hide); };
  }, [front]);
  const take = () => {
    const v = video.current;
    if (!v?.videoWidth) return;
    const frame = document.createElement('canvas');
    const scale = Math.min(1,1920 / Math.max(v.videoWidth,v.videoHeight));
    frame.width = v.videoWidth * scale;
    frame.height = v.videoHeight * scale;
    frame.getContext('2d').drawImage(v,0,0,frame.width,frame.height);
    try { onPhoto(encodePhoto(frame)); } catch (e) { setError(e.message); }
  };
  return createPortal(<div role="dialog" aria-modal="true" aria-label="Camera" className="studio camera-view"
    onKeyDown={e => { if (e.key === 'Escape') close(); }}>
    <div className="studio-row"><Icon autoFocus label="Close camera" icon={X} onClick={close}/></div>
    {error ? <p role="alert">{error}</p> : <video ref={video} muted playsInline autoPlay onPlaying={() => setReady(true)}
      style={{ transform:front ? 'scaleX(-1)' : undefined }}/>}
    <div className="studio-row"><span/><Icon icon={Camera} className="shutter" label="Take photo" disabled={!ready || !!error} onClick={take}/>
      <Icon label="Switch camera" icon={SwitchCamera} onClick={() => setFront(!front)}/></div>
  </div>,document.body);
}

export function PhotoStudio({ photos, caption, recipient, close, send, disabled }) {
  const [items,setItems] = useState(() => photos.map((src,i) => ({ src, caption:i ? '' : caption, edits:[], redo:[], id:i })));
  const [index,setIndex] = useState(0);
  const item = items[index];
  const [mode,setMode] = useState('');
  const [crop,setCrop] = useState(inset);
  const [color,setColor] = useState(colors[0]);
  const [size,setSize] = useState(.09);
  const [value,setValue] = useState('');
  const [position,setPosition] = useState({ x:.5, y:.5 });
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [ready,setReady] = useState(false);
  const [bounds,setBounds] = useState({});
  const [filter,setFilter] = useState('none');
  const drag = useRef();
  const canvas = useRef(), image = useRef(), area = useRef();
  const [weight,setWeight] = useState(.012);
  const text = mode === 'text' || mode === 'emoji';
  const change = patch => setItems(old => old.map((p,i) => i === index ? {...p,...patch} : p));
  const edit = op => change({ edits:[...item.edits, op], redo:[] });
  const reset = () => { setMode(''); setValue(''); setFilter('none'); setCrop(inset); setPosition({x:.5,y:.5}); drag.current = null; };
  const back = () => { if (!busy) mode ? reset() : close(); };
  usePhoneBack(65,back);
  useEffect(() => {
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); back(); } };
    window.addEventListener('keydown',key,true);
    return () => window.removeEventListener('keydown',key,true);
  });
  const layout = () => {
    const c = canvas.current, a = area.current;
    if (!a || !c) return;
    const ratio = Math.min(a.clientWidth/c.width, a.clientHeight/c.height);
    setBounds({width:c.width*ratio, height:c.height*ratio});
  };
  useLayoutEffect(() => {
    const watch = new ResizeObserver(layout);
    watch.observe(area.current);
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(() => {
    let live = true;
    const draw = () => {
      if (!live) return;
      renderPhoto(canvas.current, image.current, item.edits);
      layout();
      setReady(true);
    };
    if (image.current?.src === item.src && image.current.naturalWidth) draw();
    else {
      setReady(false);
      const next = image.current = new Image();
      next.onload = draw;
      next.onerror = () => { if (live) setError('Cannot open this photo.'); };
      next.src = item.src;
    }
    return () => { live = false; drag.current = null; };
  }, [item.src,item.edits]);
  const point = e => {
    const rect = canvas.current.getBoundingClientRect();
    return { x:unit((e.clientX - rect.left)/rect.width), y:unit((e.clientY - rect.top)/rect.height) };
  };
  const down = e => {
    if (!ready || !e.isPrimary || (!text && !['crop','pen'].includes(mode))) return;
    const p = point(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { start:p, crop, handle:e.target.dataset.handle || 'move', points:[p] };
    if (text) setPosition(p);
    if (mode === 'pen') ink(canvas.current.getContext('2d'), [p],color,weight);
  };
  const move = e => {
    const d = drag.current;
    if (!d || !e.isPrimary) return;
    const p = point(e);
    if (mode === 'crop') setCrop(cropBox(d.crop,d.handle,p.x-d.start.x,p.y-d.start.y));
    if (text) setPosition(p);
    if (mode === 'pen') {
      ink(canvas.current.getContext('2d'),[d.points.at(-1),p],color,weight);
      d.points.push(p);
    }
  };
  const up = e => {
    if (!e.isPrimary || !drag.current) return;
    if (mode === 'pen') edit({type:'pen',points:drag.current.points,color,weight});
    drag.current = null;
  };
  const apply = () => {
    if (mode === 'crop') edit({ type:'crop',...crop });
    if (text && value.trim()) edit({ type:'text',...position,value,color,size });
    if (mode === 'filter' && filter !== 'none') edit({type:'filter',value:filter});
    reset();
  };
  const choose = i => { reset(); setError(''); setIndex(i); };
  const submit = async () => {
    if (!ready || busy || disabled) return;
    setBusy(true);
    setError('');
    try {
      // Only remove a photo after the server confirms its encrypted packet.
      const work = [...items];
      const output = document.createElement('canvas');
      while (work.length) {
        const next = work[0];
        let image = next.src;
        if (next.edits.length) {
          const source = new Image();
          source.src = next.src;
          await source.decode();
          renderPhoto(output, source, next.edits);
          image = encodePhoto(output);
        }
        const ok = await send({image, text:next.caption}, work.length === items.length);
        if (!ok) { setError('Could not confirm sending. Check your connection and chat before retrying.'); return; }
        work.shift();
        if (!work.length) return close();
        setItems([...work]);
        choose(0);
      }
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const cropStyle = {
    left:crop.x*100+'%',top:crop.y*100+'%',width:crop.w*100+'%',height:crop.h*100+'%'
  };
  return createPortal(<div className="studio" role="dialog" aria-label="Edit photos" aria-modal="true">
    <header className="studio-row">
      <Icon label={mode ? 'Back to preview' : 'Close editor'} icon={mode ? ChevronLeft : X} disabled={busy} autoFocus onClick={back}/>
      <strong>{mode ? tools.find(t => t[0] === mode)[2] : recipient}</strong>
      <Icon icon={Undo2} label="Undo" disabled={!item.edits.length || busy} onClick={() => {
        change({ edits:item.edits.slice(0,-1), redo:[...item.redo,item.edits.at(-1)] }); setCrop(inset);
      }}/>
      <Icon icon={Redo2} label="Redo" disabled={!item.redo.length || busy} onClick={() => {
        change({ edits:[...item.edits,item.redo.at(-1)], redo:item.redo.slice(0,-1) }); setCrop(inset);
      }}/>
      {mode ? <Icon label="Apply edit" className="studio-confirm" icon={Check} onClick={apply} disabled={!ready || (text && !value.trim())}/>
        : items.length > 1 && <Icon label="Remove photo" disabled={busy} icon={Trash2} onClick={() => {
          setItems(items.filter(p => p !== item)); choose(Math.min(items.length-2,index));
        }}/>}
    </header>
    {!mode && <div className="studio-tools">{tools.map(([key,Tool,label]) =>
      <button key={key} disabled={busy || !ready} onClick={() => {setMode(key);setSize(key === 'emoji' ? .2 : .09);}}>
        <Tool size={20}/>{label}
      </button>)}</div>}
    <div className="studio-area" ref={area}>
      <div className={'studio-frame ' + mode} style={bounds} onPointerDown={down} onPointerMove={move}
        onPointerUp={up} onPointerCancel={up}>
        <canvas ref={canvas} style={{filter,visibility:ready ? 'visible':'hidden'}}/>
        {mode === 'crop' && <div className="crop-shade"><div style={cropStyle}/></div>}
        {mode === 'crop' && <div className="studio-crop" style={cropStyle}>{['tl','tr','bl','br'].map(c => <i key={c} data-handle={c}/>)}</div>}
        {text && <b style={{color, fontSize:size*Math.min(bounds.width||0,bounds.height||0),
          top:position.y*100+'%',left:position.x*100+'%'}}>{value}</b>}
      </div>
      {!ready && <Loader2 className="spin"/>}
    </div>
    <div className="studio-controls">
      {error && <p role="alert">{error}</p>}
      {disabled && !busy && <p role="status">Waiting for a connection to send…</p>}
      {mode === 'crop' && <div className="studio-row">
        <Icon label="Rotate right" icon={RotateCw} onClick={() => { edit({type:'rotate'});setCrop(inset); }}/>
        <Icon label="Flip horizontally" icon={FlipHorizontal2} onClick={() => edit({type:'mirror'})}/>
        <button onClick={() => setCrop(inset)}>Free</button>
        {[[1,1],[4,5],[16,9]].map(([w,h]) => <button key={w} onClick={() => setCrop(aspectBox(canvas.current.width,canvas.current.height,w/h))}>{w}:{h}</button>)}
      </div>}
      {mode === 'filter' && <div className="studio-row filters">{[['Original','none'],...filters].map(([label,v]) =>
        <button key={label} aria-pressed={v===filter} onClick={() => setFilter(v)}>{label}</button>)}</div>}
      {(mode === 'pen' || text) && <>
        {mode === 'text' && <input autoFocus value={value} maxLength={60} placeholder="Type, then drag on photo"
          aria-label="Photo text" onChange={e => setValue(e.target.value)}/>}
        {mode === 'emoji' ? <div className="studio-row stickers">{stickers.map(s =>
          <button key={s} onClick={() => setValue(s)}>{s}</button>)}</div>
          : <div className="studio-row swatches">{colors.map(c => <button key={c} aria-label={'Color '+c} aria-pressed={color===c}
              onClick={() => setColor(c)}><i style={{background:c}}/></button>)}</div>}
        <input aria-label={text?'Text or sticker size':'Brush width'} type="range" min={text ? .04 : .004} max={text ? .42 : .06}
          step=".002" value={text ? size : weight} onChange={e => (text ? setSize : setWeight)(Number(e.target.value))}/>
      </>}
      {!mode && <>
        {items.length > 1 && <div className="studio-row thumbnails">
          {items.map((p,i) => <button key={p.id} disabled={busy} aria-pressed={index===i} onClick={() => choose(i)}>
            <img src={p.src} alt={'Photo '+(i+1)}/>{!!p.edits.length && <Check size={14}/>}
          </button>)}
        </div>}
        <div className="studio-row studio-caption">
          <input aria-label="Photo caption" placeholder="Add a caption…" maxLength={2000} value={item.caption}
            disabled={busy} onChange={e => change({caption:e.target.value})}/>
          <Icon label={'Send '+(items.length === 1 ? 'photo' : items.length+' photos')} className="studio-confirm"
            icon={busy ? Loader2 : SendHorizontal} disabled={busy || !ready || disabled} onClick={submit}/>
        </div>
      </>}
    </div>
  </div>,document.body);
}
