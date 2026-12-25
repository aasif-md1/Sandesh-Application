import { Skeleton, LoadError } from './Loading.jsx';
import { parseContact } from './inbox.js';
import { useEffect, useRef, useState } from 'react';
import { ChevronRight, UserRound, Hash, Lock, KeyRound, ShieldCheck, Copy, Check, Send } from 'lucide-react';
import { api, errMsg } from './api.js';
import { Avatar, Modal, copyText } from './ui.jsx';

export function MessageYourself({ me, existing, onDone, notify }) {
  const pending = useRef(null);
  const [opening, setOpening] = useState(false);
  useEffect(() => () => pending.current?.abort(), []);
  const open = async () => {
    if (pending.current) return;
    if (existing) return onDone(existing);
    const controller = new AbortController();
    pending.current = controller;
    setOpening(true);
    try {
      const { data } = await api.post('/dm/self', {}, { signal: controller.signal });
      if (data?.type !== 'dm' || data.members?.length !== 1 || data.members[0]._id !== me._id)
        throw new Error('Could not open your personal chat.');
      if (!controller.signal.aborted) onDone(data);
    } catch (error) {
      if (!controller.signal.aborted) notify(errMsg(error));
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setOpening(false);
    }
  };
  return <button className="personal-chat" type="button" disabled={opening} onClick={open}>
    <Avatar name={me.name} color={me.color} avatar={me.avatar} size={40} />
    <span><b>{me.name} (You)</b><small>{opening ? 'Opening…' : 'Message yourself'}</small></span>
    <ChevronRight size={18} />
  </button>;
}

