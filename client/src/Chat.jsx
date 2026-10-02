import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  MessagesSquare,
  Settings2,
  SquarePen,
  Search,
  SendHorizontal,
  Smile,
  ArrowLeft,
  Info,
  CornerUpLeft,
  Trash2,
  X,
  Hash,
  Lock,
  Copy,
  LogOut,
  ChevronUp,
  WifiOff,
  Image as ImageIcon,
  Camera,
  Check,
  Download,
  Share2
} from 'lucide-react';
import { format, isToday, isYesterday, isSameDay, formatDistanceToNowStrict } from 'date-fns';
import { api, socket, errMsg } from './api.js';
import { Avatar, Modal, Logo, beep, hashColor, ImageLightbox } from './ui.jsx';
import Settings from './Settings.jsx';
import NewChat from './NewChat.jsx';

const EMOJI = ['😀', '😂', '🥹', '😍', '😎', '🤔', '😭', '🥳', '👍', '👏', '🙏', '🔥', '❤️', '💯', '✨', '🎉', '😅', '🤝', '👀', '💬', '😴', '🤯', '😇', '🫶'];

const view = (r, me) => {
  if (r.type === 'dm') {
    const p = r.members.find((m) => m._id !== me._id) || r.members[0] || {};
    return { title: p.name || 'Chat', color: p.color ?? 0, avatar: p.avatar, peer: p };
  }
  return { title: r.name, color: hashColor(r.name), avatar: null, peer: null };
};

const day = (d) => (isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : format(d, 'd MMMM yyyy'));
const short = (d) => (isToday(d) ? format(d, 'HH:mm') : isYesterday(d) ? 'Yesterday' : format(d, 'dd/MM/yy'));

