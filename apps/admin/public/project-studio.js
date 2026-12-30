import { h, api, errText } from './lib.js';

const LABEL = { name: 'Project name', summary: 'Summary', description: 'Description', externalUrl: 'Source URL', technologies: 'Technologies', tags: 'Tags' };
const STEPS = ['Basics', 'Settings', 'Media', 'Content', 'Review'];
const text = (v) => (Array.isArray(v) ? v.join(', ') : String(v ?? ''));
const note = () => h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
const say = (el, t, c = '') => { el.className = `msg ${c}`; el.textContent = t; };
export const stepMemory = { at: 0 };

export function stepper(panes, onChange) {
  const tabs = STEPS.map((s, i) => h('button', { type: 'button', onclick: () => show(i) }, h('b', {}, String(i + 1)), h('span', {}, s)));
  const back = h('button', { type: 'button', onclick: () => show(stepMemory.at - 1) }, 'Back');
  const next = h('button', { type: 'button', class: 'primary', onclick: () => show(stepMemory.at + 1) }, 'Continue');
  function show(i) {
    stepMemory.at = Math.max(0, Math.min(i, panes.length - 1));
    panes.forEach((p, n) => { p.hidden = n !== stepMemory.at; });
    tabs.forEach((t, n) => t.setAttribute('aria-current', n === stepMemory.at ? 'step' : 'false'));
    back.hidden = stepMemory.at === 0; next.hidden = stepMemory.at === panes.length - 1;
    onChange?.(stepMemory.at);
  }
  return { head: h('nav', { class: 'ps-steps', 'aria-label': 'Project steps' }, tabs), foot: h('div', { class: 'ps-foot' }, back, next), show };
}

// Accept or reject each proposed value. Nothing is accepted until the person picks it.
function compare(rows, applyLabel, onApply, onDiscard) {
  const chosen = new Set();
  const items = rows.map((r) => {
    const pick = (yes) => { if (yes) chosen.add(r.field); else chosen.delete(r.field); a.setAttribute('aria-pressed', String(yes)); b.setAttribute('aria-pressed', String(!yes)); };
    const a = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => pick(true) }, 'Accept');
    const b = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => pick(false) }, 'Reject');
    return h('div', { class: 'ps-diff' }, h('strong', {}, LABEL[r.field]), r.manual && h('span', { class: 'warn' }, 'Edited by hand. Accept replaces it.'),
      h('small', {}, 'Current'), h('p', {}, text(r.old) || '—'), h('small', {}, 'Proposed'), h('p', {}, text(r.next) || '—'), h('div', { class: 'actions' }, a, b));
  });
  const box = h('div', { class: 'ps-review' }, items, h('div', { class: 'actions' },
    h('button', { type: 'button', class: 'primary', onclick: () => onApply([...chosen], box) }, applyLabel),
    h('button', { type: 'button', onclick: () => { onDiscard?.(); box.remove(); } }, 'Discard')));
  return box;
}

async function inspect(kind, value) {
  if (kind === 'ARCHIVE') return api('POST', `/api/admin/imports/archive?filename=${encodeURIComponent(value.name)}`, value, true);
  return api('POST', `/api/admin/imports/${kind === 'GIT' ? 'git' : 'url'}`, { url: value });
}
const reject = (job) => api('POST', `/api/admin/imports/${job.id}/reject`, {});

