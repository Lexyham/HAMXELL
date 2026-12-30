import { filesPanel, stopRecording, stopAudioPlayback } from './vault-files.js';
import { noteEditor, setEditorValue, getEditorValue } from './vault-editor.js';
import { confirmDanger } from './widgets.js';
import { h, api, errText, fmt, field, askPin } from './lib.js';

const ENVS = ['DEV', 'TEST', 'PROD'];
const IDLE_MS = 3 * 60 * 1000;
const REMASK_MS = 30 * 1000;

const revealed = new Map(); const remaskTimers = new Map();
let idleTimer = null; let unwatch = null; let active = false; let ephemeralEnvironmentReveal = null;

function wipe() { stopRecording(true); stopAudioPlayback(); revealed.clear(); ephemeralEnvironmentReveal?.close?.(); ephemeralEnvironmentReveal?.remove?.(); ephemeralEnvironmentReveal = null; remaskTimers.forEach(clearTimeout); remaskTimers.clear(); }
export function forgetVault() { wipe(); clearTimeout(idleTimer); unwatch?.(); unwatch = null; active = false; }
export function leaveVault() { const was = active; forgetVault(); if (was) api('POST', '/api/admin/vault/lock').catch(() => {}); }

function watch(onLock) {
  forgetVault(); active = true;
  const lockNow = async () => { forgetVault(); await api('POST', '/api/admin/vault/lock').catch(() => {}); onLock(); };
  const bump = () => { clearTimeout(idleTimer); idleTimer = setTimeout(lockNow, IDLE_MS); };
  const vis = () => { if (document.hidden) lockNow(); };
  const evs = ['pointerdown', 'keydown', 'input'];
  evs.forEach((e) => document.addEventListener(e, bump)); document.addEventListener('visibilitychange', vis); bump();
  unwatch = () => { evs.forEach((e) => document.removeEventListener(e, bump)); document.removeEventListener('visibilitychange', vis); };
  return lockNow;
}

function download(blob, name) { const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }

const ICONS = { back: 'M19 12H5m7 7-7-7 7-7', side: 'M4 4h16v16H4zM10 4v16', grid: 'M4 4h16v7H4zM4 15h16v5H4z', more: 'M12 5h.01M12 12h.01M12 19h.01', undo: 'M9 7 4 12l5 5M4 12h10a6 6 0 0 1 6 6', redo: 'm15 7 5 5-5 5M20 12H10a6 6 0 0 0-6 6', pen: 'M4 20h16M6 16l10-11 3 3L9 19l-4 1z', clip: 'M8 12l7-7a3 3 0 0 1 4 4l-9 9a5 5 0 0 1-7-7l8-8', check: 'M20 12a8 8 0 1 1-4-7M8 11l4 4 8-9', table: 'M4 5h16v14H4zM4 10h16M4 14h16M10 5v14', mic: 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3', key: 'M14 10a5 5 0 1 1-2-4M12 12l9 0M18 12v4' };
function icon(name) { const el = h('span', { class: 'np-ic', 'aria-hidden': 'true' }); el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[name]}"/></svg>`; return el; }
const round = (name, label, onclick, cls = '') => h('button', { type: 'button', class: `np-round ${cls}`, 'aria-label': label, title: label, onclick }, icon(name));
// Text only, without parsing the stored markup: parsing hostile markup trips the page's security policy.
const plain = (body) => String(body ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

export async function vaultView(shell, rerender) {
  const st = (await api('GET', '/api/admin/vault/status')).data;
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  let say = (t, c = '') => { msg.className = 'msg ' + c; msg.textContent = t; };

  if (!st.pinSet) {
    const pw = h('input', { type: 'password', autocomplete: 'current-password', required: true }); const pin = h('input', { type: 'password', inputmode: 'numeric', pattern: '\\d{6,12}', maxlength: 12, autocomplete: 'off', required: true });
    return shell('vault', [h('h1', {}, 'Developer Vault'), h('form', { class: 'panel', onsubmit: async (e) => { e.preventDefault(); const r = await api('POST', '/api/admin/vault/pin/setup', { password: pw.value, pin: pin.value });
      pw.value = ''; if (!r.ok) { pin.value = ''; return say(errText(r), 'err'); } const u = await api('POST', '/api/admin/vault/unlock', { pin: pin.value }); pin.value = ''; if (u.ok) rerender(); } },
      h('p', { class: 'muted' }, 'Choose a Vault PIN (6–12 digits). It authorizes access; it is not your encryption key.'), field('Account password', pw), field('New Vault PIN', pin), msg, h('button', { class: 'primary', type: 'submit' }, 'Create PIN'))]);
  }

  if (!st.unlocked) {
    const pin = h('input', { type: 'password', inputmode: 'numeric', maxlength: 12, autocomplete: 'off', required: true, 'aria-label': 'Vault PIN' });
    const unlock = h('form', { class: 'panel', onsubmit: async (e) => { e.preventDefault(); const r = await api('POST', '/api/admin/vault/unlock', { pin: pin.value }); pin.value = '';
      if (r.ok) return rerender(); say(r.error?.code === 'PIN_LOCKED' ? 'Too many wrong PINs. Try again in 15 minutes.' : 'Incorrect PIN.', 'err'); } },
      h('p', { class: 'muted' }, st.lockedUntil ? `Locked after repeated wrong PINs until ${fmt(st.lockedUntil)}.` : 'The Vault is locked.'), field('Vault PIN', pin), msg, h('button', { class: 'primary', type: 'submit' }, 'Unlock'));
    const rp = h('input', { type: 'password', autocomplete: 'current-password', required: true }); const rc = h('input', { autocomplete: 'off', placeholder: '6-digit code or recovery code' }); const rn = h('input', { type: 'password', inputmode: 'numeric', maxlength: 12, required: true });
    const reset = h('details', { class: 'panel' }, h('summary', {}, 'Forgot PIN'), h('form', { class: 'panel', onsubmit: async (e) => { e.preventDefault();
      const r = await api('POST', '/api/admin/vault/pin/reset', { password: rp.value, ...(rc.value ? { totp: rc.value } : {}), newPin: rn.value }); rp.value = rc.value = rn.value = '';
      say(r.ok ? 'PIN reset. All vault sessions were closed. Unlock with the new PIN.' : errText(r), r.ok ? 'ok' : 'err'); } },
      h('p', { class: 'muted' }, 'Requires your password and, if enabled, a two-factor or recovery code. Your stored secrets are not affected.'), field('Account password', rp), field('Two-factor / recovery code', rc), field('New Vault PIN', rn), h('button', { type: 'submit' }, 'Reset PIN')));
    return shell('vault', [h('h1', {}, 'Developer Vault'), unlock, reset]);
  }

  const lockNow = watch(() => rerender());
  const ui = { q: '', folder: 'all', selected: null, tab: 'DEV', open: new Set(), dirty: () => false };
  const listEl = h('div', { class: 'list' }); const editor = h('div', { class: 'panel' }, h('p', { class: 'muted' }, 'Select or create a note.'));
  editor.className = 'np-editor';
  listEl.className = 'list np-cards';
  const folders = h('nav', { class: 'np-folders', 'aria-label': 'Folders' });
  let app;
  const drawer = (on) => app.classList.toggle('drawer', on);
  const closeNote = () => { ui.selected = null; ui.dirty = () => false; app.classList.remove('open'); editor.replaceChildren(h('p', { class: 'muted' }, 'Select or create a note.')); loadList(); };
  const leaveNote = async () => !ui.dirty() || confirmDanger('Discard unsaved changes to this note?', 'Discard');
  const openNote = async (id) => { if (id !== ui.selected && !await leaveNote()) return; ui.selected = id; app.classList.add('open'); await loadList(); await loadNote(id); };
  let projects = (await api('GET', '/api/admin/projects')).data ?? [];
  const scope = h('select', { 'aria-label': 'Environment project scope' }, [h('option', { value: '' }, 'Global configuration'), ...projects.map((p) => h('option', { value: p.id }, p.name))]);
  const envScope = h('select', { 'aria-label': 'Configuration environment' }, ENVS.map((e) => h('option', { value: e }, e)));
  const envValues = h('textarea', { rows: 5, placeholder: '{\n  "API_ENDPOINT": "https://…",\n  "PUBLIC_LABEL": "example"\n}', 'aria-label': 'Environment configuration JSON' });
  const envStatus = h('p', { class: 'muted', role: 'status', 'aria-live': 'polite' }, 'Environment values are encrypted at rest and are never loaded into the application process.');
  const envPanel = h('details', { class: 'panel' }, h('summary', {}, 'Isolated environment configuration'),
    h('p', { class: 'muted' }, 'Store DEV, TEST and PROD configuration independently. This is a secure vault only: saving values does not create or modify .env files, browser storage, or the running server environment.'),
    h('div', { class: 'toolbar' }, scope, envScope), envValues,
    h('div', { class: 'toolbar' },
      h('button', { type: 'button', onclick: async () => { let values; try { values = JSON.parse(envValues.value); } catch { envStatus.textContent = 'Enter valid JSON.'; return; } if (!values || Array.isArray(values) || typeof values !== 'object' || Object.values(values).some((v) => typeof v !== 'string')) { envStatus.textContent = 'Configuration must be a JSON object containing string values only.'; return; } const r = await api('PUT', `/api/admin/vault/environments/${envScope.value}`, { projectId: scope.value || null, values }); envValues.value = ''; envStatus.textContent = r.ok ? `${envScope.value} configuration encrypted and saved.` : errText(r); } }, 'Save encrypted config'),
      h('button', { type: 'button', onclick: async () => { const a = await askPin(`Reveal ${envScope.value} configuration`); if (!a) return; const r = await api('POST', '/api/admin/vault/environments/reveal', { projectId: scope.value || null, environment: envScope.value, pin: a.pin }); if (!r.ok) { envStatus.textContent = errText(r); return; } const dlg = h('dialog', { class: 'modal' }, h('h2', {}, `${envScope.value} configuration`), h('p', { class: 'muted' }, 'Sensitive values are shown only after Vault PIN verification. Close or lock the Vault to clear this view.'), h('pre', { class: 'code' }, JSON.stringify(r.data.values, null, 2)), h('button', { type: 'button', onclick: () => { dlg.close(); dlg.remove(); ephemeralEnvironmentReveal = null; } }, 'Close')); ephemeralEnvironmentReveal = dlg; document.body.append(dlg); dlg.showModal(); envStatus.textContent = 'Configuration revealed. It was not saved to browser storage.'; } }, 'Reveal with PIN'),
      h('button', { type: 'button', class: 'danger', onclick: async () => { if (!await confirmDanger(`Delete ${envScope.value} configuration for this scope?`, 'Delete')) return; const qs = scope.value ? `?projectId=${encodeURIComponent(scope.value)}` : ''; const r = await api('DELETE', `/api/admin/vault/environments/${envScope.value}${qs}`); envStatus.textContent = r.ok ? 'Configuration deleted.' : errText(r); } }, 'Delete config')),
    envStatus);

  async function loadList() {
    const qs = new URLSearchParams(); if (ui.q) qs.set('q', ui.q);
    const r = await api('GET', `/api/admin/vault/notes?${qs}`); if (r.status === 423) return rerender();
    const inFolder = (n, f) => f === 'all' || (ENVS.includes(f) ? n.secrets.some((s) => s.environment === f) : n.projectId === f);
    const folder = (key, label) => h('button', { type: 'button', class: 'np-folder', 'aria-current': String(ui.folder === key), onclick: () => { ui.folder = key; drawer(false); loadList(); } }, h('span', {}, label), h('span', { class: 'muted' }, `${r.data.filter((n) => inFolder(n, key)).length} ›`));
    folders.replaceChildren(folder('all', 'All notes'), ...ENVS.map((e) => folder(e, `${e} secrets`)), ...projects.map((p) => folder(p.id, p.name)));
    const shown = r.data.filter((n) => inFolder(n, ui.folder));
    listEl.replaceChildren(...(shown.length ? shown.map((n) => h('button', { type: 'button', class: 'item np-card', 'aria-current': String(n.id === ui.selected), onclick: () => openNote(n.id) },
      h('strong', {}, n.title), h('span', { class: 'np-snip' }, plain(n.body).slice(0, 120) || 'No text yet'),
      h('span', { class: 'muted' }, projects.find((p) => p.id === n.projectId)?.name ?? 'Uncategorized'),
      h('span', { class: 'np-chips' }, h('span', {}, new Date(n.updatedAt).toLocaleDateString()), n.secrets.length ? h('span', {}, `${n.secrets.length} secret${n.secrets.length === 1 ? '' : 's'}`) : null))) : [h('p', { class: 'muted' }, 'No notes here. Tap the pen to write one.')]));
  }

  function secretRow(s, note) {
    const val = revealed.get(s.id);
    const mask = h('button', { type: 'button', class: 'mask' + (val !== undefined ? ' shown' : ''), 'aria-label': val !== undefined ? `${s.label} value. Click to copy.` : `${s.label}: masked. Double-click or press Enter to reveal.`,
      onclick: async () => { if (revealed.has(s.id)) { try { await navigator.clipboard.writeText(revealed.get(s.id)); mask.dataset.copied = '1'; say('Copied to clipboard.', 'ok'); } catch { say('Clipboard unavailable. Select the value manually.', 'err'); } } },
      ondblclick: () => reveal(s), onkeydown: (e) => { if (e.key === 'Enter' && !revealed.has(s.id)) reveal(s); } }, val !== undefined ? val : s.masked);
    return h('div', { class: 'secret' }, h('div', {}, h('strong', {}, s.label), h('div', { class: 'muted' }, s.expiresAt ? (s.expired ? '⚠ expired ' : 'expires ') + new Date(s.expiresAt).toLocaleDateString() : 'no expiry')), mask,
      h('div', { class: 'toolbar' },
        h('button', { type: 'button', onclick: () => replaceValue(s, note) }, 'Replace'), h('button', { type: 'button', onclick: () => history(s, note) }, 'History'),
        h('button', { type: 'button', class: 'danger', onclick: async () => { if (!await confirmDanger(`Delete secret “${s.label}”?`, 'Delete')) return; await api('DELETE', `/api/admin/vault/secrets/${s.id}`); revealed.delete(s.id); loadNote(note.id); } }, 'Delete')));
  }

  async function reveal(s) {
    const a = await askPin(`Reveal “${s.label}” (${s.environment})`); if (!a) return;
    const r = await api('POST', `/api/admin/vault/secrets/${s.id}/reveal`, { pin: a.pin });
    if (r.status === 423) return rerender();
    if (!r.ok) return say(r.error?.code === 'PIN_LOCKED' ? 'Too many wrong PINs. Try again later.' : 'Incorrect PIN.', 'err');
    revealed.set(s.id, r.data.value);
    clearTimeout(remaskTimers.get(s.id)); remaskTimers.set(s.id, setTimeout(() => { revealed.delete(s.id); if (ui.selected) loadNote(ui.selected); }, REMASK_MS));
    loadNote(ui.selected);
  }
  async function replaceValue(s, note) {
    const v = h('input', { type: 'password', autocomplete: 'off', required: true, 'aria-label': 'New value' });
    const dlg = h('dialog', { class: 'modal' }, h('form', { method: 'dialog', onsubmit: async (e) => { e.preventDefault(); const r = await api('PATCH', `/api/admin/vault/secrets/${s.id}`, { value: v.value }); v.value = ''; dlg.close(); dlg.remove(); revealed.delete(s.id); if (!r.ok) say(errText(r), 'err'); else say('Value replaced. The previous value is kept encrypted in history.', 'ok'); loadNote(note.id); } },
      h('h2', {}, `Replace “${s.label}”`), field('New value', v), h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, 'Replace'), h('button', { type: 'button', onclick: () => { v.value = ''; dlg.close(); dlg.remove(); } }, 'Cancel'))));
    document.body.append(dlg); dlg.showModal(); v.focus();
  }
  async function history(s, note) {
    const r = await api('GET', `/api/admin/vault/secrets/${s.id}/history`);
    const dlg = h('dialog', { class: 'modal' }, h('h2', {}, `History: ${s.label}`), r.data.length ? r.data.map((v) => h('div', { class: 'toolbar' }, h('span', {}, `Replaced ${fmt(v.replacedAt)} `, h('span', { class: 'muted' }, v.masked)),
      h('button', { onclick: async () => { const a = await askPin('Restore this previous value'); if (!a) return; const x = await api('POST', `/api/admin/vault/secrets/${s.id}/restore`, { versionId: v.id, pin: a.pin });
        dlg.close(); dlg.remove(); revealed.delete(s.id); say(x.ok ? 'Previous value restored.' : errText(x), x.ok ? 'ok' : 'err'); loadNote(note.id); } }, 'Restore'))) : h('p', { class: 'muted' }, 'No earlier values.'),
      h('div', { class: 'actions' }, h('button', { onclick: () => { dlg.close(); dlg.remove(); } }, 'Close')));
    document.body.append(dlg); dlg.showModal();
  }

  async function loadNote(id) {
    const r = await api('GET', `/api/admin/vault/notes/${id}`); if (r.status === 423) return rerender(); const n = r.data;
    const vs = (await api('GET', `/api/admin/vault/notes/${id}/versions`)).data;
    const title = h('input', { class: 'np-title', placeholder: 'Title', value: n.title, maxlength: 200, required: true, 'aria-label': 'Title' }); const body = h('div', { class: 'vault-rich-body', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Rich text note editor', spellcheck: 'true' }); setEditorValue(body, n.body); const originalEditorBody = getEditorValue(body);
    const tags = h('input', { value: n.tags.join(', '), 'aria-label': 'Tags' });
    const proj = h('select', { 'aria-label': 'Linked project' }, h('option', { value: '' }, 'No project'), projects.map((p) => h('option', { value: p.id, selected: p.id === n.projectId }, p.name)));
    const secrets = n.secrets.filter((s) => s.environment === ui.tab);
    const nl = h('input', { placeholder: 'Label', 'aria-label': 'New secret label', required: true }); const nv = h('input', { type: 'password', placeholder: 'Value', 'aria-label': 'New secret value', autocomplete: 'off', required: true }); const ne = h('input', { type: 'date', 'aria-label': 'Expiry date' });
    const section = (key, label, ...kids) => h('details', { class: 'np-sec', 'data-sec': key, open: ui.open.has(key), ontoggle: (e) => { if (e.target.open) ui.open.add(key); else ui.open.delete(key); } }, h('summary', {}, label), h('div', { class: 'np-secbody' }, ...kids));
    const expand = (key) => { const d = editor.querySelector(`[data-sec="${key}"]`); d.open = !d.open; if (d.open) d.scrollIntoView({ block: 'nearest' }); };
    const [toolbar, text, count, preview] = noteEditor(body);
    const exec = (cmd, value = null) => { body.focus(); document.execCommand(cmd, false, value); body.dispatchEvent(new Event('input', { bubbles: true })); };
    const tool = (name, label, onclick) => { const b = round(name, label, onclick); b.addEventListener('mousedown', (e) => e.preventDefault()); return b; };
    const formatBtn = h('button', { type: 'button', class: 'np-round', 'aria-label': 'Formatting', 'aria-expanded': String(ui.open.has('format')), onclick: () => { const on = editor.classList.toggle('formatting'); formatBtn.setAttribute('aria-expanded', String(on)); if (on) ui.open.add('format'); else ui.open.delete('format'); } }, 'Aa');
    editor.classList.toggle('formatting', ui.open.has('format'));
    ui.dirty = () => body.isConnected && (getEditorValue(body) !== originalEditorBody || title.value !== n.title || tags.value !== n.tags.join(', ') || proj.value !== (n.projectId ?? ''));
    editor.replaceChildren(
      h('form', { class: 'np-note', onsubmit: async (e) => { e.preventDefault(); const x = await api('PATCH', `/api/admin/vault/notes/${id}`, { title: title.value, body: getEditorValue(body), tags: tags.value.split(',').map((t) => t.trim()).filter(Boolean), projectId: proj.value || null, expectedVersion: n.version });
        if (x.ok) { loadList(); await loadNote(id); say('Saved.', 'ok'); } else say(x.error?.code === 'VERSION_CONFLICT' ? 'Changed elsewhere. Reload the note.' : errText(x), 'err'); } },
        h('div', { class: 'np-top' }, round('back', 'Back to notes', async () => { if (await leaveNote()) closeNote(); }, 'np-back'), h('span', { class: 'np-grow' }),
          h('div', { class: 'np-pill' }, tool('undo', 'Undo last edit', () => exec('undo')), tool('redo', 'Redo last edit', () => exec('redo'))),
          h('button', { class: 'primary np-save', type: 'submit' }, 'Save note'), round('more', 'Note options', () => expand('options'))),
        h('time', { class: 'muted' }, fmt(n.updatedAt)), title, toolbar, text, count, preview,
        section('options', 'Tags, project and actions', field('Tags (comma separated)', tags), field('Project', proj),
          h('div', { class: 'actions' },
          h('button', { type: 'button', onclick: async () => {
            if (getEditorValue(body) !== originalEditorBody || title.value !== n.title) return say('Save the note first. Promotion uses the saved version.', 'err');
            const candidateResult = await api('GET', `/api/admin/vault/notes/${id}/promotion-images`);
            if (!candidateResult.ok) return say(errText(candidateResult), 'err');
            const refs = candidateResult.data.items ?? [];
            const choices = refs.map((r) => h('label', { class: 'check' }, h('input', { type: 'checkbox', value: r.id, disabled: !r.eligible }), `${r.alt || 'Image'} · ${r.eligible ? 'eligible' : `excluded: ${r.reason}`}`));
            const out = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
            const dlg = h('dialog', { class: 'modal' }, h('h2', {}, 'Promote note to Journal'), h('p', { class: 'muted' }, 'Only images you explicitly select will be copied as public Journal references. Private Vault attachments, encrypted secrets and unselected images are never copied. The original note remains unchanged.'),
              refs.length ? h('div', { class: 'panel' }, choices) : h('p', { class: 'muted' }, 'No image references were found in this note. The text can still be promoted.'), candidateResult.data.excludedCount ? h('p', { class: 'muted' }, `${candidateResult.data.excludedCount} image reference(s) cannot be promoted because the media is private, deleted, invalid or not ready.`) : null, out,
              h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'button', onclick: async () => {
                const mediaIds = [...dlg.querySelectorAll('input[type=checkbox]:checked')].map((el) => el.value);
                if (!await confirmDanger(`Create a Journal draft from “${n.title}” with ${mediaIds.length} selected image(s)?`, 'Promote')) return;
                out.textContent = 'Promoting…'; const result = await api('POST', `/api/admin/vault/notes/${id}/promote-to-journal`, { mediaIds });
                if (result.ok) { out.className = 'msg ok'; out.textContent = `Created Journal draft “${result.data.post.title}”. ${result.data.promotedImages} image(s) included; ${result.data.excludedImages} excluded; ${result.data.strippedLines} sensitive-looking line(s) removed.`; }
                else { out.className = 'msg err'; out.textContent = errText(result); }
              } }, 'Create Journal draft'), h('button', { type: 'button', onclick: () => { dlg.close(); dlg.remove(); } }, 'Close')));
            document.body.append(dlg); dlg.showModal();
          } }, 'Promote to Journal'),
          h('button', { type: 'button', onclick: async () => { const a = await askPin('Export this note (file will contain plaintext secrets)'); if (!a) return; const x = await api('POST', `/api/admin/vault/notes/${id}/export`, { pin: a.pin });
            if (!x.ok) return say(errText(x), 'err'); download(new Blob([JSON.stringify(x.data, null, 2)], { type: 'application/json' }), `${n.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'note'}.json`); } }, 'Export'),
          h('button', { type: 'button', class: 'danger', onclick: async () => { if (!await confirmDanger(`Delete note “${n.title}”?`, 'Delete')) return; await api('DELETE', `/api/admin/vault/notes/${id}`); closeNote(); say('Note deleted.', 'ok'); } }, 'Delete')))),
      section('files', 'Attachments and recordings', filesPanel(id, ui.tab, say, () => loadNote(id))),
      section('secrets', `Secrets (${n.secrets.length})`,
        h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Environment' }, ENVS.map((e) => h('button', { role: 'tab', 'aria-selected': String(e === ui.tab), onclick: () => { ui.tab = e; loadNote(id); } }, `${e} (${n.secrets.filter((s) => s.environment === e).length})`))),
        secrets.length ? secrets.map((s) => secretRow(s, n)) : h('p', { class: 'muted' }, `No ${ui.tab} secrets.`),
        h('form', { class: 'toolbar', onsubmit: async (e) => { e.preventDefault(); const x = await api('POST', `/api/admin/vault/notes/${id}/secrets`, { label: nl.value, environment: ui.tab, value: nv.value, expiresAt: ne.value ? new Date(ne.value).toISOString() : null }); nv.value = ''; if (!x.ok) return say(errText(x), 'err'); say(`Added to ${ui.tab}.`, 'ok'); loadNote(id); } },
          nl, nv, ne, h('button', { type: 'submit' }, `Add to ${ui.tab}`))),
      section('history', `Version history (${vs.length})`, vs.length ? vs.map((v) => h('div', { class: 'toolbar' }, h('span', {}, `v${v.version} · ${fmt(v.createdAt)} `, h('span', { class: 'muted' }, v.changeSummary.secretsAdded ? `added: ${v.changeSummary.secretsAdded.join(', ')}` : v.changeSummary.secretsChanged ? `secret changed: ${v.changeSummary.secretsChanged.join(', ')}` : v.changeSummary.secretsRemoved ? `removed: ${v.changeSummary.secretsRemoved.join(', ')}` : (v.changeSummary.fields ?? []).join(', '))),
        h('button', { onclick: async () => { const x = await api('POST', `/api/admin/vault/notes/${id}/versions/${v.version}/restore`); say(x.ok ? `Restored text from v${v.version}.` : errText(x), x.ok ? 'ok' : 'err'); loadList(); loadNote(id); } }, 'Restore text'))) : h('p', { class: 'muted' }, 'No earlier versions.')),
      h('div', { class: 'np-dock', role: 'toolbar', 'aria-label': 'Note tools' }, formatBtn,
        tool('clip', 'Attach files', () => expand('files')),
        tool('check', 'Add checklist item', () => exec('insertHTML', '<ul><li><input type="checkbox"> </li></ul>')),
        tool('table', 'Insert a table', () => exec('insertHTML', '<table><tbody><tr><td><br></td><td><br></td></tr><tr><td><br></td><td><br></td></tr></tbody></table>')),
        tool('mic', 'Record audio', () => expand('files')),
        tool('key', 'Open secrets', () => expand('secrets'))));
  }

  async function expiring() {
    const r = await api('GET', '/api/admin/vault/expiring?days=30');
    const dlg = h('dialog', { class: 'modal' }, h('h2', {}, 'Expiring within 30 days'), r.data.length ? r.data.map((s) => h('p', {}, h('strong', {}, `${s.noteTitle} › ${s.label}`), ` (${s.environment}) `, h('span', { class: s.expired ? 'err' : 'warn' }, s.expired ? 'expired ' : 'expires ', new Date(s.expiresAt).toLocaleDateString()))) : h('p', { class: 'muted' }, 'Nothing is expiring soon.'),
      h('div', { class: 'actions' }, h('button', { onclick: () => { dlg.close(); dlg.remove(); } }, 'Close')));
    document.body.append(dlg); dlg.showModal();
  }
  function backupDialog() {
    const pass = h('input', { type: 'password', minlength: 12, autocomplete: 'new-password', 'aria-label': 'Backup passphrase', required: true }); const file = h('input', { type: 'file', accept: '.hxcvault,application/json', 'aria-label': 'Backup file' });
    const out = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' }); const dlg = h('dialog', { class: 'modal' }, h('div', { class: 'panel' },
      h('h2', { class: 'tight' }, 'Encrypted backup (.hxcvault)'), h('p', { class: 'muted' }, 'Encrypted with your passphrase (Argon2id + AES-256-GCM). Lose the passphrase and the backup cannot be opened.'), field('Backup passphrase (12+ characters)', pass),
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: async () => { if (pass.value.length < 12) { out.textContent = 'Passphrase must be at least 12 characters.'; return; } const a = await askPin('Create encrypted backup'); if (!a) return;
        const r = await api('POST', '/api/admin/vault/backup', { pin: a.pin, passphrase: pass.value }); if (!r.ok) { out.className = 'msg err'; out.textContent = r.error ? errText(r) : 'Backup failed'; return; } download(r.blob, `hamxell-${new Date().toISOString().slice(0, 10)}.hxcvault`); out.className = 'msg ok'; out.textContent = 'Backup downloaded.'; } }, 'Download backup')),
      h('h3', { class: 'tight' }, 'Verify / restore'), field('Backup file', file),
      h('div', { class: 'actions' }, h('button', { onclick: async () => { if (!file.files[0]) return; const r = await api('POST', '/api/admin/vault/backup/verify', { archive: await file.files[0].text(), passphrase: pass.value }); out.className = 'msg ' + (r.ok ? 'ok' : 'err'); out.textContent = r.ok ? `Valid backup from ${fmt(r.data.createdAt)}: ${r.data.notes} notes, ${r.data.secrets} secrets.` : errText(r); } }, 'Verify'),
        h('button', { onclick: async () => { if (!file.files[0]) return; const a = await askPin('Restore as new notes (existing data is never overwritten)'); if (!a) return; const r = await api('POST', '/api/admin/vault/backup/restore', { pin: a.pin, archive: await file.files[0].text(), passphrase: pass.value });
          out.className = 'msg ' + (r.ok ? 'ok' : 'err'); out.textContent = r.ok ? `Restored ${r.data.notes} notes and ${r.data.secrets} secrets as new notes.` : errText(r); loadList(); } }, 'Restore')),
      out, h('div', { class: 'actions' }, h('button', { onclick: () => { pass.value = ''; dlg.close(); dlg.remove(); } }, 'Close'))));
    document.body.append(dlg); dlg.showModal();
  }

  const q = h('input', { type: 'search', class: 'np-search', placeholder: 'Search', 'aria-label': 'Search notes', oninput: (e) => { ui.q = e.target.value; loadList(); } });
  const create = async () => { if (!await leaveNote()) return; ui.dirty = () => false; const r = await api('POST', '/api/admin/vault/notes', { title: 'Untitled note', ...(ui.folder !== 'all' && !ENVS.includes(ui.folder) ? { projectId: ui.folder } : {}) }); if (r.ok) openNote(r.data.id); else say(errText(r), 'err'); };
  msg.classList.add('np-toast');
  const toast = say; say = (t, c) => { toast(t, c); msg.classList.add('np-toast'); };
  app = h('div', { class: 'np' },
    h('button', { type: 'button', class: 'np-scrim', 'aria-label': 'Close folders', onclick: () => drawer(false) }),
    h('aside', { class: 'np-side' }, h('h2', {}, 'Folders'), folders, envPanel,
      h('div', { class: 'np-foot' }, h('button', { type: 'button', onclick: backupDialog }, 'Backup & restore'), h('button', { type: 'button', onclick: lockNow }, '🔐 Lock now'))),
    h('section', { class: 'np-list', 'aria-label': 'Notes' },
      h('div', { class: 'np-top np-float' }, round('side', 'Show folders', () => drawer(true), 'np-menu'),
        h('div', { class: 'np-pill np-switch' }, h('button', { type: 'button', 'aria-current': 'true' }, 'Notes'), h('button', { type: 'button', onclick: expiring }, 'Expiring')),
        round('grid', 'Change layout', () => listEl.classList.toggle('grid'))),
      listEl,
      h('div', { class: 'np-bottom' }, q, round('pen', 'New note', create, 'np-new'))),
    editor);
  shell('vault', [h('h1', { class: 'np-h1' }, 'Developer Vault'), app, msg]);
  await loadList();
}