export default function Chat({ me, setMe, settings, setSettings, onLogout }) {
  const [rooms, setRooms] = useState([]);
  const [active, setActive] = useState(null);
  const [msgs, setMsgs] = useState({});
  const [more, setMore] = useState({});
  const [typing, setTyping] = useState({});
  const [online, setOnline] = useState(new Set());
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(null);
  const [reply, setReply] = useState(null);
  const [conn, setConn] = useState(true);
  const [toast, setToast] = useState('');
  const [lightbox, setLightbox] = useState(null);

  const ref = useRef({});
  ref.current = { active, rooms, settings };

  const notify = (m) => {
    setToast(m);
    setTimeout(() => setToast(''), 3500);
  };

  const loadRooms = useCallback(
    () => api.get('/rooms').then((r) => setRooms(r.data)).catch((e) => notify(errMsg(e))),
    []
  );

  const fetchMsgs = useCallback(async (id, before) => {
    try {
      const { data } = await api.get(`/rooms/${id}/messages`, { params: { before } });
      setMsgs((m) => ({ ...m, [id]: before ? [...data, ...(m[id] || [])] : data }));
      setMore((m) => ({ ...m, [id]: data.length === 40 }));
    } catch (e) {
      notify(errMsg(e));
    }
  }, []);

  useEffect(() => {
    loadRooms();
    socket.connect();
    const on = {
      connect: () => {
        setConn(true);
        loadRooms();
        if (ref.current.active) fetchMsgs(ref.current.active);
      },
      disconnect: () => setConn(false),
      'presence:list': (l) => setOnline(new Set(l)),
      presence: ({ uid, online: o, lastSeen }) => {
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
      'message:new': (m) => {
        const rid = m.room;
        const mine = m.sender._id === me._id;
        const seen = ref.current.active === rid && !document.hidden;
        if (!ref.current.rooms.some((r) => r._id === rid)) loadRooms();
        setMsgs((x) => (x[rid] ? { ...x, [rid]: [...x[rid].filter((y) => y._id !== m._id), m] } : x));
        setRooms((rs) => {
          const i = rs.findIndex((r) => r._id === rid);
          if (i < 0) return rs;
          const preview = m.text || (m.image ? '📷 Photo' : 'Message');
          return [
            {
              ...rs[i],
              last: { text: preview, at: m.createdAt, by: m.sender._id },
              unread: mine || seen ? 0 : rs[i].unread + 1,
            },
            ...rs.filter((_, j) => j !== i),
          ];
        });
        if (seen && !mine) socket.emit('read', { roomId: rid });
        if (!mine && !seen) {
          if (ref.current.settings.sound) beep();
          if (ref.current.settings.desktop && 'Notification' in window && Notification.permission === 'granted') {
            new Notification(m.sender.name, { body: m.text || 'Sent a photo' });
          }
        }
      },
      'message:deleted': ({ roomId, messageId }) =>
        setMsgs((x) =>
          x[roomId]
            ? {
                ...x,
                [roomId]: x[roomId].map((m) =>
                  m._id === messageId ? { ...m, deleted: true, text: '', image: null } : m
                ),
              }
            : x
        ),
      typing: ({ roomId, uid, on: o }) => {
        setTyping((t) => {
          const r = { ...(t[roomId] || {}) };
          o ? (r[uid] = Date.now() + 3500) : delete r[uid];
          return { ...t, [roomId]: r };
        });
        if (o) {
          setTimeout(
            () =>
              setTyping((t) => {
                const r = { ...(t[roomId] || {}) };
                if (r[uid] && r[uid] <= Date.now()) delete r[uid];
                return { ...t, [roomId]: r };
              }),
            3600
          );
        }
      },
      'room:members': ({ roomId, members }) =>
        setRooms((rs) => rs.map((r) => (r._id === roomId ? { ...r, members } : r))),
    };
    Object.entries(on).forEach(([e, f]) => socket.on(e, f));
    return () => {
      Object.entries(on).forEach(([e, f]) => socket.off(e, f));
      socket.disconnect();
    };
  }, []);

  const open = (id) => {
    setActive(id);
    setReply(null);
    setModal(null);
    setRooms((rs) => rs.map((r) => (r._id === id ? { ...r, unread: 0 } : r)));
    if (!msgs[id]) fetchMsgs(id);
    socket.emit('read', { roomId: id });
  };

  const add = (room) => {
    setRooms((rs) => [room, ...rs.filter((r) => r._id !== room._id)]);
    open(room._id);
  };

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

  const list = useMemo(
    () =>
      rooms.filter((r) => {
        const v = view(r, me);
        return (
          v.title.toLowerCase().includes(q.toLowerCase()) &&
          (filter === 'all' ||
            (filter === 'unread' && r.unread) ||
            (filter === 'direct' && r.type === 'dm') ||
            (filter === 'groups' && r.type !== 'dm'))
        );
      }),
    [rooms, q, filter]
  );

  const room = rooms.find((r) => r._id === active);
  const names = (r) =>
    Object.keys(typing[r._id] || {})
      .filter((u) => u !== me._id)
      .map((u) => r.members.find((m) => m._id === u)?.name.split(' ')[0])
      .filter(Boolean);
  const totalUnread = rooms.reduce((a, r) => a + r.unread, 0);

  return (
    <div className={`shell ${active ? 'in-chat' : ''}`}>
      {!conn && (
        <div className="banner">
          <WifiOff size={16} strokeWidth={1.7} /> Reconnecting…
        </div>
      )}

      {/* Navigation Rail */}
      <nav className="rail">
        <Logo size={42} />
        <button className="rb on" aria-label="Chats">
          <MessagesSquare size={22} strokeWidth={1.6} />
          {totalUnread > 0 && <i className="pip" />}
        </button>
        <div className="grow" />
        <button className="rb" onClick={() => setModal('settings')} aria-label="Settings">
          <Settings2 size={22} strokeWidth={1.6} />
        </button>
        <button
          className="rb avbtn"
          onClick={() => setModal('settings')}
          aria-label="Profile"
          title={`Signed in as @${me.username}`}
        >
          <Avatar name={me.name} color={me.color} avatar={me.avatar} size={38} />
        </button>
      </nav>

      {/* Side list */}
      <aside className="side">
        <header>
          <div className="side-title">
            <h2>Chats</h2>
            {me?.userCode && (
              <span className="my-handle-chip" title="Your WhatsApp-style Secret Code">
                @{me.username} • #{me.userCode}
              </span>
            )}
          </div>
          <button className="ib fill" onClick={() => setModal('new')} aria-label="New chat">
            <SquarePen size={19} strokeWidth={1.6} />
          </button>
        </header>

        <label className="search">
          <Search size={18} strokeWidth={1.6} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats..." />
        </label>

        <div className="pills">
          {['all', 'unread', 'direct', 'groups'].map((f) => (
            <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
              {f[0].toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>

        <div className="rooms">
          {list.map((r) => {
            const v = view(r, me);
            const t = names(r);
            const isOn = v.peer && online.has(v.peer._id);
            return (
              <button
                key={r._id}
                className={`ritem ${r._id === active ? 'on' : ''}`}
                onClick={() => open(r._id)}
              >
                <Avatar name={v.title} color={v.color} avatar={v.avatar} online={isOn} />
                <span className="rmid">
                  <b>{v.title}</b>
                  <small className={t.length ? 'typ' : ''}>
                    {t.length
                      ? 'typing…'
                      : r.last?.text
                      ? `${r.last.by === me._id ? 'You: ' : ''}${r.last.text}`
                      : 'No messages yet'}
                  </small>
                </span>
                <span className="rend">
                  {r.last?.at && <time>{short(new Date(r.last.at))}</time>}
                  {r.unread > 0 && <em>{r.unread > 99 ? '99+' : r.unread}</em>}
                </span>
              </button>
            );
          })}
          {!list.length && (
            <div className="none">
              {rooms.length
                ? 'No chats match.'
                : 'No chats yet. Start a secure conversation using Username + Secret Code.'}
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
            hasMore={more[room._id]}
            onMore={() => fetchMsgs(room._id, msgs[room._id][0]?.createdAt)}
            names={names(room)}
            online={online}
            settings={settings}
            reply={reply}
            setReply={setReply}
            onBack={() => setActive(null)}
            onInfo={() => setModal('info')}
            notify={notify}
            onZoomImage={(src) => setLightbox(src)}
          />
        ) : (
          <div className="empty">
            <div className="orb">
              <Logo size={76} />
            </div>
            <h2>Sandesh Web</h2>
            <p>End-to-end private messaging with real-time delivery and unique Secret Codes.</p>
            <button className="cta slim" onClick={() => setModal('new')}>
              Start new chat
            </button>
          </div>
        )}
      </main>

      {modal === 'new' && (
        <NewChat me={me} onClose={() => setModal(null)} onDone={add} notify={notify} />
      )}
      {modal === 'settings' && (
        <Settings
          me={me}
          setMe={setMe}
          s={settings}
          set={setSettings}
          onClose={() => setModal(null)}
          onLogout={onLogout}
          notify={notify}
        />
      )}
      {modal === 'info' && room && (
        <RoomInfo
          room={room}
          me={me}
          online={online}
          onClose={() => setModal(null)}
          onLeave={() => leave(room._id)}
          notify={notify}
        />
      )}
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
  hasMore,
  onMore,
  names,
  online,
  settings,
  reply,
  setReply,
  onBack,
  onInfo,
  notify,
  onZoomImage,
}) {
  const v = view(room, me);
  const box = useRef();
  const stick = useRef(true);
  const typ = useRef(false);
  const tm = useRef();
  const ta = useRef();
  const imgInputRef = useRef();

  const [text, setText] = useState('');
  const [emoji, setEmoji] = useState(false);
  const [pendingImg, setPendingImg] = useState(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [msgs?.length]);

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
      if (typ.current) socket.emit('typing', { roomId: room._id, on: false });
    },
    []
  );

  const stop = () => {
    typ.current = false;
    socket.emit('typing', { roomId: room._id, on: false });
  };

  const change = (e) => {
    setText(e.target.value);
    if (!typ.current) {
      typ.current = true;
      socket.emit('typing', { roomId: room._id, on: true });
    }
    clearTimeout(tm.current);
    tm.current = setTimeout(stop, 2000);
  };

  const handleSelectImage = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      notify('Image size must be less than 15MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setPendingImg(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const send = () => {
    const t = text.trim();
    if (!t && !pendingImg) return;
    stick.current = true;
    setText('');
    const imgToSend = pendingImg;
    setPendingImg(null);
    setEmoji(false);
    clearTimeout(tm.current);
    if (typ.current) stop();

    socket.emit(
      'message:send',
      { roomId: room._id, text: t, image: imgToSend || undefined, replyTo: reply?._id },
      (r) => r?.error && notify(r.error)
    );
    setReply(null);
  };

  const key = (e) => {
    if (e.key === 'Escape') {
      setReply(null);
      setPendingImg(null);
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
    const h = box.current.scrollHeight;
    stick.current = false;
    await onMore();
    setTimeout(() => {
      box.current.scrollTop = box.current.scrollHeight - h;
    }, 60);
  };

  const sub = names.length ? (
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

  return (
    <>
      <header className="chead">
        <button className="ib back" onClick={onBack} aria-label="Back">
          <ArrowLeft size={21} strokeWidth={1.6} />
        </button>
        <Avatar
          name={v.title}
          color={v.color}
          avatar={v.avatar}
          size={42}
          online={v.peer && online.has(v.peer._id)}
        />
        <div className="hmid">
          <b>{v.title}</b>
          <small>{sub}</small>
        </div>
        <button className="ib" onClick={onInfo} aria-label="Chat info">
          <Info size={21} strokeWidth={1.6} />
        </button>
      </header>

      <div
        className="msgs"
        ref={box}
        onScroll={() => {
          const e = box.current;
          stick.current = e.scrollHeight - e.scrollTop - e.clientHeight < 120;
        }}
        aria-live="polite"
      >
        {hasMore && (
          <button className="older" onClick={older}>
            <ChevronUp size={16} /> Load earlier messages
          </button>
        )}
        {!msgs && <div className="none">Loading…</div>}
        {msgs?.length === 0 && <div className="none">No messages yet. Send a message or photo to start!</div>}
        {msgs?.map((m, i) => {
          const d = new Date(m.createdAt);
          const p = msgs[i - 1];
          const newDay = !p || !isSameDay(d, new Date(p.createdAt));
          const first =
            newDay || p.sender._id !== m.sender._id || d - new Date(p.createdAt) > 300000;
          const mine = m.sender._id === me._id;
          return (
            <div key={m._id} className="mwrap">
              {newDay && (
                <div className="day">
                  <span>{day(d)}</span>
                </div>
              )}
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
                <div className="bub">
                  {isGroup && !mine && first && (
                    <b className="who" style={{ color: `var(--n${m.sender.color % 6})` }}>
                      {m.sender.name}
                    </b>
                  )}
                  {m.replyTo && (
                    <div className="quote">
                      <b>{m.replyTo.sender?.name}</b>
                      <span>
                        {m.replyTo.deleted
                          ? 'Message deleted'
                          : m.replyTo.image
                          ? '📷 Photo'
                          : m.replyTo.text}
                      </span>
                    </div>
                  )}

                  {/* Render Image Message */}
                  {!m.deleted && m.image && (
                    <div
                      className="msg-img-container"
                      onClick={() => onZoomImage(m.image)}
                      title="Click to zoom photo"
                    >
                      <img src={m.image} alt="Sent photo" className="chat-msg-img" />
                    </div>
                  )}

                  {m.deleted ? (
                    <i className="gone">This message was deleted</i>
                  ) : (
                    m.text && <span className="txt">{m.text}</span>
                  )}

                  <time>{format(d, 'HH:mm')}</time>

                  {!m.deleted && (
                    <div className="acts">
                      <button
                        onClick={() => {
                          setReply(m);
                          ta.current?.focus();
                        }}
                        aria-label="Reply"
                        title="Reply"
                      >
                        <CornerUpLeft size={16} strokeWidth={1.7} />
                      </button>
                      {mine && (
                        <button
                          onClick={() => socket.emit('message:delete', { messageId: m._id })}
                          aria-label="Delete"
                          title="Delete message"
                        >
                          <Trash2 size={16} strokeWidth={1.7} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Composer Footer */}
      <footer className="composer">
        {/* Pending Image Preview Banner */}
        {pendingImg && (
          <div className="pending-img-bar">
            <div className="pending-img-preview" onClick={() => onZoomImage(pendingImg)}>
              <img src={pendingImg} alt="Preview" />
            </div>
            <div className="pending-img-info">
              <b>Photo attached</b>
              <small>Add optional caption below or send directly</small>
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
              <span>{reply.image ? '📷 Photo' : reply.text}</span>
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
                  setText(text + e);
                  ta.current?.focus();
                }}
              >
                {e}
              </button>
            ))}
          </div>
        )}

        <div className="cbox">
          <button
            className="ib"
            onClick={() => setEmoji(!emoji)}
            aria-label="Emoji"
            title="Add Emoji"
          >
            <Smile size={22} strokeWidth={1.6} />
          </button>

          {/* Photo / Image Attachment Button */}
          <button
            className="ib"
            onClick={() => imgInputRef.current?.click()}
            aria-label="Attach Photo"
            title="Send Photo"
          >
            <ImageIcon size={21} strokeWidth={1.6} />
          </button>
          <input
            type="file"
            ref={imgInputRef}
            onChange={handleSelectImage}
            accept="image/*"
            style={{ display: 'none' }}
          />

          <textarea
            ref={ta}
            rows={1}
            value={text}
            onChange={change}
            onKeyDown={key}
            placeholder={pendingImg ? 'Add a caption…' : 'Write a message'}
          />

          <button
            className="send"
            onClick={send}
            disabled={!text.trim() && !pendingImg}
            aria-label="Send"
          >
            <SendHorizontal size={20} strokeWidth={1.8} />
          </button>
        </div>
      </footer>
    </>
  );
}

function RoomInfo({ room, me, online, onClose, onLeave, notify }) {
  const v = view(room, me);
  const [copied, setCopied] = useState(false);

  const copyPeerCode = () => {
    if (v.peer?.userCode) {
      navigator.clipboard?.writeText(v.peer.userCode);
      setCopied(true);
      notify('Secret code copied!');
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <Modal title={room.type === 'dm' ? 'Contact Info' : 'Room Info'} onClose={onClose}>
      <div className="infohead">
        <Avatar name={v.title} color={v.color} avatar={v.avatar} size={84} />
        <h3>{v.title}</h3>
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

      {/* WhatsApp Secret Code Badge in DM Info */}
      {room.type === 'dm' && v.peer?.userCode && (
        <div className="secret-code-card">
          <div className="secret-code-head">
            <b>Unique WhatsApp Secret Code</b>
            <small>Used to verify and establish connection with @{v.peer.username}</small>
          </div>
          <div className="secret-code-actions">
            <div className="secret-code-badge">
              <span>#</span>
              <b>{v.peer.userCode}</b>
            </div>
            <button type="button" className="btn-copy" onClick={copyPeerCode}>
              {copied ? <Check size={16} /> : <Copy size={16} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>
      )}

      {room.code && (
        <button
          className="code"
          onClick={() => {
            navigator.clipboard?.writeText(room.code);
            notify('Invite code copied');
          }}
        >
          <span>Invite code</span>
          <b>{room.code}</b>
          <Copy size={17} strokeWidth={1.6} />
        </button>
      )}

      {room.type !== 'dm' && (
        <div className="members">
          {room.members.map((m) => (
            <div key={m._id}>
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
                <small>@{m.username} • #{m.userCode || 'code'}</small>
              </span>
              {room.admin === m._id && <em>Admin</em>}
            </div>
          ))}
        </div>
      )}

      {room.type !== 'dm' && (
        <button className="danger" onClick={onLeave}>
          <LogOut size={18} strokeWidth={1.6} /> Leave room
        </button>
      )}
    </Modal>
  );
}
