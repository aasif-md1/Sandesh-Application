import { usePhoneBack } from './mobile.js';
import { useLayoutEffect, useRef } from 'react';
import { ArrowLeft, ChevronRight, Image as ImageIcon, X } from 'lucide-react';
import { selection, surface } from './wallpaper.js';
import './panels.css';

export function SidePanel({ title, back, close, children, right = false }) {
  const panel = useRef();
  const navigate = useRef();
  navigate.current = back || close;
  usePhoneBack(30, back || close);

  useLayoutEffect(() => {
    const opener = document.activeElement;
    const node = panel.current;
    const escape = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      if (node.contains(event.target) || event.target === document.body) {
        event.preventDefault();
        navigate.current();
      }
    };
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('keydown', escape);
      if (node.contains(document.activeElement)) {
        requestAnimationFrame(() => {
          if (document.activeElement === document.body) opener?.focus({ preventScroll: true });
        });
      }
    };
  }, []);
  useLayoutEffect(() => { panel.current.querySelector('header button')?.focus({ preventScroll: true }); }, [title]);

  return <aside ref={panel} aria-label={title} className={'detail-panel ' + (right ? 'room-panel' : 'user-panel')}>
    <header className="panel-title">
      <button className="ib panel-back" aria-label={back ? 'Back' : right ? 'Back to chat' : 'Back to chats'} onClick={back || close}>
        <ArrowLeft size={21} />
      </button>
      <h2>{title}</h2>
      {back && <button className="ib panel-close" aria-label="Close panel" onClick={close}><X size={19} /></button>}
    </header>
    <div className="panel-body" key={title}>{children}</div>
  </aside>;
}

export function PanelLink({ icon: Icon, label, hint, onClick, children }) {
  return <button className="panel-link" aria-label={label} onClick={onClick}>
    {Icon && <Icon size={21} strokeWidth={1.75} />}
    <span><b>{label}</b>{hint && <small>{hint}</small>}</span>
    {children}
    <ChevronRight size={17} />
  </button>;
}

export function WallpaperLink({ value, onClick, inherited }) {
  const wall = selection(value);
  return <PanelLink icon={ImageIcon} label="Chat wallpaper"
    hint={(inherited ? 'Default · ' : '') + wall.name} onClick={onClick}>
    <span className="wall-surface panel-swatch" aria-hidden="true" style={surface(wall, true)} />
  </PanelLink>;
}
