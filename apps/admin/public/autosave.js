// Saves a form's state to a server-side draft. Drafts never change the live record; the form's Save button does.
import { h, api, fmt } from './lib.js';

const fields = (form) => [...form.elements].filter((el) => el.name && !el.disabled && !['file', 'password', 'submit', 'button'].includes(el.type));
const read = (el) => (el.type === 'checkbox' ? el.checked : el.multiple ? [...el.selectedOptions].map((o) => o.value) : el.value);
const write = (el, v) => {
  if (el.type === 'checkbox') el.checked = !!v;
  else if (el.multiple) for (const o of el.options) o.selected = (v ?? []).includes(o.value);
  else el.value = v ?? '';
};

export function autosave(form, { type, key, revision, extra = () => ({}), applyExtra = () => {}, delay = 1500 }) {
  const url = `/api/admin/drafts/${type}/${key}`;
  const status = h('span', { class: 'muted autosave', role: 'status', 'aria-live': 'polite' });
  form.querySelector('.actions')?.append(status);
  const collect = () => ({ ...Object.fromEntries(fields(form).map((el) => [el.name, read(el)])), ...extra() });
  const show = (text) => { status.textContent = text ? `Autosave: ${text}` : ''; };
  let version = 0; let timer = null; let inflight = null; let pending = false; let paused = false; let dead = false;
  let held = true; // nothing is written until we know whether an older draft is waiting

  const schedule = (ms = delay) => { clearTimeout(timer); if (!held && !paused && !dead) timer = setTimeout(flush, ms); };
  const touch = () => { if (dead) return; pending = true; show(held ? 'Unsaved (restore or discard the older draft first)' : 'Unsaved'); schedule(); };
  async function flush() {
    if (inflight || !pending || held || paused || dead) return;
    pending = false; show('Saving…');
    inflight = (async () => {
      let r = null;
      try { r = await api('PUT', url, { data: collect(), baseRevision: revision, expectedVersion: version }); } catch { /* offline or signed out */ }
      if (r?.ok) { version = r.data.version; show(pending ? 'Unsaved' : 'Saved'); return true; }
      pending = true;
      if (r?.error?.code === 'DRAFT_CONFLICT') { dead = true; show('Unsaved. This draft is being edited in another tab; reload to continue.'); } else show('Unsaved. Retrying…');
      return false;
    })();
    const ok = await inflight; inflight = null;
    if (pending) schedule(ok ? delay : 5000);
  }
  form.addEventListener('input', touch); form.addEventListener('change', touch);

  async function discard() {
    clearTimeout(timer); pending = false; await inflight;
    try { await api('DELETE', url); } catch { /* a leftover draft is offered again next time */ }
    version = 0; show('');
  }
  const release = () => { held = false; if (pending) { show('Unsaved'); schedule(); } };

  (async () => {
    let found = null;
    try { const r = await api('GET', url); if (!r.ok) throw new Error('unavailable'); found = r.data; } catch { dead = true; show('unavailable. Reload to turn it back on.'); return; }
    if (!found) return release();
    version = found.version;
    const stale = found.baseRevision !== revision;
    const banner = h('div', { class: 'panel draft-banner', role: 'region', 'aria-label': 'Autosaved draft' },
      h('p', {}, `An autosaved draft from ${fmt(found.updatedAt)} has not been applied.`),
      stale && h('p', { class: 'msg err' }, 'The saved content has changed since this draft was started. Restoring it and saving will replace the newer text; check History first.'),
      h('div', { class: 'actions' },
        h('button', { type: 'button', onclick: () => {
          for (const el of fields(form)) if (el.name in found.data) write(el, found.data[el.name]);
          applyExtra(found.data); banner.remove(); held = false;
          form.dispatchEvent(new Event('change')); // marks unsaved and records the current base revision
        } }, 'Restore draft'),
        h('button', { type: 'button', onclick: async () => { await discard(); banner.remove(); held = false; if (form.dataset.dirty === '1') touch(); } }, 'Discard draft')));
    form.prepend(banner);
  })();

  return {
    touch, discard,
    // After a real save: an older draft the owner has not yet restored or discarded is kept.
    async saved() { if (!held) await discard(); },
    // Call around the real save so an autosave cannot land after the draft has been discarded.
    async pause() { paused = true; clearTimeout(timer); await inflight; },
    resume(nextRevision) { if (nextRevision !== undefined) revision = nextRevision; paused = false; if (pending) schedule(); },
    stop() { dead = true; clearTimeout(timer); },
  };
}
