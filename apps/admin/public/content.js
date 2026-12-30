import { h, api, errText, fmt, trackDirty, markClean, confirmLeave } from './lib.js';
import { crudView, pill } from './crud.js';
import { taxonomyView } from './taxonomy.js';
import { autosave } from './autosave.js';
import { confirmDanger } from './widgets.js';

const VISIBILITY = [['DRAFT', 'Draft'], ['UNLISTED', 'Unlisted'], ['PUBLISHED', 'Published'], ['RESTRICTED', 'Restricted']];

// The tab is opened before the request so popup blockers still tie it to the click.
async function previewJournal(post, msg) {
  const tab = window.open('', '_blank');
  const r = await api('POST', `/api/admin/journal/${post.id}/preview-link`, {});
  if (r.ok && tab) { tab.opener = null; tab.location = r.data.url; return; }
  tab?.close();
  msg.className = 'msg err';
  msg.textContent = r.ok ? 'Allow pop-ups to open the preview.' : errText(r);
}

export async function journalView(shell) {
  const projects = (await api('GET', '/api/admin/projects')).data ?? [];
  return crudView({
    shell, tab: 'content', title: 'Journal', draftType: 'journal', intro: 'Markdown: ## headings, - lists, > quotes, **bold**, *italic*, [links](https://…) and ``` fenced code with a language name. Drafts stay private. Unlisted posts open by link only; Restricted posts sit behind the visitor gate. Set Draft to unpublish.',
    listUrl: '/api/admin/journal', itemUrl: (id) => `/api/admin/journal/${id}`,
    loadOptions: async () => ({ relatedProjectIds: projects.map((p) => ({ value: p.id, label: `${p.name} (${p.publicationStatus})` })) }),
    blank: { slug: '', title: '', excerpt: '', body: '', tags: [], relatedProjectIds: [], publicationStatus: 'DRAFT' },
    filters: [
      { name: 'q', label: 'Search posts', type: 'search' },
      { name: 'status', label: 'Show', options: [['', 'All visibility'], ...VISIBILITY] },
      { name: 'sort', label: 'Sort by', options: [['updated', 'Recently updated'], ['published', 'Recently published'], ['title', 'Title']] },
    ],
    fields: [
      { name: 'title', label: 'Title', required: true, max: 160 }, { name: 'slug', label: 'Slug', required: true, max: 80, lockedWhen: (b) => !!b.publishedAt },
      { name: 'excerpt', label: 'Excerpt', max: 300 }, { name: 'body', label: 'Body (Markdown)', type: 'markdown', rows: 18, max: 100000 }, { name: 'tags', label: 'Tags (comma separated)', type: 'csv' },
      { name: 'relatedProjectIds', label: 'Related projects (shown in the connected context strip)', type: 'multi' },
      { name: 'publicationStatus', label: 'Visibility', type: 'select', options: VISIBILITY.map(([v]) => v) },
    ],
    columns: (j) => [h('strong', {}, j.title), pill(VISIBILITY.find(([v]) => v === j.publicationStatus)?.[1] ?? j.publicationStatus, j.isPublished), h('span', { class: 'muted' }, '/' + j.slug)],
    extraActions: (j, msg) => [h('button', { type: 'button', onclick: () => previewJournal(j, msg) }, 'Preview saved version'), h('button', { type: 'button', onclick: async () => {
      const r = await api('GET', `/api/admin/journal/${j.id}/revisions`);
      const history = r.data ?? [];
      if (!history.length) { alert('No saved revisions.'); return; }
      const choice = prompt(`Enter the revision number to restore:\n${history.map((x) => `rev ${x.revision} · ${x.reason || 'edit'} · ${fmt(x.createdAt)}`).join('\n')}`);
      const target = history.find((x) => String(x.revision) === String(choice));
      if (!target) return;
      if (await confirmDanger(`Restore journal revision ${target.revision}? Current content will be kept in history.`, 'Restore')) {
        const restored = await api('POST', `/api/admin/journal/${j.id}/revisions/${target.id}/restore`, { expectedRevision: j.revision });
        if (restored.ok) { msg.className = 'msg ok'; msg.textContent = `Restored revision ${target.revision}.`; location.reload(); }
        else { msg.className = 'msg err'; msg.textContent = errText(restored); }
      }
    } }, 'History / restore')],
  });
}

