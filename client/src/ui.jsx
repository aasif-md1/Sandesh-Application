import { android, saveFileToDevice, usePhoneBack } from './mobile.js';
import { isPhoto } from './photos.js';
import { createPortal } from 'react-dom';
import { useState, useEffect, useRef, useLayoutEffect } from 'react';
import { X, Download, ArrowLeft } from 'lucide-react';

export const GRAD = [
  ['#d2eee5', '#145d51'], ['#dfe5fc', '#364587'], ['#d4ebf9', '#24577c'],
  ['#ffebc9', '#82430e'], ['#fae0df', '#883c45'], ['#eae0f7', '#5b3983']
];

export const hashColor = (s = '') => [...s].reduce((a, c) => a + c.charCodeAt(0), 0) % GRAD.length;

export function Avatar({ name = '?', color = 0, size = 46, online, avatar }) {
  avatar = isPhoto(avatar) ? avatar : '';
  const [a, b] = GRAD[(color ?? 0) % GRAD.length];
  const ini = (name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const [imgErr, setImgErr] = useState(false);
  useEffect(() => setImgErr(false), [avatar]);

  return (
    <span
      className="avatar"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.35,
        background: avatar && !imgErr ? 'var(--panel2)' : a,
        color: b,
      }}
    >
      {avatar && !imgErr ? (
        <img
          src={avatar}
          alt={name}
          className="avatar-img"
          onError={() => setImgErr(true)}
        />
      ) : (
        ini
      )}
      {online && <i className="dot" />}
    </span>
  );
}

export const logoUrl = '/sandesh.svg?v=9';

export function Logo({ size = 40, decorative = false }) {
  return <img src={logoUrl} className="app-mark" width={size} height={size} alt={decorative ? '' : 'Sandesh'} />;
}

export async function copyText(text, notify) {
  try {
    await navigator.clipboard.writeText(text);
    notify('Copied to clipboard');
    return true;
  } catch {
    notify('Clipboard unavailable. Select the text to copy it.');
    return false;
  }
}

function useDialog(onClose) {
  const ref = useRef();
  const close = useRef(onClose);
  usePhoneBack(50, () => close.current());
  close.current = onClose;
  const opener = useRef(document.activeElement);
  useLayoutEffect(() => {
    const previous = opener.current;
    const root = document.getElementById('root');
    root.inert = true;
    const node = ref.current;
    const elements = () => [...node.querySelectorAll('button:enabled, input:enabled, textarea:enabled, a[href], summary, select:enabled')]
      .filter(item => item.getClientRects().length);
    if (!node.contains(document.activeElement)) elements()[0]?.focus();
    const handle = e => {
      if (e.key === 'Escape') close.current();
      if (e.key !== 'Tab') return;
      const items = elements();
      const index = items.indexOf(document.activeElement);
      if (index === -1 || (e.shiftKey ? index === 0 : index === items.length - 1)) {
        e.preventDefault();
        items[e.shiftKey ? items.length - 1 : 0]?.focus();
      }
    };
    node.addEventListener('keydown', handle);
    return () => {
      node.removeEventListener('keydown', handle);
      root.inert = false;
      previous?.focus({ preventScroll: true });
    };
  }, []);
  return ref;
}

export function Modal({ title, onClose, children, wide }) {
  const dialog = useDialog(onClose);
  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} ref={dialog} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h3>{title}</h3>
          <button className="ib" onClick={onClose} aria-label="Close">
            <X size={19} strokeWidth={1.6} />
          </button>
        </header>
        {children}
      </div>
    </div>, document.body
  );
}

export function ProfileViewer({photo,onClose}) {
  const dialog=useDialog(onClose);
  const start=useRef(null);
  function swipeDown(event) {
    const point=start.current, end=event.changedTouches[0];
    start.current=null;
    if (!point || !end) return;
    const dy=end.clientY-point.clientY;
    if (dy>90 && Math.abs(end.clientX-point.clientX)<dy/2) onClose();
  }
  return createPortal(<div className="profile-viewer" ref={dialog} role="dialog" aria-modal="true"
    aria-label="Profile photo" onContextMenu={e=>e.preventDefault()}>
    <header><button aria-label="Back" onClick={onClose}><ArrowLeft/></button><strong dir="auto">{photo.name}</strong></header>
    <div className="profile-stage" onTouchStart={e=>{start.current=e.touches.length===1 ? e.touches[0] : null;}}
      onTouchEnd={swipeDown} onTouchCancel={()=>{start.current=null;}}>
      <img draggable={false} src={photo.src} alt={photo.name}/>
    </div>
    <footer dir="ltr">@{photo.username}</footer>
  </div>,document.body);
}

export function ImageLightbox({ src, alt, onClose }) {
  const dialog = useDialog(onClose);
  if (!isPhoto(src)) return null;
  return createPortal(
    <div className="lightbox-scrim" onClick={onClose}>
      <div ref={dialog} role="dialog" aria-label="Photo" aria-modal="true" className="lightbox-card" onClick={(e) => e.stopPropagation()}>
        <header className="lightbox-head">
          <span>{alt || 'Photo'}</span>
          <div className="lightbox-actions">
            <a href={src} download={'sandesh-image.' + src.slice(11, src.indexOf(';'))} className="ib sm" title="Download"
              onClick={android ? async event => {
                event.preventDefault();
                const bytes = Uint8Array.from(atob(src.split(',')[1]), c => c.charCodeAt(0));
                if (!await saveFileToDevice(new Blob([bytes]), event.currentTarget.download)) window.alert('Photo was not saved.');
              } : undefined}>
              <Download size={18} />
            </a>
            <button className="ib sm" onClick={onClose} title="Close">
              <X size={18} />
            </button>
          </div>
        </header>
        <div className="lightbox-content">
          <img src={src} alt={alt || 'Full size photo'} />
        </div>
      </div>
    </div>, document.body
  );
}

export function beep() {
  try {
    const c = new (window.AudioContext || window.webkitAudioContext)();
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(880, c.currentTime);
    o.frequency.exponentialRampToValueAtTime(1320, c.currentTime + 0.09);
    g.gain.setValueAtTime(0.06, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.25);
    o.connect(g).connect(c.destination);
    o.onended = () => c.close();
    o.start();
    o.stop(c.currentTime + 0.26);
  } catch {}
}
