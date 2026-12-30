import { sanitizeStars, attachable, attachedIds, COMPARE_ROWS, compareCell } from './stars-core.js';
const KEY = 'hxc_starred_v1';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const store = {
  read() { try { return sanitizeStars(JSON.parse(localStorage.getItem(KEY) ?? '[]')); } catch { return mem; } },
  write(v) { mem = v; try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { } },
};
let mem = [];
const stars = () => store.read();
let attachChoice = null; let compareChoice = null;
const currentProjectId = () => $('#inquiry-drawer')?.dataset.projectId || null;
const make = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const comparePick = (list) => (compareChoice ? list.filter((s) => compareChoice.has(s.id)) : list.length <= 3 ? list : []);

function syncCompare() {
  const list = stars(); const picked = comparePick(list); const go = $('#stars-compare-go');
  if (go) { go.hidden = list.length < 2; go.disabled = picked.length < 2; go.textContent = picked.length >= 2 ? `Compare ${picked.length}` : 'Choose 2 or 3 to compare'; }
  $$('[data-compare-id]').forEach((c) => { c.checked = picked.some((s) => s.id === c.dataset.compareId); c.disabled = !c.checked && picked.length >= 3; });
}
function renderAttach() {
  const box = $('#inq-starred'); if (!box) return;
  const list = attachable(stars(), currentProjectId()); const on = new Set(attachedIds(stars(), currentProjectId(), attachChoice));
  box.hidden = list.length === 0;
  box.replaceChildren(make('legend', { textContent: 'Attach starred projects (up to 3)' }), ...list.map((s) => {
    const c = make('input', { type: 'checkbox', checked: on.has(s.id), disabled: !on.has(s.id) && on.size >= 3 });
    c.addEventListener('change', () => { const next = new Set(on); if (c.checked) next.add(s.id); else next.delete(s.id); attachChoice = next; renderAttach(); });
    return make('label', { className: 'check' }, c, make('span', { textContent: s.name }));
  }));
}
function renderStars() {
  const list = stars(); const ids = new Set(list.map((s) => s.id));
  $$('[data-star-id]').forEach((b) => { const on = ids.has(b.dataset.starId); b.setAttribute('aria-pressed', String(on)); b.title = on ? 'Remove star' : 'Star'; });
  const pill = $('#star-count'); if (pill) { pill.textContent = list.length > 99 ? '99+' : String(list.length); pill.hidden = list.length === 0; }
  const clear = $('#stars-clear'); if (clear) clear.hidden = list.length === 0;
  const ul = $('#stars-list'); if (ul) {
    ul.replaceChildren(...list.map((s) => {
      const c = make('input', { type: 'checkbox' }); c.dataset.compareId = s.id; c.setAttribute('aria-label', `Compare ${s.name}`);
      c.addEventListener('change', () => { const next = new Set(comparePick(stars()).map((x) => x.id)); if (c.checked) next.add(s.id); else next.delete(s.id); compareChoice = next; $('#stars-compare').hidden = true; syncCompare(); });
      const x = make('button', { type: 'button', className: 'btn', textContent: 'Remove' }); x.setAttribute('aria-label', `Remove ${s.name}`);
      x.addEventListener('click', () => { store.write(stars().filter((y) => y.id !== s.id)); $('#stars-compare').hidden = true; renderStars(); track('UNSTAR', s.id); $('#stars-close').focus(); });
      return make('li', { className: 'star-row' }, c, make('a', { href: `/projects/${encodeURIComponent(s.slug)}`, textContent: s.name }), x);
    }));
    $('#stars-empty').hidden = list.length > 0;
  }
  syncCompare(); renderAttach();
}
async function showCompare() {
  const box = $('#stars-compare'); const picked = comparePick(stars()); if (picked.length < 2) return;
  const say = (text) => { box.replaceChildren(make('p', { className: 'muted', textContent: text })); box.hidden = false; };
  say('Loading…');
  let items;
  try { const r = await fetch(`/api/v1/compare?ids=${picked.map((s) => s.id).join(',')}`); if (!r.ok) throw new Error(); items = (await r.json()).data; } catch { return say('Comparison is unavailable right now. Please try again.'); }
  const head = items.map((p) => {
    if (p.state === 'ok') return make('th', {}, ...(p.coverUrl ? [make('img', { src: p.coverUrl, alt: '', className: 'compare-thumb' })] : []), make('a', { href: `/projects/${encodeURIComponent(p.slug)}`, textContent: p.name }));
    if (p.state === 'locked') return make('th', {}, make('span', { textContent: 'Restricted project. ' }), make('a', { href: '/restricted', textContent: 'Verify access to compare' }));
    return make('th', { textContent: 'No longer available' });
  });
  const table = make('table', { className: 'compare-table' }, make('tr', {}, make('td'), ...head),
    ...COMPARE_ROWS.map(([label, read]) => make('tr', {}, make('th', { textContent: label, scope: 'row' }), ...items.map((p) => make('td', { textContent: compareCell(p, read) })))));
  box.replaceChildren(make('h3', { textContent: 'Compare' }), make('div', { className: 'scroll-x' }, table)); box.hidden = false;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-star-id]'); if (!b) return;
  e.preventDefault();
  const { starId: id, starName: name, starSlug: slug } = b.dataset; let list = stars();
  const was = list.some((s) => s.id === id);
  list = was ? list.filter((s) => s.id !== id) : sanitizeStars([...list, { id, name, slug }]);
  store.write(list); renderStars(); track(was ? 'UNSTAR' : 'STAR', id);
});
$('#open-stars')?.addEventListener('click', () => { compareChoice = null; $('#stars-compare').hidden = true; renderStars(); $('#stars-drawer').showModal(); });
$('#stars-compare-go')?.addEventListener('click', showCompare);
$('#stars-close')?.addEventListener('click', () => $('#stars-drawer').close());
$('#stars-clear')?.addEventListener('click', () => { const old = stars(); store.write([]); compareChoice = null; $('#stars-compare').hidden = true; renderStars(); old.forEach((s) => track('UNSTAR', s.id)); });
window.addEventListener('storage', renderStars);