export async function journalTrashView(shell) {
  const r = await api('GET', '/api/admin/journal/trash');
  const rows = r.data ?? [];
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const list = h('div', { class: 'list', role: 'list', 'aria-label': 'Deleted journal posts' }, rows.length ? rows.map((j) => h('div', { class: 'item', role: 'listitem' },
    h('strong', {}, j.title), h('span', { class: 'muted' }, `/${j.slug} · deleted ${fmt(j.updatedAt)}`),
    h('button', { type: 'button', onclick: async () => {
      if (!await confirmDanger(`Restore “${j.title}” from trash?`, 'Restore')) return;
      const rr = await api('POST', `/api/admin/journal/${j.id}/restore`, {});
      msg.className = rr.ok ? 'msg ok' : 'msg err'; msg.textContent = rr.ok ? 'Post restored as its previous visibility state.' : errText(rr);
      if (rr.ok) location.reload();
    } }, 'Restore'))) : [h('p', { class: 'muted' }, 'Trash is empty.')]);
  shell('content', [h('h1', {}, 'Journal trash'), h('p', { class: 'muted' }, 'Deleted posts remain recoverable here. Restoring a post preserves its previous visibility state.'), msg, list]);
}

export async function capabilitiesView(shell) {
  const projects = (await api('GET', '/api/admin/projects')).data ?? [];
  return crudView({
    shell, tab: 'content', title: 'Capabilities', draftType: 'capability', intro: 'Each capability is proven by real projects. No skill percentages.',
    listUrl: '/api/admin/capabilities', itemUrl: (id) => `/api/admin/capabilities/${id}`,
    loadOptions: async () => ({ projectIds: projects.map((p) => ({ value: p.id, label: `${p.name} (${p.publicationStatus})` })) }),
    blank: { slug: '', name: '', summary: '', evidence: '', projectIds: [], position: 0, isVisible: true },
    fields: [
      { name: 'name', label: 'Name', required: true, max: 80 }, { name: 'slug', label: 'Slug', required: true, max: 80 }, { name: 'summary', label: 'Summary', type: 'textarea', rows: 3, max: 400 },
      { name: 'evidence', label: 'Evidence (what shows this)', type: 'textarea', rows: 3, max: 1000 }, { name: 'projectIds', label: 'Proof projects', type: 'multi' },
      { name: 'position', label: 'Order', type: 'number', min: 0, max: 1000 }, { name: 'isVisible', label: 'Visible on the site', type: 'checkbox' },
    ],
    columns: (c) => [h('strong', {}, c.name), pill(c.isVisible ? 'Visible' : 'Hidden', c.isVisible), h('span', { class: 'muted' }, `${c.projectIds.length} project(s)`)],
  });
}

