import { useState } from 'react';
import { X, ZoomIn, Download, ExternalLink } from 'lucide-react';

export const GRAD = [
  ['#10b981', '#059669'], // Emerald WhatsApp
  ['#6366f1', '#4338ca'], // Royal Indigo
  ['#0ea5e9', '#0284c7'], // Ocean Cyan
  ['#f59e0b', '#d97706'], // Amber Gold
  ['#ec4899', '#db2777'], // Rose Pink
  ['#8b5cf6', '#7c3aed'], // Cyber Violet
];

export const hashColor = (s = '') => [...s].reduce((a, c) => a + c.charCodeAt(0), 0) % GRAD.length;

export function Avatar({ name = '?', color = 0, size = 46, online, avatar }) {
  const [a, b] = GRAD[(color ?? 0) % GRAD.length];
  const ini = (name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const [imgErr, setImgErr] = useState(false);

  return (
    <span
      className="avatar"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.38,
        background: avatar && !imgErr ? 'var(--panel2)' : `linear-gradient(135deg, ${a}, ${b})`,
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

export const Logo = ({ size = 40 }) => (
  <svg width={size} height={size} viewBox="0 0 40 40" aria-label="Sandesh">
    <defs>
      <linearGradient id="sandesh_grad" x1="0" y1="0" x2="1" y2="1">
        <stop stopColor="var(--a1, #10b981)" />
        <stop offset="1" stopColor="var(--a2, #059669)" />
      </linearGradient>
    </defs>
    <rect width="40" height="40" rx="12" fill="url(#sandesh_grad)" />
    <path
      d="M11 13.5c0-1.4 1.1-2.5 2.5-2.5h10c1.4 0 2.5 1.1 2.5 2.5v6c0 1.4-1.1 2.5-2.5 2.5H18l-4 3v-3c-1.7 0-3-1.1-3-2.5z"
      fill="#fff"
    />
    <path
      d="M28 17.5h.5c1.4 0 2.5 1.1 2.5 2.5v5.5c0 1.4-1.1 2.5-2.5 2.5H28v2.5l-3.5-2.5h-5c-1 0-1.8-.5-2.2-1.3"
      fill="#fff"
      opacity=".6"
    />
  </svg>
);

export const GoogleIcon = ({ size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24">
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.15z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
    />
  </svg>
);

export function Modal({ title, onClose, children, wide }) {
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <header>
          <h3>{title}</h3>
          <button className="ib" onClick={onClose} aria-label="Close">
            <X size={19} strokeWidth={1.6} />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

export function ImageLightbox({ src, alt, onClose }) {
  if (!src) return null;
  return (
    <div className="lightbox-scrim" onClick={onClose}>
      <div className="lightbox-card" onClick={(e) => e.stopPropagation()}>
        <header className="lightbox-head">
          <span>{alt || 'Photo'}</span>
          <div className="lightbox-actions">
            <a href={src} download="sandesh-image.png" className="ib sm" title="Download">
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
    </div>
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
    o.start();
    o.stop(c.currentTime + 0.26);
  } catch {}
}