const drawer = $('#inquiry-drawer');
let tsToken = ''; let tsWidget = null;
function loadTurnstile() {
  const box = document.getElementById('inq-turnstile'); if (!box || tsWidget !== null || box.dataset.loading) return;
  box.dataset.loading = '1';
  const render = () => { tsWidget = window.turnstile.render(box, { sitekey: box.dataset.sitekey, callback: (t) => { tsToken = t; }, 'expired-callback': () => { tsToken = ''; }, 'error-callback': () => { tsToken = ''; } }); };
  if (window.turnstile) return render();
  const s = document.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true; s.onload = render; document.head.append(s);
}
function resetTurnstile() { tsToken = ''; if (tsWidget !== null && window.turnstile) window.turnstile.reset(tsWidget); }
if (drawer) {
  $$('#open-inquiry, [data-open-inquiry]').forEach((b) => b.addEventListener('click', () => { renderStars(); loadTurnstile(); drawer.showModal(); track('INQUIRY_OPEN', drawer.dataset.projectId || null); }));
  $('#inq-close').addEventListener('click', () => drawer.close());
  const form = $('#inquiry-form'); const status = $('#inq-status'); const btn = $('#inq-submit');
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); $$('[data-err]', form).forEach((n) => (n.textContent = '')); status.textContent = '';
    const fd = Object.fromEntries(new FormData(form));
    const payload = { name: fd.name ?? '', email: fd.email ?? '', message: fd.message ?? '', website: fd.website ?? '',
      turnstileToken: tsToken || undefined,
      projectId: drawer.dataset.projectId || null, starredProjectIds: attachedIds(stars(), currentProjectId(), attachChoice), requirements: fd.requirements ?? '', source: drawer.dataset.projectId ? 'project-drawer' : 'contact-page' };
    const picker = $('input[type="file"][name="attachments"]', form);
    const files = picker ? [...picker.files] : [];
    if (files.length) {
      const maxFiles = Number(picker.dataset.maxFiles) || 3; const maxBytes = Number(picker.dataset.maxBytes) || 5242880;
      const slot = $('[data-err="attachments"]', form);
      if (files.length > maxFiles) { slot.textContent = `Please attach at most ${maxFiles} files.`; status.textContent = 'Please fix the highlighted fields.'; return; }
      const big = files.find((f) => f.size > maxBytes);
      if (big) { slot.textContent = `${big.name} is larger than ${Math.round(maxBytes / 1048576)} MB.`; status.textContent = 'Please fix the highlighted fields.'; return; }
    }
    btn.disabled = true; btn.setAttribute('aria-busy', 'true'); status.textContent = 'Sending…';
    try {
      // Plain JSON when there is nothing to attach; multipart (the browser sets the boundary) when there is.
      let init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) };
      if (files.length) {
        const m = new FormData();
        for (const [k, v] of Object.entries(payload)) { if (k === 'starredProjectIds') v.forEach((id) => m.append(k, id)); else if (v !== null && v !== undefined) m.append(k, v); }
        files.forEach((f) => m.append('attachments', f, f.name));
        init = { method: 'POST', body: m };
      }
      const r = await fetch('/api/v1/inquiries', init);
      if (r.status === 202) { form.reset(); attachChoice = null; renderAttach(); resetTurnstile(); status.textContent = 'Thanks! Your message was sent. You will get a reply by email.'; }
      else if (r.status === 422) { const j = await r.json(); status.textContent = 'Please fix the highlighted fields.';
        for (const d of j.error.details ?? []) { const slot = d.path.startsWith('attachments') ? 'attachments' : d.path; const n = $(`[data-err="${slot}"]`, form); if (n) n.textContent = d.path.startsWith('attachments.') && files[Number(d.path.split('.')[1])] ? `${files[Number(d.path.split('.')[1])].name}: ${d.message}` : d.message; if (d.path === 'turnstileToken') { status.textContent = d.message; resetTurnstile(); } } }
      else if (r.status === 413) status.textContent = 'The attachments are too large. Please send smaller files.';
      else if (r.status === 503) status.textContent = 'The spam check is unavailable. Please try again in a moment.';
      else if (r.status === 429) status.textContent = 'Too many attempts. Please wait a few minutes and try again.';
      else status.textContent = 'Something went wrong. Your text is still here, so please try again.';
    } catch { status.textContent = 'Network error. Your text is still here, so please try again.'; }
    finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
  });
}

