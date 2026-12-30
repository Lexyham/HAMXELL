// Progressive enhancement only: the server-rendered page is the fallback. Heavy code is import()ed where used.
import { animate } from 'motion/mini';

const level = document.documentElement.dataset.motion;
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const still = () => reduce.matches || level === 'REDUCED';
const full = () => !still() && level !== 'SUBTLE';
const light = () => navigator.connection?.saveData || (navigator.deviceMemory ?? 8) <= 2;

// Labelled panels close over the page on the way out and open on arrival.
const KEY = 'hx-panel';
const panels = (label) => {
  const el = Object.assign(document.createElement('div'), { className: 'curtain' });
  el.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 6; i += 1) el.append(document.createElement('i'));
  el.append(Object.assign(document.createElement('b'), { textContent: label }));
  document.body.append(el);
  return el;
};
const play = (el, from, to) => Promise.all([...el.children].map((child, i) =>
  animate(child, child.tagName === 'B' ? { opacity: [from, to] } : { transform: [`scaleX(${from})`, `scaleX(${to})`] },
    { duration: 0.32, delay: i * 0.035, ease: [0.7, 0, 0.2, 1] }).finished));
let leaving = 0;
const clear = () => { leaving += 1; document.querySelectorAll('.curtain').forEach((el) => el.remove()); };
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  if (still() || !a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target || a.hasAttribute('download')) return;
  const to = new URL(a.href, location.href);
  // Feeds and API responses may download without unloading, which would leave the panels up.
  if (to.origin !== location.origin || /\.\w+$|^\/(api|backdoor)/.test(to.pathname) || (to.pathname === location.pathname && to.search === location.search)) return;
  e.preventDefault(); clear();
  const label = to.pathname.split('/')[1] || 'home';
  const mine = leaving;
  play(panels(label), 0, 1).then(() => {
    if (mine !== leaving) return;
    try { sessionStorage.setItem(KEY, label); } catch { /* arrival simply skips the reveal */ }
    location.assign(to.href);
  });
});
try {
  const label = sessionStorage.getItem(KEY);
  sessionStorage.removeItem(KEY);
  if (label && !still()) { const el = panels(label); play(el, 1, 0).then(() => el.remove()); }
} catch { /* storage blocked */ }
addEventListener('pageshow', (e) => { if (e.persisted) clear(); });

// Load a module when its element nears the viewport.
const pendingObservers = new Set();
function when(el, load) {
  if (!el || !('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    io.disconnect(); pendingObservers.delete(io); load().catch(() => {});
  }, { rootMargin: '200px' });
  pendingObservers.add(io); io.observe(el);
}
addEventListener('pagehide', (event) => {
  // Keep this handler through bfcache restores; a later non-persisted exit
  // must still release observers that have not fired yet.
  if (event.persisted) return;
  for (const observer of pendingObservers) observer.disconnect();
  pendingObservers.clear();
});
const object = document.querySelector('[data-sculpture]');
if (!light()) when(object, () => import('./sculpture.js').then((m) => m.sculpture(object, () => !still())));
if (full()) {
  const track = document.querySelector('#flagship .track');
  if (matchMedia('(min-width: 901px)').matches) when(track, () => import('./pin.js').then((m) => m.pin(track, reduce)));
  if (!light()) {
    const hero = document.querySelector('.hero');
    when(hero, () => import('./field.js').then((m) => m.field(hero, reduce)));
    const stage = document.querySelector('.lab-void');
    when(stage, () => import('./lab.js').then((m) => m.lab(stage, reduce)));
  }
}
