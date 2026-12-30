import { dragToDismiss } from './gestures.js';
import { outsideRect } from './gesture-core.js';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const el = (tag, props = {}, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k.startsWith('data-') || k.startsWith('aria-') || k === 'role' || k === 'href' || k === 'type' || k === 'id' || k === 'alt' || k === 'src' || k === 'rel' || k === 'target') n.setAttribute(k, v); } n.append(...kids); return n; };
const reduced = () => document.documentElement.dataset.motion === 'REDUCED' || matchMedia('(prefers-reduced-motion: reduce)').matches;
const json = async (url, init) => { try { const r = await fetch(url, init); return r.ok ? (await r.json()).data : null; } catch { return null; } };
const safeStore = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { } } };
const sessionGet = (k) => { try { return sessionStorage.getItem(k); } catch { return null; } };
const sessionSet = (k, v) => { try { sessionStorage.setItem(k, v); } catch { } };
let memVisit = null;
const visitId = () => { let v = sessionGet('hxc_visit') ?? memVisit; if (!v) { v = memVisit = crypto.randomUUID(); sessionSet('hxc_visit', v); } return v; };
const tracking = () => document.body.dataset.track === '1' && navigator.doNotTrack !== '1';
const beacon = (url, body) => { if (!tracking()) return; try { navigator.sendBeacon(url, new Blob([JSON.stringify(body)], { type: 'application/json' })); } catch { } };

// Backdrop clicks close. A click on the dialog's own padding also targets the dialog, so check the position.
document.addEventListener('click', (e) => { if (e.target instanceof HTMLDialogElement && e.target.matches('.drawer, .palette, .lightbox') && outsideRect(e.clientX, e.clientY, e.target.getBoundingClientRect())) e.target.close(); });
$$('dialog.drawer').forEach((d) => dragToDismiss(d, { axis: 'x', direction: 1, onDismiss: () => d.close() }));

const header = $('#site-header');
const toTop = $('#to-top');
const onScroll = () => { header?.classList.toggle('scrolled', scrollY > 12); if (toTop) toTop.hidden = scrollY < 600; };
addEventListener('scroll', onScroll, { passive: true }); onScroll();
toTop?.addEventListener('click', () => scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' }));

const restrictedFilter = $('#restricted-filter-panel');
document.addEventListener('click', (e) => { if (restrictedFilter?.open && !restrictedFilter.contains(e.target)) restrictedFilter.open = false; });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && restrictedFilter?.open) restrictedFilter.open = false; });

const navToggle = $('#nav-toggle');
const siteNav = $('#site-nav');
// The open menu covers the page: everything behind it is inert, so focus stays in the menu and its button.
const setNav = (open) => {
  navToggle.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('nav-open', open);
  $$('main, .site-footer, .brand, .skip, .header-tools > :not(#nav-toggle), #to-top, #announce, #alert-bar, #banner-stack').forEach((n) => { n.inert = open; });
};
const closeNav = () => { setNav(false); navToggle.focus(); };
if (navToggle && siteNav) dragToDismiss(siteNav, { axis: 'y', direction: -1, enabled: () => document.body.classList.contains('nav-open') && matchMedia('(max-width: 860px)').matches,
  onDismiss: closeNav });
navToggle?.addEventListener('click', () => setNav(navToggle.getAttribute('aria-expanded') !== 'true'));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('nav-open')) closeNav(); });
// Widening past the menu breakpoint must not leave the page inert.
if (navToggle) matchMedia('(max-width: 860px)').addEventListener('change', (e) => { if (!e.matches) setNav(false); });

(async () => {
  const s = await json('/api/v1/status'); const dot = $('#status-dot'); const txt = $('#status-text');
  if (!txt) return;
  const ok = s?.status === 'operational';
  txt.textContent = ok ? 'All systems operational' : 'Some systems are degraded'; dot?.classList.add(ok ? 'ok' : 'bad');
})();

