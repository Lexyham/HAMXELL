import { h } from './lib.js';
import { labelTables } from './widgets.js';

let stopTableObserver = null;

const ICONS = {
  dashboard: 'M4 4h7v7H4zM13 4h7v4h-7zM13 11h7v9h-7zM4 14h7v6H4z', projects: 'M3 6h6l2 2h10v11H3z', imports: 'M12 3v12M7 10l5 5 5-5M4 20h16',
  content: 'M6 3h9l4 4v14H6zM9 12h7M9 16h7', announcements: 'M4 10v4h3l9 5V5l-9 5zM19 9v6', inquiries: 'M3 5h18v14H3zM3 7l9 7 9-7',
  reports: 'M4 20V10M10 20V4M16 20v-7M3 20h18', vault: 'M5 10h14v11H5zM8 10V7a4 4 0 018 0v3', settings: 'M4 7h9M17 7h3M15 4v6M4 17h3M11 17h9M9 14v6',
  experiments: 'M9 3h6M10 3v6L4.5 19a1.5 1.5 0 001.4 2h12.2a1.5 1.5 0 001.4-2L14 9V3M7 15h10',
  ops: 'M3 12h4l3 7 4-14 3 7h4', security: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z', search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l5 5',
  more: 'M5 12h.01M12 12h.01M19 12h.01', signout: 'M10 4H4v16h6M9 12h11M16 8l4 4-4 4', plus: 'M12 5v14M5 12h14', edit: 'M4 20h4L20 8l-4-4L4 16z',
  sun: 'M12 3v2M12 19v2M3 12h2M19 12h2M5.64 5.64l1.42 1.42M16.94 16.94l1.42 1.42M18.36 5.64l-1.42 1.42M7.06 16.94l-1.42 1.42M12 8a4 4 0 100 8 4 4 0 000-8z',
  moon: 'M20.5 14.2A8.5 8.5 0 019.8 3.5 8.5 8.5 0 1020.5 14.2z',
};

const PRIMARY = ['dashboard', 'projects', 'inquiries', 'content'];

export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg'); const path = document.createElementNS(NS, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'icon'); svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', ICONS[name]); svg.append(path);
  return svg;
}

export const iconButton = (name, label, attrs = {}, tip = 'below') =>
  h('button', { type: 'button', 'aria-label': label, 'data-tip': label, ...attrs, class: `icon-btn tip-${tip} ${attrs.class ?? ''}` }, icon(name));

export function createThemeToggle() {
  const effectiveMode = () => document.documentElement.dataset.mode || getComputedStyle(document.documentElement).colorScheme || 'dark';
  const button = h('button', { type: 'button', class: 'theme-toggle', onclick: () => {
    const next = effectiveMode() === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.mode = next;
    try { localStorage.setItem('hx-admin-mode', next); } catch { /* Theme still applies for this page when storage is unavailable. */ }
    update();
  } });
  function update() {
    const mode = effectiveMode(); const next = mode === 'light' ? 'dark' : 'light';
    button.setAttribute('aria-label', `Switch to ${next} mode`);
    button.setAttribute('title', `Switch to ${next} mode`);
    button.replaceChildren(icon(mode === 'light' ? 'moon' : 'sun'), document.createTextNode(mode === 'light' ? 'Dark' : 'Light'));
  }
  update();
  return button;
}

let openPalette = null;
document.addEventListener('keydown', (e) => {
  if (!openPalette || document.querySelector('dialog[open]')) return;
  const typing = e.target.closest?.('input, textarea, select, [contenteditable]');
  if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) { e.preventDefault(); openPalette(); }
});

