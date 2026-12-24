import { android, useAlertState, changePhoneAlerts, openAlertSettings } from './mobile.js';
import { changeDevicePassword } from './vault.js';
import { SettingsHome, ChatPreferences, phoneTitle } from './PhoneSettings.jsx';
import HistoryStorage from './HistoryStorage.jsx';
import Wallpapers from './Wallpapers.jsx';
import { acceptedTypes, preparePhoto } from './photos.js';
import { useState, useRef, useEffect } from 'react';
import {
  ChevronRight,
  Palette,
  MessageSquare,
  Bell,
  SlidersHorizontal,
  Shield,
  Sun,
  Moon,
  Monitor,
  LogOut,
  Check,
  RefreshCw,
  Camera,
  Image as ImageIcon,
  Copy
} from 'lucide-react';
import { api, errMsg } from './api.js';
import { selection, surface } from './wallpaper.js';
import { SidePanel, PanelLink } from './SidePanel.jsx';
import { Avatar, GRAD, copyText } from './ui.jsx';

const Switch = ({ on, set, label, hint }) => (
  <label className="srow">
    <span>
      <b>{label}</b>
      {hint && <small>{hint}</small>}
    </span>
    <button type="button"
      role="switch"
      aria-label={label}
      aria-checked={on}
      className={`sw ${on ? 'on' : ''}`}
      onClick={() => set(!on)}
    >
      <i />
    </button>
  </label>
);

const ACC = {
  teal: 'Sandesh Teal',
  green: 'Emerald',
  indigo: 'Indigo',
  sky: 'Sky',
  amber: 'Amber',
  rose: 'Rose',
  violet: 'Violet',
};


const TABS = [
  ['look', 'Appearance', Palette, 'Theme, accent colour and text size'],
  ['wallpaper', 'Wallpapers', ImageIcon, 'Default chat background'],
  ['chat', 'Chats', MessageSquare, 'Typing, previews and sending'],
  ['notif', 'Notifications', Bell, android ? 'Message alerts and sounds' : 'Sound and desktop alerts'],
  ['account', 'Account', Shield],
];

function Devices({ current, unlink, notify, onSync }) {
  const [devices, setDevices] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    api.get('/me/devices').then(r => setDevices(r.data)).catch(e => setError(errMsg(e)));
  }, []);
  const remove = async curve => {
    if (!window.confirm('Unlink this device? It will miss pending and future deliveries. Its saved history stays on it.')) return;
    try {
      await unlink(curve);
      setDevices(list => list.filter(d => d.curve !== curve));
      notify('Device unlinked.');
    } catch (e) { setError(errMsg(e)); }
  };
  return <section className="stack">
    <b>Linked devices · {devices.length}/5</b>
    <small>New messages arrive on all linked devices. Transfer earlier chats before clearing {android ? 'app' : 'site'} data. Keep the device with your history open.</small>
    {onSync && <button className="cta slim" disabled={devices.length < 2} onClick={onSync}>
      <RefreshCw size={16} /> Sync history to this device
    </button>}
    {error && <small role="alert">{error}</small>}
    {devices.map(({ curve }) => <div className="srow" key={curve}>
      <div><b>{current === curve ? 'This device' : 'Linked device'}</b>
        <small><code>{curve.slice(0, 12)}…{curve.slice(-5)}</code></small></div>
      {current !== curve && <button className="danger" onClick={() => remove(curve)}>Unlink</button>}
    </div>)}
  </section>;
}

