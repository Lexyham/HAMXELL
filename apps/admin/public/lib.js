export const state = { csrf: '', user: null, onUnauth: () => {} };

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v !== null && v !== undefined) el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}

export async function api(method, url, body, raw) {
  const headers = {}; if (method !== 'GET') headers['x-csrf-token'] = state.csrf;
  if (body !== undefined && !raw) headers['content-type'] = 'application/json';
  const r = await fetch(url, { method, headers, credentials: 'same-origin', cache: 'no-store', body: raw ? body : body !== undefined ? JSON.stringify(body) : undefined });
  if (r.status === 204) return { ok: true, status: 204 };
  const ct = r.headers.get('content-type') ?? '';
  if (!ct.includes('json')) return { ok: r.ok, status: r.status, blob: await r.blob(), headers: r.headers };
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && !url.includes('/auth/login')) { state.user = null; state.onUnauth('Session expired. Please sign in again.'); throw new Error('unauth'); }
  return { ok: r.ok, status: r.status, ...j };
}

export const errText = (r) => r.error ? `${r.error.message}${(r.error.details ?? []).length ? ': ' + r.error.details.map((d) => `${d.path} ${d.message}`).join('; ') : ''}` : 'Request failed';
export const fmt = (iso) => (iso ? new Date(iso).toLocaleString() : '');
export const field = (label, el) => h('label', {}, label, el);
export const sel = (name, opts, val) => h('select', { name }, opts.map((o) => h('option', { value: o, selected: o === val }, o)));

export function askPin(title, { extra = [] } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: 12, 'aria-label': 'Vault PIN', required: true });
    const extras = extra.map((e) => h('input', { type: e.type ?? 'password', placeholder: e.label, 'aria-label': e.label, name: e.name, autocomplete: 'off', required: true }));
    const dlg = h('dialog', { class: 'modal' }, h('form', { method: 'dialog', onsubmit: (e) => { e.preventDefault(); const v = { pin: input.value }; extras.forEach((x) => { v[x.name] = x.value; }); input.value = ''; dlg.close('ok'); dlg.remove(); resolve(v); } },
      h('h2', {}, title), h('label', {}, 'Vault PIN', input), extras.map((x) => h('label', {}, x.placeholder, x)),
      h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, 'Authorize'), h('button', { type: 'button', onclick: () => { input.value = ''; dlg.close(); dlg.remove(); resolve(null); } }, 'Cancel'))));
    document.body.append(dlg); dlg.showModal(); input.focus();
  });
}

const watched = new Set();
const unsaved = () => { for (const f of [...watched]) if (!f.isConnected) watched.delete(f); return [...watched].some((f) => f.dataset.dirty === '1'); };
export function trackDirty(form) {
  const note = h('span', { class: 'muted unsaved', role: 'status', hidden: true }, 'Unsaved changes');
  form.querySelector('.actions')?.append(note);
  const mark = () => { form.dataset.dirty = '1'; note.hidden = false; };
  form.addEventListener('input', mark); form.addEventListener('change', mark);
  watched.add(form);
  return form;
}
export function markClean(form) {
  form.dataset.dirty = '0';
  const note = form.querySelector('.unsaved'); if (note) note.hidden = true;
}
export function confirmLeave() {
  if (!unsaved()) return true;
  if (!confirm('You have unsaved changes. Leave without saving?')) return false;
  watched.clear();
  return true;
}
window.addEventListener('beforeunload', (e) => { if (unsaved()) { e.preventDefault(); e.returnValue = ''; } });