function visitId() { try { let v = sessionStorage.getItem('hxc_visit'); if (!v) { v = crypto.randomUUID(); sessionStorage.setItem('hxc_visit', v); } return v; } catch { return crypto.randomUUID(); } }
function landingSource() {
  try {
    if (sessionStorage.getItem('hxc_src')) return {};
    sessionStorage.setItem('hxc_src', '1');
    if (!document.referrer) return { source: 'direct' };
    const h = new URL(document.referrer).hostname;
    if (h === location.hostname) return {};
    if (/(^|\.)(google|bing|duckduckgo|yahoo|ecosia|baidu|yandex)\./.test(h)) return { source: 'search' };
    if (/(^|\.)(facebook|twitter|x|t|linkedin|reddit|instagram|youtube|tiktok|pinterest)\.(com|co)$/.test(h) || /^t\.co$/.test(h)) return { source: 'social' };
    return { source: 'referral' };
  } catch { return {}; }
}
function track(type, projectId = null, withSource = false) {
  if (document.body.dataset.track !== '1' || navigator.doNotTrack === '1') return;
  try { navigator.sendBeacon('/api/v1/events', new Blob([JSON.stringify({ type, projectId, visitId: visitId(), ...(withSource ? landingSource() : {}) })], { type: 'application/json' })); } catch { }
}
renderStars();
const pid = $('[data-project-id].project')?.dataset.projectId;
track(pid ? 'PROJECT_VIEW' : 'PAGE_VIEW', pid ?? null, true);

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-gate-event]'); if (el) track(el.dataset.gateEvent);
  const link = e.target.closest('.card[data-card-id] a[href]'); if (link) track('PROJECT_CLICK', link.closest('.card').dataset.cardId);
});
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-share]'); if (!btn) return;
  const link = new URL(location.pathname, location.origin);
  // A filtered view keeps its filters but not the page cursor or any unrelated query parameter.
  if (btn.hasAttribute('data-share-filtered')) for (const k of ['q', 'keyword', 'category', 'tech', 'lifecycle', 'type', 'featured', 'year', 'sort']) { const v = new URLSearchParams(location.search).get(k); if (v) link.searchParams.set(k, v); }
  const url = link.toString(); const title = btn.dataset.shareTitle || document.title;
  const say = (text) => { const old = btn.dataset.label ?? (btn.dataset.label = btn.textContent); btn.textContent = text; setTimeout(() => { btn.textContent = old; }, 2000); };
  if (navigator.share) { try { await navigator.share({ title, url }); return; } catch (err) { if (err?.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); say('Link copied'); } catch { say('Copy failed'); }
});
function reportVitals() {
  if (document.body.dataset.track !== '1' || navigator.doNotTrack === '1' || !('PerformanceObserver' in window)) return;
  const got = {}; let sent = false;
  const watch = (type, fn, opts = {}) => { try { new PerformanceObserver((l) => l.getEntries().forEach(fn)).observe({ type, buffered: true, ...opts }); } catch { } };
  watch('largest-contentful-paint', (e) => { got.LCP = e.startTime; });
  watch('paint', (e) => { if (e.name === 'first-contentful-paint') got.FCP = e.startTime; });
  let cls = 0; watch('layout-shift', (e) => { if (!e.hadRecentInput) { cls += e.value; got.CLS = cls; } });
  let inp = 0; watch('event', (e) => { if (e.interactionId && e.duration > inp) { inp = e.duration; got.INP = inp; } }, { durationThreshold: 40 });
  const nav = performance.getEntriesByType('navigation')[0]; if (nav) got.TTFB = nav.responseStart;
  const flush = () => {
    if (sent || document.visibilityState !== 'hidden') return; sent = true;
    for (const [metric, value] of Object.entries(got)) {
      try { navigator.sendBeacon('/api/v1/events', new Blob([JSON.stringify({ type: 'WEB_VITAL', metric, value: Math.round(value * 1000) / 1000, path: location.pathname, visitId: visitId() })], { type: 'application/json' })); } catch { }
    }
  };
  document.addEventListener('visibilitychange', flush);
}
reportVitals();
if (document.body.dataset.gateView === '1') track('GATE_VIEW');
const gateForm = $('[data-gate-form]');
if (gateForm) {
  const boxes = $$('input[type="checkbox"]', gateForm); const go = $('[data-gate-submit]', gateForm);
  const sync = () => { const ok = boxes.every((b) => b.checked); go.disabled = !ok; go.setAttribute('aria-disabled', String(!ok)); };
  boxes.forEach((b) => b.addEventListener('change', sync)); sync();
}
