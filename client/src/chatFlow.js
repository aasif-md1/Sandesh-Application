export function visibleHistory(rows, removed) {
  if (!rows || !removed?.length) return rows;
  const hidden = new Set(removed);
  return rows.filter(m => !hidden.has(m._id)).map(m =>
    hidden.has(m.replyTo?._id) ? {...m, replyTo:{ _id:m.replyTo._id, deleted:true }} : m);
}

// A new page of older messages, re-fetch or deletion must never inflate the badge.
export function arrivals(rows, previous, uid) {
  if (!previous || !rows?.length) return [];
  const index = rows.findIndex(m => m._id === previous._id);
  const added = index >= 0 ? rows.slice(index+1) : rows.filter(m => m.createdAt > previous.createdAt);
  return added.filter(m => m.sender._id !== uid && !m.deleted);
}

export function queueForRoom(tails, room, run) {
  const next = (tails.get(room) || Promise.resolve()).then(run, run);
  tails.set(room, next);
  const finish = () => { if (tails.get(room) === next) tails.delete(room); };
  next.then(finish, finish);
  return next;
}
