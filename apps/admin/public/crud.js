import { confirmDanger } from './widgets.js';
import { h, api, errText, fmt, trackDirty, markClean, confirmLeave } from './lib.js';
import { autosave } from './autosave.js';

const csv = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const localInput = (iso) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

export function control(f, value) {
  const common = { name: f.name, 'aria-label': f.label };
  if (f.type === 'markdown') {
    const area = h('textarea', { ...common, rows: f.rows ?? 14, maxlength: f.max ?? 100000 }, value ?? '');
    const status = h('span', { class: 'muted', role: 'status', 'aria-live': 'polite' }, 'Images are uploaded to the media library and referenced in this post.');
    const insert = (before, after = before) => {
      area.focus(); const start = area.selectionStart; const end = area.selectionEnd; const selected = area.value.slice(start, end);
      const text = `${before}${selected || (before === '[' ? 'link text' : before === '## ' ? 'Heading' : 'text')}${after}`;
      area.setRangeText(text, start, end, 'select'); area.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const prefixLines = (prefix) => { area.focus(); const start = area.selectionStart; const end = area.selectionEnd; const from = area.value.lastIndexOf('\n', start - 1) + 1; const to = area.value.indexOf('\n', end); const stop = to < 0 ? area.value.length : to; const block = area.value.slice(from, stop).split('\n').map((line) => `${prefix}${line}`).join('\n'); area.setRangeText(block, from, stop, 'select'); area.dispatchEvent(new Event('input', { bubbles: true })); };
    const toolbar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Markdown formatting' },
      ...[['Heading', () => insert('## ', '')], ['Bold', () => insert('**')], ['Italic', () => insert('*')], ['Link', () => insert('[', '](https://example.com)')], ['Bulleted list', () => prefixLines('- ')], ['Quote', () => prefixLines('> ')]].map(([label, fn]) => h('button', { type: 'button', onclick: fn }, label)));
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', 'aria-label': 'Choose an image to insert', onchange: async (event) => {
      const picked = event.target.files?.[0]; if (!picked) return;
      status.textContent = 'Uploading image…';
      try {
        const r = await api('POST', `/api/admin/media?alt=${encodeURIComponent(picked.name.slice(0, 200))}`, picked, true);
        if (!r.ok) throw new Error(errText(r));
        const alt = picked.name.replace(/\.[^.]+$/, '').replace(/[[\]\n]/g, '').slice(0, 200) || 'Journal image';
        const snippet = `![${alt}](/media/${r.data.id})`;
        area.setRangeText(`\n\n${snippet}\n\n`, area.selectionStart, area.selectionEnd, 'end');
        area.dispatchEvent(new Event('input', { bubbles: true }));
        status.textContent = 'Image uploaded and inserted. Save the post to publish the reference.';
      } catch (error) { status.textContent = error.message || 'Image upload failed.'; }
      event.target.value = '';
    } });
    return h('div', {}, toolbar, area, h('div', { class: 'row mt' }, h('label', {}, 'Insert image (PNG, JPEG or WebP)', file), status));
  }
  if (f.type === 'textarea') return h('textarea', { ...common, rows: f.rows ?? 6, maxlength: f.max }, value ?? '');
  if (f.type === 'projectSelect') return h('select', common, [h('option', { value: '' }, '— none (use a link) —'), ...(f.options ?? []).filter((o) => o.value).map((o) => h('option', { value: o.value, selected: o.value === value }, o.label))]);
  if (f.type === 'select' || f.type === 'numselect') return h('select', common, f.options.map((o) => h('option', { value: o, selected: String(o) === String(value) }, o)));
  if (f.type === 'checkbox') return h('input', { ...common, type: 'checkbox', checked: !!value });
  if (f.type === 'number') return h('input', { ...common, type: 'number', value: value ?? f.default ?? 0, min: f.min, max: f.max });
  if (f.type === 'datetime') return h('input', { ...common, type: 'datetime-local', value: localInput(value) });
  if (f.type === 'multi') return h('select', { ...common, multiple: true, size: Math.min(6, (f.options ?? []).length || 2) }, (f.options ?? []).map((o) => h('option', { value: o.value, selected: (value ?? []).includes(o.value) }, o.label)));
  return h('input', { ...common, type: f.type === 'url' ? 'url' : 'text', value: f.type === 'csv' ? (value ?? []).join(', ') : (value ?? ''), maxlength: f.max, required: !!f.required });
}

export function readControl(f, form) {
  const n = form.elements[f.name];
  if (f.type === 'checkbox') return n.checked;
  if (f.type === 'markdown') return n.value;
  if (f.type === 'number' || f.type === 'numselect') return Number(n.value);
  if (f.type === 'csv') return csv(n.value);
  if (f.type === 'datetime') return n.value ? new Date(n.value).toISOString() : null;
  if (f.type === 'multi') return [...n.selectedOptions].map((o) => o.value);
  if (f.type === 'nullable') return n.value.trim() || null;
  if (f.type === 'projectSelect') return n.value || null;
  return n.value;
}