export default function NewChat({ me, selfButton, onClose, onDone, notify }) {
  const [tab, setTab] = useState('dm');
  const [targetUsername, setTargetUsername] = useState('');
  const [targetCode, setTargetCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  // Group creation & joining
  const [searching, setSearching] = useState(true);
  const [discoveryError, setDiscoveryError] = useState('');
  const [attempt, retry] = useState(0);
  const [pub, setPub] = useState([]);
  const [name, setName] = useState('');
  const [type, setType] = useState('private');
  const [roomCode, setRoomCode] = useState('');
  const [searchPub, setSearchPub] = useState('');

  const pasteContact = e => {
    const match = parseContact(e.clipboardData.getData('text/plain'));
    if (!match) return;
    e.preventDefault();
    setTargetUsername(match.username);
    setTargetCode(match.code);
  };

  const copyMyCode = async () => {
    const text = `@${me.username} #${me.userCode}`;
    if (!await copyText(text, notify)) return;
    setCopied(true);

    setTimeout(() => setCopied(false), 2500);
  };

  const handleConnectDm = async (e) => {
    e.preventDefault();
    if (!targetUsername.trim() || !targetCode.trim()) {
      notify('Both username and chat code are required.');
      return;
    }
    setBusy(true);
    try {
      const { data } = await api.post('/dm/connect', {
        username: targetUsername.trim(),
        code: targetCode.trim()
      });
      notify(`Connected with @${targetUsername.replace(/^@/, '')}!`);
      onDone(data);
    } catch (err) {
      notify(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const run = async p => {
    setBusy(true);
    try { onDone((await p).data); }
    catch (e) { notify(errMsg(e)); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    if (tab !== 'join') return;
    setSearching(true);
    setDiscoveryError('');
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.get('/rooms/discover', { params: { q: searchPub }, signal: controller.signal })
        .then(r => { if (!controller.signal.aborted) setPub(r.data); })
        .catch(e => { if (!controller.signal.aborted) setDiscoveryError(errMsg(e)); })
        .finally(()=>{ if (!controller.signal.aborted) setSearching(false); });
    }, 220);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [tab, searchPub, attempt]);

  return (
    <Modal title="New chat" onClose={onClose}>
      <div className="seg">
        <button aria-pressed={tab === 'dm'} disabled={busy} className={tab === 'dm' ? 'on' : ''} onClick={() => setTab('dm')}>
          Direct chat
        </button>
        <button aria-pressed={tab === 'create'} disabled={busy} className={tab === 'create' ? 'on' : ''} onClick={() => setTab('create')}>
          Create room
        </button>
        <button aria-pressed={tab === 'join'} disabled={busy} className={tab === 'join' ? 'on' : ''} onClick={() => { setTab('join'); setSearchPub(''); }}>
          Join room
        </button>
      </div>

      {tab === 'dm' && (
        <div className="stack">
          {selfButton}
          {/* Privacy Explanation Banner */}
          <div className="privacy-card">
            <div className="privacy-head">
              <ShieldCheck size={20} className="shield-icon" />
              <div>
                <b>Start a direct chat</b>
                <small>Paste a Sandesh invite into either field, or enter both details.</small>
              </div>
            </div>

            {/* Share Your Own Code Card */}
            {me?.userCode && (
              <div className="my-code-box">
                <div className="my-code-info">
                  <span className="lbl-sm">Your chat details</span>
                  <b>@{me.username} <span className="code-pill">#{me.userCode}</span></b>
                </div>
                <button type="button" className="btn-copy" onClick={copyMyCode}>
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            )}
          </div>

          <form onSubmit={handleConnectDm} className="stack">
            <label className="lbl">
              Their username
              <div className="field">
                <UserRound size={18} aria-hidden="true"/>
                <input
                  type="text"
                  onPaste={pasteContact}
                  value={targetUsername}
                  onChange={(e) => setTargetUsername(e.target.value.trim().replace(/^@/, '').toLowerCase())}
                  maxLength={21} autoCapitalize="none" spellCheck={false}
                  placeholder="Enter their username"
                  required
                />
              </div>
            </label>

            <label className="lbl">
              Chat code
              <div className="field">
                <span className="at-prefix">#</span>
                <input
                  type="text"
                  onPaste={pasteContact}
                  value={targetCode}
                  onChange={(e) => setTargetCode(e.target.value)}
                  autoComplete="off" maxLength={11} autoCapitalize="none"
                  placeholder="Enter their chat code"
                  required
                />
              </div>
            </label>

            <button className="cta" disabled={busy || !targetUsername.trim() || !targetCode.trim()}>
              <Send size={18} />
              <span>{busy ? 'Connecting…' : 'Start chat'}</span>
            </button>
          </form>
        </div>
      )}

      {tab === 'create' && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            run(api.post('/rooms', { name, type }));
          }}
        >
          <label className="lbl">
            Room name
            <div className="field">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Choose a room name"
                required
                maxLength={40}
                autoFocus
              />
            </div>
          </label>
          <div className="choice">
            <button
              type="button"
              className={type === 'public' ? 'on' : ''}
              onClick={() => setType('public')}
            >
              <Hash size={20} strokeWidth={1.6} />
              <b>Public</b>
              <small>Anyone can join and read new messages</small>
            </button>
            <button
              type="button"
              className={type === 'private' ? 'on' : ''}
              onClick={() => setType('private')}
            >
              <Lock size={20} strokeWidth={1.6} />
              <b>Private</b>
              <small>Invite only. New members see future encrypted messages.</small>
            </button>
          </div>
          <button className="cta" disabled={busy || !name.trim()}>Create room</button>
        </form>
      )}

      {tab === 'join' && (
        <div className="stack">
          <form
            className="field codein"
            onSubmit={(e) => {
              e.preventDefault();
              run(api.post('/rooms/join', { code: roomCode }));
            }}
          >
            <KeyRound size={18} strokeWidth={1.6} />
            <input
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              aria-label="Room invite code" autoCapitalize="characters" maxLength={16}
              placeholder="Enter the invite code"
            />
            <button className="cta slim" disabled={busy || !roomCode.trim()}>
              Join
            </button>
          </form>

          <label className="search">
            <input
              value={searchPub}
              onChange={(e) => setSearchPub(e.target.value)}
              aria-label="Search public rooms" placeholder="Search public rooms"
            />
          </label>

          <div className="plist">
            {searching ? <Skeleton count={3} label="Finding public rooms"/> : discoveryError ?
              <LoadError message={discoveryError} retry={()=>retry(n=>n+1)}/> : pub.map((r) => (
              <button
                key={r._id} disabled={busy}
                onClick={() => run(api.post('/rooms/join', { id: r._id }))}
              >
                <Avatar name={r.name} color={r.name.length} size={40} />
                <span>
                  <b>{r.name}</b>
                  <small>
                    {r.count} member{r.count > 1 ? 's' : ''}
                  </small>
                </span>
              </button>
            ))}
            {!searching && !discoveryError && !pub.length && (
              <div className="none">No public rooms to join yet.</div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
