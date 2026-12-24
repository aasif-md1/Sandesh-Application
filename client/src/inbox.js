export function selectChats(rooms, prefs, view, filter, query, archived, previews = true, lockedOnly = false) {
  const needle = query.trim().toLowerCase().replace(/^@/, '');
  return rooms.filter(room => {
    const flags = prefs[room._id] || {};
    if (!!flags.locked !== lockedOnly) return false;
    if (!lockedOnly && Boolean(flags.archived) !== archived) return false;
    if (filter === 'unread' && !room.unread && !flags.unread) return false;
    if (filter === 'groups' && room.type === 'dm') return false;
    if (filter === 'direct' && room.type !== 'dm') return false;
    if (!needle) return true;
    const { title, peer, self } = view(room);
    return [title, peer?.username, self ? "Message yourself" : undefined, previews && !flags.locked && !flags.removed?.includes(room.last?.messageId) ? room.last?.text : undefined].some(v => v?.toLowerCase().includes(needle));
  }).sort((a, b) => Number(!!prefs[b._id]?.pinned) - Number(!!prefs[a._id]?.pinned));
}

export function updateFlags(data, id, change) {
  const flags = data[id] || {};
  const next = { ...flags, ...change };
  if (change.archived) delete next.pinned;
  if (change.pinned) delete next.archived;
  for (const key of Object.keys(next)) {
    if (!next[key] || (Array.isArray(next[key]) && !next[key].length)) delete next[key];
  }
  if (Object.keys(next).length) data[id] = next;
  else delete data[id];
}

export function toggleStar(data, id, messageId, remove = false) {
  const stars = new Set(data[id]?.stars);
  if (remove || stars.has(messageId)) stars.delete(messageId);
  else stars.add(messageId);
  updateFlags(data, id, { stars: [...stars] });
}

export function preview(m) {
  if (m.deleted) return 'Message deleted';
  return m.text || (m.voice ? 'Voice note' : m.image ? 'Photo' : 'Message');
}

// Render text literally. Only create anchors for fully qualified web links.
// Never fetch thumbnails, parse markup or send message content to a lookup service.
export function parts(text = '') {
  const result = [];
  let cursor = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'\u202a-\u202e\u2066-\u2069]+/gi)) {
    const value = match[0].replace(/[.,;:!?\])}]+$/, '');
    let url;
    try { url = new URL(value); } catch { continue; }
    if (!url.hostname || url.username || url.password) continue;
    result.push({ text: text.slice(cursor, match.index) }, { text: value, href: url.href, host: url.hostname });
    cursor = match.index + value.length;
  }
  result.push({ text: text.slice(cursor) });
  return result;
}

export function parseContact(text) {
  const parts = text.trim().match(/^(?:Hey! Message me on Sandesh\. My username is )?@([a-z0-9_]{3,20})\s+(?:and my (?:secret|chat) code is )?#([a-z0-9]{4,10})$/i);
  return parts ? { username: parts[1].toLowerCase(), code: parts[2] } : null;
}

export function firstUnread(rows, count, uid) {
  if (!count) return null;
  const incoming = rows.filter(m => !m.deleted && m.sender._id !== uid);
  return incoming[Math.max(0, incoming.length - count)]?._id || null;
}