function palette(commands) {
  let shown = []; let at = 0;
  const list = h('ul', { id: 'cmd-list', role: 'listbox', 'aria-label': 'Commands' });
  const empty = h('p', { class: 'muted', role: 'status' });
  const input = h('input', { role: 'combobox', 'aria-label': 'Type a command', 'aria-controls': 'cmd-list', 'aria-expanded': 'false', 'aria-autocomplete': 'list', placeholder: 'Type a command', autocomplete: 'off', spellcheck: 'false' });
  const dlg = h('dialog', { class: 'modal palette', 'aria-label': 'Command palette' }, input, list, empty);
  const run = (c) => { if (!c) return; dlg.close(); c.run(); };
  const draw = () => {
    list.replaceChildren(...shown.map((c, i) => h('li', { id: `cmd-${i}`, role: 'option', 'aria-selected': String(i === at), onclick: () => run(c), onmousemove: () => { if (at !== i) { at = i; mark(); } } }, icon(c.icon), c.label)));
    list.hidden = shown.length === 0;
    input.setAttribute('aria-expanded', String(shown.length > 0));
    empty.textContent = input.value.trim() && shown.length === 0 ? 'No matching command.' : '';
    mark();
  };
  const mark = () => {
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === at)));
    if (shown.length) { input.setAttribute('aria-activedescendant', `cmd-${at}`); list.children[at].scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
  };
  input.addEventListener('input', () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    shown = words.length ? commands.filter((c) => words.every((w) => c.label.toLowerCase().includes(w))) : []; at = 0; draw();
  });
  input.addEventListener('keydown', (e) => {
    const n = shown.length;
    if (e.key === 'Enter') { e.preventDefault(); run(shown[at]); }
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && n) { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; mark(); }
  });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  const open = () => { input.value = ''; shown = []; at = 0; draw(); dlg.showModal(); input.focus(); };
  return { dlg, open };
}

function navItem(key, label, active, go) {
  return h('button', {
    type: 'button', class: `nav-item ${PRIMARY.includes(key) ? 'nav-primary' : 'nav-secondary'}`,
    'aria-label': label, 'aria-current': key === active ? 'page' : null,
    'data-tip': label, onclick: () => go(key),
  }, icon(key), h('span', { class: 'nav-label' }, label));
}

function moreMenu(views, active, go) {
  let dlg;
  const items = h('nav', { 'aria-label': 'More workspace sections' }, views.filter(([key]) => !PRIMARY.includes(key)).map(([key, label]) => navItem(key, label, active, (view) => { dlg.close(); go(view); })));
  dlg = h('dialog', { class: 'modal more-menu', 'aria-label': 'More workspace sections' },
    h('div', { class: 'more-menu-head' }, h('h2', {}, 'More sections'), h('button', { type: 'button', onclick: () => dlg.close() }, 'Close')),
    items);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  return { dlg, open: () => { dlg.showModal(); dlg.querySelector('nav button')?.focus(); } };
}

function decorateView(view) {
  const heading = view.querySelector(':scope > h1');
  if (heading) {
    const intro = h('div', { class: 'view-heading' }, h('span', { class: 'view-kicker' }, 'CONTROL CENTRE'));
    heading.before(intro); intro.append(heading);
    const next = intro.nextElementSibling;
    if (next?.tagName === 'P' && next.classList.contains('muted')) intro.append(next);
  }
  view.querySelectorAll('.card,.panel,.dash-panel,.toolbar,.list,table').forEach((el) => {
    if (!el.closest('dialog')) el.classList.add('admin-motion-item');
  });
}

function animateView(view) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  if (reduce.matches) return;
  view.classList.add('admin-view-enter');
  if (!('IntersectionObserver' in window)) {
    view.querySelectorAll('.admin-motion-item').forEach((target) => target.classList.add('admin-motion-visible'));
    return;
  }
  const targets = [...view.querySelectorAll('.admin-motion-item')];
  if (!targets.length) return;
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('admin-motion-visible');
      observer.unobserve(entry.target);
    }
  }, { threshold: 0.06, rootMargin: '0px 0px -3% 0px' });
  targets.forEach((target) => observer.observe(target));
  const onMotionChange = () => {
    if (!reduce.matches) return;
    targets.forEach((target) => target.classList.add('admin-motion-visible'));
    cleanup();
  };
  const onPageHide = (event) => { if (!event.persisted) cleanup(); };
  const cleanup = () => { observer.disconnect(); reduce.removeEventListener('change', onMotionChange); removeEventListener('pagehide', onPageHide); };
  reduce.addEventListener('change', onMotionChange);
  addEventListener('pagehide', onPageHide);
  // The view is replaced on navigation; release the observer with the old shell.
  view._motionCleanup = cleanup;
}