(async () => {
  const items = await json('/api/v1/notifications'); const panel = $('#announce'); void panel;
  if (!items) return;
  const seenKey = 'hxc_notices_seen_v1'; const dismissKey = 'hxc_notices_dismissed_v1';
  const read = (k) => { try { return new Set(JSON.parse(safeStore.get(k) ?? '[]')); } catch { return new Set(); } };
  const seen = read(seenKey); const dismissed = read(dismissKey);
  const unseen = () => items.filter((n) => !seen.has(n.id) && !dismissed.has(n.id));
  const pill = $('#notice-count');
  const paintCount = () => { const n = unseen().length; if (pill) { pill.textContent = n > 99 ? '99+' : String(n); pill.hidden = n === 0; } };
  const link = (n) => (n.destinationUrl ? el('a', { href: n.destinationUrl, text: n.title, ...(n.destinationUrl.startsWith('http') ? { rel: 'noopener noreferrer', target: '_blank' } : {}) }) : el('strong', { text: n.title }));
  const list = $('#notices-list');
  const empty = $('#notices-empty'); const clearButton = $('#notices-clear');
  const bar = $('#alert-bar'); const stack = $('#banner-stack');
  const visibleItems = () => items.filter((n) => !dismissed.has(n.id));
  const removeNotice = (id) => {
    document.querySelectorAll('[data-notice-id]').forEach((node) => {
      if (node.dataset.noticeId !== id) return;
      const host = node.parentElement;
      node.remove();
      if ((host === bar || host === stack) && !host.children.length) host.hidden = true;
    });
  };
  const paintList = () => {
    const visible = visibleItems();
    list?.replaceChildren(...visible.map((n) => {
      const row = el('li', { class: `notice notice-${n.severity.toLowerCase()}`, 'data-notice-id': n.id });
      const content = el('div', { class: 'notice-copy' }, link(n), n.body ? el('p', { class: 'muted', text: n.body }) : '');
      const dismiss = el('button', { type: 'button', class: 'btn notice-dismiss', 'aria-label': `Dismiss notification: ${n.title}`, text: '×' });
      dismiss.addEventListener('click', () => dismissNotice(n));
      row.append(content, dismiss);
      return row;
    }));
    if (empty) empty.hidden = visible.length > 0;
    if (clearButton) clearButton.hidden = visible.length === 0;
  };
  const dismissNotice = (n) => {
    dismissed.add(n.id); seen.add(n.id);
    safeStore.set(dismissKey, JSON.stringify([...dismissed]));
    safeStore.set(seenKey, JSON.stringify([...seen]));
    removeNotice(n.id); paintList(); paintCount();
  };
  paintList();
  const dismissable = (n, host, cls) => {
    if (dismissed.has(n.id)) return;
    const box = el('div', { class: cls, role: n.severity === 'CRITICAL' ? 'alert' : 'status', 'data-notice-id': n.id }, link(n), n.body ? el('span', { class: 'muted', text: ` ${n.body}` }) : '');
    if (n.severity !== 'CRITICAL') { const b = el('button', { type: 'button', class: 'btn', 'aria-label': `Dismiss: ${n.title}`, text: '✕' }); b.addEventListener('click', () => dismissNotice(n)); box.append(b); }
    host.append(box); host.hidden = false;
  };
  items.filter((n) => n.display === 'ALERT_BAR').forEach((n) => bar && dismissable(n, bar, 'alert-item'));
  items.filter((n) => n.display === 'BANNER').forEach((n) => stack && dismissable(n, stack, 'banner-item'));
  $('#open-notices')?.addEventListener('click', () => { $('#notices-drawer').showModal(); visibleItems().forEach((n) => seen.add(n.id)); safeStore.set(seenKey, JSON.stringify([...seen])); paintCount(); });
  clearButton?.addEventListener('click', () => visibleItems().forEach(dismissNotice));
  $('#notices-close')?.addEventListener('click', () => $('#notices-drawer').close());
  paintCount();
})();

