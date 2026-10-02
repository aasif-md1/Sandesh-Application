import { useState, useRef } from 'react';
import {
  User,
  Palette,
  MessageSquare,
  Bell,
  Shield,
  Sun,
  Moon,
  Monitor,
  LogOut,
  Check,
  RefreshCw,
  Camera,
  Image as ImageIcon,
  Copy,
  Sparkles,
  Upload
} from 'lucide-react';
import { api, errMsg } from './api.js';
import { Avatar, Modal, GRAD } from './ui.jsx';

const Switch = ({ on, set, label, hint }) => (
  <div className="srow">
    <div>
      <b>{label}</b>
      {hint && <small>{hint}</small>}
    </div>
    <button
      role="switch"
      aria-checked={on}
      className={`sw ${on ? 'on' : ''}`}
      onClick={() => set(!on)}
    >
      <i />
    </button>
  </div>
);

const ACC = {
  emerald: 'Emerald (WhatsApp)',
  indigo: 'Royal Indigo',
  sky: 'Ocean Cyan',
  amber: 'Amber Gold',
  rose: 'Rose Pink',
  violet: 'Cyber Violet',
};

const WALLPAPERS = [
  { id: 'doodle', name: 'WhatsApp Doodle', desc: 'Classic subtle pattern' },
  { id: 'emerald', name: 'Emerald Night', desc: 'Rich deep emerald glow' },
  { id: 'midnight', name: 'Midnight Mesh', desc: 'Dark starry gradient' },
  { id: 'cyber', name: 'Cyber Grid', desc: 'Futuristic grid vibe' },
  { id: 'sunset', name: 'Sunset Glow', desc: 'Warm ambient glow' },
  { id: 'minimal', name: 'Clean Solid', desc: 'No background pattern' },
  { id: 'custom', name: 'Custom Image', desc: 'Upload your own wallpaper' },
];

const TABS = [
  ['profile', 'Profile', User],
  ['look', 'Appearance', Palette],
  ['wallpaper', 'Wallpapers', ImageIcon],
  ['chat', 'Chats', MessageSquare],
  ['notif', 'Notifications', Bell],
  ['account', 'Account', Shield],
];