export async function crudView({ shell, tab, title, intro, listUrl, itemUrl, fields, blank, columns, loadOptions, extraActions, afterSave, canCreate = true, draftType, filters }) {
  const listEl = h('div', { class: 'list', role: 'list', 'aria-label': title }); const detail = h('div', { class: 'panel' }, h('p', { class: 'muted' }, `Select an item or create a new one.`));
  let selected = null; let items = [];
  const opts = loadOptions ? await loadOptions() : {};
  const fieldsNow = () => fields.map((f) => (opts[f.name] ? { ...f, options: opts[f.name] } : f));

  const filterValues = {}; let latest = 0; let wait = null;
  const change = (name, value, delay) => { filterValues[name] = value; clearTimeout(wait); wait = setTimeout(loadList, delay); };
  const filterBar = filters && h('div', { class: 'toolbar', role: 'search' }, filters.map((f) => (f.options
    ? h('select', { 'aria-label': `Filter: ${f.label}`, onchange: (e) => change(f.name, e.target.value, 0) }, f.options.map(([v, l]) => h('option', { value: v }, l)))
    : h('input', { type: f.type ?? 'text', 'aria-label': f.label, placeholder: f.label, maxlength: 100, oninput: (e) => change(f.name, e.target.value.trim(), 250) }))));
  async function loadList() {
    const query = new URLSearchParams(Object.entries(filterValues).filter(([, v]) => v));
    const url = `${listUrl}${query.size ? `?${query}` : ''}`;
    const request = ++latest; const r = await api('GET', url);
    if (request !== latest) return; // a slower, older search must not replace a newer one
    if (filters && !r.ok) { listEl.replaceChildren(h('p', { class: 'msg err', role: 'alert' }, errText(r))); return; }
    items = r.data ?? [];
    listEl.replaceChildren(...(items.length ? items.map((it) => h('button', { class: 'item', role: 'listitem', 'aria-current': String(it.id === selected), onclick: () => { if (!confirmLeave()) return; selected = it.id; loadList(); open(it); } }, columns(it))) : [h('p', { class: 'muted' }, query.size ? 'Nothing matches.' : 'Nothing here yet.')]));
  }
  let draft = null;
  function open(item) {
    draft?.stop(); draft = null;
    const isNew = !item?.id; const base = item ?? blank; const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
    const ff = fieldsNow();
    const form = h('form', { onsubmit: async (e) => {
      e.preventDefault(); msg.className = 'msg'; msg.textContent = 'Saving…';
      await draft?.pause();
      const body = {}; for (const f of ff) { if (f.createOnly && !isNew) continue; if (f.lockedWhen?.(base) && !isNew) continue; body[f.name] = readControl(f, form); }
      const r = isNew ? await api('POST', listUrl, body) : await api('PATCH', itemUrl(item.id), { ...body, expectedRevision: item.revision });
      if (!r.ok) { msg.className = 'msg err'; msg.textContent = r.error?.code === 'REVISION_CONFLICT' ? 'Changed elsewhere. Reload this item; your edits are still in the form.' : errText(r); draft?.resume(); return; }
      await draft?.saved(); markClean(form); selected = r.data.id; await loadList(); open(r.data); const m = detail.querySelector('.msg'); if (m) { m.className = 'msg ok'; m.textContent = 'Saved.'; }
      afterSave?.(r.data);
    } }, ff.map((f) => (f.type === 'checkbox' ? h('label', { class: 'check' }, control(f, base[f.name]), ' ', f.label) : f.type === 'markdown' ? h('div', { class: 'field' }, h('span', {}, f.label), control(f, base[f.name])) : h('label', {}, f.label, control(f, base[f.name])))), msg,
      h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, isNew ? 'Create' : 'Save changes'),
        !isNew && h('button', { type: 'button', class: 'danger', onclick: async () => { if (!await confirmDanger('Delete this item?', 'Delete')) return; const r = await api('DELETE', itemUrl(item.id)); if (r.ok) { await draft?.discard(); markClean(form); selected = null; detail.replaceChildren(h('p', { class: 'muted' }, 'Deleted.')); loadList(); } else { msg.className = 'msg err'; msg.textContent = errText(r); } } }, 'Delete'),
        !isNew && extraActions?.(item, msg)));
    if (!isNew) for (const f of ff) if (f.lockedWhen?.(base)) form.elements[f.name].disabled = true;
    trackDirty(form);
    detail.replaceChildren(h('h2', { class: 'tight' }, isNew ? `New ${title.toLowerCase().replace(/s$/, '')}` : 'Edit'), form);
    if (draftType) draft = autosave(form, { type: draftType, key: isNew ? 'new' : item.id, revision: item?.revision ?? null });
  }
  shell(tab, [h('h1', {}, title), intro && h('p', { class: 'muted' }, intro), canCreate && h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => { if (!confirmLeave()) return; selected = null; loadList(); open(null); } }, 'New')), filterBar, h('div', { class: 'split' }, listEl, detail)]);
  await loadList();
}

export const pill = (t, on) => h('span', { class: `pill ${on ? 'pub' : ''}` }, t);
export { fmt, csv };
