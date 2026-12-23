import { useLayoutEffect, useState } from 'react';
import { Logo } from './ui.jsx';
import './launch.css';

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
    const timer = setTimeout(finish, 2350);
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
    <div className="launch-lockup">
      <div className="launch-brand">
        <Logo size={80} decorative />
        <span>Sandesh</span>
      </div>
    </div>
  </div>;
}