(async () => {
  const box = $('#announce'); if (!box || location.pathname.startsWith('/restricted')) return;
  const items = (await json('/api/v1/announcements')) ?? [];
  const count = (id) => Number(sessionGet(`hxc_ann_${id}`) ?? 0);
  const queue = items.filter((a) => count(a.id) < a.maxImpressionsPerSession && sessionGet(`hxc_ann_x_${a.id}`) !== '1');
  if (!queue.length) return;
  let i = 0; let timer = null; let paused = false;
  const show = () => {
    const a = queue[i % queue.length]; if (!a) return;
    if (count(a.id) >= a.maxImpressionsPerSession) { queue.splice(i % queue.length, 1); if (!queue.length) { box.hidden = true; return; } return show(); }
    sessionSet(`hxc_ann_${a.id}`, String(count(a.id) + 1)); beacon(`/api/v1/announcements/${a.id}/impression`, { visitId: visitId() });
    const close = el('button', { type: 'button', class: 'btn announce-close', 'aria-label': 'Dismiss', text: '✕' });
    close.addEventListener('click', () => { sessionSet(`hxc_ann_x_${a.id}`, '1'); queue.splice(queue.indexOf(a), 1); clearTimeout(timer); box.hidden = true; });
    const link = el('a', { class: 'announce-link', href: a.href }, ...(a.thumbnailUrl ? [el('img', { src: a.thumbnailUrl, alt: '', width: '56', height: '56' })] : []), el('span', {}, el('strong', { text: a.caption }), a.description ? el('span', { class: 'muted', text: a.description }) : ''));
    link.addEventListener('click', () => beacon(`/api/v1/announcements/${a.id}/click`, { visitId: visitId() }));
    box.replaceChildren(link, close); box.hidden = false; box.classList.remove('in'); requestAnimationFrame(() => box.classList.add('in'));
    clearTimeout(timer); timer = setTimeout(() => { if (paused) return show(); i++; show(); }, a.displaySeconds * 1000);
  };
  box.addEventListener('mouseenter', () => { paused = true; }); box.addEventListener('mouseleave', () => { paused = false; });
  box.addEventListener('focusin', () => { paused = true; }); box.addEventListener('focusout', () => { paused = false; });
  setTimeout(show, 2500);
})();

$$('[data-reactions]').forEach(async (box) => {
  const { targetType, targetId } = box.dataset; const buttons = $$('[data-react]', box);
  const paint = (counts, mine) => buttons.forEach((b) => { const t = b.dataset.react; if (counts) $('[data-count]', b).textContent = String(t === 'FIRE' ? counts.fire : counts.thumbsUp); if (mine) b.setAttribute('aria-pressed', String(!!mine[t])); });
  const state = await json(`/api/v1/reactions?${new URLSearchParams({ targetType, targetId, visitId: visitId() })}`);
  if (state) paint(state.counts, state.mine);
  buttons.forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const r = await json('/api/v1/reactions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ targetType, targetId, reactionType: b.dataset.react, visitId: visitId() }) });
    b.disabled = false;
    if (r) { b.setAttribute('aria-pressed', String(r.active)); paint(r.counts); }
  }));
});

const palette = $('#palette'); const pInput = $('#palette-input'); const pList = $('#palette-list');
if (palette && pInput && pList) {
  const pages = $$('#site-nav a').map((a) => ({ label: a.textContent, href: a.getAttribute('href'), hint: 'Page' }));
  let results = []; let active = 0; let timer = null; let seq = 0;
  const paint = () => {
    pList.replaceChildren(...results.map((r, i) => { const a = el('a', { href: r.href, role: 'option', 'aria-selected': String(i === active) }, el('span', { text: r.label }), el('span', { class: 'muted', text: r.hint })); return el('li', { class: i === active ? 'active' : '' }, a); }));
    if (!results.length) pList.replaceChildren(el('li', { class: 'muted', text: 'No matches' }));
  };
  const search = async (q) => {
    const mine = ++seq; const needle = q.trim().toLowerCase();
    if (!needle) { results = []; active = 0; pList.replaceChildren(); pList.hidden = true; pInput.setAttribute('aria-expanded', 'false'); return; }
    pList.hidden = false;
    pInput.setAttribute('aria-expanded', 'true');
    const base = pages.filter((p) => p.label.toLowerCase().includes(needle));
    results = base; active = 0; paint();
    if (needle.length < 2) return;
    const data = await json(`/api/v1/projects?${new URLSearchParams({ q: needle.slice(0, 60), limit: '6' })}`);
    if (mine !== seq || !data) return;
    results = [...base, ...data.items.map((p) => ({ label: p.name, href: `/projects/${p.slug}`, hint: 'Project' }))]; paint();
  };
  const openPalette = () => { if (!palette.open) palette.showModal(); pInput.value = ''; search(''); pInput.focus(); };
  $('#open-palette')?.addEventListener('click', openPalette);
  addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); palette.open ? palette.close() : openPalette(); } });
  pInput.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => search(pInput.value), 150); });
  pInput.addEventListener('keydown', (e) => {
    if (!results.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(active + 1, results.length - 1); paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(active - 1, 0); paint(); }
    else if (e.key === 'Enter' && results[active]) { e.preventDefault(); location.href = results[active].href; }
  });
}