export default function Settings({ onLock, historyStorage, device, unlink, onSync, pendingSync, accountOnly, profileOnly, me, setMe, s, set, onClose, onLogout, notify }) {
  const alerts = useAlertState();
  const [query, search] = useState('');
  const [parent, setParent] = useState(null);
  const [tab, setTab] = useState(accountOnly ? 'account' : profileOnly ? 'profile' : null);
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


  const choosePhoto = async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setBusy(true);
    try {
      const image = await preparePhoto(file, true);
      setP(prev => ({ ...prev, avatar: image }));
    } catch (err) { notify(err.message); }
    finally { setBusy(false); }
  };

  const save = async () => {
    setBusy(true);
    try {
      const { data } = await api.patch('/me', { name: p.name, bio: p.bio, color: p.color, ...(p.avatar !== me.avatar && { avatar: p.avatar }) });
      setMe(data);
      setP({ name: data.name, bio: data.bio || '', avatar: data.avatar || '', color: data.color, userCode: data.userCode });
      notify('Profile updated.');
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const regenerateCode = async () => {
    if (!window.confirm('Replace your chat code? The old code will stop working. Existing chats will stay open.')) return;
    setRegenBusy(true);
    try {
      const { data } = await api.post('/me/regenerate-code');
      setP((prev) => ({ ...prev, userCode: data.userCode }));
      setMe((prev) => ({ ...prev, userCode: data.userCode }));
      notify('Your chat code has changed.');
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setRegenBusy(false);
    }
  };

  const copyCode = async () => {
    const text = `@${me.username} #${me.userCode}`;
    if (!await copyText(text, notify)) return;
    setCodeCopied(true);

    setTimeout(() => setCodeCopied(false), 2000);
  };

  const desktop = async (on) => {
    if (on && !('Notification' in window)) return notify('This browser does not support notifications.');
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

  const profile = tab === 'profile';
  const allAccount = tab === 'account' && (!android || accountOnly);
  const title = profile ? 'Profile' : (android && phoneTitle(tab)) || TABS.find(([id]) => id === tab)?.[1] || 'Settings';
  const back = tab && !profileOnly && !accountOnly ? () => { setTab(parent); setParent(null); } : null;
  const dirty = p.name !== me.name || p.bio !== (me.bio || '') || p.avatar !== (me.avatar || '') || p.color !== me.color;
  return (
    <SidePanel title={title} back={back} close={onClose}>
      {pendingSync && <button className="cta slim" onClick={onClose}>Review history sync request</button>}
      {!tab && android && <SettingsHome me={me} go={setTab} query={query} search={search}
        copyCode={copyCode} copied={codeCopied} />}
      {!tab && !android && <>
        <button className="profile-link" onClick={() => setTab('profile')}>
          <Avatar name={me.name} color={me.color} avatar={me.avatar} size={58} />
          <span><b>{me.name}</b><small>@{me.username}</small></span>
          <ChevronRight size={19} />
        </button>
        <section className="panel-section">
          <h3>Preferences</h3>
          {TABS.slice(0, 4).map(([id, label, Icon, hint]) =>
            <PanelLink key={id} icon={Icon} label={label} hint={hint} onClick={() => setTab(id)}>
              {id === 'wallpaper' && <span className="wall-surface panel-swatch" style={surface(selection(s), true)} />}
            </PanelLink>
          )}
        </section>
        <section className="panel-section">
          <h3>Security</h3>
          <PanelLink label="Account" icon={Shield} hint="Privacy, lock, backups and linked devices" onClick={() => setTab('account')} />
        </section>
      </>}

      {profile && <>
        <section className="profile-top">
          <button aria-label="Change profile picture" className="avatar-edit-box"
            disabled={busy} onClick={() => fileRef.current?.click()}>
            <Avatar name={p.name || me.name} color={p.color} avatar={p.avatar} size={100} />
            <span className="avatar-edit-badge"><Camera size={17} /></span>
          </button>
          <input type="file" hidden ref={fileRef} onChange={choosePhoto} accept={acceptedTypes} />
          <b>@{me.username}</b>
          <div className="photo-actions">
            <button className="text-btn" disabled={busy} onClick={() => fileRef.current?.click()}>
              {p.avatar ? 'Change photo' : 'Upload photo'}
            </button>
            {p.avatar && <button className="text-btn danger-text" disabled={busy}
              onClick={() => setP({ ...p, avatar: '' })}>Remove</button>}
          </div>
          {!p.avatar && <div className="swatches" role="group" aria-label="Avatar colour">
            {GRAD.map(([bg, fg], i) => (
              <button key={i} aria-label={`Avatar colour ${i + 1}`} aria-pressed={p.color === i}
                onClick={() => setP({ ...p, color: i })} style={{ background: bg, color: fg }}>
                {p.color === i && <Check size={17} strokeWidth={2.4} />}
              </button>
            ))}
          </div>}
        </section>
        <form className="stack" onSubmit={e => { e.preventDefault(); if (dirty && !busy && p.name.trim()) save(); }}>
          <label className="lbl">Display name
            <input className="inp" value={p.name} required maxLength={40} disabled={busy}
              onChange={e => setP({ ...p, name: e.target.value })} />
          </label>
          <label className="lbl">About
            <textarea className="inp" rows={2} maxLength={140} disabled={busy} value={p.bio}
              onChange={e => setP({ ...p, bio: e.target.value })} placeholder="Add a short bio" />
          </label>
          <button className="cta slim" disabled={busy || !dirty || !p.name.trim()}>
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </form>
        <section className="panel-section profile-code">
          <h3>Your chat code</h3>
          <button onClick={copyCode} className="code" aria-label="Copy username and chat code">
            <b>#{p.userCode || me.userCode}</b>
            {codeCopied ? <Check size={17} /> : <Copy size={17} />}
            {codeCopied ? 'Copied' : 'Copy'}
          </button>
          <small>Share your username and code with people you want to chat with.</small>
          <button className="text-btn" onClick={regenerateCode} disabled={regenBusy}>
            <RefreshCw size={15} /> Change code
          </button>
        </section>
      </>}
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
                    aria-pressed={s.theme === k}
                    className={s.theme === k ? 'on' : ''}
                    onClick={() => set({ theme: k })}
                  >
                    <I size={22} strokeWidth={1.5} />
                    {l}
                  </button>
                ))}
              </div>

              <div className="lbl">Accent colour</div>
              <div className="accents">
                {Object.entries(ACC).map(([k, l]) => (
                  <button
                    key={k}
                    data-accent={k}
                    aria-pressed={s.accent === k}
                    className={s.accent === k ? 'on' : ''}
                    onClick={() => set({ accent: k })}
                  >
                    <i />
                    {l}
                  </button>
                ))}
              </div>

              {!android && <><div className="lbl">Text size</div>
              <div className="seg">
                {[
                  ['sm', 'Small'],
                  ['md', 'Medium'],
                  ['lg', 'Large'],
                ].map(([k, l]) => (
                  <button
                    key={k}
                    aria-pressed={s.size === k}
                    className={s.size === k ? 'on' : ''}
                    onClick={() => set({ size: k })}
                  >
                    {l}
                  </button>
                ))}
              </div></>}
            </>
          )}

          {/* CHAT WALLPAPERS TAB */}
          {tab === 'wallpaper' && <Wallpapers settings={s} save={set} />}

          {/* CHAT TAB */}
          {tab === 'chat' && android && <ChatPreferences s={s} set={set} Switch={Switch}
            go={id => { setParent('chat'); setTab(id); }} />}
          {tab === 'chat' && !android && (
            <>
            <Switch
              on={s.enterSend}
              set={(v) => set({ enterSend: v })}
              label="Press Enter to send"
              hint={s.enterSend ? 'Shift + Enter adds a new line' : 'Ctrl + Enter sends the message'}
            />
            <Switch on={s.previews} set={previews => set({ previews })} label="Message previews"
              hint="Show message text and drafts in your chat list" />
            {me.hideActivity ? <small className="tool-note">Typing is hidden by your account privacy setting.</small> :
              <Switch on={s.typing} set={typing => set({ typing })} label="Show when I’m typing"
                hint="Let others see when you’re writing in a chat" />}
            <small className="tool-note">Use Ctrl or ⌘ + K to find a chat. Paste a photo into the message field or drop it into the conversation.</small>
            </>
          )}

          {/* NOTIFICATION TAB */}
          {tab === 'notif' && (
            <>
              {android && <>
                <Switch on={alerts === 'on'} set={changePhoneAlerts} label="Message notifications"
                  hint={alerts === 'blocked' ? 'Tap to allow alerts in Android settings.' :
                    'Show a private alert for new messages. Muted chats stay silent.'}/>
              </>}
              <Switch
                on={s.sound}
                set={(v) => set({ sound: v })}
                label="Message sound"
                hint={android ? 'Play a sound when Sandesh is open' : 'Play a subtle chime when new messages arrive'}
              />
              {android && <PanelLink label="Sound and vibration" hint="Manage message alerts in Android settings"
                icon={SlidersHorizontal} onClick={openAlertSettings} />}
              {android && <small className="tool-note">Notifications hide names and message text. Alerts may be delayed when Android pauses Sandesh.</small>}
              {!android && <Switch
                on={s.desktop}
                set={desktop}
                label="Desktop notifications"
                hint="Receive banner alerts when the browser is minimized"
              />}
            </>
          )}

          {/* ACCOUNT TAB */}
          {tab === 'account' && (
            <>
              <div className="srow account-head">
                <Avatar name={me.name} color={me.color} avatar={me.avatar} size={48} />
                <div style={{ flex: 1 }}>
                  <b>{me.name}</b>
                  <small>@{me.username} • {me.email}</small>

                </div>
              </div>
              <small className="tool-note">Verified Gmail · Keep your recovery key safe for new devices and password resets.</small>
            </>
          )}
          {(tab === 'privacy' || allAccount) && (
            <>
              <Switch on={!!me.hideActivity} label="Hide my activity"
                hint="Hide online status, last seen, typing and read receipts across your devices"
                set={async hidden => {
                  try {
                    await api.patch('/me/activity', { hidden });
                    setMe(m => m && ({ ...m, hideActivity: hidden }));
                  } catch (e) { notify(errMsg(e)); }
                }} />
              {android && !me.hideActivity && <Switch on={s.typing} set={typing => set({ typing })}
                label="Typing indicator" hint="Let others see when you’re writing a message" />}
              <Switch on={!!s.autoLock} set={autoLock => set({ autoLock })} label="App lock"
                hint="Use your Sandesh password on this device. Locking clears unsent drafts." />
              {s.autoLock && <div className="lock-delay">
                <div role="group" aria-label="Lock delay">
                  {['immediate',1,3,5].map(value => <button key={value}
                    aria-pressed={s.lockMinutes === value} onClick={() => set({lockMinutes:value})}>
                    {value === 'immediate' ? 'Immediately' : value + ' min'}
                  </button>)}
                </div>
                <small>{s.lockMinutes === 'immediate' ? 'Locks when you leave Sandesh or reload.' :
                  'Locks after ' + s.lockMinutes + (s.lockMinutes === 1 ? ' minute' : ' minutes') + ' of inactivity.'}</small>
              </div>}
              {onLock && <button className="cta slim" onClick={onLock}>Lock {android ? 'Sandesh' : 'this browser'} now</button>}
            </>
          )}
          {(tab === 'backup' || allAccount) && historyStorage && <HistoryStorage {...historyStorage} />}
          {(tab === 'devices' || allAccount) && <Devices onSync={onSync} current={device} unlink={unlink} notify={notify} />}
          {tab === 'account' && (
            <>
              <form className="stack" autoComplete="off" onSubmit={async event => {
                event.preventDefault();
                const form = event.currentTarget;
                const fields = new FormData(form);
                if (fields.get('replacement') !== fields.get('confirmation')) return notify('Passwords do not match.');
                setBusy(true);
                try {
                  const { data } = await api.get('/me/encryption');
                  await changeDevicePassword(me, data, fields.get('current'), fields.get('replacement'));
                  form.reset();
                  notify('Device password updated for this device.');
                } catch (e) { notify(e.isAxiosError ? errMsg(e) : 'Check your current password and available storage.'); }
                finally { setBusy(false); }
              }}>
                <label className="lbl">Current device password
                  <input className="inp" name="current" type="password" autoComplete="off" required />
                </label>
                <label className="lbl">New password for this device
                  <input className="inp" name="replacement" type="password" autoComplete="off"
                    minLength={12} maxLength={256} placeholder="At least 12 characters" required />
                </label>
                <label className="lbl">Confirm new password
                  <input className="inp" name="confirmation" type="password" autoComplete="off" required />
                </label>
                <button className="cta slim" disabled={busy}>Change device password</button>
              </form>
              <button className="danger" onClick={() => onLogout(false)}>
                <LogOut size={18} strokeWidth={1.6} /> Sign out of Sandesh
              </button>
              <button className="danger" onClick={() => { if (window.confirm('Sign out of all your devices? This clears remembered sign-ins. Keep your recovery key and use Gmail next time.')) onLogout(true); }}>Sign out everywhere</button>
            </>
          )}
    </SidePanel>
  );
}
