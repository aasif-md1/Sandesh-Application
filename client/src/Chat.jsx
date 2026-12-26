import { android, usePhoneDock, usePhoneBack, syncPhoneAlerts, notifyPhone, takeNotice, changePhoneAlerts, useAlertState, phoneBound, suspendPhone } from './mobile.js';
import { LoadingScreen, Skeleton, LoadError } from './Loading.jsx';
import { coalesce, historyEdges, nextCursor, readHistory } from './historyLoading.js';
import { wallStyle } from './wallpaper.js';
import './wallpapers.css';
import { SendControl } from './SendControl.jsx';
import { flushOutbox, pendingMessage } from './outbox.js';
import { canEdit, ScheduleBar, TimingDialog, useSchedule } from './MessageTiming.jsx';
import { SidePanel, WallpaperLink } from './SidePanel.jsx';
import { historySync } from './sync.js';
import { useDriveBackup } from './DriveBackup.jsx';
import { createTransport } from './ratchet.js';
import { openArchive, unseal } from './crypto.js';
import { useMessageSelection, PickMark } from './Selection.jsx';
import { forwardedContent, starBatch } from './selection.js';
import { ChatAccess } from './ChatAccess.jsx';
import { arrivals, queueForRoom, visibleHistory } from './chatFlow.js';
import './chatFlow.css';
import { pin } from './vault.js';
import { SafetyNumbers } from './Encryption.jsx';
import { lazy, Suspense, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, Camera, Bell, BellOff, Pin as PinIcon, Ellipsis, Star, FolderOpen, ArrowDown, Sun, Moon,
  MessagesSquare,
  Settings as SettingsIcon,
  SquarePen,
  Search,
  Smile,
  ArrowLeft,
  Info,
  CornerUpLeft,
  X,
  Trash2,
  Hash,
  Lock,
  Copy,
  LogOut,
  ChevronRight,
  ChevronUp,
  WifiOff,
  Image as ImageIcon,
  ChevronDown,
  Loader2
} from 'lucide-react';
import { format, isToday, isYesterday, isSameDay, formatDistanceToNowStrict } from 'date-fns';
import { api, attachLive, errMsg } from './api.js';
import { io } from 'socket.io-client';
import { Avatar, Logo, beep, hashColor, ProfileViewer, ImageLightbox, copyText } from './ui.jsx';
import { VoicePlayer, VoiceButton } from './Voice.jsx';
import { ChatOptions, MessageOptions, ForwardPicker, Library, RichText } from './ChatTools.jsx';
import { firstUnread, preview, selectChats, updateFlags, toggleStar } from './inbox.js';
import { Postcard } from './Landscape.jsx';
import { acceptedTypes, preparePhoto } from './photos.js';
import NewChat, { MessageYourself } from './NewChat.jsx';

import { ReactionBar, FloatingReactions, ReactionChip, ReactionDetails, useReactions } from './ReactionBar.jsx';
import { EmojiPicker } from './EmojiPicker.jsx';
import { undo } from './reactions.js';
import './chatExtras.css';
import { messageGesture } from './messageGesture.js';
import { newerReceipt, receiptLabel, useViewReceipts } from './receipts.js';
import { monitorConnection } from './live.js';
import { Receipt } from './Receipt.jsx';

const socket = attachLive(io('/', {
  autoConnect:false, reconnectionDelay:500, reconnectionDelayMax:4000,
  ...(import.meta.env?.VITE_HOSTED === '1' && {path:'/api/live', addTrailingSlash:false, transports:['websocket']})
}));
const Settings = lazy(()=>import('./Settings.jsx'));
const Wallpapers = lazy(()=>import('./Wallpapers.jsx'));
const HistoryDialog = lazy(()=>import('./HistoryDialog.jsx'));
const MediaPicker = lazy(()=>import('./MediaPicker.jsx').then(m=>({default:m.MediaPicker})));
const PhotoStudio = lazy(()=>import('./PhotoStudio.jsx').then(m=>({default:m.PhotoStudio})));

function PanelLoading({ media=false }) {
  return <div className="panel-wait">
    <Skeleton kind={media?'media':'list'} label={media?'Opening photos':'Opening panel'} count={media?9:6}/>
  </div>;
}

function PhoneTabs({ me, archived, unread, switchList, openPanel, panel }) {
  const track = useRef();
  usePhoneDock(track);
  const selected = panel === 'settings' ? 2 : panel === 'profile' ? 3 : archived ? 1 : 0;
  const tabs = [
    [unread ? 'Chats, ' + unread + ' unread' : 'Chats', MessagesSquare, () => switchList(false)],
    ['Archived chats', Archive, () => switchList(true)],
    ['Settings', SettingsIcon, () => openPanel('settings')],
    ['Profile', null, () => openPanel('profile')],
  ];
  return <nav className="phone-tabs" aria-label="Main navigation" data-page={panel}
    style={{ '--dock-index': selected }}>
    <div ref={track} className="dock-track" aria-hidden="true" />
    {tabs.map(([label, Icon, select], i) => (
      <button key={i} style={{ '--tab': i }} aria-label={label} aria-current={selected === i ? 'page' : undefined} onClick={select}>
        <span>
          {Icon ? <Icon size={24} /> : <Avatar name={me.name} avatar={me.avatar} color={me.color} size={27}/>}
          {i === 0 && unread > 0 && <b>{unread > 99 ? '99+' : unread}</b>}
        </span>
      </button>
    ))}
  </nav>;
}

function AlertOffer() {
  const status = useAlertState();
  if (status !== 'ask') return null;
  return <div className="alert-offer">
    <Bell size={18}/>
    <button onClick={() => changePhoneAlerts(true)}>Turn on message notifications</button>
    <button className="ib" aria-label="Not now" onClick={() => changePhoneAlerts(false)}><X size={17}/></button>
  </div>;
}