export async function pagesView(shell) {
  const KEYS = [['ABOUT', 'About page'], ['MANIFESTO', 'Manifesto (shown on About and the homepage)'], ['COLLABORATION', 'Collaboration information']];
  const pages = Object.fromEntries(((await api('GET', '/api/admin/pages')).data ?? []).map((p) => [p.key, p]));
  const forms = KEYS.map(([key, label]) => {
    let cur = pages[key]; let draft = null; const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
    const previewBody = h('div', {});
    const previewDialog = h('dialog', { class: 'modal' }, h('div', { class: 'row' }, h('h2', {}, `${label} preview`), h('button', { type: 'button', onclick: () => previewDialog.close() }, 'Close')), h('p', { class: 'muted' }, 'Local preview of unsaved page copy. This does not publish changes.'), previewBody);
    const form = h('form', { class: 'panel', onsubmit: async (e) => {
      e.preventDefault(); msg.className = 'msg'; msg.textContent = 'Saving…';
      const f = form.elements;
      await draft?.pause();
      const r = await api('PUT', `/api/admin/pages/${key}`, { title: f.title.value, summary: f.summary.value, body: f.body.value, isPublished: f.isPublished.checked, ...(cur ? { expectedRevision: cur.revision } : {}) });
      if (r.ok) { cur = r.data; await draft.saved(); draft.resume(cur.revision); markClean(form); msg.className = 'msg ok'; msg.textContent = `Saved (revision ${cur.revision}).`; } else { msg.className = 'msg err'; msg.textContent = r.error?.code === 'REVISION_CONFLICT' ? 'Changed elsewhere. Reload to continue.' : errText(r); draft?.resume(); }
    } }, h('h2', { class: 'tight' }, label),
      h('label', {}, 'Title', h('input', { name: 'title', value: cur?.title ?? label.split(' (')[0], maxlength: 160, required: true })), h('label', {}, 'Summary', h('input', { name: 'summary', value: cur?.summary ?? '', maxlength: 400 })),
      h('label', {}, 'Body (blank line = new paragraph)', h('textarea', { name: 'body', rows: 8 }, cur?.body ?? '')), h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'isPublished', checked: cur ? cur.isPublished : true }), ' Published'),
      msg, h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, 'Save'), h('button', { type: 'button', onclick: () => {
        const f = form.elements;
        previewBody.replaceChildren(h('h1', {}, f.title.value), h('p', { class: 'muted' }, f.summary.value), ...f.body.value.split(/\n{2,}/).filter(Boolean).map((paragraph) => h('p', {}, paragraph)));
        previewDialog.showModal();
      } }, 'Preview unsaved draft'), cur && h('button', { type: 'button', onclick: async () => {
        const r = await api('GET', `/api/admin/pages/${key}/revisions`); const history = r.data ?? [];
        if (!history.length) { msg.textContent = 'No saved revisions.'; return; }
        const choice = prompt(`Enter the revision number to restore:\n${history.map((x) => `rev ${x.revision} · ${x.reason || 'edit'} · ${fmt(x.createdAt)}`).join('\n')}`);
        const target = history.find((x) => String(x.revision) === String(choice)); if (!target) return;
        if (!await confirmDanger(`Restore ${label} revision ${target.revision}? Current content will be kept in history.`, 'Restore')) return;
        await draft?.pause();
        const rr = await api('POST', `/api/admin/pages/${key}/revisions/${target.id}/restore`, { expectedRevision: cur.revision });
        if (rr.ok) { cur = rr.data; form.elements.title.value = cur.title; form.elements.summary.value = cur.summary; form.elements.body.value = cur.body; form.elements.isPublished.checked = cur.isPublished; markClean(form); await draft?.saved(); draft?.resume(cur.revision); msg.className = 'msg ok'; msg.textContent = `Restored revision ${target.revision}.`; }
        else { draft?.resume(); msg.className = 'msg err'; msg.textContent = errText(rr); }
      } }, 'History / restore')), previewDialog);
    trackDirty(form);
    // Attached after the shell has mounted the form.
    queueMicrotask(() => { draft = autosave(form, { type: 'page', key, revision: cur?.revision ?? null }); });
    return form;
  });
  shell('content', [h('h1', {}, 'Pages'), h('p', { class: 'muted' }, 'Editable site pages. Nothing here needs a code change.'), ...forms]);
}

export async function redirectsView(shell) {
  return crudView({
    shell, tab: 'content', title: 'Redirects', draftType: 'redirect', intro: 'Send an old address to its new home. Permanent (301) is cached by browsers for 5 minutes; use temporary (302) while testing.',
    listUrl: '/api/admin/redirects', itemUrl: (id) => `/api/admin/redirects/${id}`,
    blank: { fromPath: '', toTarget: '', statusCode: 301, isActive: true, note: '' },
    fields: [
      { name: 'fromPath', label: 'Old address (for example /projects/old-name)', required: true, max: 300 }, { name: 'toTarget', label: 'New address (/path or a full https:// URL)', required: true, max: 500 },
      { name: 'statusCode', label: 'Type', type: 'numselect', options: [301, 302, 307, 308] }, { name: 'note', label: 'Note (why this exists)', max: 300 }, { name: 'isActive', label: 'Active', type: 'checkbox' },
    ],
    columns: (r) => [h('strong', {}, r.fromPath), h('span', { class: 'muted' }, `→ ${r.toTarget}`), pill(r.isActive ? `${r.statusCode} · ${r.hitCount} hit(s)` : 'Off', r.isActive)],
  });
}

export async function contentView(shell, sub = 'journal') {
  const nav = h('div', { class: 'toolbar', role: 'tablist', 'aria-label': 'Content' }, [['journal', 'Journal'], ['journal-trash', 'Journal trash'], ['pages', 'Pages'], ['capabilities', 'Capabilities'], ['taxonomy', 'Taxonomy'], ['redirects', 'Redirects']].map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(k === sub), onclick: () => { if (confirmLeave()) contentView(shell, k); } }, l)));
  const wrap = (content) => shell('content', [nav, ...(Array.isArray(content) ? content : [content])]);
  const sh = (tab, content) => wrap(content);
  if (sub === 'pages') return pagesView(sh);
  if (sub === 'journal-trash') return journalTrashView(sh);
  if (sub === 'capabilities') return capabilitiesView(sh);
  if (sub === 'redirects') return redirectsView(sh);
  if (sub === 'taxonomy') return taxonomyView((tab, content) => shell(tab, content));
  return journalView(sh);
}
