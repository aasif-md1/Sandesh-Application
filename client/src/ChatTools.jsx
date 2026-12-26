import { Receipt } from './Receipt.jsx';
import { receiptLabel } from './receipts.js';
import { useState } from 'react';
import { format } from 'date-fns';
import {
  LockKeyhole, LockKeyholeOpen, Archive, ArchiveRestore, Bell, BellOff, Pin, PinOff, Mail, MailOpen, Star, StarOff,
  ListChecks, PencilLine, Copy, Trash2, CornerUpLeft, Forward, ArrowUpRight, BookOpen, Search, ChevronRight,
  Image as Photo, Link2, Mic, Loader2, X
} from 'lucide-react';
import { Modal, Avatar, copyText } from './ui.jsx';
import { parts, preview } from './inbox.js';

const DateLabel = ({ date }) => <small>{format(new Date(date), 'd MMM · h:mm a')}</small>;
const Outbound = ({ part, children }) => <a href={part.href} target="_blank"
  rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" title={part.host}>{children}</a>;

export function RichText({ text }) {
  return <span className="txt" dir="auto">{parts(text).map((p, i) =>
    p.href ? <Outbound key={i} part={p}>{p.text}</Outbound> : p.text)}</span>;
}

export function ChatOptions({ keepArchived, title, flags, unread, change, close, mark, open, toggleLock }) {
  const options = [
    [flags.pinned ? PinOff : Pin, flags.pinned ? 'Unpin chat' : 'Pin to top', () => change({ pinned: !flags.pinned })],
    [flags.muted ? Bell : BellOff, flags.muted ? 'Unmute notifications' : 'Mute notifications', () => change({ muted: !flags.muted })],
    [unread ? MailOpen : Mail, unread ? 'Mark as read' : 'Mark as unread', mark],
    [flags.locked ? LockKeyholeOpen : LockKeyhole, flags.locked ? 'Remove chat lock' : 'Lock chat', toggleLock],
    [flags.archived ? ArchiveRestore : Archive, flags.archived ? 'Move to chats' : 'Archive chat', () => change({ archived: !flags.archived })]
  ];
  return <Modal title={title} onClose={close}>
    <div className="action-list">
      <button onClick={open}><BookOpen />Open conversation</button>
      {options.map(([Icon, label, act]) => <button key={label} onClick={act}><Icon />{label}</button>)}
    </div>
    <p className="tool-note">These choices stay on this device. {keepArchived ? 'Archived chats stay in Archive until you move them back.' : 'New messages move archived chats back to Chats.'}</p>
  </Modal>;
}

export function DeleteChoices({ mine, self, close, removeHere, erase }) {
  return <div className="delete-choices">
      <button onClick={removeHere}><Trash2 size={19}/><span><b>Delete for me</b>
        <small>Remove from this device. Other devices and existing backups keep their copies.</small></span></button>
      {mine && <button className="delete-everywhere" onClick={erase}><Trash2 size={19}/><span><b>Delete for everyone</b>
        <small>{self ? 'Remove from your linked devices.' : 'Remove from this chat for all members.'} This can’t be undone.</small></span></button>}
      <button className="cancel-delete" autoFocus onClick={close}>Cancel</button>
    </div>;
}

export function MessageOptions({ reactionBar, pin, pinned, edit, select, message, self, group, mine, starred, onStar, close, reply, forward, erase, removeHere, notify }) {
  const [deleting,setDeleting] = useState(false);
  const stage = self ? 'saved' : message.receipt || 'sent';
  return <Modal title={deleting ? 'Delete message?' : 'Message'} onClose={close}>
    <div className="snippet message-summary">
      <b>{mine ? 'You' : message.sender.name}</b> <DateLabel date={message.createdAt} />
      <p dir="auto">{preview(message)}</p>
      {message.editedAt && <small>Edited {format(new Date(message.editedAt),'d MMM · h:mm a')}</small>}
      {mine && <div className="message-status">
        <Receipt stage={stage} group={group}/>{receiptLabel(stage, group)}
      </div>}
    </div>
    {!deleting && reactionBar}
    {deleting ? <DeleteChoices {...{mine,self,close,removeHere,erase}}/> : <div className="action-list">
      <button onClick={reply}><CornerUpLeft />Reply</button>
      {edit && <button onClick={edit}><PencilLine />Edit message</button>}
      {message.text && <button onClick={async () => { if (await copyText(message.text, notify)) close(); }}><Copy />Copy text</button>}
      <button onClick={pin}>{pinned?<PinOff/>:<Pin/>}{pinned?'Unpin message':'Pin on this device'}</button>
      <button onClick={onStar}>{starred ? <StarOff /> : <Star />}{starred ? 'Remove star' : 'Star message'}</button>
      {select && <button onClick={select}><ListChecks />Select messages</button>}
      <button onClick={forward}><Forward />Forward…</button>
      <button className="destructive" onClick={() => setDeleting(true)}><Trash2 />Delete</button>
    </div>}
  </Modal>;
}

