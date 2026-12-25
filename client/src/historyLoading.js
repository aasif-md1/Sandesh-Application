// Track boundaries on raw rows, even if a row was removed on this device.
// A refresh can return fewer rows than an older page (large photos), or
// start after a gap left by reconnecting. Preserve each unresolved cursor.
export function historyEdges(rows, page, before, more) {
  const known = new Map(rows.map(row => [row._id, row]));
  const edges = new Map();
  if (before) edges.set(before._id, false);
  page.forEach((row,i) => {
    const prior = known.get(row._id);
    edges.set(row._id, i === 0 && more && (prior?.needsEarlier ?? true));
  });
  return edges;
}

export function nextCursor(rows) {
  return rows?.findLast(row => row.needsEarlier);
}

// A burst of notifications while a read is in progress requires one trailing
// refresh. Ignore duplicate requests for the same older page.
export function coalesce(reads, key, fetch, refresh = true) {
  const active = reads.get(key);
  if (active) {
    if (refresh) active.again = true;
    return active.promise;
  }
  const state = {};
  reads.set(key, state);
  state.promise = (async () => {
    try {
      let result;
      do {
        state.again = false;
        result = await fetch();
      } while (state.again);
      return result;
    } finally { reads.delete(key); }
  })();
  return state.promise;
}

export async function readHistory(api, path, params, signal) {
  const get = () => api.get(path, { params, signal, timeout: 16000 });
  try { return await get(); }
  catch (err) {
    if (!err.isAxiosError || signal.aborted || navigator.onLine === false ||
        (err.response && ![502,503,504].includes(err.response.status))) throw err;
    await new Promise(resolve => setTimeout(resolve, 450));
    if (signal.aborted) throw err;
    return get();
  }
}
