import { android, usePhoneDock, usePhoneBack, syncPhoneAlerts, notifyPhone, changePhoneAlerts, useAlertState } from './mobile.js';
import Wallpapers from './Wallpapers.jsx';
import { wallStyle } from './wallpaper.js';
import { SidePanel, WallpaperLink } from './SidePanel.jsx';
import { historySync } from './sync.js';
import HistoryDialog from './HistoryDialog.jsx';
import { useDriveBackup } from './DriveBackup.jsx';
import { createTransport } from './ratchet.js';
import { openArchive, unseal } from './crypto.js';
import { pin } from './vault.js';
import { SafetyNumbers } from './Encryption.jsx';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, Camera, Bell, BellOff, Pin as PinIcon, Ellipsis, Star, FolderOpen, ArrowDown, Sun, Moon,
  MessagesSquare,
  Settings as SettingsIcon,
  SquarePen,
  Search,
  SendHorizontal,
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
  ChevronUp,
  WifiOff,
  Image as ImageIcon,
  ChevronDown,
  Loader2
} from 'lucide-react';
import { format, isToday, isYesterday, isSameDay, formatDistanceToNowStrict } from 'date-fns';
import { api, socket, errMsg } from './api.js';
import { Avatar, Logo, beep, hashColor, ImageLightbox, copyText } from './ui.jsx';
import { MediaPicker } from './MediaPicker.jsx';
import { PhotoStudio } from './PhotoStudio.jsx';
import { VoicePlayer, VoiceButton } from './Voice.jsx';
import { ChatOptions, MessageOptions, ForwardPicker, Library, RichText } from './ChatTools.jsx';
import { firstUnread, preview, selectChats, updateFlags, toggleStar } from './inbox.js';
import { Postcard } from './Landscape.jsx';
import { acceptedTypes, preparePhoto } from './photos.js';
import Settings from './Settings.jsx';
import NewChat, { MessageYourself } from './NewChat.jsx';

import { messageGesture } from './messageGesture.js';
import { newerReceipt, receiptLabel, useViewReceipts } from './receipts.js';
import { monitorConnection } from './live.js';
import { Receipt } from './Receipt.jsx';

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
    const timer = setTimeout(() => show(true), 1800);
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

const EMOJI = ['😀', '😂', '🥹', '😍', '😎', '🤔', '😭', '🥳', '👍', '👏', '🙏', '🔥', '❤️', '💯', '✨', '🎉', '😅', '🤝', '👀', '💬', '😴', '🤯', '😇', '🫶'];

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

