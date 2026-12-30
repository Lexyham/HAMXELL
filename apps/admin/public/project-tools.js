import { sortable, grip } from './widgets.js';
import { confirmDanger } from './widgets.js';
import { h, api, errText, fmt, trackDirty, markClean } from './lib.js';
import { BLOCKS } from './blocks.js';

const lines = (t) => String(t ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
function captionEditor(mediaId, say) {
  const base = `/api/admin/media/${mediaId}/captions`;
  const tracks = h('ul', { class: 'plain' });
  const file = h('input', { type: 'file', accept: '.vtt,text/vtt' });
  const lang = h('input', { placeholder: 'en', maxlength: 6 });
  const label = h('input', { placeholder: 'English', maxlength: 40 });
  const load = async () => {
    const r = await api('GET', base);
    tracks.replaceChildren(...(r.data ?? []).map((t) => h('li', {}, `${t.label} (${t.lang}) `,
      h('button', { type: 'button', onclick: async () => { if (say(await api('DELETE', `${base}/${t.lang}`), 'Captions removed.')) load(); } }, `Remove ${t.label}`))));
  };
  const save = async () => {
    if (!file.files[0]) return;
    if (say(await api('PUT', base, { lang: lang.value.trim(), label: label.value, vtt: await file.files[0].text() }), 'Captions saved.')) load();
  };
  return h('details', { ontoggle: load }, h('summary', {}, 'Captions'), tracks,
    h('label', {}, 'WebVTT file', file), h('label', {}, 'Language code', lang), h('label', {}, 'Language name', label),
    h('button', { type: 'button', onclick: save }, 'Save captions'));
}
export function projectTools(p, id, reload, goList) {
  const box = h('div', { class: 'tools' });
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const say = (r, ok) => { msg.className = r.ok ? 'msg ok' : 'msg err'; msg.textContent = r.ok ? ok : errText(r); return r.ok; };

  const lifecycle = h('div', { class: 'panel' });
  const drawLifecycle = () => lifecycle.replaceChildren(h('h2', { class: 'tight' }, 'Lifecycle actions'), h('div', { class: 'actions' },
    h('button', { type: 'button', onclick: async () => { const r = await api('POST', `/api/admin/projects/${id}/duplicate`, {}); if (say(r, 'Copied as a draft.')) goList(r.data.id); } }, 'Duplicate as draft'),
    p.lifecycleStatus === 'ARCHIVED' ? h('button', { type: 'button', onclick: async () => { if (say(await api('POST', `/api/admin/projects/${id}/unarchive`, { expectedVersion: p.version }), 'Restored.')) reload(); } }, 'Restore from archive')
      : h('button', { type: 'button', onclick: async () => { if (await confirmDanger('Archive this project? Its public page will say it is no longer available.', 'Archive') && say(await api('POST', `/api/admin/projects/${id}/archive`, { expectedVersion: p.version }), 'Archived.')) reload(); } }, 'Archive'),
    p.isExperimental && h('button', { type: 'button', onclick: async () => { const life = prompt('Graduate to which stage? (PROTOTYPE, IN_DEVELOPMENT, LIVE, MAINTAINED, RETIRED)', 'IN_DEVELOPMENT'); if (life && say(await api('POST', `/api/admin/projects/${id}/graduate`, { lifecycleStatus: life, expectedVersion: p.version }), 'Graduated from the Lab. Its page and history are unchanged.')) reload(); } }, 'Graduate from Lab') || ''));
  drawLifecycle();

  const sections = h('div', { class: 'panel' }); const revs = h('div', { class: 'panel' }); const rels = h('div', { class: 'panel' }); const related = h('div', { class: 'panel' }); const srcs = h('div', { class: 'panel' });

  // The add form is built once, so redrawing the list does not wipe what is typed in it.
  const sectionList = h('div', {});
  let editing = null; // { id, form, revision }
  const closeEditor = (ask = true) => {
    if (!editing) return true;
    if (ask && editing.form.dataset.dirty === '1' && !confirm('Discard your unsaved changes to this section?')) return false;
    markClean(editing.form); editing.form.remove(); editing = null; return true;
  };

  function openEditor(s, li) {
    if (!closeEditor()) return;
    const stored = s.needsRecovery ? s.storedType : s.blockType;
    const type = BLOCKS[stored] ? stored : 'rich_text';
    const data = type === 'rich_text' ? { body: s.body } : (s.needsRecovery ? s.storedData : s.data) ?? {};
    const heading = h('input', { 'aria-label': 'Edit heading', value: s.heading, maxlength: 120, required: true });
    const status = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
    const submit = h('button', { type: 'submit', class: 'primary' }, 'Save section');
    const form = h('form', { class: 'panel', style: 'flex-basis:100%', 'aria-label': `Edit section ${s.heading}`, onsubmit: async (e) => {
      e.preventDefault(); if (submit.disabled) return;
      submit.disabled = true; status.className = 'msg'; status.textContent = 'Saving…';
      try {
        const built = await BLOCKS[type].read(form.elements, data, form);
        const r = await api('PATCH', `/api/admin/projects/${id}/sections/${s.id}`, { heading: heading.value, blockType: type, ...built, expectedRevision: editing.revision });
        if (r.ok) { closeEditor(false); say(r, 'Section saved.'); return loadSections(); }
        status.className = 'msg err'; status.textContent = r.error?.code === 'REVISION_CONFLICT' ? 'This section was changed elsewhere. Copy your text, cancel, and open it again.' : errText(r);
      } catch (err) { status.className = 'msg err'; status.textContent = err.message || 'Could not build this block. Check the fields.'; }
      submit.disabled = false;
    } }, s.needsRecovery ? h('p', { class: 'msg err' }, 'The stored content is not valid, so visitors do not see this section. Fix it and save.') : null,
      h('label', {}, 'Heading', heading), BLOCKS[type].build(data), status, h('div', { class: 'actions' }, submit, h('button', { type: 'button', onclick: () => closeEditor() }, 'Cancel')));
    trackDirty(form); editing = { id: s.id, form, revision: s.revision };
    li.append(form); heading.focus();
  }

  async function loadSections() {
    const items = (await api('GET', `/api/admin/projects/${id}/sections`)).data ?? [];
    const reorder = async (i, d) => { const ids = items.map((s) => s.id); [ids[i], ids[i + d]] = [ids[i + d], ids[i]]; if (say(await api('PUT', `/api/admin/projects/${id}/sections/order`, { orderedIds: ids }), 'Order saved.')) loadSections(); };
    const saveOrder = async (orderedIds) => { say(await api('PUT', `/api/admin/projects/${id}/sections/order`, { orderedIds }), 'Order saved.'); loadSections(); };
    const ol = h('ol', { class: 'plain' }, items.map((s, i) => h('li', { class: 'row-line', 'data-id': s.id }, grip(), h('b', {}, s.heading), h('span', { class: 'muted' }, ` ${BLOCKS[s.needsRecovery ? s.storedType : s.blockType]?.label ?? s.blockType}${s.isVisible ? '' : ' · hidden'}${s.needsRecovery ? ' · needs repair' : ''}`),
      h('span', { class: 'actions' }, h('button', { type: 'button', disabled: i === 0, 'aria-label': `Move ${s.heading} up`, onclick: () => reorder(i, -1) }, '↑'), h('button', { type: 'button', disabled: i === items.length - 1, 'aria-label': `Move ${s.heading} down`, onclick: () => reorder(i, 1) }, '↓'),
        h('button', { type: 'button', 'aria-label': `Edit ${s.heading}`, onclick: (e) => openEditor(s, e.currentTarget.closest('li')) }, 'Edit'),
        h('button', { type: 'button', onclick: async () => { const r = await api('PATCH', `/api/admin/projects/${id}/sections/${s.id}`, { isVisible: !s.isVisible, expectedRevision: s.revision }); if (say(r, 'Updated.')) { if (editing?.id === s.id && editing.revision === s.revision) editing.revision = r.data.revision; loadSections(); } } }, s.isVisible ? 'Hide' : 'Show'),
        s.blockType === 'video' && s.data?.mediaId ? captionEditor(s.data.mediaId, say) : null,
        h('button', { type: 'button', class: 'danger', onclick: async () => { if (await confirmDanger(`Delete “${s.heading}”?`, 'Delete') && say(await api('DELETE', `/api/admin/projects/${id}/sections/${s.id}`), 'Deleted.')) { if (editing?.id === s.id) closeEditor(false); loadSections(); } } }, 'Delete')))));
    if (items.length) sortable(ol, saveOrder);
    const open = editing && [...ol.children].find((li) => li.dataset.id === editing.id);
    if (open) open.append(editing.form); else editing = null;
    sectionList.replaceChildren(items.length ? ol : h('p', { class: 'muted' }, 'No sections yet.'));
  }

  function addSectionForm() {
    const type = h('select', { 'aria-label': 'Block type' }, Object.entries(BLOCKS).map(([k, b]) => h('option', { value: k }, b.label)));
    const formHost = h('div', {}); const heading = h('input', { 'aria-label': 'Section heading', placeholder: 'Section heading', maxlength: 120 });
    let form;
    const drawForm = () => { form = h('form', { onsubmit: (e) => e.preventDefault() }, BLOCKS[type.value].build({})); formHost.replaceChildren(form); };
    type.addEventListener('change', drawForm); drawForm();
    const add = h('button', { type: 'button', class: 'primary', onclick: async () => {
      if (add.disabled) return; add.disabled = true;
      try {
        const built = await BLOCKS[type.value].read(form.elements, {}, form);
        const r = await api('POST', `/api/admin/projects/${id}/sections`, { heading: heading.value, blockType: type.value, ...built });
        if (say(r, 'Section added.')) { heading.value = ''; drawForm(); loadSections(); }
      } catch (e) { msg.className = 'msg err'; msg.textContent = e.message || 'Could not build this block. Check the fields.'; }
      add.disabled = false;
    } }, 'Add section');
    return [h('h3', {}, 'Add a section'), h('label', {}, 'Heading', heading), h('label', {}, 'Block type', type), formHost, h('div', { class: 'actions' }, add)];
  }
  sections.append(h('h2', { class: 'tight' }, 'Case-study sections'), sectionList, ...addSectionForm());

  async function loadReleases() {
    const list = (await api('GET', `/api/admin/projects/${id}/releases`)).data ?? [];
    const trash = (await api('GET', `/api/admin/projects/${id}/releases/trash`)).data ?? [];
    const mediaList = (await api('GET', '/api/admin/media')).data ?? [];
    const editor = (release = null) => {
      const x = release ?? { version: '', releasedAt: new Date().toISOString(), title: '', featuresAdded: [], improvements: [], bugFixes: [], reason: '', visibility: 'PROJECT_PAGE' };
      const form = h('form', { class: 'panel', onsubmit: async (e) => {
        e.preventDefault(); const f = form.elements;
        const payload = { version: f.version.value, releasedAt: new Date(f.date.value || Date.now()).toISOString(), title: f.title.value, featuresAdded: lines(f.added.value), designChanges: lines(f.design.value), improvements: lines(f.improved.value), bugFixes: lines(f.fixed.value), reason: f.reason.value, visibility: f.visibility.value, mediaIds: [...f.mediaIds.selectedOptions].map((o) => o.value) };
        const result = release ? await api('PATCH', `/api/admin/projects/${id}/releases/${release.id}`, { ...payload, expectedRevision: release.revision }) : await api('POST', `/api/admin/projects/${id}/releases`, payload);
        if (say(result, release ? 'Release updated.' : 'Release logged.')) loadReleases();
      } }, h('h3', {}, release ? `Edit v${release.version}` : 'Log a release'),
        h('div', { class: 'row' }, h('label', {}, 'Version', h('input', { name: 'version', required: true, maxlength: 40, value: x.version })), h('label', {}, 'Date', h('input', { name: 'date', type: 'date', value: new Date(x.releasedAt).toISOString().slice(0, 10) })), h('label', {}, 'Shown on', h('select', { name: 'visibility' }, ['PROJECT_PAGE', 'PUBLIC_CHANGELOG', 'PRIVATE'].map((o) => h('option', { value: o, selected: o === x.visibility }, o))))),
        h('label', {}, 'Title', h('input', { name: 'title', required: true, maxlength: 160, value: x.title })), h('label', {}, 'Added (one per line)', h('textarea', { name: 'added', rows: 2 }, (x.featuresAdded ?? []).join('\n'))), h('label', {}, 'Design changes', h('textarea', { name: 'design', rows: 2 }, (x.designChanges ?? []).join('\n'))), h('label', {}, 'Improved', h('textarea', { name: 'improved', rows: 2 }, (x.improvements ?? []).join('\n'))), h('label', {}, 'Fixed', h('textarea', { name: 'fixed', rows: 2 }, (x.bugFixes ?? []).join('\n'))),
        h('label', {}, 'Related media (optional)', h('select', { name: 'mediaIds', multiple: true, size: Math.min(6, mediaList.length || 2) }, mediaList.filter((m) => m.processingStatus === 'READY' && !m.isPrivate).map((m) => h('option', { value: m.id, selected: (x.mediaIds ?? []).includes(m.id) }, `${m.kind} · ${m.originalName || m.id}`)))),
        h('label', {}, 'Why (optional)', h('input', { name: 'reason', maxlength: 2000, value: x.reason ?? '' })), h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, release ? 'Save release' : 'Log release'), release && h('button', { type: 'button', onclick: () => loadReleases() }, 'Cancel')));
      return form;
    };
    const items = list.map((r) => h('li', { class: 'row-line' }, h('b', {}, `v${r.version}`), ` ${r.title} `, h('span', { class: 'muted' }, `${r.visibility} · ${fmt(r.releasedAt)}`),
      h('button', { type: 'button', onclick: () => rels.replaceChildren(h('h2', { class: 'tight' }, 'Releases'), editor(r)) }, 'Edit'),
      h('button', { type: 'button', onclick: async () => {
        const hist = (await api('GET', `/api/admin/projects/${id}/releases/${r.id}/revisions`)).data ?? [];
        if (!hist.length) { alert('No saved release history.'); return; }
        const choice = prompt(`Revision to restore:\n${hist.map((v) => `rev ${v.revision} · ${v.reason} · ${fmt(v.createdAt)}`).join('\n')}`);
        const target = hist.find((v) => String(v.revision) === String(choice)); if (!target || !await confirmDanger(`Restore release revision ${target.revision}?`, 'Restore')) return;
        const restored = await api('POST', `/api/admin/projects/${id}/releases/${r.id}/revisions/${target.id}/restore`, { expectedRevision: r.revision });
        if (say(restored, 'Release revision restored.')) loadReleases();
      } }, 'History / restore'),
      h('button', { type: 'button', class: 'danger', onclick: async () => { if (await confirmDanger(`Move v${r.version} to release trash?`, 'Delete') && say(await api('DELETE', `/api/admin/projects/${id}/releases/${r.id}`), 'Moved to trash.')) loadReleases(); } }, 'Delete')));
    const trashItems = trash.map((r) => h('li', { class: 'row-line' }, h('b', {}, `v${r.version}`), ` ${r.title} `, h('button', { type: 'button', onclick: async () => { if (await confirmDanger(`Restore deleted release v${r.version}?`, 'Restore') && say(await api('POST', `/api/admin/projects/${id}/releases/${r.id}/restore`, {}), 'Release restored.')) loadReleases(); } }, 'Restore')));
    rels.replaceChildren(h('h2', { class: 'tight' }, 'Releases'), list.length ? h('ul', { class: 'plain' }, items) : h('p', { class: 'muted' }, 'No releases yet.'), editor(), h('h3', {}, 'Deleted releases'), trashItems.length ? h('ul', { class: 'plain' }, trashItems) : h('p', { class: 'muted' }, 'Release trash is empty.'));
  }

  async function loadRevisions() {
    const list = (await api('GET', `/api/admin/projects/${id}/revisions`)).data ?? [];
    revs.replaceChildren(h('h2', { class: 'tight' }, 'History'), h('p', { class: 'muted' }, 'Rolling back restores content fields only. Visibility and the address never change.'),
      h('ul', { class: 'plain' }, list.slice(0, 12).map((r) => h('li', { class: 'row-line' }, h('b', {}, `rev ${r.revision}`), h('span', { class: 'muted' }, ` ${r.reason || 'edit'} · ${fmt(r.createdAt)}`),
        r.revision !== p.version && h('button', { type: 'button', 'aria-label': `Roll back to revision ${r.revision}`, onclick: async () => { if (await confirmDanger(`Restore the content of revision ${r.revision}?`, 'Restore') && say(await api('POST', `/api/admin/projects/${id}/revisions/${r.id}/rollback`, { expectedVersion: p.version }), 'Rolled back.')) reload(); } }, 'Restore')))));
  }

  async function loadRelated() {
    const all = ((await api('GET', '/api/admin/projects')).data ?? []).filter((x) => x.id !== id); const cur = (await api('GET', `/api/admin/projects/${id}/related`)).data.relatedIds;
    const s = h('select', { multiple: true, size: Math.min(6, all.length || 2), 'aria-label': 'Related projects' }, all.map((x) => h('option', { value: x.id, selected: cur.includes(x.id) }, `${x.name} (${x.publicationStatus})`)));
    related.replaceChildren(h('h2', { class: 'tight' }, 'Try next (curated)'), h('p', { class: 'muted' }, 'Picked projects come first; the rest are matched by tags. Hidden projects are never shown to visitors.'), s,
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: async () => { say(await api('PUT', `/api/admin/projects/${id}/related`, { relatedIds: [...s.selectedOptions].map((o) => o.value).slice(0, 6) }), 'Saved.'); } }, 'Save picks')));
  }

  async function loadSources() {
    const list = (await api('GET', `/api/admin/projects/${id}/sources`)).data ?? [];
    srcs.replaceChildren(h('h2', { class: 'tight' }, 'Linked import sources'), list.length ? h('ul', { class: 'plain' }, list.map((x) => h('li', {}, h('b', {}, x.kind), ` ${x.sourceKey} `, h('span', { class: 'muted' }, x.lastSyncedAt ? `last synced ${fmt(x.lastSyncedAt)}` : '')))) : h('p', { class: 'muted' }, 'Not created from an import.'));
  }

  box.refresh = () => { drawLifecycle(); loadRevisions(); };
  box.append(lifecycle, msg, sections, rels, related, revs, srcs);
  loadSections(); loadReleases(); loadRevisions(); loadRelated(); loadSources();
  return box;
}