export default function Settings({ me, setMe, s, set, onClose, onLogout, notify }) {
  const [tab, setTab] = useState('profile');
  const [p, setP] = useState({
    name: me.name,
    bio: me.bio || '',
    color: me.color,
    avatar: me.avatar || '',
    userCode: me.userCode || ''
  });
  const [busy, setBusy] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const fileRef = useRef();
  const wallFileRef = useRef();

  const handleAvatarFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      notify('Photo must be less than 5MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setP((prev) => ({ ...prev, avatar: reader.result }));
    };
    reader.readAsDataURL(file);
  };

  const handleWallpaperFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      notify('Wallpaper must be less than 8MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      set({ wallpaper: 'custom', customWallpaper: reader.result });
      notify('Custom wallpaper applied!');
    };
    reader.readAsDataURL(file);
  };

  const save = async () => {
    setBusy(true);
    try {
      const { data } = await api.patch('/me', p);
      setMe(data);
      notify('Profile updated successfully!');
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const regenerateCode = async () => {
    setRegenBusy(true);
    try {
      const { data } = await api.post('/me/regenerate-code');
      setP((prev) => ({ ...prev, userCode: data.userCode }));
      setMe((prev) => ({ ...prev, userCode: data.userCode }));
      notify(`New Secret Code generated: #${data.userCode}`);
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setRegenBusy(false);
    }
  };

  const copyCode = () => {
    const text = `@${me.username} #${me.userCode}`;
    navigator.clipboard?.writeText(text);
    setCodeCopied(true);
    notify('Username and Secret Code copied!');
    setTimeout(() => setCodeCopied(false), 2000);
  };

  const desktop = async (on) => {
    if (
      on &&
      'Notification' in window &&
      Notification.permission !== 'granted' &&
      (await Notification.requestPermission()) !== 'granted'
    ) {
      return notify('Allow notifications in your browser to turn this on.');
    }
    set({ desktop: on });
  };

  return (
    <Modal title="Settings" onClose={onClose} wide>
      <div className="sgrid">
        <div className="snav">
          {TABS.map(([k, l, I]) => (
            <button
              key={k}
              className={tab === k ? 'on' : ''}
              onClick={() => setTab(k)}
            >
              <I size={18} strokeWidth={1.6} />
              {l}
            </button>
          ))}
        </div>

        <div className="sbody">
          {/* PROFILE TAB */}
          {tab === 'profile' && (
            <>
              {/* Profile Avatar Selection */}
              <div className="prof-card">
                <div
                  className="avatar-edit-box"
                  onClick={() => fileRef.current?.click()}
                  title="Click to change profile picture"
                >
                  <Avatar name={p.name} color={p.color} avatar={p.avatar} size={84} />
                  <div className="avatar-edit-badge">
                    <Camera size={18} />
                  </div>
                </div>
                <input
                  type="file"
                  ref={fileRef}
                  onChange={handleAvatarFile}
                  accept="image/*"
                  style={{ display: 'none' }}
                />
                <div className="prof-meta">
                  <b>{p.name || 'Your Profile'}</b>
                  <small>@{me.username} • {me.email}</small>
                  <div className="prof-avatar-btns">
                    <button
                      type="button"
                      className="cta slim outline-btn"
                      onClick={() => fileRef.current?.click()}
                    >
                      <Upload size={14} /> Upload photo
                    </button>
                    {p.avatar && (
                      <button
                        type="button"
                        className="text-btn danger-text"
                        onClick={() => setP({ ...p, avatar: '' })}
                      >
                        Remove photo
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Avatar Color Swatches if no custom photo */}
              {!p.avatar && (
                <div className="swatches-box">
                  <span className="lbl-sm">Or choose profile gradient:</span>
                  <div className="swatches">
                    {GRAD.map((g, i) => (
                      <button
                        key={i}
                        type="button"
                        aria-label={`Avatar colour ${i + 1}`}
                        onClick={() => setP({ ...p, color: i })}
                        style={{
                          background: `linear-gradient(135deg, ${g[0]}, ${g[1]})`,
                        }}
                      >
                        {p.color === i && <Check size={16} strokeWidth={2.4} />}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* WhatsApp-Style Secret Code Card */}
              <div className="secret-code-card">
                <div className="secret-code-head">
                  <Sparkles size={18} className="sparkle-icon" />
                  <div>
                    <b>WhatsApp-Style Secret Code</b>
                    <small>Required by anyone who wants to start a private chat with you.</small>
                  </div>
                </div>
                <div className="secret-code-actions">
                  <div className="secret-code-badge">
                    <span>#</span>
                    <b>{p.userCode || me.userCode}</b>
                  </div>
                  <button type="button" className="btn-copy" onClick={copyCode} title="Copy Code">
                    {codeCopied ? <Check size={16} /> : <Copy size={16} />}
                    <span>{codeCopied ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-regen"
                    onClick={regenerateCode}
                    disabled={regenBusy}
                    title="Generate new unique random code"
                  >
                    <RefreshCw size={15} className={regenBusy ? 'spin' : ''} />
                    <span>Change Code</span>
                  </button>
                </div>
              </div>

              <label className="lbl">
                Display Name
                <input
                  className="inp"
                  value={p.name}
                  maxLength={40}
                  onChange={(e) => setP({ ...p, name: e.target.value })}
                />
              </label>

              <label className="lbl">
                About / Bio
                <textarea
                  className="inp"
                  rows={2}
                  maxLength={140}
                  value={p.bio}
                  onChange={(e) => setP({ ...p, bio: e.target.value })}
                  placeholder="Hey there! I am using Sandesh."
                />
              </label>

              <label className="lbl">
                Username (Locked)
                <input className="inp" value={`@${me.username}`} disabled />
              </label>

              <button className="cta slim" onClick={save} disabled={busy}>
                {busy ? 'Saving…' : 'Save Changes'}
              </button>
            </>
          )}

          {/* APPEARANCE TAB */}
          {tab === 'look' && (
            <>
              <div className="lbl">Theme</div>
              <div className="themes">
                {[
                  ['light', 'Light', Sun],
                  ['dark', 'Dark', Moon],
                  ['system', 'System', Monitor],
                ].map(([k, l, I]) => (
                  <button
                    key={k}
                    className={s.theme === k ? 'on' : ''}
                    onClick={() => set({ theme: k })}
                  >
                    <I size={22} strokeWidth={1.5} />
                    {l}
                  </button>
                ))}
              </div>

              <div className="lbl">Accent Colour</div>
              <div className="accents">
                {Object.entries(ACC).map(([k, l]) => (
                  <button
                    key={k}
                    data-accent={k}
                    className={s.accent === k ? 'on' : ''}
                    onClick={() => set({ accent: k })}
                  >
                    <i />
                    {l}
                  </button>
                ))}
              </div>

              <div className="lbl">Text Size</div>
              <div className="seg">
                {[
                  ['sm', 'Small'],
                  ['md', 'Medium'],
                  ['lg', 'Large'],
                ].map(([k, l]) => (
                  <button
                    key={k}
                    className={s.size === k ? 'on' : ''}
                    onClick={() => set({ size: k })}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </>
          )}

          {/* CHAT WALLPAPERS TAB */}
          {tab === 'wallpaper' && (
            <>
              <div className="lbl">Choose Chat Wallpaper</div>
              <p className="muted">Personalize the background of all your chats with curated designs or your custom photo.</p>

              <div className="wallpaper-grid">
                {WALLPAPERS.map((w) => (
                  <button
                    key={w.id}
                    className={`wall-card ${s.wallpaper === w.id ? 'on' : ''}`}
                    onClick={() => {
                      if (w.id === 'custom') wallFileRef.current?.click();
                      else set({ wallpaper: w.id });
                    }}
                  >
                    <div className={`wall-thumb wall-thumb-${w.id}`} />
                    <div className="wall-info">
                      <b>{w.name}</b>
                      <small>{w.desc}</small>
                    </div>
                    {s.wallpaper === w.id && <Check size={18} className="wall-check" />}
                  </button>
                ))}
              </div>

              <input
                type="file"
                ref={wallFileRef}
                onChange={handleWallpaperFile}
                accept="image/*"
                style={{ display: 'none' }}
              />

              {s.wallpaper === 'custom' && (
                <div className="srow">
                  <div>
                    <b>Custom Wallpaper Active</b>
                    <small>Custom photo loaded for your chats</small>
                  </div>
                  <button
                    type="button"
                    className="cta slim"
                    onClick={() => wallFileRef.current?.click()}
                  >
                    Change Image
                  </button>
                </div>
              )}
            </>
          )}

          {/* CHAT TAB */}
          {tab === 'chat' && (
            <Switch
              on={s.enterSend}
              set={(v) => set({ enterSend: v })}
              label="Press Enter to send"
              hint={s.enterSend ? 'Shift + Enter adds a new line' : 'Ctrl + Enter sends the message'}
            />
          )}

          {/* NOTIFICATION TAB */}
          {tab === 'notif' && (
            <>
              <Switch
                on={s.sound}
                set={(v) => set({ sound: v })}
                label="Message sound"
                hint="Play a subtle chime when new messages arrive"
              />
              <Switch
                on={s.desktop}
                set={desktop}
                label="Desktop notifications"
                hint="Receive banner alerts when the browser is minimized"
              />
            </>
          )}

          {/* ACCOUNT TAB */}
          {tab === 'account' && (
            <>
              <div className="srow">
                <Avatar name={me.name} color={me.color} avatar={me.avatar} size={48} />
                <div style={{ flex: 1 }}>
                  <b>{me.name}</b>
                  <small>@{me.username} • {me.email}</small>
                  <small style={{ color: 'var(--a1)', marginTop: '4px' }}>Secret Code: #{me.userCode}</small>
                </div>
              </div>
              <button className="danger" onClick={onLogout}>
                <LogOut size={18} strokeWidth={1.6} /> Sign out of Sandesh
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