const day = (d) => (isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : format(d, 'd MMMM yyyy'));
const short = (d) => (isToday(d) ? format(d, 'HH:mm') : isYesterday(d) ? 'Yesterday' : format(d, 'dd/MM/yy'));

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
  const [more, setMore] = useState({});
  const [typing, setTyping] = useState({});
  const [online, setOnline] = useState(new Set());
  const [wall, setWall] = useState(null);
  const [prefs, setPrefs] = useState({});
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (started) syncPhoneAlerts(me._id, prefs);
  }, [started, me._id, prefs]);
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
  const [drafts, setDrafts] = useState({});
  const [outgoingVoice, setOutgoingVoice] = useState({});
  const [sending, setSending] = useState({});
  const [failed, setFailed] = useState({});
  const [loading, setLoading] = useState(true);
  const toastTimer = useRef();
  const pending = useRef(new Set());
  const [toast, setToast] = useState('');
  const [lightbox, setLightbox] = useState(null);

  const ref = useRef({});
  ref.current = { active, msgs, rooms, settings, prefs, modal, options, lightbox, forward };

  const notify = (m) => {
    setToast(m);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 3500);
  };

  const savePrefs = async change => {
    try {
      const data = await transport.organizer(change);
      setPrefs(data);
      ref.current.prefs = data;
      if (change) channel.current?.postMessage('refresh');
    } catch { notify('Could not open chat preferences. Check storage on this device.'); }
  };
  const refreshHistory = () => {
    const id = ref.current.active;
    setMsgs(all => id ? { [id]: all[id] } : {});
    loadRooms();
    if (id) fetchMsgs(id);
  };
  const drive = useDriveBackup({ identity, transport, email: me.email, started, refresh: refreshHistory, notify });
  const readWall = async id => {
    try {
      const value = await transport.wallpaper(id);
      if (ref.current.active === id) setWall({ id, value });
    } catch { notify('Could not load the wallpaper on this device.'); }
  };
  const saveWall = async value => {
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
    : archived ? () => switchList(false) : null);
  const switchList = mode => {
    setModal(null);
    setArchived(mode);
    setQ('');
    setFilter('all');
    setActive(null);
    setReply(null);
  };
  useEffect(() => {
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel('sandesh-inbox-' + me._id);
      channel.current.onmessage = event => {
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
  const loadRooms = useCallback(async () => {
    try {
      const result = await api.get('/rooms');
      const data = ref.current.settings.previews ? await transport.previews(result.data).catch(() => result.data) : result.data;
      setRooms(old => {
        const previous = new Map(old.map(r => [r._id, r]));
        return data.map(r => {
          const last = previous.get(r._id)?.last;
          return r.last?.messageId && last?.messageId === r.last.messageId && r.last.text === 'Encrypted message'
            ? { ...r, last } : r;
        });
      });
      setActive(id => data.some(r => r._id === id) ? id : null);
    } catch (e) { notify(errMsg(e)); }
    finally { setLoading(false); }
  }, []);

  const markRead = id => {
    if (ref.current.prefs[id]?.unread) setFlag(id, { unread: false });
    setRooms(rs => rs.map(r => r._id === id ? { ...r, unread: 0 } : r));
    if (socket.connected) socket.emit('read', { roomId: id });
  };

  const tombstones = useRef(new Set());
  const openMessage = async (row, history = false) => {
    const { ciphertext, ratchet, archive, text, image, ...meta } = row;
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

  const fetchMsgs = useCallback(async (id, cursor) => {
    try {
      const params = cursor ? { before: cursor.createdAt, beforeId: cursor._id } : {};
      const { data: rows, headers } = await api.get('/rooms/' + id + '/messages', { params });
      const data = [];
      const discarded = rows.filter(row => row.deleted && ref.current.prefs[id]?.stars?.includes(row._id));
      if (discarded.length) savePrefs(data => discarded.forEach(row => toggleStar(data, id, row._id, true)));
      // Bound concurrent crypto and photo work for long conversations.
      for (let i = 0; i < rows.length; i += 4) {
        data.push(...await Promise.all(rows.slice(i, i + 4).map(row => openMessage(row, true))));
      }
      for (const item of data) {
        if (tombstones.current.has(item._id)) Object.assign(item, { deleted: true, text: '', image: null, voice: null, replyTo: null });
      }
      setMsgs(all => {
        const current = all[id] || [];
        const entries = new Map(current.map(m => [m._id, m]));
        for (const item of data) {
          const id = item._id;
          if (item.sender?._id === me._id && !item.deleted) {
            const previous = newerReceipt(entries.get(id)?.receipt, recentReceipts.current.get(id));
            entries.set(id, { ...item, receipt: newerReceipt(previous, item.receipt) });
          } else entries.set(id, item);
        }
        const merged = [...entries.values()]
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a._id.localeCompare(b._id));
        return { ...all, [id]: merged };
      });
      const latest = data.at(-1);
      if (!cursor && latest && !latest.deleted && !latest.inaccessible) {
        setRooms(list => list.map(room => room._id === id && room.last?.messageId === latest._id
          ? { ...room, last: { ...room.last, text: preview(latest) } } : room));
      }
      setFailed(v => ({ ...v, [id]: false }));
      setMore(m => ({ ...m, [id]: headers['x-sandesh-more'] === '1' || data.length === 40 }));
      if (!cursor && ref.current.active === id && !document.hidden) markRead(id);
    } catch (e) {
      setFailed(v => ({ ...v, [id]: true }));
      notify(errMsg(e));
    }
  }, []);

  const changeDraft = (id, patch) => setDrafts(all => ({ ...all, [id]: { ...all[id], ...patch } }));
  const sendDraft = async (id, media, first = true) => {
    if (media && ref.current.active !== id) return false;
    if (!socket.connected) return notify('Waiting for a connection. Your draft is kept while this screen is open.');
    if (pending.current.has(id)) return;
    const original = drafts[id];
    const draft = media || original;
    const text = draft?.text?.trim() || '';
    if (!text && !draft?.image && !draft?.voice) return;
    pending.current.add(id);
    if (draft.voice) setOutgoingVoice(v => ({ ...v, [id]: draft.voice }));
    setSending(v => ({ ...v, [id]: true }));
    try {
      const room = ref.current.rooms.find(r => r._id === id);
      const packet = await transport.seal(room, { text, image: draft.image, voice: draft.voice, replyTo: first ? reply?._id : null });
      if (!socket.connected || socket.auth?.uid !== identity.uid || (media && ref.current.active !== id)) return notify('Connection changed. Your draft was kept.');
      const response = await socket.timeout(20000).emitWithAck('message:send', packet);
      if (!response?.ok) {
        loadRooms();
        return notify(response?.error || 'Message could not be sent.');
      }
      // The encrypted copy is already committed locally. The server ACK
      // supplies the canonical time, so the sender needn't wait for a queue round trip.
      if (draft.voice && response.createdAt && ref.current.active === id) {
        const mid = packet.messageId;
        const outgoing = { _id:mid, room:id, sender:me, text, voice:draft.voice,
          createdAt:response.createdAt, replyTo:first && reply ? {_id:reply._id,sender:reply.sender} : null };
        setMsgs(all => {
          const list = all[id] || [];
          if (tombstones.current.has(mid) || list.some(m => m._id === mid)) return all;
          const receipt = recentReceipts.current.get(mid) || 'sent';
          return {...all, [id]:[...list,{ ...outgoing, receipt }]};
        });
      }
      drive.schedule();
      setDrafts(all => all[id] === original ? { ...all, [id]: {} } : all);
      if (ref.current.active === id && first) setReply(null);
      return true;
    } catch (e) {
      notify(e.isAxiosError ? errMsg(e) : /^(Safety number|Waiting for|Members changed|This browser)/.test(e.message) ? e.message : 'Send unconfirmed. Check the chat and your connection before retrying.');
    } finally {
      pending.current.delete(id);
      if (draft.voice) setOutgoingVoice(v => ({...v, [id]:null}));
      setSending(v => ({ ...v, [id]: false }));
    }
  };

  useEffect(() => {
    let alive = true, busy = false, waiting = false, retry, reconnect, failures = 0;
    const running = () => alive && socket.connected && socket.auth?.uid === identity.uid;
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
      let failed = false, changed = false;
      const incoming = [];
      const reopen = new Set();
      try {
        const skipped = await transport.receive(row => {
          if (tombstones.current.has(row._id)) return;
          changed = true;
          if (android && !ref.current.settings.keepArchived && row.sender._id !== me._id
            && ref.current.prefs[row.room]?.archived) reopen.add(row.room);
          if (row.sender._id !== me._id && (document.hidden || ref.current.active !== row.room)
            && !ref.current.prefs[row.room]?.muted) incoming.push(row._id);
        }, running);
        if (!running()) return;
        failed = skipped > 0;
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
          // A sibling tab may have committed and acknowledged first.
          refreshHistory();
          if (failed && !failures) notify('Some messages are pending. Check device storage. Sandesh will retry.');
          failures = failed ? Math.min(failures + 1, 6) : 0;
          if (waiting) schedule();
          else if (failed) schedule(2000 * 2 ** failures);
        }
      }
    }
    const visible = () => {
      const id = ref.current.active;
      if (!document.hidden) {
        schedule();
        if (id) markRead(id);
      }
    };
    document.addEventListener('visibilitychange', visible);
    let stopMonitor, connectedBefore = false, refreshFailures = 0, presenceVersion = 0;
    const on = {
      connect: async () => {
        if (connectedBefore) {
          try { await transport.start(); }
          catch {
            socket.disconnect();
            if (alive && ++refreshFailures < 4) {
              reconnect = setTimeout(() => { if (alive && navigator.onLine !== false) socket.connect(); }, 2500);
            } else if (alive) setDeviceError('Could not refresh device keys. Check your linked devices and retry.');
            return;
          }
        }
        refreshFailures = 0;
        connectedBefore = true;
        if (!running()) return;
        setConn(true);
        schedule();
        await loadRooms();
        const id = ref.current.active;
        setMsgs(all => id ? { [id]: all[id] } : {});
        if (id) fetchMsgs(id);
      },
      connect_error: () => {
        setConn(false);
        if (!socket.active) reconnect = setTimeout(() => { if (alive && socket.auth?.uid === me._id) socket.connect(); }, 3000);
      },
      disconnect: () => { setConn(false); setOnline(new Set()); setTyping({}); },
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
        loadRooms();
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
    transport.start().then(async () => {
      if (!alive) return;
      await savePrefs();
      if (!alive) return;
      controller.current = historySync(identity, transport, socket, setSync, () => {
        refreshHistory();
        drive.schedule();
        channel.current?.postMessage('history');
      });
      setStarted(true);
      stopMonitor = monitorConnection({
        socket, uid: identity.uid, offline: on.disconnect,
        snapshot() {
          const { active: roomId, msgs } = ref.current;
          const ids = (msgs[roomId] || []).filter(m => m.sender?._id === me._id && !m.deleted &&
            (m.receipt === 'sent' || m.receipt === 'delivered')).slice(-64).map(m => m._id);
          return { roomId, ids, curve: transport.device, presenceVersion };
        },
        apply({ online, receipts, pending }, version) {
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
      stopMonitor?.();
      controller.current?.dispose();
      document.removeEventListener('visibilitychange', visible);
      clearTimeout(toastTimer.current);
      Object.entries(on).forEach(([e, f]) => socket.off(e, f));
      socket.disconnect();
    };
  }, []);

  const open = (id) => {
    setOpeningUnread(rooms.find(r => r._id === id)?.unread || 0);
    setActive(id);
    setReply(null);
    setModal(null);
    if (msgs[id]) markRead(id);
    fetchMsgs(id);
  };

  const add = (room) => {
    setArchived(!!prefs[room._id]?.archived);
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

  const list = useMemo(() => selectChats(rooms, prefs, r => view(r, me), filter, q, archived, settings.previews),
    [rooms, prefs, me, q, filter, archived, settings.previews]);
  const archivedCount = rooms.filter(r => prefs[r._id]?.archived).length;
  const unreadCount = rooms.filter(r => !!prefs[r._id]?.archived === archived && (r.unread || prefs[r._id]?.unread)).length;
  const totalUnread = rooms.reduce((n, r) => n + (prefs[r._id]?.muted ? 0 : r.unread), 0);
  useEffect(() => {
    document.title = totalUnread ? '(' + totalUnread + ') Sandesh' : 'Sandesh';
    return () => { document.title = 'Sandesh'; };
  }, [totalUnread]);

  const room = rooms.find((r) => r._id === active);
  const userPanel = modal === 'settings' || modal === 'profile';
  const roomPanel = modal === 'info' || modal === 'wallpaper';
  useEffect(() => {
    if (roomPanel && !room) setModal(null);
  }, [roomPanel, room]);
  const togglePanel = name => setModal(old => old === name ? null : name);
  const names = (r) =>
    Object.keys(typing[r._id] || {})
      .filter((u) => u !== me._id)
      .map((u) => r.members.find((m) => m._id === u)?.name.split(' ')[0])
      .filter(Boolean);
  if (deviceError && modal === 'settings') return <div className="device-settings">
    <Settings accountOnly me={me} setMe={setMe} device={transport.device} unlink={transport.unlink}
      s={settings} set={setSettings} notify={message => setDeviceError(message)}
      onLogout={onLogout} onClose={() => setModal(null)} />
  </div>;
  if (deviceError) return <main className="boot">
    <Logo size={56} /><p role="alert">{deviceError}</p>
    <button className="cta" onClick={() => window.location.reload()}>Retry</button>
    <button onClick={() => setModal('settings')}>Manage linked devices</button>
    <button onClick={() => onLogout()}>Sign out</button>
  </main>;
  const selectedRoom = rooms.find(r => r._id === options);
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
      )}

      {/* Side list */}
      <aside className="side">
        <header>
          {archived && <button className="ib" onClick={() => switchList(false)} aria-label="Back to chats"><ArrowLeft size={21} /></button>}
          <div className="side-title">
            <h2>{archived ? 'Archived' : 'Chats'}</h2>
            <ConnectionStatus waiting={started && !conn}/>
          </div>
          {!archived && <button className="ib mobile-settings" aria-label="Archived chats" onClick={() => switchList(true)}><Archive size={20} /></button>}
          <button className="ib mobile-settings" onClick={() => setModal('profile')} aria-label="Profile">
            <Avatar name={me.name} color={me.color} avatar={me.avatar} size={29} />
          </button>
          <button className="ib mobile-settings" onClick={() => setModal('settings')} aria-label="Settings"><SettingsIcon size={22} /></button>
          <button className="ib fill" onClick={() => setModal('new')} aria-label="New chat">
            <SquarePen size={19} strokeWidth={1.6} />
          </button>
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

        {android && !archived && started && <AlertOffer/>}
        <div className="rooms">
          {list.map((r) => {
            const v = view(r, me);
            const flags = prefs[r._id] || {};
            const t = names(r);
            const isOn = !v.self && v.peer && online.has(v.peer._id);
            return (
              <div key={r._id} className="chat-line">
              <button
                onKeyDown={e => {
                  if (!['ArrowDown','ArrowUp'].includes(e.key)) return;
                  e.preventDefault();
                  const line = e.currentTarget.parentElement;
                  const sibling = e.key === 'ArrowDown' ? line.nextElementSibling : line.previousElementSibling;
                  if (sibling) sibling.querySelector('.ritem')?.focus();
                  else if (e.key === 'ArrowUp') search.current.focus();
                }}
                aria-current={r._id === active ? 'true' : undefined}
                onContextMenu={e => { e.preventDefault(); setOptions(r._id); }}
                className={`ritem ${r._id === active ? 'on' : ''}`}
                onClick={() => open(r._id)}
              >
                <Avatar name={v.self ? me.name : v.title} color={v.color} avatar={v.avatar} online={isOn} />
                <span className="rmid">
                  <b><span dir="auto">{v.title}</span>{flags.muted && <BellOff size={13} aria-label="Muted" />}{flags.pinned && <PinIcon size={13} aria-label="Pinned" />}</b>
                  <small className={t.length ? 'typ' : ''}>
                    {t.length
                      ? 'typing…'
                      : !settings.previews && r.last ? 'Message preview hidden'
                      : (drafts[r._id]?.text || drafts[r._id]?.image || drafts[r._id]?.voice) && r._id !== active
                      ? <span className="draft">Draft · {settings.previews ? preview(drafts[r._id]) : ''}</span>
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
          })}
          {android && !loading && !rooms.length && !q && filter === 'all' && !archived ? (
            <div className="first-chat">
              <Postcard/>
              <h3>Your first conversation</h3>
              <p>Find a friend with their username and chat code, or start a group.</p>
              <button className="cta" onClick={() => setModal('new')}><SquarePen size={17}/>New chat</button>
              {selfButton(add)}
            </div>
          ) : !list.length && (
            <div className="none">
              {loading ? 'Opening your chats…' : q ? 'No chats found.' : filter === 'unread' ? 'You’re all caught up.' :
                archived ? 'No archived chats here.' : filter !== 'all' ? 'No chats in this filter.' :
                archivedCount ? 'All chats are archived.' : 'Start a conversation with a friend or create a group.'}
              {!loading && <button className="empty-action" onClick={() => {
                if (q || filter !== 'all') { setFilter('all'); setQ(''); }
                else if (archived || archivedCount) switchList(!archived);
                else setModal('new');
              }}>{q || filter !== 'all' ? 'Clear filters' : archived ? 'Show chats' : archivedCount ? 'Open archive' : 'New chat'}</button>}
            </div>
          )}
        </div>
      </aside>

      {/* Main chat view */}
      <main className="main">
        {room ? (
          <Pane
            key={room._id}
            room={room}
            me={me}
            msgs={msgs[room._id]}
            openingUnread={openingUnread}
            hasMore={more[room._id]}
            onMore={() => fetchMsgs(room._id, msgs[room._id][0])}
            onRetry={failed[active] ? () => fetchMsgs(active) : null}
            draft={drafts[active] || {}}
            updateDraft={patch => changeDraft(room._id, patch)}
            sending={sending[active]}
            outgoingVoice={outgoingVoice[active]}
            onSend={(media, first) => sendDraft(room._id, media, first)}
            names={names(room)}
            online={online}
            settings={settings}
            reconnecting={started && !conn}
            covered={!!(modal || lightbox || forward || options || sync)}
            wallpaper={chatWall || settings}
            reply={reply}
            setReply={setReply}
            onBack={() => { setModal(null); setActive(null); }}
            stars={prefs[active]?.stars || []}
            onStar={id => savePrefs(data => toggleStar(data, room._id, id))}
            onForward={setForward}
            onInfo={() => togglePanel('info')}
            showingInfo={roomPanel}
            notify={notify}
            onZoomImage={(src) => setLightbox(src)}
          />
        ) : (
          <div className="empty">
            <Postcard />
            <h2>{rooms.length ? 'Pick up a conversation' : 'Welcome to Sandesh'}</h2>
            <p>{rooms.length ? 'Open a chat from the list or start a new one.' : 'Use a friend’s username and chat code, or create a room for your group.'}</p>
            <button className="cta slim" onClick={() => setModal('new')}>
              <SquarePen size={16} /> New chat
            </button>
            <small className="empty-lock"><Lock size={13} /> New messages are end-to-end encrypted</small>
          </div>
        )}
      </main>

      {selectedRoom && <ChatOptions keepArchived={!android || settings.keepArchived} title={view(selectedRoom, me).title} flags={selectedFlags}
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
      {forward && <ForwardPicker rooms={rooms} selfButton={!personalChat ? selfButton : null} getView={r => view(r, me)} close={() => setForward(null)}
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
        <RoomInfo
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
        <Wallpapers settings={settings} override={chatWall} save={saveWall} reset={() => saveWall(null)} />
      </SidePanel>}
      {sync && !modal && !options && !lightbox && !forward &&
        <HistoryDialog sync={sync} controller={controller.current} />}
      {lightbox && <ImageLightbox src={lightbox} onClose={() => setLightbox(null)} />}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

function Pane({
  room,
  me,
  msgs,
  openingUnread,
  hasMore,
  onMore,
  onRetry,
  draft,
  updateDraft,
  sending,
  outgoingVoice,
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
  stars,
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

  const [actionId, setActionId] = useState(null);
  const [library, setLibrary] = useState(false);
  const [recording, setRecording] = useState(false);
  const [away, setAway] = useState(false);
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
  const matches = useMemo(() => !query.trim() ? [] : (msgs || []).filter(m =>
    !m.deleted && !m.inaccessible && m.text?.toLowerCase().includes(query.trim().toLowerCase())).reverse(), [query, msgs]);
  const selected = jumpId || (finding && matches[match]?._id);
  const jump = id => {
    if (!byId.has(id)) return notify('Load earlier messages to view the original.');
    setLibrary(false);
    setJumpId(id);
    clearTimeout(highlight.current);
    highlight.current = setTimeout(() => setJumpId(null), 2200);
    requestAnimationFrame(() => box.current?.querySelector('.match')?.scrollIntoView({ block: 'center' }));
  };
  useEffect(() => {
    if (selected) box.current?.querySelector('.match')?.scrollIntoView({ block: 'center' });
  }, [selected]);
  const closeFind = () => { setFinding(false); setQuery(''); setMatch(0); };
  const [emoji, setEmoji] = useState(false);
  usePhoneBack(20, gallery ? () => setGallery(false) : recording ? () => setRecording(false) : emoji ? () => setEmoji(false)
    : finding ? closeFind : reply ? () => setReply(null) : null);


  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !msgs?.length) return;
    if (firstPage.current) {
      firstPage.current = false;
      const start = firstUnread(msgs, openingUnread, me._id);
      if (start) {
        setBoundary(start);
        stick.current = false;
        const target = el.querySelector('[data-message="' + start + '"]');
        if (target) {
          target.scrollIntoView({ block: 'start' });
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
          setAway(!stick.current);
          return;
        }
      }
    }
    if (stick.current) el.scrollTop = el.scrollHeight;
  }, [msgs?.length, outgoingVoice]);

  useEffect(() => {
    const t = ta.current;
    if (t) {
      t.style.height = 'auto';
      t.style.height = Math.min(t.scrollHeight, 140) + 'px';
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
    stick.current = true;
    setEmoji(false);
    clearTimeout(tm.current);
    if (typ.current) stop();
    onSend();
    ta.current?.focus();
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
    if (paging) return;
    setPaging(true);
    const h = box.current.scrollHeight - box.current.scrollTop;
    const previousSelection = selected;
    stick.current = false;
    await onMore();
    setPaging(false);
    requestAnimationFrame(() => {
      if (!box.current) return;
      const match = box.current.querySelector('.match');
      if (match && !previousSelection) match.scrollIntoView({ block: 'center' });
      else box.current.scrollTop = box.current.scrollHeight - h;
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

  const action = byId.get(actionId);
  useViewReceipts({ box, roomId: room._id, uid: me._id, msgs, socket,
    off: !!(v.self || me.hideActivity || covered || reconnecting || library || action || photos || camera || gallery) });
  const erase = () => {
    if (!window.confirm('Delete this message for everyone?')) return;
    setActionId(null);
    if (!socket.connected) return notify('Reconnect before deleting.');
    socket.timeout(10000).emit('message:delete', { messageId: actionId }, (error, result) => {
      if (error || !result?.ok) notify(result?.error || 'Deletion unconfirmed.');
    });
  };
  return (
    <>
      {photos && <PhotoStudio photos={photos} caption={text} recipient={v.self ? 'Message yourself' : v.title}
        disabled={waiting || reconnecting} close={() => setPhotos(null)}
        send={(media, first) => { stick.current = true; return onSend(media, first); }}/>}
      {(gallery || camera) && <MediaPicker initialCamera={camera} recent={recent}
        close={() => {setCamera(false);setGallery(false);}}
        browse={() => imgInputRef.current?.click()}
        onPhoto={images => { setCamera(false); setGallery(false); setPhotos(images); }}/>}

      {action && !action.deleted && <MessageOptions message={action} self={v.self} group={isGroup} mine={action.sender._id === me._id}
        starred={stars.includes(actionId)} close={() => setActionId(null)} erase={erase} notify={notify}
        reply={() => { setReply(action); setActionId(null); requestAnimationFrame(() => ta.current?.focus()); }}
        forward={() => { setActionId(null); onForward(action); }}
        onStar={() => { onStar(actionId); setActionId(null); }} />}
      {library && <Library rows={msgs || []} stars={stars} close={() => setLibrary(false)} jump={jump}
        viewImage={src => { setLibrary(false); onZoomImage(src); }} more={hasMore} loadMore={older} paging={paging} />}
      <header className="chead">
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
      </header>

      <button className={'encryption-note' + (waiting ? ' waiting' : '')} onClick={onInfo}>
        <Lock size={13} />
        {waiting ? 'Sending paused until all members set up encryption.'
          : room.type === 'public' ? 'End-to-end encrypted · Anyone can join this public room'
          : 'End-to-end encrypted'}
      </button>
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
        onDrop={e => { e.preventDefault(); attach(Array.from(e.dataTransfer.files)); }}
        onScroll={() => {
          const e = box.current;
          stick.current = e.scrollHeight - e.scrollTop - e.clientHeight < 90;
          setAway(!stick.current);
        }}
        aria-live="polite"
      >
        {hasMore && (
          <button className="older" disabled={paging} onClick={older}>
            <ChevronUp size={16} /> Load earlier messages
          </button>
        )}
        {!msgs && (onRetry ? <button className="older" onClick={onRetry}>Retry loading messages</button> : <div className="none">Loading…</div>)}
        {msgs?.length === 0 && <div className="none">{v.self
          ? 'Keep notes, photos and voice messages here for yourself.' : 'Send the first message'}</div>}
        {msgs?.map((m, i) => {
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
          return (
            <div key={m._id} data-message={m._id} className={selected === m._id ? "mwrap match" : "mwrap"}>
              {newDay && (
                <div className="day">
                  <span>{day(d)}</span>
                </div>
              )}
              {boundary === m._id && <div className="unread-divider"><span>New messages</span></div>}
              <div className={`row ${mine ? 'mine' : ''} ${first ? 'first' : ''}`}>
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
                <div className="bub" data-actions={available || undefined}
                  data-confirm-view={available && !mine && m.canConfirmView ? m._id : undefined}
                  {...(available ? messageGesture(options, android && settings.swipeReply
                    ? () => { setReply(m); ta.current?.focus(); } : null) : {})}>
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
                      onClick={() => onZoomImage(m.image)}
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

                  <time dateTime={m.createdAt} title={format(d, 'd MMM yyyy, HH:mm')}>
                    {stars.includes(m._id) && !m.deleted && <Star size={12} aria-label="Starred" fill="currentColor" />}
                    {available ? <button type="button" className="bubble-meta" onClick={options}
                      aria-haspopup="dialog" aria-label={[format(d, 'HH:mm'), stage && receiptLabel(stage, isGroup), 'Message options'].filter(Boolean).join(' · ')}>
                      {stage && <Receipt stage={stage} group={isGroup} />}
                      {format(d, 'HH:mm')}
                    </button> : format(d, 'HH:mm')}
                  </time>
                </div>
                {!android && available && <button className="msg-more" aria-label="Message options"
                  onClick={() => setActionId(m._id)}><Ellipsis size={17} /></button>}
              </div>
            </div>
          );
        })}
        {outgoingVoice && !msgs?.some(m => m.voice?.data === outgoingVoice.data) &&
          <div className="row mine first"><div className="bub voice-sending" role="status">
            <VoicePlayer voice={outgoingVoice}/><small><Loader2 size={12} className="spin"/> Sending…</small>
          </div></div>}
      </div>

      {/* Composer Footer */}
      <footer className="composer">
        {away && <button className="latest" aria-label="Jump to latest" onClick={() => {
          closeFind();
          box.current.scrollTop = box.current.scrollHeight;
        }}><ArrowDown size={18} /></button>}
        {voice && !outgoingVoice && <div className="pending-img-bar">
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
          <div className="replybar">
            <CornerUpLeft size={16} strokeWidth={1.7} />
            <div>
              <b>{reply.sender.name}</b>
              <span>{preview(reply)}</span>
            </div>
            <button
              className="ib sm"
              onClick={() => setReply(null)}
              aria-label="Cancel reply"
            >
              <X size={17} strokeWidth={1.7} />
            </button>
          </div>
        )}

        {emoji && (
          <div className="emojis">
            {EMOJI.map((e) => (
              <button
                key={e}
                onClick={() => {
                  if (text.length + e.length <= 2000) setText(text + e);
                  ta.current?.focus();
                }}
              >
                {e}
              </button>
            ))}
          </div>
        )}

        <div className={'cbox' + (recording ? ' capturing' : '')}>
          <button
            className="ib"
            onClick={() => { setGallery(false); setEmoji(!emoji); }}
            aria-expanded={emoji}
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
            readOnly={sending}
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
            : <button
            className="send"
            onClick={() => { setGallery(false); send(); }}
            disabled={waiting || sending || preparing || (!text.trim() && !pendingImg && !voice)}
            aria-label="Send"
          >
            {sending || preparing ? <Loader2 className="spin" size={20} /> : <SendHorizontal size={20} strokeWidth={1.8} />}
          </button>}
        </div>
      </footer>
    </>
  );
}

function RoomInfo({ onWallpaper, wallpaper, inherited, muted, toggleMute, room, me, online, onClose, onLeave, notify }) {
  const v = view(room, me);
  return (
    <SidePanel right title={v.self ? 'Message yourself' : room.type === 'dm' ? 'Contact info' : 'Room info'} close={onClose}>
      <div className="infohead">
        <Avatar name={v.self ? me.name : v.title} color={v.color} avatar={v.avatar} size={84} />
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
