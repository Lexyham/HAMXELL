import { sortable, grip, order, previewDialog } from './widgets.js';
import { confirmDanger } from './widgets.js';
import { h, api, state, errText, trackDirty, markClean, confirmLeave } from './lib.js';
import { autosave } from './autosave.js';
import { securityView } from './security.js';
import { crmView } from './crm.js';
import { vaultView, leaveVault, forgetVault } from './vault.js';
import { contentView } from './content.js';
import { loadTaxonomy, suggestChips } from './taxonomy.js';
import { announcementsView } from './engage.js';
import { stepper, stepMemory, sourcePanel, assist, coverTile } from './project-studio.js';
import { settingsView } from './settings.js';
import { reportsView, opsView } from './reports.js';
import { projectTools } from './project-tools.js';
import { aiPanel } from './ai-panel.js';
import { forgotView, resetView } from './recovery.js';
import { renderShell, iconButton, createThemeToggle } from './shell.js';

const app = document.getElementById('app');
state.onUnauth = (note) => { forgetVault(); renderLogin(note); };
const LIFE = ['CONCEPT','PROTOTYPE','IN_DEVELOPMENT','LIVE','MAINTAINED','RETIRED','ARCHIVED'];
const PUB = ['DRAFT','UNLISTED','PUBLISHED','RESTRICTED'];
const LAYOUT = ['CASE_STUDY','QUICK_DEMO','LAB_EXPERIMENT'];
const TYPES = [['OTHER', 'Other'], ['OPEN_SOURCE', 'Open source'], ['COMMERCIAL', 'Commercial product'], ['CLIENT_WORK', 'Client work'], ['API', 'API'], ['INTERNAL_TOOL', 'Internal tool'], ['EXPERIMENT', 'Experiment']];

