import { useEffect, useRef } from 'react';

const order = ['sent', 'delivered', 'read'];
export const newerReceipt = (a, b) => order.indexOf(b) > order.indexOf(a) ? b : a;

export function receiptLabel(stage, group) {
  if (stage === 'saved') return 'Saved to your chat';
  if (stage === 'read') return group ? 'Read by everyone' : 'Read';
  if (stage === 'delivered') return group ? 'Delivered to everyone' : 'Delivered';
  return 'Sent';
}

// Account only for decrypted bubbles actually in view. Checking the topmost
// element again at send time excludes overlays, including the launch canvas.
export function visibleBubble(node, list) {
  const rect = node.getBoundingClientRect();
  const area = list.getBoundingClientRect();
  const top = Math.max(rect.top, area.top, 0);
  const bottom = Math.min(rect.bottom, area.bottom, window.innerHeight);
  if (!rect.height || bottom - top < Math.min(rect.height, area.height) * .55) return false;
  return node.contains(document.elementFromPoint(rect.left + rect.width / 2, (top + bottom) / 2));
}

export function useViewReceipts({ box, roomId, uid, msgs, off, socket }) {
  const confirmed = useRef(new Set());
  useEffect(() => {
    if (off || !msgs?.length || !window.IntersectionObserver) return;
    const list = box.current;
    const nodes = [...list.querySelectorAll('[data-confirm-view]')]
      .filter(node => !confirmed.current.has(node.dataset.confirmView));
    if (!nodes.length) return;
    let timer, stopped = false, busy = false;
    const visible = new Set();
    const ready = () => !stopped && !document.hidden && document.hasFocus() &&
      socket.connected && socket.auth?.uid === uid &&
      !document.querySelector('.launch,[role="dialog"]');
    function schedule(delay = 480) {
      clearTimeout(timer);
      if (visible.size && !busy && ready()) timer = setTimeout(send, delay);
    }
    async function send() {
      if (!ready()) return;
      const batch = [...visible].filter(node => visibleBubble(node, list)).slice(0, 40);
      if (!batch.length) return;
      const ids = batch.map(node => node.dataset.confirmView);
      busy = true;
      let retry = false;
      try {
        const ack = await socket.timeout(8000).emitWithAck('message:viewed', { roomId, ids });
        if (!ack?.ok) return;
        for (const node of batch) {
          confirmed.current.add(node.dataset.confirmView);
          visible.delete(node);
          observer.unobserve(node);
        }
      } catch { retry = true; }
      finally { busy = false; schedule(retry ? 6000 : 480); }
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      schedule();
    }, { root: list, threshold: [0, .55, 1] });
    nodes.forEach(node => observer.observe(node));
    const changed = () => schedule();
    const overlays = new MutationObserver(changed);
    overlays.observe(document.body, { childList: true });
    overlays.observe(document.getElementById('root'), { childList: true });
    list.addEventListener('scroll', changed, { passive: true });
    document.addEventListener('visibilitychange', changed);
    window.addEventListener('focus', changed);
    window.addEventListener('blur', changed);
    return () => {
      stopped = true;
      clearTimeout(timer);
      observer.disconnect();
      overlays.disconnect();
      list.removeEventListener('scroll', changed);
      document.removeEventListener('visibilitychange', changed);
      window.removeEventListener('focus', changed);
      window.removeEventListener('blur', changed);
    };
  }, [box, roomId, uid, msgs, off, socket]);
}
