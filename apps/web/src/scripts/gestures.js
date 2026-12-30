import { dragIntent, dragOffset, shouldDismiss, outsideRect } from './gesture-core.js';

// Starting a drag on these would fight typing, selecting or sliding.
const NO_DRAG = 'input, textarea, select, label, [contenteditable], iframe, [data-no-drag]';
const reduced = () => document.documentElement.dataset.motion === 'REDUCED' || matchMedia('(prefers-reduced-motion: reduce)').matches;
const inSideScroller = (node, root) => {
  for (let n = node; n && n !== root; n = n.parentElement) {
    if (n.scrollWidth > n.clientWidth && /auto|scroll/.test(getComputedStyle(n).overflowX)) return true;
  }
  return false;
};

/**
 * Buttons and Escape stay the primary way to close; this only adds a drag.
 * @param {HTMLElement} el
 * @param {{ axis: 'x' | 'y', direction: 1 | -1, onDismiss: () => void, enabled?: () => boolean }} options
 */
export function dragToDismiss(el, { axis, direction, onDismiss, enabled = () => true }) {
  let g = null;
  const clear = () => { el.style.removeProperty('transform'); el.style.removeProperty('transition'); el.classList.remove('dragging'); };
  const detach = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); };
  // A drag that ends over a link or the dialog itself must not count as a click.
  const swallowClick = () => {
    const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
    addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', stop, { capture: true }), 0);
  };
  const slide = (px) => { el.style.transform = axis === 'x' ? `translateX(${px * direction}px)` : `translateY(${px * direction}px)`; };

  function move(e) {
    if (e.pointerId !== g.id) return;
    const dx = e.clientX - g.x; const dy = e.clientY - g.y;
    if (!g.dragging) {
      const intent = dragIntent(dx, dy, axis, direction);
      if (intent === 'pending') return;
      if (intent === 'ignore') { g = null; detach(); return; }
      g.dragging = true; el.classList.add('dragging'); el.style.transition = 'none';
      try { el.setPointerCapture(e.pointerId); } catch { }
      getSelection()?.removeAllRanges();
    }
    g.offset = dragOffset(axis === 'x' ? dx : dy, direction);
    slide(g.offset);
  }
  function finish(dismiss) {
    const { offset } = g; const size = axis === 'x' ? el.offsetWidth : el.offsetHeight;
    g = null; detach();
    const close = () => { clear(); onDismiss(); };
    if (dismiss && shouldDismiss(offset, size)) {
      if (reduced()) return close();
      el.style.transition = 'transform .18s ease-out'; slide(size);
      setTimeout(close, 180);
    } else if (reduced()) clear();
    else { el.style.transition = 'transform .18s ease-out'; slide(0); setTimeout(() => { if (!g) clear(); }, 180); }
  }
  function up(e) { if (e.pointerId !== g.id) return; if (!g.dragging) { g = null; detach(); return; } swallowClick(); finish(true); }
  function cancel(e) { if (e.pointerId !== g.id) return; if (!g.dragging) { g = null; detach(); return; } finish(false); }

  el.addEventListener('pointerdown', (e) => {
    if (g) { if (g.dragging) finish(false); else { g = null; detach(); } return; } // a second finger cancels
    if (!e.isPrimary || e.button !== 0 || !enabled()) return;
    const target = /** @type {Element} */ (e.target);
    if (target.closest(NO_DRAG) || inSideScroller(target, el)) return;
    if (outsideRect(e.clientX, e.clientY, el.getBoundingClientRect())) return; // a modal's backdrop targets the dialog too
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, offset: 0, dragging: false };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', cancel);
  });
  el.addEventListener('dragstart', (e) => e.preventDefault()); // links and images would otherwise start a native drag
}
