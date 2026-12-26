// One gesture owns the bubble until touchend. Long-press must not trigger the
// synthetic click of a photo or quote when the user releases their finger.
export function messageGesture(options, reply, select = options, like = null) {
  const control='a,input,audio,.voice-player,.quote,.reaction-chip,.bubble-meta';
  function reset(node) {
    clearTimeout(node.pressTimer);
    delete node.swipeStart;
    node.classList.remove('swiping', 'reply-ready');
    node.style.removeProperty('--pull');
    node.style.removeProperty('--progress');
  }
  return {
    onTouchStart(e) {
      const node = e.currentTarget;
      reset(node);
      node.suppressClick = false;
      if (e.touches.length !== 1 || e.target.closest(control) ||
          window.getSelection()?.toString()) return;
      const { clientX: x, clientY: y } = e.touches[0];
      node.swipeStart = { x, y, time:Date.now() };
      node.pressTimer = setTimeout(() => {
        reset(node);
        if (!node.isConnected || !node.hasAttribute('data-actions') || document.hidden ||
            document.querySelector('[role="dialog"]')) return;
        node.suppressClick = true;
        node.lastTap=null;
        select();
      }, 460);
    },
    onTouchMove(e) {
      const node = e.currentTarget;
      const start = node.swipeStart;
      if (!start) return;
      if (e.touches.length !== 1) return reset(node);
      const dx = e.touches[0].clientX - start.x;
      const dy = Math.abs(e.touches[0].clientY - start.y);
      if (Math.hypot(dx, dy) > 8) {
        clearTimeout(node.pressTimer);
        start.moved=true;
        node.lastTap=null;
      }
      if (!start.horizontal) {
        if (dy > 9 && dy > Math.abs(dx) || dx < -8) return reset(node);
        if (!reply || start.x <= 24 || dx < 9 || dx <= dy * 1.35) return;
        start.horizontal = true;
        node.classList.add('swiping');
      }
      if (dy > 68 || dx < -12) return reset(node);
      const distance = Math.max(0, dx - 6);
      const pull = Math.min(distance, 50) + 26 * (1 - Math.exp(-Math.max(0, distance - 50)/38));
      node.classList.toggle('reply-ready', dx >= 56);
      node.style.setProperty('--progress', String(Math.min(1,pull / 50)));
      node.style.setProperty('--pull', pull.toFixed(1) + 'px');
    },
    onTouchEnd(e) {
      const node = e.currentTarget;
      const ready = node.classList.contains('reply-ready');
      const start=node.swipeStart;
      if (start?.horizontal) node.suppressClick = true;
      if (like && start && !start.moved && Date.now()-start.time<300) {
        const previous=node.lastTap;
        node.lastTap=start;
        if (previous && start.time-previous.time<300 && Math.hypot(start.x-previous.x,start.y-previous.y)<28) {
          node.lastTap=null;
          node.handledTouch=Date.now();
          node.suppressClick=true;
          like();
        }
      }
      reset(node);
      if (ready && reply && !window.getSelection()?.toString()) {
        node.suppressClick = true;
        reply();
      }
    },
    onTouchCancel(e) { e.currentTarget.lastTap=null; reset(e.currentTarget); },
    onDoubleClick(e) {
      if (!like || e.target.closest(control) || Date.now()-e.currentTarget.handledTouch<500) return;
      window.getSelection()?.removeAllRanges();
      like();
    },
    onClickCapture(e) {
      if (e.currentTarget.suppressClick) {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.suppressClick = false;
      }
    },
    onContextMenu(e) {
      if (e.target.closest(control) || window.getSelection()?.toString()) return;
      e.preventDefault();
      reset(e.currentTarget);
      if (!e.currentTarget.suppressClick) {
        if (e.pointerType === 'touch' || e.nativeEvent?.sourceCapabilities?.firesTouchEvents) {
          e.currentTarget.suppressClick = true;
          select();
        } else options();
      }
    }
  };
}
