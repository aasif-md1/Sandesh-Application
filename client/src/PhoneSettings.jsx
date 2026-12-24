import { Receipt } from './Receipt.jsx';
import { Bell, Check, Copy, DatabaseBackup, KeyRound, LockKeyhole,
  MessageCircle, MonitorSmartphone, Palette, Search, X } from 'lucide-react';
import { Avatar } from './ui.jsx';
import { PanelLink, WallpaperLink } from './SidePanel.jsx';
import { selection, surface } from './wallpaper.js';
import './phoneSettings.css';

const groups = [
  ['Conversations', [
    ['chat', 'Chats', MessageCircle, 'Wallpaper, text size and gestures', 'archive archived swipe reply previews enter keyboard font'],
    ['notif', 'Notifications', Bell, 'Message alerts and sounds', 'mute permission'],
    ['look', 'Appearance', Palette, 'Theme and accent colour', 'light dark system color display'],
  ]],
  ['Account & security', [
    ['privacy', 'Privacy', LockKeyhole, 'Last seen, typing and app lock', 'online activity auto-lock security read receipts'],
    ['devices', 'Linked devices', MonitorSmartphone, 'Sync chat history across devices', 'unlink transfer phone'],
    ['backup', 'Chat backup', DatabaseBackup, 'Save or restore encrypted chats', 'storage data file download'],
    ['account', 'Account', KeyRound, 'Device password and sign out', 'log out logout email gmail'],
  ]],
];
const pages = groups.flatMap(([, items]) => items);
export const phoneTitle = tab => pages.find(([id]) => id === tab)?.[1];

export function SettingsHome({ me, go, query, search, copyCode, copied }) {
  const term = query.trim().toLowerCase();
  const matches = item => item.filter(x => typeof x === 'string').join(' ').toLowerCase().includes(term);
  const showMe = matches(['profile name photo avatar about bio username chat code', me.name, me.username]);
  const results = groups.map(([name, items]) => [name, items.filter(matches)]);
  return <div className="settings-home">
    <div className="settings-search">
      <Search size={19} />
      <input aria-label="Search settings" placeholder="Search settings" value={query}
        onChange={e => search(e.target.value)} />
      {query && <button aria-label="Clear search" onClick={() => search('')}><X size={18}/></button>}
    </div>
    {showMe && <div className="phone-identity">
      <button onClick={() => go('profile')} aria-label="Edit profile">
        <Avatar name={me.name} color={me.color} avatar={me.avatar} size={56}/>
        <span><b>{me.name}</b><small>@{me.username}</small></span>
      </button>
      <button className="my-code" onClick={copyCode} aria-label="Copy username and chat code">
        {copied ? <Check size={15}/> : <Copy size={15}/>}
        {copied ? 'Copied' : '#' + me.userCode}
      </button>
    </div>}
    {results.map(([name, items]) => items.length > 0 && <section key={name} className="settings-group">
      <h3>{name}</h3>
      <div>{items.map(([id, label, Icon, hint]) =>
        <PanelLink key={id} label={label} icon={Icon} hint={hint} onClick={() => go(id)}/>)}</div>
    </section>)}
    {!showMe && !results.some(([, items]) => items.length) &&
      <p role="status">No settings found. Try “privacy” or “chats”.</p>}
  </div>;
}

export function ChatPreferences({ s, set, go, Switch }) {
  return <div className="chat-preferences">
    <div className="wall-surface wall-preview" style={surface(selection(s))} aria-label="Chat preview">
      <div className="wall-samples" aria-hidden="true">
        <div className="row first"><div className="bub">Chai at five? <time>16:12</time></div></div>
        <div className="row first mine"><div className="bub">See you there! <time><span className="bubble-meta"><Receipt stage="read" />16:13</span></time></div></div>
      </div>
    </div>
    <section className="settings-group">
      <h3>Display</h3>
      <div>
        <WallpaperLink value={s} onClick={() => go('wallpaper')}/>
        <div className="chat-size">
          <b>Text size</b>
          <div className="seg" role="group" aria-label="Chat text size">
            {['Small','Medium','Large'].map((label,i) => {
              const size = ['sm','md','lg'][i];
              return <button key={size} aria-pressed={s.size === size} className={s.size === size ? 'on' : ''}
                onClick={() => set({ size })}>{label}</button>;
            })}
          </div>
        </div>
      </div>
    </section>
    <section className="settings-group">
      <h3>Messages</h3>
      <div>
        <Switch on={s.swipeReply} set={swipeReply => set({ swipeReply })} label="Swipe to reply"
          hint="Swipe right on a message to quote it" />
        <Switch on={s.previews} set={previews => set({ previews })} label="Message previews"
          hint="Show messages and drafts in your chat list" />
        <Switch on={s.keepArchived} set={keepArchived => set({ keepArchived })} label="Keep chats archived"
          hint="Leave chats in Archive when new messages arrive" />
        <Switch on={s.enterSend} set={enterSend => set({ enterSend })} label="Enter sends a message"
          hint="Turn off to start a new line with Enter" />
      </div>
    </section>
    <section className="settings-group">
      <h3>Chat history</h3>
      <div><PanelLink label="Chat backup" icon={DatabaseBackup} hint="Save or restore a backup" onClick={() => go('backup')}/></div>
    </section>
  </div>;
}
