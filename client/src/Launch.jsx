import { useLayoutEffect, useState } from 'react';
import { Logo } from './ui.jsx';
import './launch.css';

// Each fold has its own lighting. The two faces of the lid meet edge-on
// above the pocket, then the inside passes behind the moving letter.
function Envelope() {
  return <>
    <div className="post-back">
      <svg className="post-lid inside" viewBox="0 0 320 128" focusable="false">
        <defs>
          <linearGradient id="post-lining" x2="0" y2="1">
            <stop stopColor="#035352" />
            <stop offset=".35" stopColor="#0b8b80" />
            <stop offset="1" stopColor="#32bc9d" />
          </linearGradient>
          <pattern id="post-weave" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
            <path d="M0 0V9" stroke="#c7ffe6" strokeOpacity=".24" strokeWidth="2" />
          </pattern>
          <path id="post-fold" d="M0 11Q0 0 12 0H308Q320 0 320 11L174 119Q160 129 146 119Z" />
        </defs>
        <use href="#post-fold" fill="url(#post-lining)" />
        <use href="#post-fold" fill="url(#post-weave)" />
        <path d="M6 10L147 113Q160 123 173 113L314 10" fill="none" stroke="#c3ffe3" strokeOpacity=".48" />
      </svg>
    </div>
    <div className="post-front">
      <svg className="post-pocket" viewBox="0 0 320 208" focusable="false">
        <defs>
          <linearGradient id="post-sides" x2="1" y2=".85">
            <stop stopColor="#11b39d" />
            <stop offset=".52" stopColor="#008682" />
            <stop offset="1" stopColor="#005c62" />
          </linearGradient>
          <linearGradient id="post-base" x2=".22" y2="1">
            <stop stopColor="#25baa2" />
            <stop offset=".62" stopColor="#009288" />
            <stop offset="1" stopColor="#007574" />
          </linearGradient>
        </defs>
        <path fill="url(#post-sides)" d="M0 10L160 125L320 10V194Q320 208 306 208H14Q0 208 0 194Z" />
        <path d="M1 11L160 126L319 11" fill="none" stroke="#b2fff1" strokeOpacity=".65" strokeWidth="2" />
        <path d="M1 196L144 89Q160 78 176 89L319 196Q319 208 306 208H14Q1 208 1 196Z" fill="#003e45" opacity=".19" />
        <path d="M1 198L145 94Q160 83 175 94L319 198Q317 208 306 208H14Q3 208 1 198Z" fill="url(#post-base)" />
        <path d="M3 197L145 94Q160 83 175 94L317 197" fill="none" stroke="#b1ffe5" strokeOpacity=".55" strokeWidth="1.5" />
      </svg>
      <div className="post-lid outside">
        <svg viewBox="0 0 320 128" focusable="false">
          <defs>
            <linearGradient id="post-face" x1="0" y1="0" x2=".85" y2=".8">
              <stop stopColor="#35c8a8" />
              <stop offset=".46" stopColor="#00968b" />
              <stop offset="1" stopColor="#006f73" />
            </linearGradient>
          </defs>
          <use href="#post-fold" fill="url(#post-face)" />
          <path d="M3 11L146 117Q160 127 174 117L317 11" fill="none" stroke="#a7ffe2" strokeOpacity=".48" strokeWidth="1.5" />
        </svg>
        <span className="post-foil" />
      </div>
    </div>
  </>;
}

export default function Launch() {
  const [done, setDone] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useLayoutEffect(() => {
    if (done) return;
    const root = document.getElementById('session');
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    root.inert = true;
    const finish = () => setDone(true);
    const skip = event => { if (event.key === 'Escape') finish(); };
    window.addEventListener('keydown', skip);
    motion.addEventListener('change', finish);
    const timer = setTimeout(finish, 2800);
    return () => {
      clearTimeout(timer);
      root.inert = false;
      window.removeEventListener('keydown', skip);
      motion.removeEventListener('change', finish);
    };
  }, [done]);

  if (done) return null;
  return <div className="launch" aria-hidden="true" onClick={() => setDone(true)}
    onAnimationEnd={event => { if (event.target === event.currentTarget) setDone(true); }}>
    <div className="post-scene">
      <Envelope />
      <div className="post-letter">
        <div className="post-paper" />
        <div className="post-signature">
          <Logo size={64} decorative />
          <span>Sandesh</span>
        </div>
      </div>
    </div>
  </div>;
}
