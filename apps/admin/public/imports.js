import { h, api, errText, fmt } from './lib.js';

const LABEL = { name: 'Name', summary: 'Summary', description: 'Description', externalUrl: 'External URL', technologies: 'Technologies', tags: 'Tags' };
const show = (v) => (Array.isArray(v) ? v.join(', ') || '—' : v === null || v === undefined || v === '' ? '—' : String(v));

export async function importsView(shell, goProject) {
  const out = h('div', { class: 'panel' }, h('p', { class: 'muted' }, 'Choose a source to inspect. Nothing is saved until you approve changes.'));
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const history = h('div', { class: 'list', role: 'list', 'aria-label': 'Recent imports' });

  async function start(kind, payload) {
    msg.className = 'msg'; msg.textContent = 'Inspecting source…';
    const url = kind === 'URL' ? '/api/admin/imports/url' : kind === 'GIT' ? '/api/admin/imports/git' : `/api/admin/imports/archive?filename=${encodeURIComponent(payload.name)}`;
    const r = await api('POST', url, kind === 'ARCHIVE' ? payload : { url: payload }, kind === 'ARCHIVE');
    if (!r.ok) { msg.className = 'msg err'; msg.textContent = errText(r); return; }
    msg.textContent = ''; review(r.data); loadHistory();
  }

  function review(job) {
    const boxes = {}; const overrides = {}; const status = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
    const rows = job.diff.map((d) => {
      boxes[d.field] = h('input', { type: 'checkbox', 'aria-label': `Apply ${LABEL[d.field]}`, checked: d.recommended });
      overrides[d.field] = d.manuallyEdited ? h('input', { type: 'checkbox', 'aria-label': `Overwrite hand-edited ${LABEL[d.field]}` }) : null;
      return h('tr', {}, h('td', {}, boxes[d.field]), h('th', { scope: 'row' }, LABEL[d.field], d.manuallyEdited && h('div', { class: 'warn' }, 'Edited by hand since the last import')), h('td', { class: 'old' }, show(d.oldValue)), h('td', { class: 'new' }, show(d.proposedValue)),
        h('td', {}, overrides[d.field] ? h('label', { class: 'check' }, overrides[d.field], ' overwrite') : d.additive ? h('span', { class: 'muted' }, 'adds only') : ''));
    });
    const evidence = Object.entries(job.evidence?.technologies ?? {});
    const slug = h('input', { name: 'slug', placeholder: 'auto from name', 'aria-label': 'Slug for the new project', maxlength: 80 });
    out.replaceChildren(
      h('h2', { class: 'tight' }, job.isNew ? 'New project from this source' : `Update “${job.matchedProject?.name ?? 'project'}”`), h('p', { class: 'muted' }, `${job.kind} · ${job.sourceKey} · ${fmt(job.createdAt)}`),
      job.noChanges ? h('p', {}, 'Nothing has changed since the last import.') : h('table', {}, h('thead', {}, h('tr', {}, ['', 'Field', 'Current', 'Proposed', ''].map((t) => h('th', {}, t)))), h('tbody', {}, rows)),
      evidence.length > 0 && h('details', {}, h('summary', {}, 'Why these technologies?'), h('ul', {}, evidence.map(([t, why]) => h('li', {}, h('b', {}, t), ' — ', why)))),
      job.isNew && h('label', {}, 'Slug (optional)', slug), job.isNew && h('p', { class: 'muted' }, 'New projects are always created as a draft in the Concept stage. Lifecycle and visibility are never imported.'), status,
      h('div', { class: 'actions' }, !job.noChanges && h('button', { class: 'primary', onclick: async () => {
        const fields = Object.entries(boxes).filter(([, b]) => b.checked).map(([k]) => k);
        if (!fields.length) { status.className = 'msg err'; status.textContent = 'Select at least one field.'; return; }
        const overrideManual = Object.entries(overrides).filter(([, b]) => b?.checked).map(([k]) => k);
        const r = await api('POST', `/api/admin/imports/${job.id}/apply`, { fields, overrideManual, ...(slug.value ? { slug: slug.value } : {}) });
        if (!r.ok) { status.className = 'msg err'; status.textContent = r.error?.code === 'STALE_COMPARISON' ? 'The project changed after this comparison. Run the import again.' : r.error?.code === 'MANUAL_EDIT_PROTECTED' ? 'Some hand-edited fields need “overwrite” ticked.' : errText(r); return; }
        out.replaceChildren(h('p', { class: 'msg ok', role: 'status' }, r.data.created ? 'Draft project created.' : 'Changes applied.'), r.data.promptRelease && h('p', {}, 'Tip: log a release for this update so visitors can see what changed.'), h('button', { class: 'primary', onclick: () => goProject(r.data.project.id) }, 'Open project'));
        loadHistory();
      } }, job.isNew ? 'Create draft' : 'Apply selected'), h('button', { onclick: async () => { await api('POST', `/api/admin/imports/${job.id}/reject`, {}); out.replaceChildren(h('p', { class: 'muted' }, 'Import discarded.')); loadHistory(); } }, 'Discard')));
  }

  async function loadHistory() {
    const r = await api('GET', '/api/admin/imports');
    history.replaceChildren(...((r.data ?? []).length ? r.data.map((j) => h('button', { class: 'item', role: 'listitem', onclick: async () => { const d = (await api('GET', `/api/admin/imports/${j.id}`)).data; if (d.status === 'PENDING_REVIEW') review(d); else out.replaceChildren(h('p', {}, `${d.status} · ${d.sourceKey}`)); } },
      h('strong', {}, j.sourceKey), h('span', { class: 'muted' }, `${j.status} · ${fmt(j.createdAt)}`))) : [h('p', { class: 'muted' }, 'No imports yet.')]));
  }

  const urlIn = h('input', { type: 'url', name: 'url', placeholder: 'https://example.com/my-project', 'aria-label': 'Website URL', maxlength: 2000 });
  const gitIn = h('input', { type: 'url', name: 'git', placeholder: 'https://github.com/owner/repo', 'aria-label': 'GitHub repository URL', maxlength: 2000 });
  const file = h('input', { type: 'file', accept: '.zip,application/zip', 'aria-label': 'Project archive (.zip)', id: 'archive' });
  shell('imports', [h('h1', {}, 'Import'), h('p', { class: 'muted' }, 'Pull project details from a website, a GitHub repository or a ZIP. You review every change before anything is saved.'),
    h('div', { class: 'panel' }, h('div', { class: 'row' }, h('label', {}, 'Website URL', urlIn), h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => urlIn.value && start('URL', urlIn.value) }, 'Inspect website'))),
      h('div', { class: 'row' }, h('label', {}, 'GitHub repository', gitIn), h('div', { class: 'actions' }, h('button', { onclick: () => gitIn.value && start('GIT', gitIn.value) }, 'Inspect repository'))),
      h('div', { class: 'row' }, h('label', {}, 'ZIP archive', file), h('div', { class: 'actions' }, h('button', { onclick: () => { const f = file.files[0]; if (f) start('ARCHIVE', f); } }, 'Inspect archive'))), msg),
    h('div', { class: 'split' }, history, out)]);
  await loadHistory();
}