function renderLogin(note = '') {
  const msg = h('p', { class: 'msg err', role: 'alert' }, note); const totp = h('label', { hidden: true }, 'Authenticator or recovery code', h('input', { name: 'totp', autocomplete: 'one-time-code', maxlength: 11, spellcheck: 'false', autocapitalize: 'none' }));
  const form = h('form', { class: 'login', onsubmit: async (e) => {
    e.preventDefault(); msg.textContent = '';
    const f = Object.fromEntries(new FormData(form)); if (!f.totp) delete f.totp;
    const r = await api('POST', '/api/admin/auth/login', f);
    if (r.ok) { state.csrf = r.data.csrfToken; state.user = r.data.user; return go('dashboard'); }
    if (r.error?.code === 'TOTP_REQUIRED') { totp.hidden = false; totp.querySelector('input').focus(); msg.textContent = 'Enter your two-factor code.'; return; }
    msg.textContent = r.error?.code === 'ACCOUNT_LOCKED' ? 'Too many attempts. Try again later.' : r.status === 429 ? 'Too many requests. Wait and retry.' : 'Invalid credentials.';
  } }, h('img', { class: 'login-logo', src: '/favicon.svg', alt: '', width: '56', height: '56' }), h('h1', {}, 'HAMXELL'), h('label', {}, 'Email', h('input', { name: 'email', type: 'email', required: true, autocomplete: 'username' })),
    h('label', {}, 'Password', h('input', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' })), totp, msg, h('button', { class: 'primary', type: 'submit' }, 'Sign in'), h('button', { type: 'button', class: 'link', onclick: () => forgotView(app, () => renderLogin()) }, 'Forgot password?'));
  app.replaceChildren(h('div', { class: 'login-wrap' }, createThemeToggle(), form));
}

const VIEWS = [['dashboard', 'Dashboard'], ['projects', 'Projects'], ['experiments', 'Experiments'], ['content', 'Content'], ['announcements', 'Announcements'], ['inquiries', 'Inquiries'], ['reports', 'Reports'], ['vault', 'Vault'], ['settings', 'Settings'], ['ops', 'Operations'], ['security', 'Security']];
let activeAdminRoute = null;

async function signOut() {
  if (!confirmLeave()) return;
  leaveVault(); await api('POST', '/api/admin/auth/logout'); state.csrf = ''; activeAdminRoute = null; history.replaceState(null, '', location.pathname + location.search); renderLogin('Signed out.');
}

function shell(active, content) {
  renderShell({ app, views: VIEWS, active, content, email: state.user?.email, go, signOut });
}

async function go(view, arg, { fromHistory = false } = {}) {
  if (!confirmLeave()) { if (fromHistory) history.forward(); return; }
  const nextRoute = { view, arg: arg ?? null };
  if (fromHistory) activeAdminRoute = nextRoute;
  else {
    const sameRoute = activeAdminRoute?.view === view && JSON.stringify(activeAdminRoute.arg ?? null) === JSON.stringify(nextRoute.arg);
    if (!activeAdminRoute) history.replaceState({ ...history.state, adminRoute: nextRoute }, '', location.href);
    else if (!sameRoute) history.pushState({ ...history.state, adminRoute: nextRoute }, '', location.href);
    activeAdminRoute = nextRoute;
  }
  if (view !== 'vault') leaveVault();
  try {
    if (view === 'dashboard') return await dashboard();
    if (view === 'projects') return await projectList('all');
    if (view === 'experiments') return await projectList('experiments');
    if (view === 'project') return await projectEditor(typeof arg === 'string' ? arg : null, arg?.seed ?? {});
    if (view === 'inquiries') return await crmView(shell, (id) => go('project', id));
    if (view === 'vault') return await vaultView(shell, () => go('vault'));
    if (view === 'security') return await securityView(shell);
    if (view === 'content') return await contentView(shell);
    if (view === 'announcements') return await announcementsView(shell);
    if (view === 'imports') return await projectEditor(null);
    if (view === 'settings') return await settingsView(shell);
    if (view === 'reports') return await reportsView(shell);
    if (view === 'ops') return await opsView(shell);
  } catch (e) { if (e.message !== 'unauth') shell(view, h('p', { class: 'err' }, 'Something went wrong loading this view.')); }
}

window.addEventListener('popstate', (event) => {
  const route = event.state?.adminRoute;
  if (!state.user || !route) return;
  const sameRoute = activeAdminRoute?.view === route.view && JSON.stringify(activeAdminRoute.arg ?? null) === JSON.stringify(route.arg ?? null);
  if (!sameRoute) go(route.view, route.arg, { fromHistory: true });
});

async function dashboard() {
  const res = await api('GET', '/api/admin/dashboard');
  if (!res.ok) {
    return shell('dashboard', [h('h1', {}, 'Dashboard'), h('p', { class: 'msg err', role: 'alert' }, 'Dashboard figures could not be loaded.'), h('button', { type: 'button', onclick: () => go('dashboard') }, 'Try again')]);
  }
  const d = res.data;
  const WIDGETS = { published: ['Published', d.projects.byPublication.PUBLISHED], drafts: ['Drafts', d.projects.byPublication.DRAFT],
    total: ['Total projects', d.projects.total], restricted: ['Restricted projects', d.projects.byPublication.RESTRICTED], indevelopment: ['In development', d.projects.byLifecycle.IN_DEVELOPMENT],
    releases: [`Releases (${d.releases.windowDays} days)`, d.releases.count], announcements: ['Active announcements', d.announcements.activeCount],
    unread: ['Unread inquiries', d.inquiries.unread],
    week: ['Inquiries (7 days)', d.inquiries.last7Days], views: ['Project views today', d.traffic.projectViewsToday], visits: ['Visits today (same-day unique)', d.traffic.sameDayUniqueVisitsToday],
    stars: ['Stars (7 days)', d.traffic.stars7Days], followups: ['Follow-ups due', d.followUpsDue], vault: ['Vault secrets expiring (30 days)', d.vault?.expiringWithin30Days] };
  const stored = (await api('GET', '/api/admin/dashboard/layout')).data?.order ?? [];
  const ids = [...new Set([...stored, ...Object.keys(WIDGETS)])].filter((k) => k in WIDGETS);
  const status = h('p', { class: 'msg', role: 'status' });
  const save = async (next) => { const r = await api('PUT', '/api/admin/dashboard/layout', { order: next }); status.textContent = r.ok ? 'Layout saved.' : 'Layout not saved. Try again.'; };
  const move = (el, step) => { const other = step < 0 ? el.previousElementSibling : el.nextElementSibling; if (!other) return; if (step < 0) other.before(el); else other.after(el); save(order(grid)); };
  const grid = h('div', { class: 'cards' }, ids.map((k) => {
    const [label, v] = WIDGETS[k];
    const handle = h('button', { type: 'button', class: 'grip widget-grip', 'aria-label': `Reorder ${label}`, 'aria-describedby': `w-${k}`, 'aria-keyshortcuts': 'ArrowLeft ArrowRight', title: 'Drag to reorder, or use the left and right arrow keys when focused' }, '⠿');
    return h('div', { class: 'card', 'data-id': k }, h('div', { class: 'widget-head' }, handle), h('b', {}, v ?? 0), h('span', { class: 'muted', id: `w-${k}` }, label));
  }));
  sortable(grid, save);
  grid.addEventListener('keydown', (e) => {
    const handle = e.target.closest('.widget-grip');
    if (!handle || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    move(handle.closest('[data-id]'), e.key === 'ArrowLeft' ? -1 : 1);
    handle.focus();
  });
  const day = (value) => new Date(value).toLocaleDateString();
  const panel = (title, items, empty) => h('section', { class: 'card dash-panel', 'aria-label': title }, h('h2', {}, title),
    items.length ? h('ul', {}, items.map(([main, meta]) => h('li', {}, main, h('span', { class: 'muted' }, ` · ${meta}`)))) : h('p', { class: 'muted' }, empty));
  const panels = h('div', { class: 'dash-panels' },
    panel('Recent releases', d.releases.recent.map((r) => [`${r.projectName} ${r.version}: ${r.title}`, day(r.releasedAt)]), 'No releases yet.'),
    panel('Active announcements', d.announcements.active.map((a) => [a.caption, a.expiresAt ? `ends ${day(a.expiresAt)}` : 'no end date']), 'No active announcements.'),
    panel('Recent notifications', d.notifications.recent.map((n) => [n.title, `${n.state.toLowerCase()}, ${day(n.createdAt)}`]), 'No notifications yet.'));
  shell('dashboard', [h('h1', {}, 'Dashboard'), grid, status, panels, h('p', { class: 'muted' }, d.traffic.note)]);
}

async function projectList(mode = 'all') {
  const { data } = await api('GET', '/api/admin/projects');
  const items = mode === 'experiments' ? data.filter((p) => p.isExperimental) : data;
  shell(mode === 'experiments' ? 'experiments' : 'projects', [h('h1', {}, mode === 'experiments' ? 'Experiments & Lab' : 'Projects'),
    h('p', { class: 'muted' }, mode === 'experiments' ? 'Experiments are normal project records marked for the Lab. Graduation preserves the same project identity, URL and history.' : 'Manage flagship projects and experiments from one source of truth.'),
    h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => { stepMemory.at = 0; go('project', mode === 'experiments' ? { seed: { isExperimental: true, layout: 'LAB_EXPERIMENT', lifecycleStatus: 'PROTOTYPE', projectType: 'EXPERIMENT' } } : null); } }, 'Add Project')),
    mode === 'all' ? featuredOrder(data) : null,
    items.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Name', 'Type', 'Lifecycle', 'Visibility', 'Updated', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, items.map((p) => h('tr', {}, h('td', {}, p.name, h('div', { class: 'muted' }, '/' + p.slug)), h('td', {}, p.isExperimental ? 'Experiment' : 'Project'), h('td', {}, p.lifecycleStatus),
        h('td', {}, h('span', { class: 'pill ' + (p.publicationStatus === 'PUBLISHED' ? 'pub' : '') }, p.publicationStatus)), h('td', {}, new Date(p.updatedAt).toLocaleDateString()),
        h('td', {}, iconButton('edit', 'Edit', { onclick: () => { stepMemory.at = 0; go('project', p.id); } })))))) : h('p', { class: 'muted' }, mode === 'experiments' ? 'No experiments yet.' : 'No projects yet.')]);
}

