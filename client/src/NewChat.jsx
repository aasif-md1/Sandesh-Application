import { useState } from 'react';
import { Hash, Lock, KeyRound, ShieldCheck, Copy, Check, Send, Sparkles, UserCheck } from 'lucide-react';
import { api, errMsg } from './api.js';
import { Avatar, Modal } from './ui.jsx';

export default function NewChat({ me, onClose, onDone, notify }) {
  const [tab, setTab] = useState('dm');
  const [targetUsername, setTargetUsername] = useState('');
  const [targetCode, setTargetCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  // Group creation & joining
  const [pub, setPub] = useState([]);
  const [name, setName] = useState('');
  const [type, setType] = useState('public');
  const [roomCode, setRoomCode] = useState('');
  const [searchPub, setSearchPub] = useState('');

  const copyMyCode = () => {
    const text = `Hey! Message me on Sandesh. My username is @${me.username} and my secret code is #${me.userCode}`;
    navigator.clipboard?.writeText(text);
    setCopied(true);
    notify('Copied your Username & Secret Code to clipboard!');
    setTimeout(() => setCopied(false), 2500);
  };

  const handleConnectDm = async (e) => {
    e.preventDefault();
    if (!targetUsername.trim() || !targetCode.trim()) {
      notify('Both username and secret code are required.');
      return;
    }
    setBusy(true);
    try {
      const { data } = await api.post('/dm/connect', {
        username: targetUsername.trim(),
        code: targetCode.trim()
      });
      notify(`Connected with @${targetUsername}!`);
      onDone(data);
    } catch (err) {
      notify(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const run = (p) =>
    p
      .then((r) => onDone(r.data))
      .catch((e) => notify(errMsg(e)));

  const searchPublicRooms = (q) => {
    setSearchPub(q);
    api.get('/rooms/discover', { params: { q } }).then((r) => setPub(r.data)).catch(() => {});
  };

  return (
    <Modal title="Start Conversation" onClose={onClose}>
      <div className="seg">
        <button className={tab === 'dm' ? 'on' : ''} onClick={() => setTab('dm')}>
          Private Message
        </button>
        <button className={tab === 'create' ? 'on' : ''} onClick={() => setTab('create')}>
          Create Room
        </button>
        <button className={tab === 'join' ? 'on' : ''} onClick={() => { setTab('join'); searchPublicRooms(''); }}>
          Join Room
        </button>
      </div>

      {tab === 'dm' && (
        <div className="stack">
          {/* Privacy Explanation Banner */}
          <div className="privacy-card">
            <div className="privacy-head">
              <ShieldCheck size={20} className="shield-icon" />
              <div>
                <b>WhatsApp-Style Privacy Protected</b>
                <small>To prevent unsolicited messages, you need both the username and their unique secret code.</small>
              </div>
            </div>

            {/* Share Your Own Code Card */}
            {me?.userCode && (
              <div className="my-code-box">
                <div className="my-code-info">
                  <span className="lbl-sm">Your Chat Details</span>
                  <b>@{me.username} <span className="code-pill">#{me.userCode}</span></b>
                </div>
                <button type="button" className="btn-copy" onClick={copyMyCode}>
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                  <span>{copied ? 'Copied' : 'Share'}</span>
                </button>
              </div>
            )}
          </div>

          <form onSubmit={handleConnectDm} className="stack">
            <label className="lbl">
              Recipient Username
              <div className="field">
                <span className="at-prefix">@</span>
                <input
                  type="text"
                  value={targetUsername}
                  onChange={(e) => setTargetUsername(e.target.value)}
                  placeholder="e.g. rahul"
                  autoFocus
                  required
                />
              </div>
            </label>

            <label className="lbl">
              Secret Code
              <div className="field">
                <span className="at-prefix">#</span>
                <input
                  type="text"
                  value={targetCode}
                  onChange={(e) => setTargetCode(e.target.value)}
                  placeholder="6-digit PIN e.g. 116085"
                  required
                />
              </div>
            </label>

            <button className="cta" disabled={busy || !targetUsername.trim() || !targetCode.trim()}>
              <Send size={18} />
              <span>{busy ? 'Verifying Code…' : 'Start Secure Chat'}</span>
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
            Room Name
            <div className="field">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Project Discussions"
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
              <small>Anyone can discover and join</small>
            </button>
            <button
              type="button"
              className={type === 'private' ? 'on' : ''}
              onClick={() => setType('private')}
            >
              <Lock size={20} strokeWidth={1.6} />
              <b>Private</b>
              <small>Join only with invite code</small>
            </button>
          </div>
          <button className="cta">Create room</button>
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
              placeholder="Enter Room Invite Code"
            />
            <button className="cta slim" disabled={!roomCode.trim()}>
              Join
            </button>
          </form>

          <label className="search">
            <input
              value={searchPub}
              onChange={(e) => searchPublicRooms(e.target.value)}
              placeholder="Search public rooms..."
            />
          </label>

          <div className="plist">
            {pub.map((r) => (
              <button
                key={r._id}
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
            {!pub.length && (
              <div className="none">No public rooms to join yet.</div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
