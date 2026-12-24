import { useLayoutEffect, useRef, useState } from 'react';
import logo from '../public/sandesh.svg?raw';
import { createIntro, duration, titleFont } from './intro.js';
import './launch.css';

const reducedMotion = '(prefers-reduced-motion: reduce)';

export default function Launch() {
  const [done, setDone] = useState(() => matchMedia(reducedMotion).matches);
  const canvas = useRef(null);

  useLayoutEffect(() => {
    if (done) return;
    const finish = () => setDone(true);
    const root = document.getElementById('session');
    const motion = matchMedia(reducedMotion);
    const surface = canvas.current;
    const ctx = surface.getContext('2d');
    if (!ctx || !window.Path2D || motion.matches) return finish();

    const skip = event => { if (event.key === 'Escape') finish(); };
    let render;
    try {
      render = createIntro(logo);
    } catch {
      return finish();
    }

    document.fonts?.load(titleFont, 'Sandesh').catch(() => {});
    const start = performance.now();
    let frame;
    const draw = now => {
      const time = now - start;
      if (time >= duration) return finish();
      const w = surface.clientWidth, h = surface.clientHeight;
      if (!w || !h) return finish();
      // Cap the backing bitmap on high-DPI and ultra-wide displays.
      const ratio = Math.min(devicePixelRatio, 2.5, Math.sqrt(3500000 / (w * h)));
      const width = Math.round(w * ratio), height = Math.round(h * ratio);
      if (surface.width !== width || surface.height !== height) {
        surface.width = width;
        surface.height = height;
        ctx.setTransform(width / w, 0, 0, height / h, 0, 0);
      }
      render(ctx, w, h, time, document.documentElement.dataset.theme === 'dark');
      frame = requestAnimationFrame(draw);
    };
    root.inert = true;
    draw(start);
    window.addEventListener('keydown', skip);
    motion.addEventListener('change', finish);
    const timer = setTimeout(finish, duration + 300);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      root.inert = false;
      window.removeEventListener('keydown', skip);
      motion.removeEventListener('change', finish);
    };
  }, [done]);

  if (done) return null;
  return <canvas className="launch" ref={canvas} aria-hidden="true" onClick={() => setDone(true)} />;
}
