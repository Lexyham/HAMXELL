import { h, api, errText, fmt, field } from './lib.js';

const STATUSES = ['NEW', 'REPLIED', 'IN_DISCUSSION', 'CLOSED'];
const label = { SUBMITTED: 'Submitted', STATUS: 'Status changed', NOTE: 'Note added', REPLIED: 'Reply recorded', FOLLOW_UP: 'Follow-up set', CONVERTED: 'Converted to project', EMAIL_SENT: 'Email sent', EMAIL_FAILED: 'Email failed', EMAIL_RECEIVED: 'Email received', FOLLOW_UP_SCHEDULED: 'Follow-up scheduled', FOLLOW_UP_SENT: 'Follow-up sent', FOLLOW_UP_CANCELLED: 'Follow-up cancelled', FOLLOW_UP_SUPPRESSED: 'Follow-up suppressed', FOLLOW_UP_FAILED: 'Follow-up failed', FOLLOW_UP_UNCERTAIN: 'Follow-up delivery unconfirmed' };

export async function crmView(shell, goProject, openId) {
  const filters = { q: '', status: '', due: false };
  const listEl = h('div', { class: 'list', role: 'list', 'aria-label': 'Leads' }); const detail = h('div', { class: 'panel' }, h('p', { class: 'muted' }, 'Select a lead.'));
  let selected = openId ?? null;

  async function loadList() {
    const qs = new URLSearchParams(); if (filters.q) qs.set('q', filters.q); if (filters.status) qs.set('status', filters.status); if (filters.due) qs.set('followUp', 'due');
    const r = await api('GET', `/api/admin/inquiries?${qs}`);
    listEl.replaceChildren(...(r.data.length ? r.data.map((m) => h('button', { class: 'item', role: 'listitem', 'aria-current': String(m.id === selected), onclick: () => { selected = m.id; loadList(); loadDetail(m.id); } },
      h('strong', {}, m.name, ' ', h('span', { class: 'pill' }, m.status)), h('span', { class: 'muted' }, m.projectName ?? 'General inquiry'), h('span', { class: 'muted' }, fmt(m.createdAt), m.followUpAt && new Date(m.followUpAt) < new Date() && m.status !== 'CLOSED' ? ' ⏰ follow-up due' : '')))
      : [h('p', { class: 'muted' }, 'No leads match.')]));
  }

  async function replyBox(id, d, refresh) {
    const [tpls, prev] = await Promise.all([api('GET', '/api/admin/email-templates'), api('GET', `/api/admin/inquiries/${id}/replies`)]);
    const status = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
    const subject = h('input', { name: 'subject', maxlength: 200, 'aria-label': 'Subject', value: `Re: ${d.projectName ?? 'your message'}` }); const body = h('textarea', { rows: 6, 'aria-label': 'Reply', maxlength: 10000 });
    const pick = h('select', { 'aria-label': 'Template', onchange: async (e) => { if (!e.target.value) return; const r = await api('GET', `/api/admin/email-templates/${e.target.value}/render/${id}`); if (r.ok) { subject.value = r.data.subject; body.value = r.data.body; } } }, h('option', { value: '' }, 'Start from a template…'), (tpls.data ?? []).map((t) => h('option', { value: t.id }, t.name)));
    return h('div', { class: 'panel' }, h('h3', { class: 'tight' }, 'Reply by email'), h('p', { class: 'muted' }, `Goes to ${d.email} from your configured address.`), pick, h('label', {}, 'Subject', subject), h('label', {}, 'Message', body), status,
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: async () => {
        status.className = 'msg'; status.textContent = 'Sending…'; const r = await api('POST', `/api/admin/inquiries/${id}/replies`, { subject: subject.value, body: body.value });
        if (!r.ok) { status.className = 'msg err'; status.textContent = r.error?.code === 'EMAIL_NOT_CONFIGURED' ? 'No email provider yet. Set one up under Settings → Integrations.' : errText(r); return; }
        if (r.data.deliveryStatus === 'SENT') { await refresh(); } else { status.className = 'msg err'; status.textContent = `Not delivered: ${r.data.errorReason}. Your text is kept below.`; }
      } }, 'Send reply')),
      (prev.data ?? []).length > 0 && h('ul', { class: 'timeline' }, prev.data.map((x) => h('li', {}, h('strong', {}, x.deliveryStatus), ' ', h('span', { class: 'muted' }, `${fmt(x.createdAt)} · ${x.providerUsed ?? ''}`), x.errorReason ? ` — ${x.errorReason}` : ''))));
  }

  async function mailBox(id, d, refresh) {
    const r = await api('GET', `/api/admin/inquiries/${id}/thread`);
    if (!r.ok) return h('p', { class: 'msg err' }, errText(r));
    const t = r.data; const status = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
    const run = async (p) => { const x = await p; if (!x.ok) { status.className = 'msg err'; status.textContent = errText(x); return; } await refresh(); };
    const subject = h('input', { maxlength: 200, 'aria-label': 'Follow-up subject', value: `Following up: ${d.projectName ?? 'your message'}` });
    const body = h('textarea', { rows: 4, maxlength: 10000, 'aria-label': 'Follow-up message' });
    const at = h('input', { type: 'datetime-local', 'aria-label': 'Send follow-up at' });
    return h('div', { class: 'panel' },
      h('h3', { class: 'tight' }, 'Email received'),
      t.inbound.length ? t.inbound.map((m) => h('div', { class: 'card' }, h('strong', {}, m.subject || '(no subject)'), h('div', { class: 'muted' }, `${fmt(m.receivedAt)} · ${m.kind.toLowerCase().replace('_', ' ')}`), h('div', { class: 'msgcell' }, m.body))) : h('p', { class: 'muted' }, 'Nothing received yet.'),
      h('h3', { class: 'tight' }, 'Automatic follow-ups'),
      t.suppressed ? h('p', { class: 'muted' }, 'This address has opted out. No follow-ups will be sent.') : [
        h('p', { class: 'muted' }, 'Sent once at the chosen time, unless they reply first, opt out, or you close the lead.'),
        h('label', {}, 'Subject', subject), h('label', {}, 'Message', body), h('label', {}, 'Send at', at),
        h('div', { class: 'actions' }, h('button', { onclick: () => {
          if (!at.value || !body.value.trim()) { status.className = 'msg err'; status.textContent = 'Enter a message and a time.'; return; }
          run(api('POST', `/api/admin/inquiries/${id}/follow-ups`, { subject: subject.value, body: body.value, sendAt: new Date(at.value).toISOString() }));
        } }, 'Schedule follow-up'))],
      status,
      t.followUps.length > 0 && h('ul', { class: 'timeline' }, t.followUps.map((f) => h('li', {}, h('strong', {}, f.status), ' ', f.subject, ' ', h('span', { class: 'muted' }, `${fmt(f.sendAt)}${f.reason ? ` · ${f.reason}` : ''}`),
        f.status === 'SCHEDULED' && h('button', { 'aria-label': `Cancel follow-up: ${f.subject}`, onclick: () => run(api('DELETE', `/api/admin/follow-ups/${f.id}`)) }, 'Cancel')))),
      h('div', { class: 'actions' }, t.suppressed
        ? h('button', { onclick: () => run(api('DELETE', `/api/admin/suppressions/${encodeURIComponent(d.email)}`)) }, 'Allow follow-ups again')
        : h('button', { class: 'danger', onclick: () => run(api('POST', '/api/admin/suppressions', { email: d.email })) }, 'Stop all follow-ups to this address')));
  }

  async function loadDetail(id) {
    const d = (await api('GET', `/api/admin/inquiries/${id}`)).data; const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
    const act = async (p) => { const r = await p; if (!r.ok) { msg.className = 'msg err'; msg.textContent = errText(r); return; } await loadList(); await loadDetail(id); };
    const note = h('textarea', { rows: 3, maxlength: 5000, 'aria-label': 'Internal note' });
    const fu = h('input', { type: 'datetime-local', 'aria-label': 'Follow-up reminder', value: d.followUpAt ? new Date(new Date(d.followUpAt).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '' });
    detail.replaceChildren(
      h('h2', { class: 'tight' }, d.name), h('p', { class: 'muted tight' }, d.email, ' · ', fmt(d.createdAt), ' · source: ', d.source),
      h('p', { class: 'msgcell' }, d.message),
      d.requirements && h('div', { class: 'card' }, h('strong', {}, 'Project requirements'), h('div', { class: 'msgcell' }, d.requirements)),
      d.attachments?.length > 0 && h('div', { class: 'card' }, h('strong', {}, `Attachments (${d.attachments.length})`),
        h('ul', {}, d.attachments.map((a) => h('li', {}, h('a', { href: `/api/admin/inquiries/${d.id}/attachments/${a.id}`, download: a.name }, a.name), ' ', h('span', { class: 'muted' }, `${a.kind.toLowerCase()} · ${(a.byteSize / 1024).toFixed(a.byteSize < 10240 ? 1 : 0)} KB · scan: ${a.scanStatus.toLowerCase()} (${a.scanEngine})`)))),
        h('p', { class: 'muted tight' }, 'Files are screened but untrusted: they download as attachments only. Open them in a sandbox if in doubt.')),
      d.projectName && h('p', {}, 'About: ', d.projectUrl ? h('a', { href: d.projectUrl, target: '_blank', rel: 'noopener' }, d.projectName) : d.projectName),
      d.starredProjects.length > 0 && h('p', {}, '⭐ Starred: ', d.starredProjects.map((p) => p.name).join(', ')),
      h('div', { class: 'toolbar' }, field('Status', h('select', { 'aria-label': 'Status', onchange: (e) => act(api('PATCH', `/api/admin/inquiries/${id}`, { status: e.target.value })) }, STATUSES.map((s) => h('option', { value: s, selected: s === d.status }, s)))),
        field('Follow-up reminder', fu), h('button', { onclick: () => act(api('PATCH', `/api/admin/inquiries/${id}`, { followUpAt: fu.value ? new Date(fu.value).toISOString() : null })) }, 'Set reminder')),
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => act(api('POST', `/api/admin/inquiries/${id}/replied`, { channel: 'email' })) }, 'Mark as replied'),
        d.convertedProjectId ? h('button', { onclick: () => goProject(d.convertedProjectId) }, 'Open converted project')
          : h('button', { onclick: async () => { const r = await api('POST', `/api/admin/inquiries/${id}/convert`); if (r.ok) goProject(r.data.projectId); else { msg.className = 'msg err'; msg.textContent = errText(r); } } }, 'Convert to draft project')),
      await replyBox(id, d, () => loadDetail(id)),
      await mailBox(id, d, () => loadDetail(id)),
      msg, h('h3', { class: 'tight' }, 'Internal notes (never visible to the sender)'), note,
      h('div', { class: 'actions' }, h('button', { onclick: () => { if (note.value.trim()) act(api('POST', `/api/admin/inquiries/${id}/notes`, { body: note.value })); } }, 'Add note')),
      d.notes.map((n) => h('div', { class: 'card' }, h('div', { class: 'muted' }, fmt(n.createdAt)), h('div', { class: 'msgcell' }, n.body))),
      h('h3', { class: 'tight' }, 'History'), h('ul', { class: 'timeline' }, d.events.map((e) => h('li', {}, h('strong', {}, label[e.type] ?? e.type), ' ', h('span', { class: 'muted' }, fmt(e.createdAt), e.type === 'STATUS' ? ` · ${e.metadata.from} → ${e.metadata.to}` : '')))));
  }

  const q = h('input', { type: 'search', placeholder: 'Search leads', 'aria-label': 'Search leads', oninput: (e) => { filters.q = e.target.value; loadList(); } });
  const st = h('select', { 'aria-label': 'Filter by status', onchange: (e) => { filters.status = e.target.value; loadList(); } }, h('option', { value: '' }, 'Any status'), STATUSES.map((s) => h('option', { value: s }, s)));
  const due = h('label', {}, h('input', { type: 'checkbox', onchange: (e) => { filters.due = e.target.checked; loadList(); } }), ' Follow-ups due');
  const unmatched = h('div', {});
  const showUnmatched = async (e) => {
    if (!e.target.open) return;
    const r = await api('GET', '/api/admin/inbound-email/unmatched');
    unmatched.replaceChildren(...(!r.ok ? [h('p', { class: 'msg err' }, errText(r))] : r.data.length ? r.data.map((m) => h('div', { class: 'card' }, h('strong', {}, m.subject || '(no subject)'), h('div', { class: 'muted' }, `${m.from} · ${fmt(m.receivedAt)}`), h('div', { class: 'msgcell' }, m.body))) : [h('p', { class: 'muted' }, 'No unmatched email.')]));
  };
  shell('inquiries', [h('h1', {}, 'Inquiries'), h('div', { class: 'toolbar' }, q, st, due), h('div', { class: 'split' }, h('div', {}, listEl), detail), h('details', { ontoggle: showUnmatched }, h('summary', {}, 'Unmatched email'), unmatched)]);
  await loadList(); if (selected) await loadDetail(selected);
}
