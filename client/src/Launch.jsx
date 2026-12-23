import { useEffect, useState } from 'react';
import './launch.css';

// The same silhouette as sandesh.svg, separated at the natural folds for motion.
function Pigeon() {
  return <svg className="launch-bird" viewBox="139 153 976 976" focusable="false">
    <g className="launch-head">
      <path d="M552 439 C528 423 509 390 509 354 C509 265 607 189 712 189 C905 189 1030 421 1030 663 C1030 774 1006 871 958 930 C1008 710 902 473 636 491 L618 470 C632 449 660 433 692 426 C741 414 765 379 759 338 C755 310 733 290 706 290 C674 290 653 316 648 352 C638 418 575 423 552 439Z" />
      <path d="M541 454Q578 458 605 481Q557 495 513 522Q514 483 541 454Z" />
    </g>
    <g className="launch-feathers">
      <path d="M241 1038Q396 915 554 855L484 759L251 872Z" />
      <path fill="var(--tail)" d="M316 1056 C401 968 506 898 606 857 L890 647 C929 714 947 778 943 843 C937 979 841 1075 686 1089 C566 1100 421 1087 316 1056Z" />
    </g>
    <path className="launch-wing" d="M241 1038 C230 982 224 947 224 901 C224 698 457 517 652 517 C754 517 843 567 890 647 C861 777 743 858 604 858 C547 858 510 847 461 847 C340 847 252 924 241 1038Z" />
  </svg>;
}

export default function Launch() {
  const [done, setDone] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (done) return;
    const root = document.getElementById('session');
    root.inert = true;
    const skip = event => { if (event.key === 'Escape') setDone(true); };
    window.addEventListener('keydown', skip);
    const timer = setTimeout(() => setDone(true), 2800);
    return () => {
      clearTimeout(timer);
      root.inert = false;
      window.removeEventListener('keydown', skip);
    };
  }, [done]);
  if (done) return null;
  return <div className="launch" aria-hidden="true" onClick={() => setDone(true)} onAnimationEnd={event => {
    if (event.target === event.currentTarget) setDone(true);
  }}>
    <div className="launch-wake" />
    <div className="launch-paper">
      <div className="launch-brand">
        <div className="launch-flight">
          <svg className="launch-trail" viewBox="0 0 760 300" focusable="false">
            <path pathLength="1" d="M-12 255 C155 259 290 16 227 67 C160 121 289 228 380 150" />
          </svg>
          <Pigeon />
        </div>
        <span className="launch-name">{[...'Sandesh'].map((letter, i) =>
          <span key={i} style={{ '--i': i }}>{letter}</span>)}</span>
      </div>
    </div>
  </div>;
}