function featuredOrder(all) {
  const rank = (p) => p.featuredPosition ?? Number.MAX_SAFE_INTEGER;
  const items = all.filter((p) => p.isFeatured).sort((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt));
  if (!items.length) return null;
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  // Saves run one after another so the last order chosen is the one kept.
  let queue = Promise.resolve();
  const save = (orderedIds) => { queue = queue.then(async () => { const r = await api('PUT', '/api/admin/projects-featured/order', { orderedIds }); msg.className = r.ok ? 'msg ok' : 'msg err'; msg.textContent = r.ok ? 'Featured order saved.' : errText(r); }).catch(() => { msg.className = 'msg err'; msg.textContent = 'Order not saved. Try again.'; }); };
  const move = (button, step) => { const li = button.closest('[data-id]'); const other = step < 0 ? li.previousElementSibling : li.nextElementSibling; if (!other) return; if (step < 0) other.before(li); else other.after(li); button.focus(); save(order(list)); };
  const arrow = (p, step, mark, way) => h('button', { type: 'button', 'aria-label': `Move ${p.name} ${way}`, onclick: (e) => move(e.currentTarget, step) }, mark);
  const list = h('ol', { class: 'plain' }, items.map((p) => {
    const hidden = p.publicationStatus !== 'PUBLISHED' || p.lifecycleStatus === 'ARCHIVED';
    return h('li', { class: 'row-line', 'data-id': p.id }, grip(), h('b', {}, p.name), hidden && h('span', { class: 'muted' }, ' · not on the homepage (not published, or archived)'),
      h('span', { class: 'actions' }, arrow(p, -1, '↑', 'up'), arrow(p, 1, '↓', 'down')));
  }));
  sortable(list, save);
  return h('section', { class: 'panel', 'aria-label': 'Featured order' }, h('h2', { class: 'tight' }, 'Featured order'),
    h('p', { class: 'muted' }, 'The homepage shows the first four published featured projects in this order. Newly featured projects join at the end.'), list, msg);
}