const lb = $('#lightbox');
if (lb) {
  let group = []; let idx = 0;
  const img = $('#lb-img'); const cap = $('#lb-cap');
  const paint = () => { const g = group[idx]; img.src = g.src; img.alt = g.alt; cap.textContent = [g.caption, g.badge].filter(Boolean).join(' · '); $('#lb-prev').hidden = $('#lb-next').hidden = group.length < 2; };
  const open = (node) => {
    const gid = node.dataset.group; const nodes = gid ? $$(`[data-lightbox][data-group="${CSS.escape(gid)}"]`) : [node];
    const badge = $('.badge.honesty')?.textContent ?? '';
    group = nodes.map((n) => ({ src: n.currentSrc || n.src, alt: n.alt, caption: n.dataset.caption ?? '', badge })); idx = Math.max(nodes.indexOf(node), 0); paint(); lb.showModal();
  };
  document.addEventListener('click', (e) => { const n = e.target.closest('[data-lightbox]'); if (n) { e.preventDefault(); open(n); } });
  const step = (d) => { if (group.length < 2) return; idx = (idx + d + group.length) % group.length; paint(); };
  $('#lb-prev').addEventListener('click', () => step(-1)); $('#lb-next').addEventListener('click', () => step(1)); $('#lb-close').addEventListener('click', () => lb.close());
  lb.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); });
}

$$('[data-ba]').forEach((box) => {
  const range = $('[data-ba-range]', box); const before = $('.ba-before', box);
  const set = (v) => { before.style.setProperty('clip-path', `inset(0 ${100 - v}% 0 0)`); };
  range.addEventListener('input', () => set(Number(range.value))); set(50);
});

const caps = $('[data-caps]');
if (caps) {
  caps.classList.add('js');
  const tabs = $$('[data-cap-tab]', caps); const panels = $$('[data-cap-panel]', caps);
  const pick = (id) => { tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.capTab === id))); panels.forEach((p) => { p.hidden = p.dataset.capPanel !== id; }); };
  tabs.forEach((t) => { t.addEventListener('click', () => pick(t.dataset.capTab)); t.addEventListener('mouseenter', () => matchMedia('(hover: hover)').matches && pick(t.dataset.capTab)); t.addEventListener('focus', () => pick(t.dataset.capTab)); });
  if (tabs[0]) pick(tabs[0].dataset.capTab);
}

const reveals = $$('[data-reveal]');
if (reveals.length) {
  if (reduced() || !('IntersectionObserver' in window)) reveals.forEach((n) => n.classList.add('in'));
  else { const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.3 }); reveals.forEach((n) => io.observe(n)); }
}

if (matchMedia('(pointer: fine)').matches && !reduced() && $$('[data-cursor]').length) {
  const pill = el('div', { class: 'cursor-pill', 'aria-hidden': 'true' }); document.body.append(pill);
  addEventListener('mousemove', (e) => { pill.style.setProperty('transform', `translate(${e.clientX + 14}px, ${e.clientY + 14}px)`); });
  document.addEventListener('mouseover', (e) => { const t = e.target.closest?.('[data-cursor]'); pill.textContent = t?.dataset.cursor ?? ''; pill.classList.toggle('on', !!t); });
}
