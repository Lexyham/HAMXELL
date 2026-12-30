import { h, api, fmt, errText } from './lib.js';
import { confirmDanger } from './widgets.js';
import { crudView, pill } from './crud.js';


async function revisionActions(kind, item, msg) {
  const base = kind === 'announcement' ? `/api/admin/announcements/${item.id}` : `/api/admin/notifications/${item.id}`;
  const r = await api('GET', `${base}/revisions`);
  if (!r.ok) { msg.className = 'msg err'; msg.textContent = errText(r); return; }
  const history = r.data ?? [];
  if (!history.length) { msg.textContent = 'No saved revisions.'; return; }
  const choice = prompt(`Enter the revision number to restore:\n${history.map((x) => `rev ${x.revision} · ${x.reason || 'edit'} · ${fmt(x.createdAt)}`).join('\n')}`);
  if (choice === null) return;
  const target = history.find((x) => String(x.revision) === String(choice));
  if (!target) { msg.className = 'msg err'; msg.textContent = 'That revision was not found.'; return; }
  if (!await confirmDanger(`Restore ${kind} revision ${target.revision}? Current content will be kept in history.`, 'Restore')) return;
  const restored = await api('POST', `${base}/revisions/${target.id}/restore`, { expectedRevision: item.revision });
  if (restored.ok) { msg.className = 'msg ok'; msg.textContent = `Restored revision ${target.revision}.`; location.reload(); }
  else { msg.className = 'msg err'; msg.textContent = errText(restored); }
}

export async function announcementsView(shell, sub = 'announcements') {
  const nav = h('div', { class: 'toolbar', role: 'tablist', 'aria-label': 'Announcements' }, [['announcements', 'Rotating announcements'], ['notifications', 'Official notifications']].map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(k === sub), onclick: () => announcementsView(shell, k) }, l)));
  const sh = (tab, content) => shell('announcements', [nav, ...content]);
  if (sub === 'notifications') {
    return crudView({
      shell: sh, tab: 'announcements', title: 'Notifications', draftType: 'notification', intro: 'Official notices: banner, alert bar (critical) or bell only. Each notice has its own identity.',
      listUrl: '/api/admin/notifications', itemUrl: (id) => `/api/admin/notifications/${id}`,
      blank: { title: '', body: '', severity: 'INFO', display: 'BELL', destinationUrl: null, isActive: false, isPaused: false, startsAt: null, expiresAt: null },
      fields: [
        { name: 'title', label: 'Title', required: true, max: 120 }, { name: 'body', label: 'Details', type: 'textarea', rows: 3, max: 600 },
        { name: 'severity', label: 'Severity', type: 'select', options: ['INFO', 'WARNING', 'CRITICAL'] }, { name: 'display', label: 'Display', type: 'select', options: ['BELL', 'BANNER', 'ALERT_BAR'] },
        { name: 'destinationUrl', label: 'Link (site path or https URL, optional)', type: 'nullable', max: 500 },
        { name: 'startsAt', label: 'Starts', type: 'datetime' }, { name: 'expiresAt', label: 'Expires', type: 'datetime' },
        { name: 'isActive', label: 'Active', type: 'checkbox' }, { name: 'isPaused', label: 'Paused', type: 'checkbox' },
      ],
      columns: (n) => [h('strong', {}, n.title), pill(n.isActive && !n.isPaused ? 'Live' : n.isPaused ? 'Paused' : 'Off', n.isActive && !n.isPaused), h('span', { class: 'muted' }, `${n.severity} · ${n.display}`)],
      extraActions: (n, msg) => [h('button', { type: 'button', onclick: () => revisionActions('notification', n, msg) }, 'History / restore')],
    });
  }
  const projects = (await api('GET', '/api/admin/projects')).data ?? [];
  const showable = projects.filter((p) => ['PUBLISHED', 'RESTRICTED'].includes(p.publicationStatus));
  return crudView({
    shell: sh, tab: 'announcements', title: 'Announcements', draftType: 'announcement', intro: 'A small rotating card. Choose a project or a link. Restricted projects always send visitors through the gate.',
    listUrl: '/api/admin/announcements', itemUrl: (id) => `/api/admin/announcements/${id}`,
    loadOptions: async () => ({ projectId: [{ value: '', label: '— none (use a link) —' }, ...showable.map((p) => ({ value: p.id, label: `${p.name} (${p.publicationStatus})` }))] }),
    blank: { caption: '', description: '', projectId: null, destinationUrl: null, isActive: false, priority: 0, rotationOrder: 0, displaySeconds: 8, maxImpressionsPerSession: 3, startsAt: null, expiresAt: null },
    fields: [
      { name: 'caption', label: 'Caption', required: true, max: 80 }, { name: 'description', label: 'Description', max: 240 },
      { name: 'projectId', label: 'Destination project', type: 'select', options: ['__loaded__'] }, { name: 'destinationUrl', label: 'Or link (site path or https URL)', type: 'nullable', max: 500 },
      { name: 'priority', label: 'Priority (higher first)', type: 'number', min: 0, max: 100 }, { name: 'rotationOrder', label: 'Rotation order', type: 'number', min: 0, max: 1000 },
      { name: 'displaySeconds', label: 'Seconds on screen', type: 'number', min: 3, max: 60, default: 8 }, { name: 'maxImpressionsPerSession', label: 'Max shows per visit', type: 'number', min: 1, max: 20, default: 3 },
      { name: 'startsAt', label: 'Starts', type: 'datetime' }, { name: 'expiresAt', label: 'Expires', type: 'datetime' }, { name: 'isActive', label: 'Active', type: 'checkbox' },
    ].map((f) => (f.name === 'projectId' ? { ...f, type: 'projectSelect' } : f)),
    columns: (a) => [h('strong', {}, a.caption), pill(a.isActive ? 'Active' : 'Off', a.isActive), h('span', { class: 'muted' }, `${a.impressions} shown · ${a.clicks} clicks${a.clickThroughRate !== null ? ` · ${a.clickThroughRate}%` : ''}`)],
    extraActions: (a, msg) => [h('button', { type: 'button', onclick: () => revisionActions('announcement', a, msg) }, 'History / restore')],
  });
}
