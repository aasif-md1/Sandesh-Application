export const selectable = m => m && !m.deleted && !m.inaccessible && !m.removedHere;

export function togglePicked(ids, id) {
  const next = new Set(ids);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

// The history order, not the tapping order, is the order of the forwarded conversation.
export function pickedMessages(rows, ids) {
  return ids.size ? (rows || []).filter(m => ids.has(m._id) && selectable(m)) : [];
}

export function forwardedContent(m) {
  return { text:m.text || '', image:m.image || null, voice:m.voice || null };
}

export function canEraseAll(rows, uid) {
  return rows.length > 0 && rows.every(m => selectable(m) && m.sender._id === uid);
}

export function starBatch(data, room, ids, remove) {
  const flags = data[room] ||= {};
  const stars = new Set(flags.stars);
  const deleted = new Set(flags.removed);
  for (const id of ids) {
    if (remove || deleted.has(id)) stars.delete(id);
    else stars.add(id);
  }
  if (stars.size) flags.stars = [...stars];
  else delete flags.stars;
  if (!Object.keys(flags).length) delete data[room];
}

// Stop on an uncertain acknowledgement. Never auto-resend an item or skip
// over it. Leave the remaining IDs available for review.
export async function runSelection(rows, act, done, active) {
  let completed = 0;
  for (const row of rows) {
    if (!active(row)) break;
    try { if (!await act(row)) break; }
    catch { break; }
    done(row, ++completed);
  }
  return completed;
}