function ConnectionStatus({ waiting }) {
  const [visible, show] = useState(false);
  const [offline, setOffline] = useState(() => navigator.onLine === false);
  useEffect(() => {
    if (!waiting) { show(false); return; }
    const update = () => setOffline(navigator.onLine === false);
    update();
    const timer = setTimeout(() => show(true), 6000);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, [waiting]);
  if (!waiting || (!visible && !offline)) return null;
  return <span className="connection-state" role="status">
    {offline ? <WifiOff size={14}/> : <Loader2 size={14} className="spin"/>}
    {offline ? 'Offline' : 'Reconnecting'}
  </span>;
}



const isPersonalChat = (r, me) => r.type === 'dm' && r.members.length === 1 && r.members[0]._id === me._id;
const view = (r, me) => {
  if (r.type === 'dm') {
    if (isPersonalChat(r, me)) {
      return { title: me.name + ' (You)', color: me.color, avatar: me.avatar, peer: me, self: true };
    }
    const p = r.members.find((m) => m._id !== me._id) || r.members[0] || {};
    return { title: p.name || 'Chat', color: p.color ?? 0, avatar: p.avatar, peer: p };
  }
  return { title: r.name, color: hashColor(r.name), avatar: null, peer: null };
};

const noStars = [];
const scrollMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
const day = (d) => (isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : format(d, 'd MMMM yyyy'));
const short = (d) => (isToday(d) ? format(d, 'h:mm a') : isYesterday(d) ? 'Yesterday' : format(d, 'dd/MM/yy'));

const typingNames = (r,typing,me) => Object.keys(typing || {})
  .filter(u => u !== me._id)
  .map(u => r.members.find(m => m._id === u)?.name.split(' ')[0])
  .filter(Boolean);

// A keystroke updates the active draft. It shouldn't reformat dates, rebuild
// avatars or calculate previews for every other conversation.
const ChatLine = memo(function ChatLine({r,me,flags={},selected,draft,queued,previews,typing,online,open,search,setOptions}) {
  const v=view(r,me);
  const t=flags.locked ? [] : typingNames(r,typing,me);
  const isOn=!v.self && v.peer && online.has(v.peer._id);
  return (
    <div className="chat-line">
      <button
        onKeyDown={e => {
          if (!['ArrowDown','ArrowUp'].includes(e.key)) return;
          e.preventDefault();
          const line = e.currentTarget.parentElement;
          const sibling = e.key === 'ArrowDown' ? line.nextElementSibling : line.previousElementSibling;
          if (sibling?.querySelector('.ritem')) sibling.querySelector('.ritem').focus();
          else if (e.key === 'ArrowUp') search.current.focus();
        }}
        aria-current={selected ? 'true' : undefined}
        onContextMenu={e => { e.preventDefault(); setOptions(r._id); }}
        className={`ritem ${selected ? 'on' : ''}`}
        onClick={() => open(r._id)}
      >
        <Avatar name={v.self ? me.name : v.title} color={v.color} avatar={v.avatar} online={isOn} />
      <span className="rmid">
          <b><span dir="auto">{v.title}</span>{flags.muted && <BellOff size={13} aria-label="Muted" />}{flags.pinned && <PinIcon size={13} aria-label="Pinned" />}</b>
          <small className={t.length ? 'typ' : ''}>
            {flags.locked ? <span className="private-label"><Lock size={12}/> Locked chat</span>
              : queued ? <span className="draft">{queued}</span>
              : flags.removed?.includes(r.last?.messageId) ? 'Deleted on this device'
              : t.length
              ? 'typing…'
              : !previews && r.last ? 'Message preview hidden'
              : (draft?.text || draft?.image || draft?.voice)
              ? <span className="draft">Draft · {previews ? preview(draft) : ''}</span>
              : r.last?.text
              ? `${r.last.by === me._id ? 'You: ' : ''}${r.last.text}`
              : v.self ? 'Message yourself' : 'No messages yet'}
          </small>
        </span>
      <span className="rend">
          {r.last?.at && <time>{short(new Date(r.last.at))}</time>}
          {r.unread > 0 ? <em className={flags.muted ? 'quiet' : ''}>{r.unread > 99 ? '99+' : r.unread}</em>
            : flags.unread && <i className="reminder" aria-label="Marked unread" />}
        </span>
      </button>
      <button className="chat-more" aria-label={'Options for ' + v.title} onClick={() => setOptions(r._id)}><Ellipsis size={17} /></button>
    </div>
  );
});

export default function Chat({ identity, me, setMe, settings, setSettings, onLogout, onLock }) {
  const transport = useMemo(() => createTransport(identity, pin, async (url, data, method = data ? 'POST' : 'GET') =>
    (await api.request({ url, data, method })).data), [identity]);
  const controller = useRef();
  const [sync, setSync] = useState(null);
  const [deviceError, setDeviceError] = useState('');
  const [rooms, setRooms] = useState([]);
  const [active, setActive] = useState(null);
  const [msgs, setMsgs] = useState({});
  // A live receipt may beat its history request, or arrive out of order.
  const recentReceipts = useRef(new Map());
  const reads = useRef(new Map());
  const initialRooms = useRef(null);
  const lifetime = useRef(new AbortController());
  const [roomError,setRoomError] = useState('');
  const [pageError,setPageError] = useState({});
  const cursor = useMemo(()=>nextCursor(msgs[active]),[msgs[active]]);
  const [typing, setTyping] = useState({});
  const [online, setOnline] = useState(new Set());
  const [wall, setWall] = useState(null);
  const wallRequest = useRef(0);
  const [prefs, setPrefs] = useState({});
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (started) syncPhoneAlerts(me._id,prefs,active,{private:!!settings.autoLock,previews:settings.previews!==false});
  }, [started, me._id, prefs, active, settings.autoLock, settings.previews]);
  const [archived, setArchived] = useState(false);
  const [options, setOptions] = useState(null);
  const [forward, setForward] = useState(null);
  const search = useRef();
  const channel = useRef();
  const [openingUnread, setOpeningUnread] = useState(0);
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(null);
  const [reply, setReply] = useState(null);
  const [conn, setConn] = useState(false);
  const [reachable,setReachable] = useState(false);
  const [drafts, setDrafts] = useState({});
  const [gate,setGate] = useState(null);
  const [privateList,setPrivateList] = useState(false);
  const [outbox,setOutbox] = useState([]);
  const [reactionVersion,setReactionVersion]=useState(0);
  const reactionQueue=useMemo(()=>outbox.filter(m=>m.room===active && m.reaction),[outbox,active]);
  const reactionsChanged=()=>{
    setReactionVersion(n=>n+1);
    channel.current?.postMessage('reactions');
  };
  const wakeQueue = useRef(()=>{});
  const queues = useRef(new Map());
  const alive = useRef(true);
  const awayRoom = useRef(null);

  const [sending, setSending] = useState({});
  const [failed, setFailed] = useState({});
  const [loading, setLoading] = useState(true);
  const toastTimer = useRef();
  const pending = useRef(new Set());
  const [toast, setToast] = useState('');
  const [lightbox, setLightbox] = useState(null);

  const ref = useRef({});
  ref.current = { privateList, active, msgs, rooms, settings, prefs, modal, options, lightbox, forward };

  const notify = (m) => {
    if (!alive.current || !m) return;
    setToast(String(m));
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), m.length > 55 ? 5600 : 3400);
  };

  const leavePrivate = () => {
    setGate(null);
    setPrivateList(false);
    setQ('');
    setFilter('all');
    setActive(null);
    setModal(null);
    setForward(null);
    setReply(null);
    setLightbox(null);
    setOptions(null);
  };
  useLayoutEffect(() => {
    if (privateList && ['settings','profile','new'].includes(modal)) {
      leavePrivate();
      setModal(modal);
      return;
    }
    // Revoke access if another tab changes a lock, even with a menu open.
    if ((active && !!prefs[active]?.locked !== privateList) ||
        (options && !!prefs[options]?.locked !== privateList) ||
        (privateList && !rooms.some(r=>prefs[r._id]?.locked))) leavePrivate();
  }, [active,privateList,modal,prefs,options,rooms]);
  useEffect(() => {
    alive.current = true;
    if (lifetime.current.signal.aborted) lifetime.current = new AbortController();
    const hide = () => {
      if (!document.hidden) return;
      setGate(null);
      if (ref.current.privateList || ref.current.prefs[ref.current.active]?.locked) leavePrivate();
    };
    document.addEventListener('visibilitychange',hide);
    return () => { alive.current = false; lifetime.current.abort(); document.removeEventListener('visibilitychange',hide); };
  }, []);

  const savePrefs = async change => {
    try {
      const data = await transport.organizer(change);
      setPrefs(data);
      ref.current.prefs = data;
      if (change) channel.current?.postMessage('refresh');
      return data;
    } catch { notify('Could not open chat preferences. Check storage on this device.'); }
  };
  const removeHere = async (id,m) => {
    try {
      const data = await transport.removeHere(id,Array.isArray(m) ? m : [m]);
      ref.current.prefs = data;
      setPrefs(data);
      channel.current?.postMessage('refresh');
      notify('Deleted on this device');
      return true;
    } catch { notify('Could not delete this message on this device.'); }
  };
  useLayoutEffect(() => {
    const removed = new Set(Object.values(prefs).flatMap(p => p.removed || []));
    if (!removed.size) return;
    setForward(m => removed.has(m?._id) ? null : m);
    setReply(m => removed.has(m?._id) ? null : m);
    setMsgs(all => {
      const next = {...all};
      for (const [id,rows] of Object.entries(all)) {
        if (rows?.some(m => removed.has(m._id))) {
          next[id] = rows.map(m => removed.has(m._id) ? {_id:m._id,sender:m.sender,createdAt:m.createdAt,needsEarlier:m.needsEarlier,removedHere:true} : m);
        }
      }
      return next;
    });
  }, [prefs]);
  const refreshHistory = () => {
    const id = ref.current.active;
    setMsgs(all => id ? { [id]: all[id] } : {});
    loadRooms();
    if (id) fetchMsgs(id);
  };
  const drive = useDriveBackup({ identity, transport, email: me.email, started, refresh: refreshHistory, notify });
  const readWall = async id => {
    const request = ++wallRequest.current;
    try {
      const value = await transport.wallpaper(id);
      if (request === wallRequest.current && ref.current.active === id) setWall({ id, value });
    } catch { notify('Could not load the wallpaper on this device.'); }
  };
  const saveWall = async value => {
    ++wallRequest.current;
    const id = active;
    setModal(null);
    try {
      await transport.wallpaper(id, value);
      if (ref.current.active === id) setWall({ id, value });
      channel.current?.postMessage({ wall: id });
    } catch { notify('Could not save the wallpaper. Check available storage.'); }
  };
  useEffect(() => {
    if (active) readWall(active);
    else setWall(null);
  }, [active]);
  const chatWall = wall?.id === active ? wall.value : null;

  const setFlag = (id, patch) => savePrefs(data => updateFlags(data, id, patch));
  usePhoneBack(10, modal ? () => setModal(null)
    : active ? () => { setReply(null); setActive(null); }
    : q ? () => setQ('')
    : filter !== 'all' ? () => setFilter('all')
    : privateList || archived ? () => switchList(false) : null);
  const switchList = mode => {
    leavePrivate();
    setArchived(mode);
  };
  useEffect(() => {
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel('sandesh-inbox-' + me._id);
      channel.current.onmessage = event => {
        if (event.data === 'reactions') { setReactionVersion(n=>n+1); return; }
        if (event.data === 'outbox') { wakeQueue.current(); return; }
        if (event.data === 'history') return refreshHistory();
        if (event.data?.wall) {
          if (event.data.wall === ref.current.active) readWall(event.data.wall);
          return;
        }
        savePrefs();
      };
    }
    const shortcuts = e => {
      const current = ref.current;
      if (current.modal || current.options || current.forward || current.lightbox || document.querySelector('[role="dialog"]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (matchMedia('(max-width:760px)').matches) setActive(null);
        requestAnimationFrame(() => { search.current?.focus(); search.current?.select(); });
      }
      if (e.key === 'Escape' && current.privateList && e.target !== search.current && !current.active) leavePrivate();
      if (e.key === 'Escape' && e.target === search.current) {
        setQ('');
        search.current.blur();
      }
    };
    window.addEventListener('keydown', shortcuts);
    return () => {
      channel.current?.close();
      channel.current = null;
      window.removeEventListener('keydown', shortcuts);
    };
  }, []);
  const loadRooms = useCallback(() => coalesce(reads.current, 'rooms', async () => {
    if (!alive.current) return;
    try {
      const preload = initialRooms.current;
      initialRooms.current = null;
      const result = preload ? await preload : await readHistory(api, '/rooms', {}, lifetime.current.signal);
      const data = ref.current.settings.previews ? await transport.previews(result.data).catch(() => result.data) : result.data;
      if (!alive.current) return;
      setRoomError('');
      setRooms(old => {
        const previous = new Map(old.map(r => [r._id, r]));
        return data.map(r => {
          const last = previous.get(r._id)?.last;
          return r.last?.messageId && last?.messageId === r.last.messageId && r.last.text === 'Encrypted message'
            ? { ...r, last } : r;
        });
      });
      setActive(id => data.some(r => r._id === id) ? id : null);
    } catch (e) {
      if (alive.current) setRoomError('Could not refresh chats. ' + errMsg(e));
    } finally {
      if (alive.current) setLoading(false);
    }
  }), []);

  const markRead = id => {
    if (ref.current.prefs[id]?.unread) setFlag(id, { unread: false });
    setRooms(rs => rs.map(r => r._id === id ? { ...r, unread: 0 } : r));
    if (socket.connected) socket.emit('read', { roomId: id });
  };

  const tombstones = useRef(new Set());
  const openMessage = async (row, history = false) => {
    const { ciphertext, ratchet, archive, text, image, ...meta } = row;
    if (ref.current.prefs[row.room]?.removed?.includes(row._id)) return {...meta,removedHere:true};
    if (ratchet) meta.localProof = ratchet.proof;
    if (row.deleted || tombstones.current.has(row._id)) {
      await transport.forget(row._id).catch(() => {});
      return { ...meta, deleted: true, replyTo: null };
    }
    if (!ciphertext && row.legacy && history) return { ...meta, text, image };
    try {
      if (!ratchet && !history) throw new Error('Unencrypted delivery.');
      if (row.historyUnavailable) return { ...meta, inaccessible: true, text: 'Archive unavailable for this account' };
      if (archive) return { ...meta, ...await openArchive(identity, row), archived: true };
      const content = ratchet ? await transport.open(row) : await unseal(identity, row, pin);
      if (content.image) {
        const binary = atob(content.image.slice(23));
        const blob = new Blob([Uint8Array.from(binary, c => c.charCodeAt(0))], { type: 'image/jpeg' });
        const bitmap = await createImageBitmap(blob);
        const oversized = bitmap.width > 1920 || bitmap.height > 1920;
        bitmap.close();
        if (oversized) throw new Error('Photo too large');
      }
      return { ...meta, ...content, legacy: false, archived: !ratchet };
    } catch {
      return { ...meta, replyTo: null, inaccessible: true, text: 'Cannot verify this message. Check safety numbers.' };
    }
  };

  const fetchMsgs = useCallback((id, cursor) => coalesce(reads.current, id+':'+(cursor?._id || 'recent'), async () => {
    if (!alive.current) return;
    const setIssue = cursor ? setPageError : setFailed;
    setIssue(v => v[id] ? { ...v, [id]: '' } : v);
    try {
      const params = cursor ? { before: cursor.createdAt, beforeId: cursor._id } : {};
      const { data: rows, headers } = await readHistory(api, '/rooms/' + id + '/messages', params, lifetime.current.signal);
      if (!alive.current) return;
      const more = headers['x-sandesh-more'] === '1' || (headers['x-sandesh-more'] == null && rows.length === 40);
      const data = [];
      const discarded = rows.filter(row => row.deleted && ref.current.prefs[id]?.stars?.includes(row._id));
      if (discarded.length) savePrefs(data => discarded.forEach(row => toggleStar(data, id, row._id, true)));
      // Fully delivered history has no server body. Reuse only an already
      // verified local copy with the same proof, sender, room and reply binding.
      const cached = new Map((ref.current.msgs[id] || []).map(m => [m._id,m]));
      const read = row => {
        const m = cached.get(row._id);
        if (!row.deleted && row.delivered && row.room === id && m?.localProof &&
            m.localProof === row.ratchet?.proof && !m.deleted && !m.inaccessible &&
            row.sender._id === m.sender._id && row.sender.publicKey === m.sender.publicKey &&
            row.replyTo?._id === m.replyTo?._id && !tombstones.current.has(row._id) &&
            !ref.current.prefs[id]?.removed?.includes(row._id)) {
          return {...m, sender:row.sender, replyTo:row.replyTo, receipt:row.receipt, canConfirmView:row.canConfirmView};
        }
        return openMessage(row,true);
      };
      // Bound concurrent crypto and photo work for long conversations.
      for (let i = 0; i < rows.length; i += 4) {
        if (!alive.current) return;
        data.push(...await Promise.all(rows.slice(i, i + 4).map(read)));
      }
      if (!alive.current) return;
      for (const item of data) {
        if (tombstones.current.has(item._id)) Object.assign(item, { deleted: true, text: '', image: null, voice: null, replyTo: null });
      }
      setMsgs(all => {
        const current = all[id] || [];
        const edges = historyEdges(current, data, cursor, more);
        const entries = new Map(current.map(m => [m._id, m]));
        for (const item of data) {
          const id = item._id;
          const cached = entries.get(id);
          if (!item.deleted && (cached?.deleted || (cached?.editedAt && (!item.editedAt || cached.editedAt > item.editedAt)))) continue;
          if (item.sender?._id === me._id && !item.deleted) {
            const previous = newerReceipt(entries.get(id)?.receipt, recentReceipts.current.get(id));
            entries.set(id, { ...item, receipt: newerReceipt(previous, item.receipt) });
          } else entries.set(id, item);
        }
        for (const mid of ref.current.prefs[id]?.removed || []) {
          const m = entries.get(mid);
          if (m) entries.set(mid,{_id:mid, sender:m.sender, createdAt:m.createdAt, removedHere:true});
        }
        for (const [mid,needsEarlier] of edges) {
          if (entries.has(mid)) entries.set(mid, { ...entries.get(mid), needsEarlier });
        }
        const merged = [...entries.values()]
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a._id.localeCompare(b._id));
        return { ...all, [id]: merged };
      });
      const latest = data.at(-1);
      if (!cursor && latest && !latest.removedHere && !latest.deleted && !latest.inaccessible) {
        setRooms(list => list.map(room => room._id === id && room.last?.messageId === latest._id
          ? { ...room, last: { ...room.last, text: preview(latest) } } : room));
      }
      if (!cursor && ref.current.active === id && awayRoom.current !== id && !document.hidden) markRead(id);
    } catch (e) {
      if (alive.current) setIssue(v => ({ ...v, [id]: (cursor ? 'Could not load earlier messages. ' : 'Could not refresh messages. ') + errMsg(e) }));
    }
  }, !cursor), []);

  const showEdit = (row,content) => {
    setMsgs(all => {
      const list = all[row.room];
      if (!list || tombstones.current.has(row._id)) return all;
      return {...all,[row.room]:list.map(m => {
        if (m._id !== row._id || m.deleted || m.removedHere || m.editedAt > row.editedAt) return m;
        return {...m, text:content.text, localProof:row.ratchet.proof, editedAt:row.editedAt, inaccessible:false};
      })};
    });
  };
  const submitTiming = async (room,draft,{original,text,sendAt,cancel}) => {
    const roomId = room._id;
    const check = () => {
      if (!alive.current || ref.current.active !== roomId || !socket.connected || socket.auth?.uid !== identity.uid)
        throw new Error('Reconnect and open this chat to try again.');
    };
    check();
    const request = async (event,data) => {
      check();
      let ack;
      try { ack = await socket.timeout(20000).emitWithAck(event,data); }
      catch { throw new Error('No confirmation yet. Check this chat before trying again.'); }
      if (!ack?.ok) throw new Error(ack?.error || 'Could not save changes. Please try again.');
      return ack;
    };
    if (cancel) {
      await request('schedule:cancel',{roomId,messageId:cancel});
      await transport.forget(cancel).catch(()=>{});
      notify('Removed from scheduled messages');
      return;
    }
    if (pending.current.has(roomId) || queues.current.has(roomId)) throw new Error('Wait for your last message to finish sending.');
    if (original && !canEdit(original,me._id)) throw new Error('The 15-minute edit window has closed.');
    let packet;
    try {
      packet = await transport.seal(room,{text,replyTo:original?.replyTo?._id || null},
        original ? {editId:original._id} : {scheduled:true});
    } catch { throw new Error('Could not encrypt this message. Check the connection and linked devices.'); }
    if (original) {
      const {editedAt} = await request('message:edit',{packet,previous:original.localProof});
      const row = {...original, room:roomId, ratchet:packet.ratchet, ciphertext:packet.ciphertext, delivered:false, editedAt};
      showEdit(row,{text});
      await transport.open(row).catch(()=>refreshHistory());
      drive.schedule();
      notify('Message edited');
    } else {
      await request('message:schedule',{packet,sendAt});
      setDrafts(all=>all[roomId]===draft ? {...all,[roomId]:{}} : all);
      notify('Scheduled for '+format(new Date(sendAt),'d MMM · h:mm a'));
    }
  };
  const changeDraft = (id, patch) => setDrafts(all => ({ ...all, [id]: { ...all[id], ...patch } }));
  const enqueue = async (room,draft,quote) => {
    try {
      const item = pendingMessage(room,draft,quote);
      await transport.outbox.put(item);
      if (alive.current) {
        setOutbox(all=>all.some(m=>m.key===item.key) ? all : [...all,item]);
        wakeQueue.current();
      }
      channel.current?.postMessage('outbox');
      return true;
    } catch {
      notify(draft.reaction ? 'Could not save your reaction. Check device storage.' : 'Could not save your message. Check device storage. Your draft is still here.');
      return false;
    }
  };

  const sendDraft = async (id,media,first=true) => {
    const original = drafts[id];
    const draft = media || original;
    const room = ref.current.rooms.find(r=>r._id===id);
    if (!room || pending.current.has(id) || (!draft?.text?.trim() && !draft?.image && !draft?.voice)) return false;
    pending.current.add(id);
    setSending(v=>({...v,[id]:true}));
    try {
      if (!await enqueue(room,draft,first ? reply : null)) return false;
      setDrafts(all=>all[id]===original ? {...all,[id]:{}} : all);
      if (first && ref.current.active===id) setReply(value=>value===reply ? null : value);
      return true;
    } finally {
      pending.current.delete(id);
      setSending(v=>({...v,[id]:false}));
    }
  };

  const managePending = async (item,discard=false) => {
    try {
      if (item.failed) await transport.outbox.run(async()=>{
        const row=(await transport.outbox.list()).find(m=>m.key===item.key);
        if (!row?.failed) return;
        if (discard) await transport.outbox.remove(item.key);
        else await transport.outbox.put({...row,failed:false,reason:''});
      });
      wakeQueue.current();
      channel.current?.postMessage('outbox');
    } catch { notify('Could not update this message. Check storage.'); }
  };

  useEffect(()=>{
    if (!started || !transport.outbox) return;
    let stopped=false, running=false, again=false, timer, delay=1500;
    const current=()=>!stopped && alive.current && socket.auth?.uid===me._id;
    const display=item=>{
      if (item.reaction && item.failed) {
        setOutbox(all=>all.filter(m=>m.key!==item.key));
        channel.current?.postMessage('outbox');
        notify('Could not add this reaction. '+item.reason);
      } else setOutbox(all=>all.map(m=>m.key===item.key?item:m));
    };
    const accepted=(row,ack)=>{
      const id=row.room, mid=row.id;
      setReachable(true);
      if (row.reaction) {
        setOutbox(all=>all.filter(m=>m.key!==row.key));
        reactionsChanged();
        channel.current?.postMessage('outbox');
        return;
      }
      if (ref.current.active===id && !tombstones.current.has(mid) && !ref.current.prefs[id]?.removed?.includes(mid)) {
        const message={_id:mid,room:id,sender:me,text:row.text,image:row.image,voice:row.voice,
          localProof:row.packet.ratchet.proof,createdAt:ack.createdAt,replyTo:row.quote,
          receipt:recentReceipts.current.get(mid)||'sent'};
        setMsgs(all=>{
          const list=all[id]||[];
          if (list.some(m=>m._id===mid)) return all;
          return {...all,[id]:[...list,message].sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a._id.localeCompare(b._id))};
        });
      }
      setOutbox(all=>all.filter(m=>m.key!==row.key));
      drive.schedule();
      channel.current?.postMessage('history');
      channel.current?.postMessage('outbox');
      if (!socket.connected || ack.duplicate) loadRooms();
    };
    async function pump() {
      if (!current()) return;
      clearTimeout(timer);
      if (running) {again=true; return;}
      running=true;
      let retry=false;
      try {
        const items=await transport.outbox.list();
        if (!current()) return;
        setOutbox(items.map(row=>navigator.onLine===false && !row.failed ?
          {...row,reason:'Saved on this device · waiting for network'} : row));
        if (items.length && navigator.onLine!==false) {
          retry=await flushOutbox({transport,rooms:()=>ref.current.rooms,display,current,accepted,
            post:async packet=>(await api.post('/messages',packet,{timeout:packet.ciphertext.length>50000?45000:17000})).data});
        }
      } catch { if(current()) notify('Could not open the send queue. Check device storage.'); retry=true; }
      finally {
        running=false;
        if (current() && (again||retry)) timer=setTimeout(pump,again?0:delay);
        delay=retry ? Math.min(delay*2,30000) : 1500;
        again=false;
      }
    }
    wakeQueue.current=pump;
    const resume=()=>{if (!document.hidden) pump();};
    window.addEventListener('online',pump);
    window.addEventListener('offline',pump);
    document.addEventListener('visibilitychange',resume);
    pump();
    return ()=>{
      stopped=true;clearTimeout(timer);
      window.removeEventListener('online',pump);
      window.removeEventListener('offline',pump);
      document.removeEventListener('visibilitychange',resume);
      wakeQueue.current=()=>{};
    };
  },[transport,started,me._id]);
  useEffect(()=>{ if(rooms.length) wakeQueue.current(); },[rooms.length]);

  const batch = {
    picker: {rooms:rooms.filter(r => !prefs[r._id]?.locked),getView:r=>view(r,me),drafts,sending},
    remove:rows => removeHere(active,rows),
    star:async (ids,remove) => {
      if (!await savePrefs(data=>starBatch(data,active,ids,remove))) return false;
      notify(remove ? 'Stars removed' : 'Saved to starred messages');
      return true;
    },
    erase:async m => {
      if (!alive.current || !socket.connected || socket.auth?.uid !== me._id ||
          m.sender._id !== me._id || ref.current.active !== active) return false;
      const ack = await socket.timeout(15000).emitWithAck('message:delete',{messageId:m._id});
      return !!ack?.ok;
    },
    forward:(m,room,stillSelected) => {
      const valid = () => alive.current && stillSelected() &&
        socket.auth?.uid === me._id && ref.current.active === active &&
        !ref.current.prefs[room._id]?.locked && !tombstones.current.has(m._id) &&
        !ref.current.prefs[active]?.removed?.includes(m._id);
      return queueForRoom(queues.current,room._id,()=>{
        if (!valid()) return false;
        return enqueue(room,forwardedContent(m),null);
      });
    }
  };

  useEffect(() => {
    let alive = true, busy = false, waiting = false, retry, reconnect, failures = 0;
    let deletionRefresh;
    let ready = false, bindRetry;
    const current = () => alive && socket.auth?.uid === identity.uid;
    const running = () => current() && ready && navigator.onLine !== false;
    async function registerPhone() {
      if (!android || !current()) return;
      try {
        await transport.bindPhone();
        if (current()) phoneBound(me._id);
      } catch (err) {
        if (current() && ![401, 403].includes(err.response?.status)) bindRetry = setTimeout(registerPhone, 30000);
      }
    }
    const schedule = (delay = 80) => {
      if (!running()) return;
      if (busy) { waiting = true; return; }
      if (retry && !failures && delay) return;
      clearTimeout(retry);
      retry = setTimeout(drain, delay);
    };
    async function drain() {
      retry = undefined;
      if (!running() || busy) return;
      busy = true;
      waiting = false;
      let failed = false, changed = false, storageIssue = false;
      const incoming = [];
      const reopen = new Set();
      try {
        const skipped = await transport.receive((row,content) => {
          if (tombstones.current.has(row._id)) return;
          if (row.reaction) { reactionsChanged(); return; }
          changed = true;
          if (row.editedAt) { showEdit(row,content); return; }
          if (android && !ref.current.settings.keepArchived && row.sender._id !== me._id
            && ref.current.prefs[row.room]?.archived) reopen.add(row.room);
          if (row.sender._id !== me._id && (document.hidden || ref.current.active !== row.room)
            && !ref.current.prefs[row.room]?.muted && !ref.current.prefs[row.room]?.locked) {
            const room=ref.current.rooms.find(r=>r._id===row.room);
            incoming.push({id:row._id,room:row.room,name:row.sender.name,sender:row.sender._id,avatar:row.sender.avatar || '',
              group:room && room.type!=='dm' ? room.name : '',
              text:ref.current.settings.previews ? preview(content).slice(0,360) : 'New message',at:Date.parse(row.createdAt)});
          }
        }, running);
        if (!running()) return;
        failed = storageIssue = skipped > 0;
        if (android) notifyPhone(incoming);
        if (reopen.size) await savePrefs(data => {
          for (const id of reopen) updateFlags(data, id, { archived: false });
        });
        if (incoming.length && ref.current.settings.sound && (!android || !document.hidden)) beep();
        if (!android && incoming.length && ref.current.settings.desktop && 'Notification' in window && Notification.permission === 'granted') {
          try { new Notification('Sandesh', { body: 'You have a new message.' }); } catch { /* unavailable */ }
        }
      } catch { failed = true; }
      finally {
        busy = false;
        if (running()) {
          if (changed) {
            channel.current?.postMessage('history');
            drive.schedule();
          }
          // Sibling tabs refresh through the history broadcast.
          if (changed) refreshHistory();
          if (storageIssue && !failures) notify('Some messages are pending. Check device storage. Sandesh will retry.');
          failures = failed ? Math.min(failures + 1, 6) : 0;
          if (waiting) schedule();
          else if (failed) schedule(Math.min(20000, 1000 * 2 ** failures));
        }
      }
    }
    const visible = () => {
      const id = ref.current.active;
      if (!document.hidden) {
        schedule();
        if (id && awayRoom.current !== id) markRead(id);
      }
    };
    document.addEventListener('visibilitychange', visible);
    let stopMonitor, connectedBefore = false, refreshRetry, presenceVersion = 0;
    async function refreshDevice() {
      clearTimeout(refreshRetry);
      if (!current()) return;
      try { await transport.start(); }
      catch (err) {
        if (!current()) return;
        if (err.isAxiosError && (!err.response || err.response.status >= 500 || err.response.status === 429)) {
          refreshRetry = setTimeout(refreshDevice, 15000);
          return;
        }
        ready = false;
        socket.disconnect();
        setDeviceError('Could not refresh device keys. Check your linked devices and retry.');
      }
    }
    const on = {
      connect: () => {
        if (!running()) return;
        clearTimeout(reconnect);
        setConn(true);
        wakeQueue.current();
        if (connectedBefore) refreshHistory();
        schedule(0);
        if (connectedBefore) refreshDevice();
        connectedBefore = true;
      },
      connect_error: e => {
        if (e.message === 'unauthorized' && current()) return onLogout(false, true);
        setConn(false);
        if (!socket.active) reconnect = setTimeout(() => { if (alive && socket.auth?.uid === me._id) socket.connect(); }, 3000);
      },
      disconnect: reason => {
        if (reason === 'io server disconnect' && current()) return onLogout(false, true);
        if (navigator.onLine === false) setReachable(false);
        setConn(false); setOnline(new Set()); setTyping({});
      },
      'rooms:refresh': loadRooms,
      'activity:changed': hidden => setMe(m => m && ({ ...m, hideActivity: hidden })),
      'device:refill': curve => {
        if (curve === transport.device) transport.start().catch(() => notify('Reconnect to refresh encryption keys.'));
      },
      'room:read': id => setRooms(rs => rs.map(r => r._id === id ? { ...r, unread: 0 } : r)),
      'room:left': id => {
        setRooms(rs => rs.filter(r => r._id !== id));
        setMsgs(all => ({ ...all, [id]: undefined }));
        setDrafts(all => ({ ...all, [id]: undefined }));
        setActive(current => current === id ? null : current);
      },
      'presence:room': ids => { presenceVersion++; setOnline(old => new Set([...old, ...ids])); },
      'presence:list': l => { presenceVersion++; setOnline(new Set(l)); schedule(); },
      presence: ({ uid, online: o, lastSeen }) => {
        presenceVersion++;
        setOnline((s) => {
          const n = new Set(s);
          o ? n.add(uid) : n.delete(uid);
          return n;
        });
        if (!o) {
          setRooms((rs) =>
            rs.map((r) => ({
              ...r,
              members: r.members.map((m) => (m._id === uid ? { ...m, lastSeen } : m)),
            }))
          );
        }
      },
      'message:available': () => schedule(),
      'message:receipts': updates => {
        const latest = new Map();
        for (const { roomId, messageId, receipt } of updates) {
          const stage = newerReceipt(recentReceipts.current.get(messageId), receipt);
          recentReceipts.current.set(messageId, stage);
          if (!latest.has(roomId)) latest.set(roomId, new Map());
          latest.get(roomId).set(messageId, stage);
        }
        const cache = recentReceipts.current;
        while (cache.size > 512) cache.delete(cache.keys().next().value);
        setMsgs(all => {
          const next = { ...all };
          for (const [id, batch] of latest) {
            if (!all[id]) continue;
            next[id] = all[id].map(m => !m.deleted && m.sender._id === me._id && batch.has(m._id)
              ? { ...m, receipt: newerReceipt(m.receipt, batch.get(m._id)) } : m);
          }
          return next;
        });
      },
      'message:deleted': ({ roomId, messageId, last }) => {
        tombstones.current.add(messageId);
        if (ref.current.prefs[roomId]?.pinnedMessage===messageId) setFlag(roomId,{pinnedMessage:null});
        if (ref.current.prefs[roomId]?.stars?.includes(messageId)) savePrefs(data => toggleStar(data, roomId, messageId, true));
        setForward(m => m?._id === messageId ? null : m);
        transport.forget(messageId).catch(() => notify('Could not remove the encrypted copy on this device.'));
        setReply(m => m?._id === messageId ? null : m);
        setLightbox(null);
        setMsgs(all => !all[roomId] ? all : {
          ...all, [roomId]: all[roomId].map(m => {
            if (m._id === messageId) return { ...m, deleted: true, text: '', image: null, voice: null, replyTo: null };
            if (m.replyTo?._id === messageId) return { ...m, replyTo: { _id: messageId, deleted: true } };
            return m;
          })
        });
        if (last) setRooms(rs => rs.map(r => r._id === roomId ? { ...r, last } : r));
        clearTimeout(deletionRefresh);
        deletionRefresh = setTimeout(loadRooms,180);
      },
      typing: ({ roomId, uid, on: o }) => {
        setTyping(t => {
          const byUser = { ...t[roomId] };
          if (o) byUser[uid] = Date.now() + 3500;
          else delete byUser[uid];
          return { ...t, [roomId]: byUser };
        });
        if (o) setTimeout(() => setTyping(t => {
          const byUser = { ...t[roomId] };
          if (byUser[uid] <= Date.now()) delete byUser[uid];
          return { ...t, [roomId]: byUser };
        }), 3600);
      },
      'room:invite': ({ roomId, code }) => setRooms(rs => rs.map(r => r._id === roomId ? { ...r, code } : r)),
      'room:members': ({ roomId, members, admin }) =>
        setRooms(rs => rs.map(r => r._id === roomId ? { ...r, members, admin } : r)),
    };
    Object.entries(on).forEach(([e, f]) => socket.on(e, f));
    // Start the inbox request with device enrollment. Never render it until
    // local lock and archive preferences have been loaded successfully.
    initialRooms.current = readHistory(api, '/rooms', {}, lifetime.current.signal);
    initialRooms.current.catch(()=>{});
    const startDevice = async () => {
      for (let n=0; current(); n++) {
        try { await transport.start(); return; }
        catch (error) {
          const code=error.response?.status;
          if (!error.isAxiosError || (code && code!==429 && code<500) || n>=3) throw error;
          // Give temporary outages time to recover before showing a storage error.
          await new Promise(resolve=>{
            const signal=lifetime.current.signal;
            function ready() {
              clearTimeout(timer);
              window.removeEventListener('online',ready);
              signal.removeEventListener('abort',ready);
              resolve();
            }
            const timer=setTimeout(ready,Math.min(8000,1200*2**n));
            signal.addEventListener('abort',ready,{once:true});
            window.addEventListener('online',ready,{once:true});
          });
          initialRooms.current=null;
        }
      }
    };
    startDevice().then(async () => {
      if (!alive) return;
      if (!await savePrefs()) throw new Error('Local privacy preferences unavailable.');
      if (!alive) return;
      controller.current = historySync(identity, transport, socket, setSync, () => {
        refreshHistory();
        drive.schedule();
        channel.current?.postMessage('history');
      });
      setStarted(true);
      ready = true;
      registerPhone();
      loadRooms();
      stopMonitor = monitorConnection({
        socket, uid: identity.uid, offline: on.disconnect,
        probe: async payload => {
          try { return (await api.post('/me/live',payload,{timeout:7500})).data; }
          catch (err) { if (current()) setReachable(false); throw err; }
        },
        snapshot() {
          const { active: roomId, msgs } = ref.current;
          const ids = (msgs[roomId] || []).filter(m => m.sender?._id === me._id && !m.deleted &&
            (m.receipt === 'sent' || m.receipt === 'delivered')).slice(-64).map(m => m._id);
          return { roomId, ids, curve: transport.device, presenceVersion };
        },
        apply({ online, receipts, pending }, version) {
          setReachable(true);
          if (version === presenceVersion) setOnline(old => old.size === online.length && online.every(id => old.has(id)) ? old : new Set(online));
          const changed = receipts.filter(r => {
            const current = ref.current.msgs[r.roomId]?.find(m => m._id === r.messageId)?.receipt;
            return current && newerReceipt(current, r.receipt) !== current;
          });
          if (changed.length) on['message:receipts'](changed);
          if (pending && !busy && !failures) schedule();
        },
      });
      socket.connect();
    }).catch(e => {
      if (alive) setDeviceError(e.isAxiosError ? errMsg(e) : e.message.startsWith('This browser') ? e.message
        : 'Cannot open encryption on this device. Check site storage, Web Locks and WebAssembly support.');
    });
    return () => {
      alive = false;
      clearTimeout(retry);
      clearTimeout(reconnect);
      clearTimeout(deletionRefresh);
      clearTimeout(bindRetry);
      clearTimeout(refreshRetry);
      suspendPhone();
      stopMonitor?.();
      controller.current?.dispose();
      document.removeEventListener('visibilitychange', visible);
      clearTimeout(toastTimer.current);
      Object.entries(on).forEach(([e, f]) => socket.off(e, f));
      socket.disconnect();
    };
  }, []);

  const open = (id, confirmed = false) => {
    if (!started) return notify('Opening secure storage…');
    if (ref.current.prefs[id]?.locked && !confirmed && !privateList) {
      setModal(null);
      setGate({id,mode:'open'});
      return;
    }
    if (confirmed) {
      setPrivateList(true);
      setArchived(false);
      setQ('');
      setFilter('all');
    } else if (!ref.current.prefs[id]?.locked) setPrivateList(false);
    if (id !== active) awayRoom.current = null;
    setOpeningUnread(rooms.find(r => r._id === id)?.unread || 0);
    setActive(id);
    setReply(null);
    setModal(null);
    if (msgs[id] && awayRoom.current !== id) markRead(id);
    fetchMsgs(id);
  };

  const add = (room) => {
    setArchived(!prefs[room._id]?.locked && !!prefs[room._id]?.archived);
    setFilter('all');
    setQ('');
    setRooms(rs => rs.some(r => r._id === room._id) ? rs : [room, ...rs]);
    open(room._id);
  };

  const personalChat = rooms.find(r => isPersonalChat(r, me));
  const selfButton = onDone => <MessageYourself me={me} existing={personalChat} onDone={onDone} notify={notify} />;

  const leave = async (id) => {
    try {
      await api.delete(`/rooms/${id}/leave`);
      setRooms((rs) => rs.filter((r) => r._id !== id));
      setActive(null);
      setModal(null);
    } catch (e) {
      notify(errMsg(e));
    }
  };

  const list = useMemo(() => started ? selectChats(rooms,prefs,r=>view(r,me),filter,q,archived,settings.previews,privateList) : [],
    [started,rooms,prefs,me,q,filter,archived,settings.previews,privateList]);
  const publicRooms = started ? rooms.filter(r=>!prefs[r._id]?.locked) : [];
  const hasLocked = started && publicRooms.length < rooms.length;
  const archivedCount = publicRooms.filter(r=>prefs[r._id]?.archived).length;
  const unreadCount = (privateList ? rooms.filter(r=>prefs[r._id]?.locked) : publicRooms)
    .filter(r=>(privateList || !!prefs[r._id]?.archived===archived) && (r.unread || prefs[r._id]?.unread)).length;
  const totalUnread = publicRooms.reduce((n,r)=>n+(prefs[r._id]?.muted ? 0 : r.unread),0);
  useEffect(() => {
    document.title = totalUnread ? '(' + totalUnread + ') Sandesh' : 'Sandesh';
    return () => { document.title = 'Sandesh'; };
  }, [totalUnread]);

  const room = (!!prefs[active]?.locked === privateList) && rooms.find((r) => r._id === active);
  const visible = useMemo(() => visibleHistory(msgs[active],prefs[active]?.removed),[msgs[active],prefs[active]?.removed]);
  const askLock = id => {
    setOptions(null);
    setGate({id,mode:prefs[id]?.locked ? 'remove' : 'lock'});
  };
  const userPanel = modal === 'settings' || modal === 'profile';
  const roomPanel = modal === 'info' || modal === 'wallpaper';
  useEffect(() => {
    if (roomPanel && !room) setModal(null);
  }, [roomPanel, room]);
  const togglePanel = name => setModal(old => old === name ? null : name);
  const names = r => typingNames(r,typing[r._id],me);
  const latestOpen=useRef(open);
  useLayoutEffect(()=>{ latestOpen.current=open; });
  useEffect(()=>{
    if (!android || !started) return;
    const followNotice=()=>{
      const id=takeNotice(me._id,rooms);
      if (id && !ref.current.prefs[id]?.locked) latestOpen.current(id);
    };
    followNotice();
    window.addEventListener('sandesh-notice',followNotice);
    return ()=>window.removeEventListener('sandesh-notice',followNotice);
  },[started,rooms,me._id]);
  const openFromList=useCallback(id=>latestOpen.current(id),[]);
  if (deviceError && modal === 'settings') return <div className="device-settings">
    <Suspense fallback={<PanelLoading/>}>
    <Settings accountOnly me={me} setMe={setMe} device={transport.device} unlink={transport.unlink}
      s={settings} set={setSettings} notify={message => setDeviceError(message)}
      onLogout={onLogout} onClose={() => setModal(null)} />
    </Suspense>
  </div>;
  if (deviceError) return <main className="boot">
    <Logo size={56} /><p role="alert">{deviceError}</p>
    <button className="cta" onClick={() => window.location.reload()}>Retry</button>
    <button onClick={() => setModal('settings')}>Manage linked devices</button>
    <button onClick={() => onLogout()}>Sign out</button>
  </main>;
  if (!started) return <LoadingScreen label="Preparing your chats"/>;
  const selectedRoom = !!prefs[options]?.locked === privateList && rooms.find(r => r._id === options);
  const selectedFlags = prefs[options] || {};
  const optionsUnread = selectedRoom?.unread || selectedFlags.unread;
  const dark = settings.theme === 'dark' || (settings.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);

  return (
    <div className={`shell ${active ? 'in-chat' : ''} ${userPanel ? 'has-settings' : roomPanel && room ? 'has-info' : ''}`}>
      {android && <PhoneTabs me={me} archived={archived} unread={totalUnread}
        switchList={switchList} openPanel={setModal} panel={modal}/>}

      {/* Navigation Rail */}
      <nav className="rail">
        <Logo size={42} />
        <button className={'rb' + (!archived && !userPanel ? ' on' : '')} title="Chats" aria-label="Chats" aria-pressed={!archived && !userPanel} onClick={() => userPanel && !archived ? setModal(null) : switchList(false)}>
          <MessagesSquare size={22} strokeWidth={1.6} />
          {totalUnread > 0 && <i className="pip" />}
        </button>
        <button className={'rb' + (archived && !userPanel ? ' on' : '')} title="Archived chats" aria-label="Archived chats" aria-pressed={archived && !userPanel} onClick={() => userPanel && archived ? setModal(null) : switchList(true)}>
          <Archive size={21} />
        </button>
        <div className="grow" />
        {!android && <button className="rb" title="Switch theme" aria-label="Switch theme" onClick={() =>
          setSettings({ theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' })}>
          {dark ? <Sun size={21} /> : <Moon size={21} />}
        </button>}
        <button className={'rb' + (modal === 'settings' ? ' on' : '')} title="Settings"
          onClick={() => togglePanel('settings')} aria-pressed={modal === 'settings'} aria-label="Settings">
          <SettingsIcon size={22} strokeWidth={1.6} />
        </button>
        <button
          className={'rb avbtn' + (modal === 'profile' ? ' on' : '')}
          aria-pressed={modal === 'profile'}
          onClick={() => togglePanel('profile')}
          aria-label="Profile"
          title={`Signed in as @${me.username}`}
        >
          <Avatar name={me.name} color={me.color} avatar={me.avatar} size={38} />
        </button>
      </nav>

      {userPanel && (
        <Suspense fallback={<PanelLoading/>}>
        <Settings key={modal} profileOnly={modal === 'profile'}
          device={transport.device} unlink={transport.unlink}
          onLock={onLock}
          historyStorage={{ identity, transport, refresh: refreshHistory, drive }}
          pendingSync={sync?.state === 'approve'}
          onSync={() => { setModal(null); controller.current.request(); }}
          me={me}
          setMe={setMe}
          s={settings}
          set={setSettings}
          onClose={() => setModal(null)}
          onLogout={onLogout}
          notify={notify}
        />
        </Suspense>
      )}

      {/* Side list */}
      <aside className="side">
        <header>
          {(archived || privateList) && <button className="ib" onClick={() => switchList(false)} aria-label="Back to chats"><ArrowLeft size={21} /></button>}
          <div className="side-title">
            <h2>{privateList ? 'Locked chats' : archived ? 'Archived' : 'Chats'}</h2>
            <ConnectionStatus waiting={started && !conn && !reachable}/>
          </div>
          {privateList ? <button className="ib" aria-label="Lock and close" onClick={()=>switchList(false)}><Lock size={20}/></button> : <>
          {!archived && <button className="ib mobile-settings" aria-label="Archived chats" onClick={() => switchList(true)}><Archive size={20} /></button>}
          <button className="ib mobile-settings" onClick={() => setModal('profile')} aria-label="Profile">
            <Avatar name={me.name} color={me.color} avatar={me.avatar} size={29} />
          </button>
          <button className="ib mobile-settings" onClick={() => setModal('settings')} aria-label="Settings"><SettingsIcon size={22} /></button>
          <button className="ib fill" onClick={() => setModal('new')} aria-label="New chat">
            <SquarePen size={19} strokeWidth={1.6} />
          </button></>}
        </header>

        <label className="search">
          <Search size={18} strokeWidth={1.6} />
          <input ref={search} value={q} onKeyDown={e => {
            if (e.nativeEvent.isComposing || !list.length) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              open(list[0]._id);
              requestAnimationFrame(() => document.querySelector('.cbox textarea')?.focus());
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              document.querySelector('.ritem')?.focus();
            }
          }} onChange={(e) => setQ(e.target.value)} placeholder="Search chats" aria-label="Search chats" />
          {q ? <button className="clear-q" aria-label="Clear search" onClick={() => { setQ(''); search.current.focus(); }}><X size={16} /></button>
            : !android && <kbd>{/Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>}
        </label>

        <div className="pills">
          {['all', 'unread', 'direct', 'groups'].map((f) => (
            <button key={f} aria-pressed={filter === f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
              {f[0].toUpperCase() + f.slice(1)}{f === 'unread' && unreadCount > 0 ? ' ' + unreadCount : ''}
            </button>
          ))}
        </div>

        {android && !archived && !privateList && started && <AlertOffer/>}
        <div className="rooms">
          {loading && <Skeleton/>}
          {roomError && <LoadError message={roomError} retry={loadRooms}/>}
          {hasLocked && !privateList && !archived && !q && filter==='all' &&
            <button className="locked-folder" onClick={()=>setGate({mode:'folder'})}>
              <Lock size={18}/>Locked chats<ChevronRight size={17}/>
            </button>}
          {privateList && <p className="locked-note"><Lock size={13}/>Locks when you leave this section</p>}
          {list.map(r=><ChatLine key={r._id} r={r} me={me} flags={prefs[r._id]}
            queued={outbox.some(m=>!m.reaction && m.room===r._id && m.failed) ? 'Could not send · tap to review' : outbox.some(m=>!m.reaction && m.room===r._id) ? 'Waiting to send…' : ''}
            selected={active===r._id} draft={active===r._id ? null : drafts[r._id]}
            previews={settings.previews} typing={typing[r._id]} online={online}
            open={openFromList} search={search} setOptions={setOptions}/>)}
          {!roomError && !loading && (android && !rooms.length && !q && filter === 'all' && !archived ? (
            <div className="first-chat">
              <Postcard/>
              <h3>Your first conversation</h3>
              <p>Find a friend with their username and chat code, or start a group.</p>
              <button className="cta" onClick={() => setModal('new')}><SquarePen size={17}/>New chat</button>
              {selfButton(add)}
            </div>
          ) : !list.length && !(hasLocked && !archived && !q && filter==='all') && (
            <div className="none">
              {q ? 'No chats found.' : filter === 'unread' ? 'You’re all caught up.' :
                archived ? 'No archived chats here.' : filter !== 'all' ? 'No chats in this filter.' :
                archivedCount ? 'All chats are archived.' : 'Start a conversation with a friend or create a group.'}
              {!loading && <button className="empty-action" onClick={() => {
                if (q || filter !== 'all') { setFilter('all'); setQ(''); }
                else if (archived || archivedCount) switchList(!archived);
                else setModal('new');
              }}>{q || filter !== 'all' ? 'Clear filters' : archived ? 'Show chats' : archivedCount ? 'Open archive' : 'New chat'}</button>}
            </div>
          ))}
        </div>
      </aside>

      {/* Main chat view */}
      <main className="main">
        {room ? (
          <Pane
            key={room._id}
            room={room}
            me={me}
            msgs={visible}
            transport={transport}
            submitTiming={payload=>submitTiming(room,drafts[active],payload)}
            outbox={outbox.filter(m => m.room === active && !m.reaction)}
            reactionQueue={reactionQueue} reactionVersion={reactionVersion}
            sendReaction={(message,text)=>enqueue(room,{reaction:true,text},message)}
            managePending={managePending}
            onAway={away => {
              if (away) awayRoom.current = active;
              else if (awayRoom.current === active) {
                awayRoom.current = null;
                if (!document.hidden) markRead(active);
              }
            }}
            batch={{...batch,picker:{...batch.picker,selfButton:!personalChat ? selfButton : null}}}
            onRemove={m => removeHere(active,m)}
            openingUnread={openingUnread}
            hasMore={!!cursor}
            gap={cursor && cursor._id !== msgs[active]?.[0]?._id ? cursor._id : null}
            onMore={() => cursor && fetchMsgs(room._id, cursor)}
            historyError={failed[active]}
            earlierError={pageError[active]}
            onRetry={() => fetchMsgs(active)}
            draft={drafts[active] || {}}
            updateDraft={patch => changeDraft(room._id, patch)}
            sending={sending[active]}

            onSend={(media, first) => sendDraft(room._id, media, first)}
            names={names(room)}
            online={online}
            settings={settings}
            reconnecting={started && !conn && !reachable}
            covered={!!(modal || lightbox || forward || options || sync)}
            wallpaper={chatWall || settings}
            reply={reply}
            setReply={setReply}
            onBack={() => { setModal(null); setReply(null); setActive(null); }}
            stars={prefs[active]?.stars || noStars}
            pinned={prefs[active]?.pinnedMessage}
            pinMessage={async m=>{
              const pinnedMessage=m && prefs[active]?.pinnedMessage!==m._id ? m._id : null;
              if(await setFlag(active,{pinnedMessage})) notify(pinnedMessage?'Message pinned on this device':'Message unpinned');
            }}
            quickReply={async (quote,text)=>{ if(await enqueue(room,{text},quote)) notify('Reply queued'); }}
            onStar={id => savePrefs(data => toggleStar(data, room._id, id))}
            onForward={setForward}
            onInfo={() => togglePanel('info')}
            showingInfo={roomPanel}
            notify={notify}
            onZoomImage={(src) => setLightbox(src)}
          />
        ) : loading ? <div className="empty"><Logo size={52}/></div> : roomError ?
          <div className="empty"><Logo size={52}/></div> : (
          <div className="empty">
            {privateList ? <><Lock size={32}/><h2>Locked chats</h2><p>Select a chat to read it here.</p></> : <>
            <Postcard />
            <h2>{rooms.length ? 'Pick up a conversation' : 'Welcome to Sandesh'}</h2>
            <p>{rooms.length ? 'Open a chat from the list or start a new one.' : 'Use a friend’s username and chat code, or create a room for your group.'}</p>
            <button className="cta slim" onClick={() => setModal('new')}>
              <SquarePen size={16} /> New chat
            </button>
            </>}
            <small className="empty-lock"><Lock size={13} /> New messages are end-to-end encrypted</small>
          </div>
        )}
      </main>

      {gate && <ChatAccess key={gate.id} legacy={Object.values(prefs).some(p=>p.locked)} identity={identity} close={() => setGate(null)} gate={gate}
        confirm={async () => {
          setGate(null);
          if (gate.mode === 'folder') {
            switchList(false);
            setPrivateList(true);
            return;
          }
          if (gate.mode === 'open') return open(gate.id,true);
          const locked = gate.mode === 'lock';
          if (active === gate.id) leavePrivate();
          if (await savePrefs(data => updateFlags(data,gate.id,{locked}))) notify(locked ? 'Moved to Locked chats' : 'Chat lock removed');
        }}/>}
      {selectedRoom && <ChatOptions toggleLock={() => askLock(options)} keepArchived={!android || settings.keepArchived} title={view(selectedRoom, me).title} flags={selectedFlags}
        unread={optionsUnread} close={() => setOptions(null)}
        open={() => { setOptions(null); open(options); }}
        mark={() => {
          if (optionsUnread) markRead(options);
          else {
            if (active === options) setActive(null);
            setFlag(options, { unread: true });
          }
          setOptions(null);
        }}
        change={patch => {
          setFlag(options, patch);
          if (active === options && (patch.archived !== undefined || (archived && patch.pinned))) setActive(null);
          setOptions(null);
          notify(patch.muted !== undefined ? (patch.muted ? 'Chat muted' : 'Notifications on')
            : patch.archived !== undefined ? (patch.archived ? 'Chat archived' : 'Moved to chats')
            : patch.pinned ? 'Chat pinned' : 'Chat unpinned');
        }} />}
      {forward && <ForwardPicker rooms={rooms.filter(r => !prefs[r._id]?.locked)} selfButton={!personalChat ? selfButton : null} getView={r => view(r, me)} close={() => setForward(null)}
        drafts={drafts} sending={sending} choose={r => {
          if (tombstones.current.has(forward._id)) return setForward(null);
          setForward(null);
          changeDraft(r._id, { text: forward.text, image: forward.image, voice: forward.voice });
          add(r);
          requestAnimationFrame(() => document.querySelector('.cbox textarea')?.focus());
        }} />}
      {modal === 'new' && (
        <NewChat me={me} selfButton={selfButton(add)} onClose={() => setModal(null)} onDone={add} notify={notify} />
      )}
      {modal === 'info' && room && (
        <RoomInfo onPhoto={setLightbox}
          locked={!!prefs[room._id]?.locked} toggleLock={() => askLock(room._id)}
          onWallpaper={() => setModal('wallpaper')}
          wallpaper={chatWall || settings}
          inherited={!chatWall}
          muted={!!prefs[room._id]?.muted}
          toggleMute={() => setFlag(room._id, { muted: !prefs[room._id]?.muted })}
          room={room}
          me={me}
          online={online}
          onClose={() => setModal(null)}
          onLeave={() => leave(room._id)}
          notify={notify}
        />
      )}
      {modal === 'wallpaper' && room && <SidePanel right title="Chat wallpaper" back={() => setModal('info')} close={() => setModal(null)}>
        <Suspense fallback={<Skeleton kind="media" label="Loading wallpapers"/>}>
          <Wallpapers settings={settings} override={chatWall} save={saveWall} reset={() => saveWall(null)} />
        </Suspense>
      </SidePanel>}
      {sync && !modal && !options && !lightbox && !forward &&
        <Suspense fallback={<PanelLoading/>}><HistoryDialog sync={sync} controller={controller.current} /></Suspense>}
      {lightbox && (typeof lightbox==='string' ? <ImageLightbox src={lightbox} onClose={() => setLightbox(null)} />
        : <ProfileViewer photo={lightbox} onClose={() => setLightbox(null)} />)}
      {toast && (
        <div className="toast" role="status" key={toast}>
          <Info size={16}/><span>{toast}</span>
          <button type="button" onClick={()=>setToast('')} aria-label="Dismiss notification"><X size={16}/></button>
        </div>
      )}
    </div>
  );
}

function Pane({
  transport, submitTiming,
  room,
  me,
  msgs,
  openingUnread,
  hasMore,
  gap,
  historyError,
  earlierError,
  onMore,
  onRetry,
  draft,
  updateDraft,
  sending,
  batch, outbox, managePending, onAway, onRemove,
  onSend,
  names,
  online,
  settings,
  wallpaper,
  reconnecting,
  covered,
  reply,
  setReply,
  onBack,
  onInfo,
  showingInfo,
  notify,
  onZoomImage,
  onForward,
  stars, pinned, pinMessage, quickReply, reactionQueue, reactionVersion, sendReaction,
  onStar,
}) {
  const v = view(room, me);
  const background = useMemo(() => wallStyle(wallpaper), [wallpaper]);
  const box = useRef();
  const stick = useRef(true);
  const typ = useRef(false);
  const tm = useRef();
  const ta = useRef();
  const imgInputRef = useRef();
  const [photos, setPhotos] = useState(null);
  const [camera, setCamera] = useState(false);
  const [gallery, setGallery] = useState(false);
  const recent = useMemo(() => (gallery || camera) ? (msgs || []).filter(m => !m.deleted && m.image).slice(-9).reverse() : [], [gallery, camera, msgs]);

  const [timing,setTiming] = useState(null);
  const schedule = useSchedule(socket,room._id,transport);
  const [actionId, setActionId] = useState(null);
  const [library, setLibrary] = useState(false);
  const [recording, setRecording] = useState(false);
  const [away, setAway] = useState(false);
  const [arrivalBase,setArrivalBase] = useState(null);
  const incoming = useMemo(()=>arrivals(msgs,arrivalBase,me._id),[msgs,arrivalBase,me._id]);
  const unseen = incoming.length;
  const lastRow = useRef(null);
  const trackPosition = () => {
    const el = box.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 42;
    if (near === stick.current && near !== away) return;
    if (!near && !away) setArrivalBase(lastRow.current);
    if (near !== stick.current || near && away) onAway(!near);
    stick.current = near;
    setAway(!near);
    if (near) setArrivalBase(null);
  };
  const follow = () => {
    stick.current = true;
    setAway(false);
    setArrivalBase(null);
    onAway(false);
  };
  const focusInput = () => ta.current?.focus({preventScroll:true});
  const chooseReply = m => {
    setReply(m);
    setEmoji(false);
    focusInput();
  };
  const [boundary, setBoundary] = useState(null);
  const firstPage = useRef(true);
  const [jumpId, setJumpId] = useState(null);
  const highlight = useRef();
  const { text = '', image: pendingImg, voice } = draft;
  const setText = value => updateDraft({ text: value });
  const setPendingImg = image => updateDraft({ image });
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const [match, setMatch] = useState(0);
  const [preparing, setPreparing] = useState(false);
  const [paging, setPaging] = useState(false);
  const fetchingPage = useRef(false);
  const lastTop = useRef(0);
  const matches = useMemo(() => !query.trim() ? [] : (msgs || []).filter(m =>
    !m.deleted && !m.inaccessible && m.text?.toLowerCase().includes(query.trim().toLowerCase())).reverse(), [query, msgs]);
  const selected = jumpId || (finding && matches[match]?._id);
  const jump = id => {
    if (!byId.has(id)) return notify('Load earlier messages to view the original.');
    setLibrary(false);
    if (jumpId === id) box.current?.querySelector('.match')?.scrollIntoView({block:'center',behavior:scrollMotion()});
    setJumpId(id);
    clearTimeout(highlight.current);
    highlight.current = setTimeout(() => setJumpId(null), 2200);
  };
  useEffect(() => {
    if (selected) box.current?.querySelector('.match')?.scrollIntoView({ block: 'center', behavior:scrollMotion() });
  }, [selected]);
  const closeFind = () => { setFinding(false); setQuery(''); setMatch(0); };
  const [emoji, setEmoji] = useState(false);
  const emojiToggle=useRef();
  const insertEmoji=value=>{
    const input=ta.current;
    if (!input) return;
    const next=text.slice(0,input.selectionStart)+value+text.slice(input.selectionEnd);
    if (next.length>2000) return notify('Message is full. Remove some text to add an emoji.');
    const pos=input.selectionStart+value.length;
    setText(next);
    requestAnimationFrame(()=>{
      if (input.isConnected && input.value===next) input.setSelectionRange(pos,pos);
    });
  };
  usePhoneBack(20, gallery ? () => setGallery(false) : recording ? () => setRecording(false) : emoji ? () => setEmoji(false)
    : finding ? closeFind : reply ? () => setReply(null) : null);


  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const next = msgs?.at(-1);
    if (stick.current && !firstPage.current && next && !next.deleted && next.sender._id !== me._id &&
        next._id !== lastRow.current?._id && (!lastRow.current || next.createdAt >= lastRow.current.createdAt) &&
        scrollMotion()==='smooth') {
      const fresh=el.querySelector('[data-message="'+CSS.escape(next._id)+'"] .row');
      fresh?.animate?.([{opacity:.5,transform:'translateY(7px)'},{opacity:1,transform:'translateY(0)'}],
        {duration:195,easing:'cubic-bezier(.18,.8,.25,1)'});
    }
    if (unseen && !stick.current) setBoundary(incoming[0]._id);
    lastRow.current = next || lastRow.current;
    if (msgs?.length && firstPage.current) {
      firstPage.current = false;
      const start = firstUnread(msgs, openingUnread, me._id);
      if (start) {
        setBoundary(start);
        stick.current = false;
        const target = el.querySelector('[data-message="' + start + '"]');
        if (target) {
          target.scrollIntoView({ block: 'start' });
          trackPosition();
          if (!stick.current) onAway(true);
          return;
        }
      }
    }
    if (stick.current) el.scrollTop = el.scrollHeight;
    if (stick.current && away) follow();
  }, [msgs?.length, msgs?.at(-1)?._id, outbox.length, incoming[0]?._id]);

  // Android IME, multiline input, image loads and the reply bar all resize
  // the list. Follow the bottom only while the reader is already there.
  useLayoutEffect(() => {
    const el = box.current;
    const adjust = () => {
      if (stick.current && el.clientHeight) el.scrollTop = el.scrollHeight;
    };
    const observer = new ResizeObserver(adjust);
    observer.observe(el);
    window.visualViewport?.addEventListener('resize',adjust);
    return () => {
      observer.disconnect();
      window.visualViewport?.removeEventListener('resize',adjust);
    };
  }, []);

  useLayoutEffect(() => {
    const t = ta.current;
    if (t && !window.CSS?.supports('field-sizing','content')) {
      t.style.height = 'auto';
      t.style.height = Math.min(t.scrollHeight, Math.min(140,window.innerHeight*.27)) + 'px';
    }
  }, [text]);

  useEffect(
    () => () => {
      clearTimeout(tm.current);
      clearTimeout(highlight.current);
      if (typ.current && socket.connected) socket.emit('typing', { roomId: room._id, on: false });
    },
    []
  );

  const stop = () => {
    if (!typ.current) return;
    typ.current = false;
    if (socket.connected) socket.emit('typing', { roomId: room._id, on: false });
  };

  const change = (e) => {
    setText(e.target.value);
    if (!v.self && !me.hideActivity && settings.typing && !typ.current && socket.connected) {
      typ.current = true;
      socket.emit('typing', { roomId: room._id, on: true });
    }
    clearTimeout(tm.current);
    tm.current = setTimeout(stop, 2000);
  };

  const attach = async files => {
    if (!files?.length || preparing || sending || recording) return;
    if (voice) return notify('Remove the voice note before attaching a photo.');
    if (files.length > 4) return notify('Select up to four photos at once.');
    setPreparing(true);
    setCamera(false);
    setEmoji(false);
    setGallery(false);
    try {
      const images = [];
      for (const file of files) images.push(await preparePhoto(file));
      setPhotos(images);
    } catch (err) { notify(err.message); }
    finally { setPreparing(false); }
  };

  const send = () => {
    if (recording || waiting || sending || preparing || (!text.trim() && !pendingImg && !voice)) return;
    follow();
    setEmoji(false);
    clearTimeout(tm.current);
    if (typ.current) stop();
    onSend();
    focusInput();
  };

  const key = (e) => {
    if (e.key === 'Escape') {
      setReply(null);
      setEmoji(false);
    }
    if (
      e.key === 'Enter' &&
      !e.nativeEvent.isComposing &&
      (settings.enterSend ? !e.shiftKey : e.ctrlKey || e.metaKey)
    ) {
      e.preventDefault();
      send();
    }
  };

  const older = async () => {
    if (!hasMore || fetchingPage.current || !box.current) return;
    fetchingPage.current = true;
    setPaging(true);
    const el = box.current;
    const top = el.getBoundingClientRect().top;
    const anchor = Array.from(el.querySelectorAll('[data-message]')).find(row=>row.getBoundingClientRect().bottom>top);
    const offset = anchor?.offsetTop;
    const previousSelection = selected;
    stick.current = false;
    onAway(true);
    await onMore();
    setPaging(false);
    requestAnimationFrame(() => {
      fetchingPage.current = false;
      if (box.current !== el) return;
      const match = el.querySelector('.match');
      if (match && !previousSelection) match.scrollIntoView({ block: 'center' });
      else if (anchor?.isConnected) el.scrollTop += anchor.offsetTop - offset;
      lastTop.current = el.scrollTop;
      trackPosition();
    });
  };

  const sub = v.self ? 'Message yourself' : names.length ? (
    <span className="typ">{names.join(', ')} typing…</span>
  ) : v.peer ? (
    online.has(v.peer._id) ? (
      <span className="on">online</span>
    ) : v.peer.lastSeen ? (
      `last seen ${formatDistanceToNowStrict(new Date(v.peer.lastSeen))} ago`
    ) : (
      'offline'
    )
  ) : (
    `${room.members.length} member${room.members.length > 1 ? 's' : ''}`
  );

  const isGroup = room.type !== 'dm';
  const waiting = room.members.some(m => !m.publicKey);
  const byId = useMemo(() => new Map(msgs?.map(m => [m._id, m])), [msgs]);

  const pick = useMessageSelection({msgs,stars,me,self:v.self,notify,reply:chooseReply,batch:{...batch,original:jump},
    more:m=>setActionId(m._id),pin:pinMessage,pinned,quick:quickReply,
    edit: message=>setTiming({mode:'edit',message}),
    start:() => {
      ta.current?.blur();
      setEmoji(false);
      setActionId(null);
      closeFind();
    }
  });
  const reactions=useReactions(transport,room._id,me._id,msgs,reactionQueue,reactionVersion,notify);
  const [detailId,setDetailId]=useState(null);
  const detail=byId.get(detailId);
  const photoTimer=useRef();
  useEffect(()=>()=>clearTimeout(photoTimer.current),[]);
  function react(message,emoji,like=false) {
    clearTimeout(photoTimer.current);
    const same=reactions[message._id]?.[me._id]?.emoji===emoji;
    if (like && same) return;
    if (!same && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const bubble=box.current?.querySelector('[data-message="'+message._id+'"] .bub');
      if (bubble) {
        const mark=document.createElement('span');
        mark.className='reaction-pop';
        mark.setAttribute('aria-hidden','true');
        mark.textContent=emoji;
        bubble.append(mark);
        mark.addEventListener('animationend',()=>mark.remove(),{once:true});
        setTimeout(()=>mark.remove(),800);
      }
    }
    sendReaction(message,same ? undo : emoji);
  }
  function picker(message,close) {
    return <ReactionBar close={close} key={message._id} value={reactions[message._id]?.[me._id]?.emoji}
      reply={v.self ? null : emoji=>{close();quickReply(message,emoji);}}
      choose={emoji=>{close();react(message,emoji);}}/>;
  }
  // Keep heavy rich text, date formatting and media out of the typing path.
  const bubbles = useMemo(() => msgs?.map((m, i) => {
    const d = new Date(m.createdAt);
    const p = msgs[i - 1];
    const quote = m.replyTo && byId.get(m.replyTo._id);
    const newDay = !p || !isSameDay(d, new Date(p.createdAt));
    const first =
      newDay || p.sender._id !== m.sender._id || d - new Date(p.createdAt) > 300000;
    const mine = m.sender._id === me._id;
    const available = !m.deleted && !m.inaccessible;
    const stage = mine && available ? (v.self ? 'saved' : m.receipt || 'sent') : null;
    const options = () => setActionId(m._id);
    const toggle = () => pick.toggle(m._id);
    const checked = pick.ids.has(m._id);
    const selecting = pick.active && available;
    return (
      <div key={m._id} data-message={m._id} className={selected === m._id ? "mwrap match" : "mwrap"}>
        {gap === m._id && <button className="older" disabled={paging} onClick={older}>
          {paging ? 'Loading…' : 'Load messages in between'}
        </button>}
        {newDay && (
          <div className="day">
            <span>{day(d)}</span>
          </div>
        )}
        {boundary === m._id && <div className="unread-divider"><span>New messages</span></div>}
        <div className={`row ${mine ? 'mine' : ''} ${first ? 'first' : ''}${selecting ? ' picking' : ''}`}
          {...(selecting ? {
            role:'checkbox', 'aria-checked':checked, tabIndex:0,
            'aria-label':m.sender.name+' · '+preview(m).slice(0,90),
            onTouchStart:e=>{ e.currentTarget.querySelector('.bub').suppressClick = false; },
            onContextMenu:e=>e.preventDefault(),
            onClickCapture:e=>{
              e.preventDefault();
              e.stopPropagation();
              const bubble=e.currentTarget.querySelector('.bub');
              if (bubble.suppressClick) { bubble.suppressClick=false; return; }
              toggle();
            },
            onKeyDown:e=>{if (e.key===' ' || e.key==='Enter') {e.preventDefault();toggle();}}
          } : {})}>
          {selecting && <PickMark checked={checked}/>}
          {isGroup && !mine && (
            <span className="avslot">
              {first && (
                <Avatar
                  name={m.sender.name}
                  color={m.sender.color}
                  avatar={m.sender.avatar}
                  size={32}
                />
              )}
            </span>
          )}
          <div className="bub" inert={selecting ? '' : undefined} data-actions={available || undefined}
            data-confirm-view={available && !mine && m.canConfirmView ? m._id : undefined}
            {...(available && !selecting ? messageGesture(options, settings.swipeReply && !recording ? () => chooseReply(m) : null, recording ? options : toggle, recording ? null : ()=>react(m,'❤️',true)) : {})}>
            {available && settings.swipeReply && <span className="swipe-cue" aria-hidden="true"><CornerUpLeft size={18}/></span>}
            {isGroup && !mine && first && (
              <b className="who">
                {m.sender.name}
              </b>
            )}
            {m.archived && !m.deleted && <small className="security-label">Encrypted archive · Before forward secrecy</small>}
            {m.legacy && !m.deleted && <small className="security-label">Older message · Not end-to-end encrypted</small>}
            {m.replyTo && !m.inaccessible && (
              <button className="quote" disabled={m.replyTo.deleted || quote?.deleted} onClick={() => jump(m.replyTo._id)}>
                <b>{m.replyTo.sender?.name}</b>
                <span>
                  {m.replyTo.deleted || quote?.deleted ? 'Message deleted'
                    : quote ? preview(quote) : 'Earlier message'}
                </span>
              </button>
            )}

            {/* Render Image Message */}
            {!m.deleted && m.image && (
              <button
                className="msg-img-container"
                onClick={event=>{
                  clearTimeout(photoTimer.current);
                  if (!event.detail || recording) onZoomImage(m.image);
                  else if (event.detail===1) photoTimer.current=setTimeout(()=>onZoomImage(m.image),320);
                }}
                title="Click to zoom photo"
              >
                <img src={m.image} alt="Sent photo" className="chat-msg-img" onLoad={() => {
                  if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
                }} />
              </button>
            )}

            {!m.deleted && m.voice && <VoicePlayer voice={m.voice} />}
            {m.deleted ? (
              <i className="gone">This message was deleted</i>
            ) : (
              m.text && <RichText text={m.text} />
            )}

            <time dateTime={m.createdAt} title={format(d, 'd MMM yyyy, h:mm a')}>
              {!m.deleted && m.editedAt && <small className="edited-label" title={format(new Date(m.editedAt),'d MMM, h:mm a')}>Edited</small>}
              {stars.includes(m._id) && !m.deleted && <Star size={12} aria-label="Starred" fill="currentColor" />}
              {available ? <button type="button" className="bubble-meta" onClick={options}
                aria-haspopup="dialog" aria-label={[format(d, 'h:mm a'), stage && receiptLabel(stage, isGroup), 'Message options'].filter(Boolean).join(' · ')}>
                {stage && <Receipt stage={stage} group={isGroup} />}
                {format(d, 'h:mm a')}
              </button> : format(d, 'h:mm a')}
            </time>
            {available && reactions[m._id] && <ReactionChip entries={reactions[m._id]} me={me._id} open={()=>setDetailId(m._id)}/>}
          </div>
          {!android && !selecting && available && <button className="msg-more" aria-label="Message options"
            onClick={() => setActionId(m._id)}><Ellipsis size={17} /></button>}
        </div>
      </div>
    );
  }), [msgs,reactions,selected,boundary,stars,me._id,v.self,isGroup,settings.swipeReply,recording,pick.ids,pick.active,gap,paging]);

  const action = byId.get(actionId);
  useViewReceipts({ box, roomId: room._id, uid: me._id, msgs, socket,
    off: !!(v.self || me.hideActivity || covered || timing || detail || pick.active || reconnecting || library || action || photos || camera || gallery) });
  const erase = () => {
    setActionId(null);
    if (!socket.connected) return notify('Reconnect before deleting.');
    socket.timeout(10000).emit('message:delete', { messageId: actionId }, (error, result) => {
      if (error || !result?.ok) notify(result?.error || 'Deletion unconfirmed.');
    });
  };
  return (
    <>
      <Suspense fallback={<PanelLoading media/>}>
      {photos && <PhotoStudio photos={photos} caption={text} recipient={v.self ? 'Message yourself' : v.title}
        disabled={waiting} close={() => setPhotos(null)}
        send={(media, first) => { stick.current = true; return onSend(media, first); }}/>}
      {(gallery || camera) && <MediaPicker initialCamera={camera} recent={recent}
        close={() => {setCamera(false);setGallery(false);}}
        browse={() => imgInputRef.current?.click()}
        onPhoto={images => { setCamera(false); setGallery(false); setPhotos(images); }}/>}
      </Suspense>

      {pick.overlay}
      {pick.single && <FloatingReactions box={box} id={pick.single._id}>{picker(pick.single,pick.close)}</FloatingReactions>}
      {detail && !detail.deleted && <ReactionDetails entries={reactions[detailId]||{}} members={room.members} me={me._id}
        close={()=>setDetailId(null)} choose={emoji=>{setDetailId(null);react(detail,emoji);}}/>}
      {timing && <TimingDialog timing={timing} items={schedule.items} close={()=>setTiming(null)}
        submit={async payload=>{try { await submitTiming(payload); } finally { if (!payload.original) schedule.load(); }}}/>}
      {action && !action.deleted && <MessageOptions reactionBar={picker(action,()=>setActionId(null))} select={recording ? null : () => pick.toggle(actionId)} message={action} self={v.self} group={isGroup} mine={action.sender._id === me._id}
        edit={canEdit(action,me._id) && !recording ? ()=>{setActionId(null);setTiming({mode:'edit',message:action});} : null}
        pinned={pinned===actionId} pin={()=>{pinMessage(action);setActionId(null);}}
        starred={stars.includes(actionId)} close={() => setActionId(null)} erase={erase} notify={notify}
        removeHere={() => {
          setActionId(null);
          onRemove(action);
        }}
        reply={() => { setActionId(null); requestAnimationFrame(() => chooseReply(action)); }}
        forward={() => { setActionId(null); onForward(action); }}
        onStar={() => { onStar(actionId); setActionId(null); }} />}
      {library && <Library rows={msgs || []} stars={stars} close={() => setLibrary(false)} jump={jump}
        viewImage={src => { setLibrary(false); onZoomImage(src); }} more={hasMore} loadMore={older} paging={paging} />}
      <header className="chead">{pick.header || <>
        <button className="ib back" onClick={onBack} aria-label="Back">
          <ArrowLeft size={21} strokeWidth={1.6} />
        </button>
        <Avatar
          name={v.self ? me.name : v.title}
          color={v.color}
          avatar={v.avatar}
          size={42}
          online={!v.self && v.peer && online.has(v.peer._id)}
        />
        <button className="hmid" onClick={onInfo}>
          <b dir="auto">{v.title}</b>
          <small>{reconnecting ? <ConnectionStatus waiting/> : sub}</small>
        </button>
        <button className="ib" aria-label="Find messages" onClick={() => finding ? closeFind() : setFinding(true)}><Search size={20} /></button>
        <button className="ib" onClick={() => setLibrary(true)} aria-label="Shared and starred" title="Shared and starred"><FolderOpen size={21} /></button>
        <button className="ib" onClick={onInfo} aria-expanded={showingInfo} aria-label="Chat info">
          <Info size={21} strokeWidth={1.6} />
        </button>
      </>}</header>

      <button disabled={pick.active} className={'encryption-note' + (waiting ? ' waiting' : '')} onClick={onInfo}>
        <Lock size={13} />
        {waiting ? 'Sending paused until all members set up encryption.'
          : room.type === 'public' ? 'End-to-end encrypted · Anyone can join this public room'
          : 'End-to-end encrypted'}
      </button>
      {pinned && !finding && !pick.active && !byId.get(pinned)?.deleted &&
        <div className="pinned-text">
          <button onClick={()=>jump(pinned)}><PinIcon size={16}/><span><strong>Pinned on this device</strong>
            <span dir="auto">{byId.has(pinned) ? preview(byId.get(pinned)) : 'Load earlier messages to view'}</span></span></button>
          <button aria-label="Unpin message" onClick={()=>pinMessage(null)}><X size={16}/></button>
        </div>}
      {finding && <div className="find-messages">
        <label className="search"><input autoFocus value={query} placeholder="Find in loaded messages"
          aria-label="Find in loaded messages" onChange={e => { setQuery(e.target.value); setMatch(0); }}
          onKeyDown={e => {
            if (e.key === 'Escape') closeFind();
            if (e.key === 'Enter' && matches.length) setMatch((match + 1) % matches.length);
          }} /></label>
        {hasMore && <button className="earlier-search" disabled={paging} onClick={older}>Earlier</button>}
        <small>{matches.length ? (match + 1) + ' / ' + matches.length : '0'}</small>
        <button className="ib sm" aria-label="Older match" disabled={!matches.length} onClick={() => setMatch((match + 1) % matches.length)}><ChevronUp size={18} /></button>
        <button className="ib sm" aria-label="Newer match" disabled={!matches.length} onClick={() => setMatch((match - 1 + matches.length) % matches.length)}><ChevronDown size={18} /></button>
        <button className="ib sm" aria-label="Close search" onClick={closeFind}><X size={18} /></button>
      </div>}

      <div
        className="msgs wall-surface" style={background}
        ref={box}
        onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
        onDrop={e => { e.preventDefault(); if (!pick.active) attach(Array.from(e.dataTransfer.files)); }}
        onScroll={e=>{
          const y=e.currentTarget.scrollTop;
          const approaching=y<105 && y<lastTop.current;
          lastTop.current=y;
          trackPosition();
          if (approaching && hasMore && !gap && !earlierError && !finding && !stick.current) older();
        }}
        aria-live="polite"
      >
        {hasMore && earlierError && <LoadError message={earlierError} retry={older}/>}
        {hasMore && !gap && !earlierError && (
          <button className="older" disabled={paging} onClick={older}>
            {paging ? <><Loader2 size={15} className="spin"/> Loading earlier messages…</> : <><ChevronUp size={16}/> Load earlier messages</>}
          </button>
        )}
        {!msgs && !historyError && <div className="thread-loading" role="status">
          <Loader2 className="spin" size={15}/> Loading messages…
        </div>}
        {historyError && <LoadError message={historyError} retry={onRetry}/>}
        {msgs?.length === 0 && !outbox.length && <div className="none">{v.self
          ? 'Keep notes, photos and voice messages here for yourself.' : 'Send the first message'}</div>}
        {bubbles}
        {outbox.filter(item => !byId.has(item.id)).map(item =>
          <div key={item.key} className="row mine first outbox-row">
            <div className="bub">
              {item.quote && <div className="quote"><b>{item.quote.sender.name}</b><span>{preview(item.quote)}</span></div>}
              {item.image && <img className="pending-photo" src={item.image} alt="Queued photo"/>}
              {item.voice && <VoicePlayer voice={item.voice}/>}
              {item.text && <RichText text={item.text}/>}
              {item.failed || item.reason ? <div className="send-failure">
                <span>{item.reason || 'Not sent'}</span>
                <button onClick={()=>managePending(item)}>Retry</button>
                {item.failed && <button aria-label="Discard unsent message" onClick={()=>managePending(item,true)}><X size={15}/></button>}
              </div> : <time className="pending-time" role="status" aria-label="Waiting to send">
                <Loader2 size={15} className="spin"/>{format(new Date(item.createdAt),'h:mm a')}
              </time>}
            </div>
          </div>)}
      </div>

      {/* Composer Footer */}
      <footer className="composer">{pick.footer || <>
        {!recording && <ScheduleBar items={schedule.items} open={()=>setTiming({mode:'list'})}/>}
        {away && <button className={'latest' + (unseen ? ' with-count' : '')} aria-label={unseen ? unseen+' new '+(unseen === 1 ? 'message' : 'messages')+'. Jump to latest' : 'Jump to latest'}
          onMouseDown={e => e.preventDefault()} onClick={() => {
            closeFind();
            const el = box.current;
            el.scrollTo({top:el.scrollHeight,behavior:scrollMotion()});
          }}>
          {unseen > 0 && <>
            <svg className="arrival-stack" viewBox="0 0 30 26" aria-hidden="true">
              {unseen >= 3 && <rect x="3" y="3" width="20" height="14" rx="3" transform="rotate(-14 13 10)" opacity=".34"/>}
              {unseen >= 2 && <rect x="5" y="5" width="20" height="14" rx="3" transform="rotate(-7 15 12)" opacity=".65"/>}
              <g key={unseen}>
                <rect x="7" y="8" width="21" height="15" rx="3.4"/>
                <path d="m8 10 8 5.4q1.5 1 3 0l8-5.4" fill="none" stroke="var(--panel)" strokeWidth="1.7" strokeLinecap="round"/>
              </g>
            </svg>
            <span aria-live="polite" aria-atomic="true"><b key={unseen}>{unseen}</b> new</span>
          </>}
          <ArrowDown size={16}/>
        </button>}
        {voice && <div className="pending-img-bar">
          <VoicePlayer voice={voice} />
          <button className="ib" aria-label="Discard voice note" disabled={sending} onClick={() => updateDraft({ voice: null })}><Trash2 size={18} /></button>
        </div>}
        {/* Pending Image Preview Banner */}
        {pendingImg && (
          <div className="pending-img-bar">
            <button className="pending-img-preview" onClick={() => setPhotos([pendingImg])}>
              <img src={pendingImg} alt="Preview" />
            </button>
            <div className="pending-img-info">
              <b>Photo attached</b>
              <small>Tap to edit or add a caption below</small>
            </div>
            <button
              type="button"
              className="ib sm"
              onClick={() => setPendingImg(null)}
              aria-label="Remove image"
            >
              <X size={17} strokeWidth={1.7} />
            </button>
          </div>
        )}

        {reply && (
          <div className="replybar" key={reply._id}>
            <CornerUpLeft size={16} strokeWidth={1.7} />
            <button className="reply-source" aria-label="Go to original message" onMouseDown={e=>e.preventDefault()} onClick={()=>jump(reply._id)}>
              <b>{reply.sender._id === me._id ? 'You' : reply.sender.name}</b>
              <span>{preview(reply)}</span>
            </button>
            <button
              className="ib sm"
              onMouseDown={e => e.preventDefault()}
              onClick={() => setReply(null)}
              aria-label="Cancel reply"
            >
              <X size={17} strokeWidth={1.7} />
            </button>
          </div>
        )}

        {emoji && <EmojiPicker toggle={emojiToggle} onClose={()=>setEmoji(false)} choose={insertEmoji}/>}
        <div className={'cbox' + (recording ? ' capturing' : '')}>
          <button
            className="ib"
            onClick={() => { setGallery(false); ta.current?.blur(); setEmoji(!emoji); }}
            ref={emojiToggle} aria-expanded={emoji}
            aria-label="Emoji"
            title="Add Emoji"
          >
            <Smile size={22} strokeWidth={1.6} />
          </button>

          {/* Photo / Image Attachment Button */}
          <button
            className="ib"
            disabled={sending || preparing || !!voice}
            onClick={() => {
              setEmoji(false);
              setGallery(true);
            }}
            aria-label="Attach Photo"
            title="Send Photo"
          >
            <ImageIcon size={21} strokeWidth={1.6} />
          </button>
          <input
            type="file"
            ref={imgInputRef}
            multiple
            onChange={e => { attach(Array.from(e.target.files)); e.target.value = ''; }}
            accept={acceptedTypes}
            style={{ display: 'none' }}
          />

          <textarea
            ref={ta}
            aria-label="Message"
            maxLength={2000}
            rows={1}
            value={text}
            onChange={change}
            enterKeyHint={android && settings.enterSend ? "send" : "enter"}
            onKeyDown={key}
            onPaste={e => {
              const file = e.clipboardData.files[0];
              if (file?.type.startsWith('image/')) { e.preventDefault(); attach([file]); }
            }}
            placeholder={pendingImg ? 'Add a caption…' : 'Write a message'}
          />

          {text.length >= 1800 && <small className="remaining">{2000 - text.length}</small>}
          {!text.trim() && !pendingImg && !voice && !preparing && <button type="button" className="ib"
            aria-label="Open camera" title="Camera" disabled={sending}
            onClick={() => {setEmoji(false);setGallery(false);setCamera(true);}}><Camera size={21} strokeWidth={1.65}/></button>}
          {!text.trim() && !pendingImg && !voice && !preparing
            ? <VoiceButton disabled={waiting || sending} recording={recording} notify={notify}
                onStart={() => {setGallery(false);setEmoji(false);setRecording(true);}}
                cancel={() => setRecording(false)}
                onReady={async (clip, auto) => {
                  setRecording(false);
                  stick.current = true;
                  if (!auto || !await onSend({voice:clip, text:''})) updateDraft({voice:clip});
                }}/>
            : <SendControl input={ta} busy={sending || preparing}
              onSend={()=>{setGallery(false);send();}}
              onSchedule={text.trim() && !pendingImg && !voice && !reply && !recording ?
                ()=>{ setEmoji(false); setTiming({mode:'schedule',text}); } : null}
              disabled={waiting || sending || preparing || (!text.trim() && !pendingImg && !voice)}/>}
        </div>
      </>}</footer>
    </>
  );
}

function RoomInfo({ onPhoto, locked, toggleLock, onWallpaper, wallpaper, inherited, muted, toggleMute, room, me, online, onClose, onLeave, notify }) {
  const v = view(room, me);
  return (
    <SidePanel right title={v.self ? 'Message yourself' : room.type === 'dm' ? 'Contact info' : 'Room info'} close={onClose}>
      <div className="infohead">
        {room.type==='dm' && !v.self && v.avatar ?
          <button className="expand-avatar" aria-label="View profile photo" onClick={()=>onPhoto({src:v.avatar,name:v.title,username:v.peer.username})}>
            <Avatar name={v.title} color={v.color} avatar={v.avatar} size={84}/>
          </button> : <Avatar name={v.self ? me.name : v.title} color={v.color} avatar={v.avatar} size={84} />}
        <h3 dir="auto">{v.title}</h3>
        <span className="tag">
          {room.type === 'dm' ? (
            `@${v.peer.username}`
          ) : room.type === 'private' ? (
            <>
              <Lock size={14} /> Private room
            </>
          ) : (
            <>
              <Hash size={14} /> Public room
            </>
          )}
        </span>
        {room.type === 'dm' && v.peer.bio && <p className="muted">{v.peer.bio}</p>}
      </div>

      <section className="panel-section">
        <h3>Chat settings</h3>
        <button className="panel-link" onClick={toggleLock}><Lock size={19}/>
          <span><b>{locked ? 'Remove chat lock' : 'Lock chat'}</b><small>Protect this conversation in Locked chats</small></span>
        </button>
        <WallpaperLink value={wallpaper} inherited={inherited} onClick={onWallpaper} />
        {!v.self && <button className="panel-link" role="switch" aria-label="Mute notifications" aria-checked={muted} onClick={toggleMute}>
          <BellOff size={20} />
          <span><b>Mute notifications</b><small>On this device</small></span>
          <span className={'sw' + (muted ? ' on' : '')}><i /></span>
        </button>}
      </section>
      <section className="panel-section">
        <h3><Lock size={15} /> End-to-end encryption</h3>
        {v.self ? <small>Only your linked devices can read this chat. Save an encrypted backup before changing phones.</small>
          : <SafetyNumbers members={room.members} owner={me._id} />}
      </section>

      {room.code && (
        <button
          className="code"
          onClick={() => copyText(room.code, notify)}
        >
          <span>Invite code</span>
          <b>{room.code}</b>
          <Copy size={17} strokeWidth={1.6} />
        </button>
      )}

      {room.type === 'private' && room.admin === me._id && (
        <button className="text-btn" onClick={async () => {
          if (!window.confirm('Replace this invite? The old code will stop working.')) return;
          try {
            await api.post('/rooms/' + room._id + '/rotate-invite');
            notify('Invite code changed');
          } catch (e) { notify(errMsg(e)); }
        }}>Replace invite code</button>
      )}

      {room.type !== 'dm' && (
        <section className="panel-section members">
          <h3>{room.members.length} {room.members.length === 1 ? 'member' : 'members'}</h3>
          {room.members.map(member => {
            const m = member._id === me._id ? me : member;
            return <div key={m._id}>
              <Avatar
                name={m.name}
                color={m.color}
                avatar={m.avatar}
                size={38}
                online={online.has(m._id)}
              />
              <span>
                <b>
                  {m.name}
                  {m._id === me._id && ' (you)'}
                </b>
                <small>@{m.username}</small>
              </span>
              {room.admin === m._id && <em>Admin</em>}
            </div>;
          })}
        </section>
      )}

      {room.type !== 'dm' && (
        <button className="danger" onClick={() => window.confirm(room.members.length === 1
          ? 'You are the last member. Leaving will permanently delete this room and its messages. Leave anyway?'
          : 'Leave this room? If you rejoin, you will only see messages sent after rejoining.') && onLeave()}>
          <LogOut size={18} strokeWidth={1.6} /> Leave room
        </button>
      )}
    </SidePanel>
  );
}