export function ForwardPicker({ count, close, rooms, selfButton, getView, choose, drafts, sending }) {
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const list = rooms.filter(r => {
    const { title, self } = getView(r);
    return title.toLowerCase().includes(query) || (self && 'message yourself'.includes(query));
  });
  const offerSelf = selfButton && ('message yourself'.includes(query) || 'you'.includes(query));
  return <Modal title={count ? `Forward ${count} ${count===1 ? "message" : "messages"} to` : "Forward to"} onClose={close}>
    <label className="search tool-search"><Search size={17} /><input autoFocus={!count} aria-label="Find destination"
      value={q} onChange={e => setQ(e.target.value)} placeholder="Find a chat" /></label>
    <p className="tool-note">{count ? 'Choose a chat to review before sending.' : 'Review the message in the new chat before sending. Finish existing drafts first.'}</p>
    {offerSelf && selfButton(choose)}
    <div className="plist">{list.map(room => {
      const { title, color, avatar, self, peer } = getView(room);
      const draft = drafts[room._id];
      const busy = !!(sending[room._id] || (!count && (draft?.text || draft?.image || draft?.voice)));
      return <button key={room._id} disabled={busy} onClick={() => choose(room)}>
        <Avatar name={self ? peer.name : title} color={color} avatar={avatar} size={40} />
        <span><b>{title}</b><small>{busy ? (count ? 'Sending in progress' : 'Draft in progress') : self ? 'Message yourself' : room.type === 'public' ? 'Public room · anyone can join' : room.type === 'dm' ? 'Direct chat' : 'Private room'}</small></span>
        <ChevronRight className="end-icon" size={16} />
      </button>;
    })}{!offerSelf && !list.length && <p className="none">No matching chats.</p>}</div>
  </Modal>;
}

const tabs = [['Starred', Star], ['Photos', Photo], ['Links', Link2], ['Voice', Mic]];
export function Library({ close, rows, stars, jump, viewImage, more, loadMore, paging }) {
  const [tab, setTab] = useState('Starred');
  const [query, setQuery] = useState('');
  const loaded = rows.filter(m => !m.deleted && !m.inaccessible);
  const list = loaded.filter(m => {
    if (![m.sender.name, m.text].some(v => v?.toLowerCase().includes(query.trim().toLowerCase()))) return false;
    return tab === 'Starred' ? stars.includes(m._id) : tab === 'Photos' ? m.image
      : tab === 'Voice' ? m.voice : parts(m.text).some(part => part.href);
  }).reverse();
  const missing = tab === 'Starred' && more && stars.some(id => !loaded.some(m => m._id === id));
  return <Modal title="Shared & starred" onClose={close}>
    <div className="library-tabs">{tabs.map(([label, Icon]) =>
      <button key={label} aria-pressed={tab === label} onClick={() => setTab(label)}><Icon size={17} />{label}</button>)}</div>
    <label className="search tool-search"><Search size={17} />
      <input placeholder="Find by text or sender" aria-label="Filter shared items" value={query} onChange={e => setQuery(e.target.value)} />
      {query && <button onClick={() => setQuery('')} aria-label="Clear filter"><X size={16} /></button>}
    </label>
    {tab === 'Starred' && <p className="tool-note">Stars are private to this device.</p>}
    <div className={tab === 'Photos' ? 'media-grid' : 'library-list'}>
      {list.map(m => tab === 'Photos' ? <button key={m._id} onClick={() => viewImage(m.image)}>
        <img loading="lazy" src={m.image} alt={'Photo from ' + m.sender.name} /></button>
        : <section key={m._id}>
          <button onClick={() => jump(m._id)}>
            <b>{m.sender.name}</b> <DateLabel date={m.createdAt} />
            <p dir="auto">{preview(m)}</p>
          </button>
          {tab === 'Links' && parts(m.text).filter(p => p.href).map((p, i) =>
            <Outbound key={i} part={p}>{p.host} <ArrowUpRight size={14} /></Outbound>)}
        </section>)}
    </div>
    {!list.length && <p className="none">{query ? 'No matches.' : tab === 'Starred' ? 'Star a message from its menu to find it here.' : 'No ' + tab.toLowerCase() + ' in the loaded messages.'}</p>}
    {more && <button className="cta slim outline-btn" disabled={paging} onClick={loadMore}>
      {paging && <Loader2 className="spin" size={16} />}{missing ? 'Look for earlier stars' : 'Load earlier messages'}</button>}
  </Modal>;
}
