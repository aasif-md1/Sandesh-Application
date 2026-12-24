import { Receipt } from './Receipt.jsx';
import { useRef, useState } from 'react';
import { Check, Eye, EyeOff, ImagePlus, Moon, Sun } from 'lucide-react';
import { acceptedTypes, preparePhoto } from './photos.js';
import { groups, selection, surface } from './wallpaper.js';
import './wallpapers.css';

const categoryFor = item => Object.keys(groups).find(group =>
  groups[group].some(design => design.id === item.id)) || 'Doodles';

export default function Wallpapers({ settings, override, save, reset }) {
  const active = selection(override || settings);
  const [draft, setDraft] = useState(active);
  const [group, setGroup] = useState(() => categoryFor(active));
  const [hideMessages, setHideMessages] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef();
  const changed = draft.id !== active.id || draft.strength !== active.strength ||
    (draft.id === 'custom' && draft.photo !== active.photo);
  const applied = !changed && (!reset || !!override);
  const choose = async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setBusy(true);
    setError('');
    try {
      setDraft(selection({ wallpaper: 'custom', customWallpaper: await preparePhoto(file) }));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  return <div className="wall-picker">
    <div className="wall-top">
      <div className="wall-surface wall-preview" style={surface(draft)}>
        <button type="button" className="wall-eye" onClick={() => setHideMessages(!hideMessages)}
          aria-label={hideMessages ? 'Show sample messages' : 'Hide sample messages'}>
          {hideMessages ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
        <div aria-hidden="true" className="wall-samples" style={{ visibility: hideMessages ? 'hidden' : 'visible' }}>
          <div className="row first"><div className="bub">Chai at five? <time>16:12</time></div></div>
          <div className="row first mine"><div className="bub">See you there! <time><span className="bubble-meta"><Receipt stage="read" />16:13</span></time></div></div>
        </div>
      </div>
      <div className="wall-toolbar">
        <div className="wall-adjust">
          <div><strong aria-live="polite">{draft.name}</strong>
            {!draft.color && <span>{draft.strength}%</span>}
          </div>
          {!draft.color && <label>
            <Moon size={14} aria-hidden="true" />
            <input aria-label="Wallpaper intensity" type="range" min="5" max="100" step="1" value={draft.strength}
              onChange={e => setDraft({ ...draft, strength: Number(e.target.value) })} />
            <Sun size={15} aria-hidden="true" />
          </label>}
        </div>
        <button className="cta slim" disabled={busy || applied}
          onClick={() => save({ wallpaper: draft.id, wallStrength: draft.strength, customWallpaper: draft.photo || '' })}>
          {applied ? <><Check size={16} /> Applied</> : 'Apply'}
        </button>
      </div>
    </div>
    <div role="group" aria-label="Wallpaper collections" className="wall-categories">
      {Object.keys(groups).map(name => <button key={name} aria-pressed={name === group}
        onClick={() => setGroup(name)}>{name}</button>)}
    </div>
    <div className={'wall-options' + (group === 'Solids' ? ' colors' : '')}>
      {groups[group].map(item => <button key={item.id} disabled={busy} aria-pressed={draft.id === item.id}
        onClick={() => {
          setError('');
          setDraft(item.id === active.id ? active : item);
        }}>
        <span className="wall-surface wall-swatch" style={surface(item, true)}>
          {draft.id === item.id && <Check size={19} strokeWidth={3} />}
        </span>{item.name}
      </button>)}
    </div>
    <button className="wall-upload" onClick={() => input.current.click()} disabled={busy}>
      <ImagePlus size={18}/>{busy ? 'Opening photo…' : draft.id === 'custom' ? 'Change photo' : 'Choose your own photo'}
    </button>
    <input type="file" ref={input} hidden accept={acceptedTypes} onChange={choose} />
    {error && <small role="alert">{error}</small>}
    {reset && override && <button className="text-btn" onClick={reset}>Use default wallpaper</button>}
    <small>{reset ? 'Only you see this wallpaper on this device.' : 'Applies to chats on this browser unless you set a wallpaper for a specific chat.'}</small>
  </div>;
}