export function renderShell({ app, views, active, content, email, go, signOut }) {
  const previousView = app.querySelector('.view-content');
  previousView?._motionCleanup?.();
  stopTableObserver?.();
  const visit = async (key, arg) => { await go(key, arg); app.querySelector('main')?.focus(); };
  const cmd = palette([
    ...views.map(([key, label]) => ({ icon: key, label: `Go to ${label}`, run: () => visit(key) })),
    { icon: 'plus', label: 'Create new project', run: () => visit('project', null) },
    { icon: 'signout', label: 'Sign out of workspace', run: signOut },
  ]);
  const more = moreMenu(views, active, go);
  openPalette = () => { if (cmd.dlg.isConnected) cmd.open(); };
  const themeControl = createThemeToggle();
  const view = h('div', { class: 'view-content', 'data-view': active }, content);
  decorateView(view);
  const rail = h('aside', { class: 'rail', 'aria-label': 'Admin navigation' },
    h('a', { class: 'brand', href: '/backdoor', 'aria-label': 'HAMXELL workspace home' },
      h('img', { src: '/favicon.svg', alt: '', width: '34', height: '34' }),
      h('span', { class: 'brand-copy' }, h('strong', {}, 'HAMXELL'), h('small', {}, 'CONTROL CENTRE'))),
    h('div', { class: 'rail-caption' }, 'WORKSPACE'),
    h('nav', { 'aria-label': 'Workspace' }, views.map(([key, label]) => navItem(key, label, active, go)),
      h('button', { type: 'button', class: 'nav-item nav-more bottom-more', 'aria-label': 'More', 'data-tip': 'More', onclick: () => more.open() }, icon('more'), h('span', { class: 'nav-label' }, 'More'))),
    h('div', { class: 'rail-foot' }, h('span', { class: 'rail-status-dot', 'aria-hidden': 'true' }), h('span', {}, 'Workspace secured')));
  app.replaceChildren(h('div', { class: 'shell' },
    h('a', { class: 'admin-skip', href: '#admin-main' }, 'Skip to main content'), rail,
    h('div', { class: 'workspace' },
      h('header', { class: 'topbar' },
        h('div', { class: 'topbar-context' }, h('span', { class: 'topbar-kicker' }, 'HAMXELL / ADMIN'), h('strong', {}, views.find(([k]) => k === active)?.[1] ?? 'Workspace')),
        h('div', { class: 'topbar-tools' },
          h('button', { type: 'button', class: 'cmd-trigger', 'aria-keyshortcuts': 'Control+K Meta+K /', onclick: () => cmd.open() }, icon('search'), h('span', {}, 'Search commands'), h('kbd', {}, /Mac/.test(navigator.platform) ? '⌘K' : 'Ctrl K')),
          themeControl, h('span', { class: 'muted who' }, email), iconButton('signout', 'Sign out', { onclick: signOut }))),
      h('main', { id: 'admin-main', tabindex: '-1', 'aria-label': `${views.find(([k]) => k === active)?.[1] ?? 'Workspace'} workspace` }, view)),
    cmd.dlg, more.dlg));
  stopTableObserver = labelTables(app.querySelector('main'));
  animateView(view);
  const root = app.querySelector('.shell');
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches && matchMedia('(pointer:fine)').matches) {
    const reset = (button) => { button.style.removeProperty('--mag-x'); button.style.removeProperty('--mag-y'); };
    root.addEventListener('pointermove', (event) => {
      const button = event.target.closest('button.primary:not(:disabled), .cmd-trigger');
      if (button && !button.closest('dialog')) {
        const rect = button.getBoundingClientRect();
        const x = (event.clientX - rect.left - rect.width / 2) / rect.width;
        const y = (event.clientY - rect.top - rect.height / 2) / rect.height;
        button.style.setProperty('--mag-x', `${Math.max(-2, Math.min(2, x * 3))}px`);
        button.style.setProperty('--mag-y', `${Math.max(-2, Math.min(2, y * 3))}px`);
      }
      const surface = event.target.closest('.card.admin-motion-item, .panel.admin-motion-item, .dash-panel.admin-motion-item');
      if (surface) {
        const rect = surface.getBoundingClientRect();
        surface.style.setProperty('--spot-x', `${event.clientX - rect.left}px`);
        surface.style.setProperty('--spot-y', `${event.clientY - rect.top}px`);
      }
    });
    root.addEventListener('pointerout', (event) => {
      const button = event.target.closest?.('button.primary, .cmd-trigger');
      if (button && !button.contains(event.relatedTarget)) reset(button);
      const surface = event.target.closest?.('.card.admin-motion-item, .panel.admin-motion-item, .dash-panel.admin-motion-item');
      if (surface && !surface.contains(event.relatedTarget)) {
        surface.style.removeProperty('--spot-x'); surface.style.removeProperty('--spot-y');
      }
    });
  }
}
