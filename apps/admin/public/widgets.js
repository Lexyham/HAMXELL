import { h } from './lib.js';

/* Pointer drag (mouse and touch) by a handle. Pair it with move buttons for keyboard users. */
export function sortable(list, onDone) {
  list.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.grip'); if (!grip || e.button) return;
    e.preventDefault();
    const item = grip.closest('[data-id]'); const before = order(list); item.classList.add('dragging');
    const move = (ev) => {
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-id]');
      if (!over || over === item || over.parentNode !== list) return;
      const later = item.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING;
      list.insertBefore(item, later ? over.nextSibling : over);
    };
    const end = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      item.classList.remove('dragging'); const after = order(list);
      if (after.join() !== before.join()) onDone(after);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  });
}
export const order = (list) => [...list.children].map((c) => c.dataset.id);
export const grip = () => h('span', { class: 'grip', 'aria-hidden': 'true', title: 'Drag to reorder' }, '⠿');

export function confirmDanger(question, action = 'Delete') {
  return new Promise((resolve) => {
    let fromStart = false;
    const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    const slider = h('input', { type: 'range', min: 0, max: 100, value: 0, class: 'slide', 'aria-label': `Slide to ${action.toLowerCase()}` });
    slider.addEventListener('pointerdown', (e) => { fromStart = e.offsetX < slider.clientWidth * 0.25; });
    slider.addEventListener('change', () => { if (fromStart && Number(slider.value) >= 95) done(true); else slider.value = 0; });
    const cancel = h('button', { type: 'button', onclick: () => done(false) }, 'Cancel');
    const dlg = h('dialog', { class: 'modal confirm', 'aria-label': question, oncancel: (e) => { e.preventDefault(); done(false); } },
      h('p', {}, question), h('p', { class: 'muted' }, `Slide all the way to ${action.toLowerCase()}, or use the button.`), slider,
      h('div', { class: 'actions' }, cancel, h('button', { type: 'button', class: 'danger', onclick: () => done(true) }, `${action} without sliding`)));
    document.body.append(dlg); dlg.showModal(); cancel.focus();
  });
}

export function previewDialog(url) {
  const u = new URL(url, location.origin);
  const frame = h('iframe', { title: 'Draft preview', sandbox: 'allow-same-origin', src: u.pathname + u.search, class: 'frame desktop' });
  const WIDTHS = { mobile: 390, tablet: 820, desktop: 1280 };
  const readout = h('output', {}, '1280 px');
  const setWidth = (px) => { frame.style.setProperty('width', `${px}px`); readout.textContent = `${px} px`; };
  const slider = h('input', { type: 'range', min: 320, max: 1280, step: 10, value: 1280, 'aria-label': 'Preview width',
    oninput: () => { setWidth(Number(slider.value)); sizes.forEach((b) => b.setAttribute('aria-pressed', 'false')); } });
  const sizes = [['mobile', 'Mobile'], ['tablet', 'Tablet'], ['desktop', 'Desktop']].map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(k === 'desktop'),
    onclick: (e) => { slider.value = WIDTHS[k]; setWidth(WIDTHS[k]); sizes.forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); } }, label));
  const dlg = h('dialog', { class: 'modal preview', 'aria-label': 'Draft preview', onclose: () => dlg.remove() },
    h('div', { class: 'toolbar' }, sizes, slider, readout, h('a', { href: url, target: '_blank', rel: 'noopener' }, 'Open in new tab'), h('button', { type: 'button', onclick: () => dlg.close() }, 'Close')),
    h('div', { class: 'stage' }, frame));
  document.body.append(dlg); dlg.showModal();
}

/* Gives each cell its column name so CSS can stack rows as cards on narrow screens. */
export function labelTables(root) {
  const run = () => root.querySelectorAll('table:not(.matrix)').forEach((t) => {
    const heads = [...t.querySelectorAll('thead th')].map((th) => th.textContent);
    if (!heads.length) return;
    t.classList.add('stack'); t.setAttribute('role', 'table');
    t.querySelectorAll('tbody tr').forEach((tr) => { tr.setAttribute('role', 'row'); [...tr.children].forEach((td, i) => { td.setAttribute('role', 'cell'); td.dataset.label = heads[i] ?? ''; }); });
  });
  const observer = new MutationObserver(run);
  observer.observe(root, { childList: true, subtree: true });
  run();
  return () => observer.disconnect();
}
