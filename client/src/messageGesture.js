// One gesture owns the bubble until touchend. Long-press must not trigger the
// synthetic click of a photo or quote when the user releases their finger.
export function messageGesture(options, reply) {
  function reset(node) {
    clearTimeout(node.pressTimer);
    delete node.swipeStart;
    node.classList.remove('swiping', 'reply-ready');
    node.style.removeProperty('--pull');
  }
  return {
    onTouchStart(e) {
      const node = e.currentTarget;
      reset(node);
      node.suppressClick = false;
      if (e.touches.length !== 1 || e.target.closest('a,input,audio,.voice-player button') ||
          window.getSelection()?.toString()) return;
      const { clientX: x, clientY: y } = e.touches[0];
      node.swipeStart = { x, y };
      node.pressTimer = setTimeout(() => {
        reset(node);
        if (!node.isConnected || !node.hasAttribute('data-actions') || document.hidden ||
            document.querySelector('[role="dialog"]')) return;
        node.suppressClick = true;
        options();
      }, 460);
    },
    onTouchMove(e) {
      const node = e.currentTarget;
      const start = node.swipeStart;
      if (!start) return;
      if (e.touches.length !== 1) return reset(node);
      const dx = e.touches[0].clientX - start.x;
      const dy = Math.abs(e.touches[0].clientY - start.y);
      if (Math.hypot(dx, dy) > 8) clearTimeout(node.pressTimer);
      if (dy > 25 || dx < -8) return reset(node);
      if (!reply || start.x <= 24 || (dx < 9 && !node.classList.contains('swiping'))) return;
      node.classList.add('swiping');
      node.classList.toggle('reply-ready', dx >= 56);
      node.style.setProperty('--pull', Math.max(0, Math.min(dx, 72)) + 'px');
    },
    onTouchEnd(e) {
      const node = e.currentTarget;
      const ready = node.classList.contains('reply-ready');
      reset(node);
      if (ready && reply && !window.getSelection()?.toString()) {
        node.suppressClick = true;
        reply();
      }
    },
    onTouchCancel(e) { reset(e.currentTarget); },
    onClickCapture(e) {
      if (e.currentTarget.suppressClick) {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.suppressClick = false;
      }
    },
    onContextMenu(e) {
      if (e.target.closest('a,input,audio') || window.getSelection()?.toString()) return;
      e.preventDefault();
      reset(e.currentTarget);
      if (!e.currentTarget.suppressClick) options();
    }
  };
}