export function sourcePanel({ getForm, id, open, isDirty }) {
  const kind = h('select', { 'aria-label': 'Import source type' }, [['URL', 'Website URL'], ['GIT', 'Git repository'], ['ARCHIVE', 'File archive (ZIP)']].map(([v, l]) => h('option', { value: v }, l)));
  const url = h('input', { type: 'url', 'aria-label': 'Import address', placeholder: 'https://', maxlength: 2000 });
  const file = h('input', { type: 'file', accept: '.zip,application/zip', 'aria-label': 'Project archive (.zip)', hidden: true });
  const msg = note(); const out = h('div', {});
  const source = () => {
    if (kind.value === 'ARCHIVE') return file.files[0] ? ['ARCHIVE', file.files[0]] : null;
    const v = url.value.trim() || getForm().elements.externalUrl.value.trim();
    return v ? [/^https:\/\/(www\.)?github\.com\//i.test(v) ? 'GIT' : kind.value, v] : null;
  };
  const run = async () => {
    const s = source(); if (!s) return say(msg, 'Add a URL or choose a ZIP first.', 'err');
    say(msg, 'Inspecting source…'); const r = await inspect(...s);
    if (!r.ok) return say(msg, errText(r), 'err');
    const job = r.data;
    if (job.noChanges) return say(msg, 'Nothing has changed since the last import.');
    // Applying writes to the matched project (or creates a draft), so it must be the one on screen.
    const elsewhere = id && job.matchedProject?.id !== id;
    say(msg, elsewhere ? 'This source is not linked to this project. Accepted values are only copied into the form.' : job.isNew ? 'Applying creates a draft from the accepted values.' : `Sync mode: updates “${job.matchedProject?.name}”.`);
    const rows = job.diff.map((d) => ({ field: d.field, old: elsewhere ? getForm().elements[d.field]?.value : d.oldValue, next: d.proposedValue, manual: d.manuallyEdited }));
    out.replaceChildren(compare(rows, elsewhere ? 'Copy into form' : job.isNew ? 'Create draft' : 'Apply accepted', async (fields, box) => {
      if (!fields.length) return say(msg, 'Accept at least one field.', 'err');
      if (elsewhere) { for (const f of fields) fill(getForm().elements[f], job.diff.find((d) => d.field === f).proposedValue); await reject(job); box.remove(); return say(msg, 'Copied. Save to keep it.', 'ok'); }
      if (isDirty()) return say(msg, 'Save your current changes first, so importing does not lose them.', 'err');
      const overrideManual = job.diff.filter((d) => d.manuallyEdited && fields.includes(d.field)).map((d) => d.field);
      const x = await api('POST', `/api/admin/imports/${job.id}/apply`, { fields, overrideManual });
      if (!x.ok) return say(msg, errText(x), 'err');
      open(x.data.project.id);
    }, () => reject(job)));
  };
  const panel = h('div', { class: 'ps-import', hidden: true, oninput: (e) => e.stopPropagation(), onchange: (e) => { e.stopPropagation(); if (e.target === kind) { file.hidden = kind.value !== 'ARCHIVE'; url.hidden = !file.hidden; } } }, h('div', { class: 'ps-row' }, kind, url, file, h('button', { type: 'button', onclick: run }, 'Inspect source')), msg, out);
  const mode = (imp, btn) => { panel.hidden = !imp; for (const b of btn.parentNode.children) b.setAttribute('aria-pressed', String(b === btn)); };
  const el = h('div', {}, h('div', { class: 'ps-mode' }, h('button', { type: 'button', 'aria-pressed': 'true', onclick: (e) => mode(false, e.currentTarget) }, 'Create manually'), h('button', { type: 'button', 'aria-pressed': 'false', onclick: (e) => mode(true, e.currentTarget) }, 'Import from a source')), panel);
  return { el, source };
}

function fill(input, value) { if (!input) return; input.value = text(value); input.dispatchEvent(new Event('input', { bubbles: true })); }

export function assist(label, input, { id, source }) {
  const msg = note(); const out = h('div', {});
  const btn = h('button', { type: 'button', class: 'ps-ai', 'aria-label': `Suggest ${input.name}`, title: `Suggest ${input.name}`, onclick: async () => {
    btn.setAttribute('aria-busy', 'true'); btn.disabled = true; say(msg, 'Analysing…'); out.replaceChildren();
    try {
      const s = source(); let next; let job;
      if (s) { const r = await inspect(...s); if (!r.ok) return say(msg, errText(r), 'err'); job = r.data; next = job.diff.find((d) => d.field === input.name)?.proposedValue; await reject(job); }
      else if (id && input.name === 'description') { const r = await api('POST', `/api/admin/projects/${id}/ai/suggest`, { action: 'generate' }); if (!r.ok) return say(msg, r.error?.message ?? 'The AI service is unavailable.', 'err'); next = r.data.suggestion; }
      else return say(msg, 'Add a source URL or ZIP first. There is nothing to analyse yet.', 'err');
      if (!text(next)) return say(msg, `The source has no new ${input.name} to suggest.`);
      say(msg, s ? 'Extracted from the source. Check it before accepting.' : 'AI suggestion. Check every fact.');
      out.replaceChildren(compare([{ field: input.name, old: input.value, next }], 'Apply', (fields, box) => { if (fields.length) { fill(input, next); say(msg, 'Applied. Save to keep it.', 'ok'); } else say(msg, 'Kept your value.'); box.remove(); }));
    } finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
  } }, '✦');
  return h('div', { class: 'ps-field' }, h('label', {}, label, input), btn, msg, out);
}

export function coverTile(p, touch) {
  const msg = note();
  const input = h('input', { type: 'file', id: 'cover', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const tile = h('button', { type: 'button', class: 'ps-tile', onclick: () => (p.coverMediaId ? view() : input.click()) });
  const draw = () => {
    tile.setAttribute('aria-label', p.coverMediaId ? 'Preview cover image' : 'Upload cover image');
    tile.replaceChildren(p.coverMediaId ? h('img', { src: `/api/admin/media/${p.coverMediaId}/raw`, alt: 'Cover' }) : h('span', {}, '+ Cover'));
  };
  const set = (mediaId) => { p.coverMediaId = mediaId; draw(); touch(); };
  function view() {
    const d = h('dialog', { class: 'ps-view', onclose: () => d.remove() }, h('img', { src: `/api/admin/media/${p.coverMediaId}/raw`, alt: 'Cover preview' }), h('div', { class: 'actions' },
      h('button', { type: 'button', onclick: () => { d.close(); input.click(); } }, 'Replace'), h('button', { type: 'button', onclick: () => { set(null); d.close(); } }, 'Remove'), h('button', { type: 'button', class: 'primary', onclick: () => d.close() }, 'Close')));
    document.body.append(d); d.showModal();
  }
  input.onchange = async () => {
    const f = input.files[0]; if (!f) return;
    say(msg, 'Uploading…');
    const r = await api('POST', `/api/admin/media?alt=${encodeURIComponent(p.name || 'Cover')}`, f, true);
    input.value = '';
    if (!r.ok) return say(msg, errText(r), 'err');
    set(r.data.id); say(msg, 'Cover ready. Save to attach it.', 'ok');
  };
  draw();
  return { el: h('div', {}, tile, input, msg), draw };
}
