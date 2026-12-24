// Use push first. A small, authenticated snapshot repairs missed events without
// fetching message content, reading a room or advancing the encryption ratchet.
export function monitorConnection({ socket, uid, snapshot, apply, offline }) {
  let timer, running = false, stopped = false, generation = 0;
  const valid = () => !stopped && socket.auth?.uid === uid;
  function later(ms) {
    clearTimeout(timer);
    if (valid() && !document.hidden && socket.connected) timer = setTimeout(sync, ms);
  }
  async function sync() {
    if (!valid() || !socket.connected || document.hidden || running) return;
    running = true;
    const epoch = generation;
    const { presenceVersion, ...payload } = snapshot();
    try {
      const result = await socket.timeout(5500).emitWithAck('live:sync', payload);
      if (valid() && generation === epoch && socket.connected && Array.isArray(result?.online) && Array.isArray(result.receipts)) apply(result, presenceVersion);
    } catch { /* Socket.IO handles transport failures. A lost ACK is retried below. */ }
    finally {
      if (generation === epoch) {
        running = false;
        later(payload.ids.length ? 4000 : 8000);
      }
    }
  }
  const reset = () => {
    generation++;
    running = false;
    clearTimeout(timer);
  };
  function down() {
    if (!valid()) return;
    reset();
    socket.disconnect();
    offline();
  }
  function wake() {
    if (!valid() || navigator.onLine === false) return;
    if (!socket.connected) socket.connect();
    else later(100);
  }
  const connected = () => later(1200);
  const visible = () => document.hidden ? clearTimeout(timer) : wake();
  socket.on('connect', connected);
  socket.on('disconnect', reset);
  window.addEventListener('offline', down);
  window.addEventListener('online', wake);
  window.addEventListener('pageshow', wake);
  document.addEventListener('visibilitychange', visible);
  if (socket.connected) connected();
  return () => {
    stopped = true;
    reset();
    socket.off('connect', connected);
    socket.off('disconnect', reset);
    window.removeEventListener('offline', down);
    window.removeEventListener('online', wake);
    window.removeEventListener('pageshow', wake);
    document.removeEventListener('visibilitychange', visible);
  };
}