async function projectEditor(id, seed = {}) {
  let p = id ? (await api('GET', `/api/admin/projects/${id}`)).data : { name: '', slug: '', summary: '', description: '', lifecycleStatus: 'CONCEPT', publicationStatus: 'DRAFT', layout: 'CASE_STUDY', tags: [], technologies: [], keywords: [], category: '', projectType: 'OTHER', externalUrl: null, coverMediaId: null, isExperimental: false, ...seed };
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const sel = (name, opts, val) => h('select', { name }, opts.map((o) => h('option', { value: o, selected: o === val }, o)));
  const field = (label, el) => h('label', {}, label, el);
  const descriptionBox = h('textarea', { name: 'description', rows: 8 }, p.description);
  const tax = await loadTaxonomy();
  const catInput = h('input', { name: 'category', value: p.category, maxlength: 60, 'data-single': '1' });
  const techInput = h('input', { name: 'technologies', value: p.technologies.join(', ') });
  const tagInput = h('input', { name: 'tags', value: p.tags.join(', ') });
  const catChips = suggestChips(catInput, tax.categories, 6); const techChips = suggestChips(techInput, tax.technologies); const tagChips = suggestChips(tagInput, tax.tags);
  const tools = id && projectTools(p, id, () => go('project', id), (newId) => go('project', newId));
  const nameIn = h('input', { name: 'name', value: p.name, required: true, maxlength: 120 });
  const slugIn = h('input', { name: 'slug', value: p.slug, required: true, pattern: '[a-z0-9]+(-[a-z0-9]+)*', disabled: !!p.publishedAt });
  if (!id) nameIn.addEventListener('input', () => { slugIn.value = nameIn.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80); });
  const urlIn = h('input', { name: 'externalUrl', type: 'url', value: p.externalUrl ?? '' });
  let dirty = false;
  const source = sourcePanel({ getForm: () => form, id, isDirty: () => dirty, open: (newId) => { stepMemory.at = 0; markClean(form); go('project', newId); } });
  const ai = { id, source: () => source.source() };
  const cover = coverTile(p, () => { dirty = true; draft?.touch(); });
  const check = (name, label, on) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked: !!on }), ` ${label}`);
  const summaryBox = h('div', { class: 'ps-summary' });
  const act = (label, status, cls) => h('button', { type: 'button', class: cls, onclick: () => { form.elements.publicationStatus.value = status; save(); } }, label);
  const more = h('details', {}, h('summary', {}, 'More actions'), h('div', { class: 'actions' },
    id && p.publicationStatus !== 'DRAFT' && act('Unpublish', 'DRAFT'), id && act('Restrict', 'RESTRICTED'), id && h('button', { type: 'button', class: 'danger', onclick: () => remove() }, 'Delete')),
    tools && tools.firstElementChild);
  const panes = [
    h('section', {}, source.el, field('Project name', nameIn), field('Slug', slugIn), field('Source URL', urlIn),
      field('Summary (required to publish)', h('input', { name: 'summary', value: p.summary, maxlength: 400 })),
      assist('Description', descriptionBox, ai), id && h('details', {}, h('summary', {}, 'More writing tools'), aiPanel(id, descriptionBox)), h('div', {}, field('Category', catInput), catChips),
      h('div', {}, field('Tags (comma separated)', tagInput), tagChips), h('div', {}, assist('Technologies (comma separated)', techInput, ai), techChips)),
    h('section', {}, field('Project type', h('select', { name: 'projectType' }, TYPES.map(([value, label]) => h('option', { value, selected: value === p.projectType }, label)))),
      field('Lifecycle', sel('lifecycleStatus', LIFE, p.lifecycleStatus)), field('Publication status', sel('publicationStatus', PUB, p.publicationStatus)),
      check('isFeatured', 'Featured', p.isFeatured), check('isExperimental', 'Experimental', p.isExperimental),
      h('details', {}, h('summary', {}, 'Advanced'), field('Layout', sel('layout', LAYOUT, p.layout)), field('How it is demonstrated', sel('demoClass', ['', 'LIVE_WORKING_PRODUCT', 'CONTROLLED_PREVIEW', 'VIDEO_WALKTHROUGH', 'VISUAL_MOCKUP'], p.demoClass ?? '')),
        field('Live preview address (https)', h('input', { name: 'embedUrl', type: 'url', value: p.embed?.url ?? '' })), field('Allowed preview domains', h('input', { name: 'embedDomains', value: (p.embedDomains ?? []).join(', ') })),
        field('Search keywords', h('input', { name: 'keywords', value: (p.keywords ?? []).join(', ') })), field('Share title', h('input', { name: 'ogTitle', value: p.ogTitle ?? '', maxlength: 120 })), field('Share description', h('input', { name: 'ogDescription', value: p.ogDescription ?? '', maxlength: 300 })))),
    h('section', {}, cover.el, h('p', { class: 'muted' }, 'Add screenshots, video, 3D and other files as content blocks in step 4.')),
    h('section', {}, !id && h('p', { class: 'muted' }, 'Save the draft to add content blocks, releases and related projects.'), !id && h('button', { type: 'button', onclick: () => save() }, 'Save draft')),
    h('section', {}, summaryBox, h('div', { class: 'actions' },
      h('button', { type: 'submit', class: id && p.publicationStatus !== 'DRAFT' ? 'primary' : '' }, id && p.publicationStatus !== 'DRAFT' ? 'Update' : 'Save draft'),
      id && h('button', { type: 'button', onclick: async () => { if (dirty && !await save()) return; preview(); } }, 'Preview'),
      id && p.publicationStatus !== 'PUBLISHED' && act('Publish', 'PUBLISHED', 'primary')), id && more),
  ];
  const wizard = stepper(panes, (i) => {
    if (tools) tools.hidden = i !== 3;
    if (i === 4) { const f = form.elements; summaryBox.replaceChildren(h('h2', {}, f.name.value || 'Untitled project'), h('p', {}, f.summary.value || 'No summary yet.'),
      h('dl', {}, [['Source', f.externalUrl.value], ['Category', f.category.value], ['Technologies', f.technologies.value], ['Tags', f.tags.value], ['Lifecycle', f.lifecycleStatus.value], ['Visibility', f.publicationStatus.value], ['Cover', p.coverMediaId ? 'Attached' : 'None']].flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v || '—')]))); }
  });
  const form = h('form', { class: 'ps', novalidate: true, onsubmit: (e) => { e.preventDefault(); save(); }, oninput: (e) => { if (!e.target.closest('.ps-import')) dirty = true; } }, panes, msg);
  shell('projects', [h('h1', {}, id ? p.name : 'Add Project'), wizard.head, form, tools, wizard.foot]);
  wizard.show(stepMemory.at);

  trackDirty(form);
  const draft = autosave(form, { type: 'project', key: id ?? 'new', revision: id ? p.version : null,
    extra: () => ({ coverMediaId: p.coverMediaId }), applyExtra: (d) => { if ('coverMediaId' in d) { p.coverMediaId = d.coverMediaId; cover.draw(); } } });
  const csv = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const collect = () => { const f = Object.fromEntries(new FormData(form)); return { name: f.name, summary: f.summary, description: f.description, lifecycleStatus: f.lifecycleStatus, publicationStatus: f.publicationStatus, layout: f.layout, projectType: f.projectType,
    category: f.category, demoClass: f.demoClass || null, isFeatured: form.elements.isFeatured.checked, isExperimental: form.elements.isExperimental.checked, ogTitle: f.ogTitle || null, ogDescription: f.ogDescription || null, technologies: csv(f.technologies), tags: csv(f.tags), keywords: csv(f.keywords), externalUrl: f.externalUrl || null, embedUrl: f.embedUrl || null, embedDomains: csv(f.embedDomains).map((d) => d.toLowerCase()), coverMediaId: p.coverMediaId, ...(p.publishedAt ? {} : { slug: f.slug }) }; };
  async function save() {
    const bad = [...form.elements].find((el) => el.willValidate && !el.validity.valid);
    if (bad) { wizard.show(panes.findIndex((x) => x.contains(bad))); bad.reportValidity(); return false; }
    const submit = form.querySelector('[type="submit"]');
    if (submit.getAttribute('aria-busy')) return;
    submit.setAttribute('aria-busy', 'true'); submit.removeAttribute('data-state');
    const done = (result) => { submit.removeAttribute('aria-busy'); submit.dataset.state = result; };
    msg.className = 'msg'; msg.textContent = 'Saving…';
    await draft.pause();
    const body = collect(); let r;
    if (id) r = await api('PATCH', `/api/admin/projects/${id}`, { ...body, expectedVersion: p.version });
    else { body.publicationStatus = 'DRAFT'; r = await api('POST', '/api/admin/projects', body); }
    if (r.ok) { await draft.saved(); markClean(form); done('success'); p = Object.assign(p, r.data); form.elements.slug.disabled = !!p.publishedAt; dirty = false; if (tools) tools.refresh(); draft.resume(p.version); if (!id) { go('project', p.id); return true; } msg.className = 'msg ok'; msg.textContent = `Saved (version ${p.version}).`; return true; }
    draft.resume(); done('error');
    msg.className = 'msg err';
    msg.textContent = r.error?.code === 'VERSION_CONFLICT' ? 'This project was changed elsewhere. Reload to see the latest version; your edits are still in the form.' : errText(r);
  }
  async function preview() { const r = await api('POST', `/api/admin/projects/${id}/preview-link`); if (r.ok) previewDialog(r.data.url); }
  async function remove() { if (!await confirmDanger(`Delete “${p.name}”? It will be removed from the site.`, 'Delete')) return; const r = await api('DELETE', `/api/admin/projects/${id}`); if (r.ok) { await draft.discard(); markClean(form); go('projects'); } else { msg.className = 'msg err'; msg.textContent = errText(r); } }
}

function openResetFromHash() {
  const m = /^#reset=([A-Za-z0-9_-]{20,200})$/.exec(location.hash);
  if (!m) return false;
  history.replaceState(null, '', location.pathname + location.search);
  resetView(app, m[1], () => renderLogin());
  return true;
}
window.addEventListener('hashchange', openResetFromHash);

(async () => {
  if (openResetFromHash()) return;
  const r = await fetch('/api/admin/auth/session', { credentials: 'same-origin' }); if (r.ok) { const j = await r.json(); state.csrf = j.data.csrfToken; state.user = j.data.user; go('dashboard'); } else renderLogin();
})();
