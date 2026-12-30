import { sortable, grip } from './widgets.js';
import { confirmDanger } from './widgets.js';
import { h, api, errText, fmt, confirmLeave } from './lib.js';
import { themeEditor } from './theme.js';
import { crudView } from './crud.js';

export async function settingsView(shell, sub = 'site') {
  const nav = h('div', { class: 'toolbar', role: 'tablist', 'aria-label': 'Settings' }, [['site', 'Site'], ['theme', 'Theme'], ['integrations', 'Integrations'], ['templates', 'Email templates']].map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(k === sub), onclick: () => confirmLeave() && settingsView(shell, k) }, l)));
  const sh = (tab, content) => shell('settings', [nav, ...content]);
  if (sub === 'templates') {
    return crudView({
      shell: sh, tab: 'settings', title: 'Email templates', intro: 'Use {{name}}, {{project}} and {{email}} as placeholders.', listUrl: '/api/admin/email-templates', itemUrl: (id) => `/api/admin/email-templates/${id}`,
      blank: { name: '', subject: '', body: '' }, fields: [{ name: 'name', label: 'Name', required: true, max: 80 }, { name: 'subject', label: 'Subject', required: true, max: 200 }, { name: 'body', label: 'Body', type: 'textarea', rows: 10, max: 10000 }],
      columns: (t) => [h('strong', {}, t.name), h('span', { class: 'muted' }, t.subject)],
    });
  }
  const { data } = await api('GET', '/api/admin/settings');
  if (sub === 'theme') return themeEditor(sh, data.settings['site.theme']);
  if (sub === 'integrations') return integrations(sh, data, () => settingsView(shell, 'integrations'));
  return siteSettings(sh, data);
}

async function siteSettings(sh, data) {
  const S = data.settings;
  const media = (await api('GET', '/api/admin/media')).data ?? [];
  const imageOptions = [{ value: '', label: '— none —' }, ...media.filter((m) => m.kind === 'IMAGE' && m.processingStatus === 'READY' && !m.isPrivate).map((m) => ({ value: m.id, label: `${m.originalName || m.id} · ${m.width ?? '?'}×${m.height ?? '?'}` }))];
  const previewReaders = {};
  const card = (key, title, build, read) => {
    const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' }); const snaps = h('div', { class: 'muted' });
    const form = h('form', { class: 'panel', onsubmit: async (e) => {
      e.preventDefault(); msg.className = 'msg'; msg.textContent = 'Saving…';
      const r = await api('PUT', `/api/admin/settings/${key}`, { value: read(form) });
      if (r.ok) { msg.className = 'msg ok'; msg.textContent = 'Saved. It is live now.'; loadSnaps(); } else { msg.className = 'msg err'; msg.textContent = errText(r); }
    } }, h('h2', { class: 'tight' }, title), build(S[key]), msg, h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, 'Save'), h('button', { type: 'button', onclick: loadSnaps }, 'Show earlier versions')), snaps);
    async function loadSnaps() {
      const r = await api('GET', `/api/admin/settings/${key}/snapshots`);
      snaps.replaceChildren(...((r.data ?? []).length ? r.data.map((s) => h('div', { class: 'row' }, h('span', {}, fmt(s.createdAt)), h('button', { type: 'button', 'aria-label': `Restore version from ${fmt(s.createdAt)}`, onclick: async () => { const rr = await api('POST', `/api/admin/settings/${key}/rollback`, { snapshotId: s.id }); if (rr.ok) { msg.className = 'msg ok'; msg.textContent = 'Restored. Reload this page to see the values.'; } else { msg.className = 'msg err'; msg.textContent = errText(rr); } } }, 'Restore'))) : [h('span', {}, 'No earlier versions yet.')]));
    }
    previewReaders[key] = () => read(form);
    return form;
  };
  const lines = (arr, fn) => arr.map(fn).join('\n');
  const nav = card('site.navigation', 'Navigation', (v) => h('label', {}, 'One link per line: Label | /path', h('textarea', { name: 'links', rows: 8 }, lines(v.links, (l) => `${l.label} | ${l.href}`))),
    (f) => ({ links: f.elements.links.value.split('\n').map((x) => x.trim()).filter(Boolean).map((x) => { const [label, href] = x.split('|').map((y) => y.trim()); return { label, href }; }) }));
  const ident = card('site.identity', 'Identity and footer', (v) => [h('label', {}, 'Site title', h('input', { name: 'title', value: v.title, maxlength: 80, required: true })), h('label', {}, 'Description', h('textarea', { name: 'description', rows: 2 }, v.description)),
    h('label', {}, 'Contact email (optional)', h('input', { name: 'contactEmail', type: 'email', value: v.contactEmail ?? '' })), h('label', {}, 'Footer text', h('input', { name: 'footerText', value: v.footerText, maxlength: 300 })),
    h('label', {}, 'Social links, one per line: Label | https://…', h('textarea', { name: 'social', rows: 4 }, lines(v.socialLinks, (l) => `${l.label} | ${l.url}`))),
    h('label', {}, 'Footer links, one per line: Label | /path', h('textarea', { name: 'footerLinks', rows: 4 }, lines(v.footerLinks ?? [], (l) => `${l.label} | ${l.href}`)))],
    (f) => ({ title: f.elements.title.value, description: f.elements.description.value, contactEmail: f.elements.contactEmail.value || null, footerText: f.elements.footerText.value, socialLinks: f.elements.social.value.split('\n').map((x) => x.trim()).filter(Boolean).map((x) => { const [label, url] = x.split('|').map((y) => y.trim()); return { label, url }; }), footerLinks: f.elements.footerLinks.value.split('\n').map((x) => x.trim()).filter(Boolean).map((x) => { const [label, href] = x.split('|').map((y) => y.trim()); return { label, href }; }) }));
  const motion = card('site.motion', 'Motion intensity', (v) => h('label', {}, 'Level', h('select', { name: 'level' }, ['FULL', 'SUBTLE', 'REDUCED'].map((o) => h('option', { value: o, selected: o === v.level }, o)))), (f) => ({ level: f.elements.level.value }));
  const NAMES = { flagship: 'Flagship work', capabilities: 'What I build', lab: 'The Lab and updates', contact: 'Contact invitation' };
  const layout = (ids, hidden = []) => ids.split(' ').map((id) => ({ id, visible: !hidden.includes(id) }));
  const PRESETS = { Showcase: layout('flagship capabilities lab contact'), 'Lab first': layout('lab flagship capabilities contact'), Services: layout('capabilities flagship contact lab'), Focused: layout('flagship contact capabilities lab', ['capabilities', 'lab']) };
  const home = card('site.home', 'Homepage layout', (v) => {
    const list = h('ol', { class: 'plain' });
    const preset = h('select', { 'aria-label': 'Layout preset', onchange: () => preset.value && draw(PRESETS[preset.value]) }, h('option', { value: '' }, 'Custom'), Object.keys(PRESETS).map((n) => h('option', { value: n }, n)));
    const match = () => { const now = JSON.stringify([...list.children].map((li) => ({ id: li.dataset.id, visible: li.querySelector('input').checked }))); preset.value = Object.keys(PRESETS).find((n) => JSON.stringify(PRESETS[n]) === now) ?? ''; };
    const move = (btn, step) => { const li = btn.closest('li'); const other = step < 0 ? li.previousElementSibling : li.nextElementSibling; if (!other) return; if (step < 0) other.before(li); else other.after(li); btn.focus(); match(); };
    const draw = (sections) => { list.replaceChildren(...sections.map(({ id, visible }) => h('li', { class: 'row-line', 'data-id': id }, grip(),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: visible, onchange: match }), `Show ${NAMES[id]}`),
      h('span', { class: 'actions' }, [[-1, '↑', 'up'], [1, '↓', 'down']].map(([step, mark, way]) => h('button', { type: 'button', 'aria-label': `Move ${NAMES[id]} ${way}`, onclick: (e) => move(e.currentTarget, step) }, mark)))))); match(); };
    sortable(list, match); draw(v.sections);
    const previewContent = h('div', {});
    const previewDialog = h('dialog', { class: 'modal' }, h('div', { class: 'row' }, h('h2', {}, 'Homepage draft preview'), h('button', { type: 'button', onclick: () => previewDialog.close() }, 'Close')), h('p', { class: 'muted' }, 'Local preview of the unsaved homepage copy and section order. This does not publish changes.'), previewContent);
    const previewDraft = () => {
      const form = list.closest('form'); if (!form) return;
      const f = form.elements;
      const sections = [...list.querySelectorAll('li[data-id]')].filter((li) => li.querySelector('input').checked).map((li) => NAMES[li.dataset.id]);
      const visual = f.heroImageMediaId.value ? h('img', { src: `/media/${f.heroImageMediaId.value}`, alt: f.heroImageAlt.value || '', width: 180, height: 180, style: 'max-width:180px;object-fit:contain' }) : h('span', { class: 'badge' }, 'HAMXELL');
      previewContent.replaceChildren(h('section', { class: 'panel' }, visual, h('p', { class: 'eyebrow muted' }, f.heroEyebrow.value), h('h1', {}, f.heroTitle.value), h('p', {}, f.heroBody.value), h('div', { class: 'cluster' }, h('span', { class: 'btn btn-primary' }, f.primaryActionLabel.value), h('span', { class: 'btn' }, f.secondaryActionLabel.value))),
        h('h3', {}, 'Visible sections'), sections.length ? h('ol', {}, sections.map((name) => h('li', {}, name))) : h('p', { class: 'muted' }, 'No sections selected. The server will reject this until at least one is visible.'));
      previewDialog.showModal();
    };
    return [h('p', { class: 'muted tight' }, 'Edit the homepage introduction and reorder or hide the existing sections. Nothing changes on the site until you save.'),
      h('label', {}, 'Hero eyebrow', h('input', { name: 'heroEyebrow', value: v.heroEyebrow, maxlength: 60 })),
      h('label', {}, 'Hero title', h('input', { name: 'heroTitle', value: v.heroTitle, maxlength: 100, required: true })),
      h('label', {}, 'Hero description', h('textarea', { name: 'heroBody', rows: 3, maxlength: 300 }, v.heroBody)),
      h('label', {}, 'Hero image', h('select', { name: 'heroImageMediaId' }, imageOptions.map((o) => h('option', { value: o.value, selected: o.value === (v.heroImageMediaId ?? '') }, o.label)))),
      h('label', {}, 'Hero image description (alt text)', h('input', { name: 'heroImageAlt', value: v.heroImageAlt, maxlength: 160 })),
      h('div', { class: 'row' }, h('label', {}, 'Primary button label', h('input', { name: 'primaryActionLabel', value: v.primaryActionLabel, maxlength: 40, required: true })), h('label', {}, 'Primary button path', h('input', { name: 'primaryActionHref', value: v.primaryActionHref, maxlength: 200, required: true }))),
      h('div', { class: 'row' }, h('label', {}, 'Secondary button label', h('input', { name: 'secondaryActionLabel', value: v.secondaryActionLabel, maxlength: 40, required: true })), h('label', {}, 'Secondary button path', h('input', { name: 'secondaryActionHref', value: v.secondaryActionHref, maxlength: 200, required: true }))),
      h('label', {}, 'Layout preset', preset), list, h('button', { type: 'button', onclick: previewDraft }, 'Preview unsaved draft'), previewDialog,
      h('button', { type: 'button', onclick: () => draw(PRESETS.Showcase) }, 'Reset to default')];
  }, (f) => ({ heroEyebrow: f.elements.heroEyebrow.value, heroTitle: f.elements.heroTitle.value, heroBody: f.elements.heroBody.value, heroImageMediaId: f.elements.heroImageMediaId.value || null, heroImageAlt: f.elements.heroImageAlt.value,
    primaryActionLabel: f.elements.primaryActionLabel.value, primaryActionHref: f.elements.primaryActionHref.value,
    secondaryActionLabel: f.elements.secondaryActionLabel.value, secondaryActionHref: f.elements.secondaryActionHref.value,
    sections: [...f.querySelectorAll('li[data-id]')].map((li) => ({ id: li.dataset.id, visible: li.querySelector('input').checked })) }));
  const maint = card('site.maintenance', 'Maintenance mode', (v) => [h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'enabled', checked: v.enabled }), ' Show the maintenance page to visitors (the admin keeps working)'), h('label', {}, 'Message', h('input', { name: 'message', value: v.message, maxlength: 300 }))],
    (f) => ({ enabled: f.elements.enabled.checked, message: f.elements.message.value }));
  const seo = card('site.seo', 'Search and sharing defaults', (v) => [h('label', {}, 'Default description', h('textarea', { name: 'defaultDescription', rows: 2 }, v.defaultDescription)), h('label', {}, 'Title suffix', h('input', { name: 'titleSuffix', value: v.titleSuffix, maxlength: 40 })),
    h('label', {}, 'Default social share image', h('select', { name: 'defaultOgImageMediaId' }, imageOptions.map((o) => h('option', { value: o.value, selected: o.value === (v.defaultOgImageMediaId ?? '') }, o.label)))),
    h('label', {}, 'Favicon image', h('select', { name: 'faviconMediaId' }, imageOptions.map((o) => h('option', { value: o.value, selected: o.value === (v.faviconMediaId ?? '') }, o.label))))],
    (f) => ({ titleSuffix: f.elements.titleSuffix.value, defaultDescription: f.elements.defaultDescription.value, defaultOgImageMediaId: f.elements.defaultOgImageMediaId.value || null, faviconMediaId: f.elements.faviconMediaId.value || null }));
  const previewMsg = h('span', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const fullPreview = h('button', { type: 'button', onclick: async () => {
    const tab = window.open('', '_blank');
    if (!tab) { previewMsg.className = 'msg err'; previewMsg.textContent = 'Allow pop-ups to open the private preview.'; return; }
    previewMsg.className = 'msg'; previewMsg.textContent = 'Preparing private website preview…';
    const settings = { 'site.theme': S['site.theme'] ?? undefined };
    for (const [key, read] of Object.entries(previewReaders)) settings[key] = read();
    const result = await api('POST', '/api/admin/settings/preview-link', { settings });
    if (result.ok) { tab.opener = null; tab.location = result.data.url; previewMsg.className = 'msg ok'; previewMsg.textContent = `Private preview link expires ${fmt(result.data.expiresAt)}. It does not publish or change saved settings.`; }
    else { tab.close(); previewMsg.className = 'msg err'; previewMsg.textContent = errText(result); }
  } }, 'Preview full website (unsaved settings)');
  sh('settings', [h('h1', {}, 'Site settings'), nav, h('div', { class: 'panel' }, h('p', { class: 'muted' }, 'Preview the actual public homepage with the unsaved values currently in these forms. The signed preview is private, expires automatically and never publishes changes.'), fullPreview, previewMsg), ident, home, motion, maint, seo]);
}

function integrations(sh, data, reload) {
  const em = data.integrations.email; const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' }); const gmsg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const provider = h('select', { name: 'provider' }, ['RESEND', 'BREVO', 'POSTMARK', 'MAILGUN', 'CLOUDFLARE', 'SMTP'].map((o) => h('option', { value: o, selected: o === em.provider }, o)));
  const emailForm = h('form', { class: 'panel', onsubmit: async (e) => {
    e.preventDefault(); msg.className = 'msg'; msg.textContent = 'Saving…'; const f = emailForm.elements;
    const r = await api('PUT', '/api/admin/settings/integrations/email', { provider: provider.value, fromEmail: f.fromEmail.value, fromName: f.fromName.value || 'HAMXELL', apiKey: f.apiKey.value, ...(f.domain.value ? { domain: f.domain.value } : {}), ...(f.accountId.value ? { accountId: f.accountId.value } : {}), ...(f.host.value ? { host: f.host.value } : {}), ...(f.port.value ? { port: Number(f.port.value) } : {}), ...(f.username.value ? { username: f.username.value } : {}) });
    if (r.ok) { f.apiKey.value = ''; msg.className = 'msg ok'; msg.textContent = 'Saved. The key is stored encrypted and is never shown again.'; } else { msg.className = 'msg err'; msg.textContent = errText(r); }
  } }, h('h2', { class: 'tight' }, 'Email delivery'), h('p', { class: 'muted' }, em.configured ? `Configured: ${em.provider} from ${em.fromEmail}. Enter a new key to replace it.` : 'Not configured. Replies cannot be sent until a provider is set up.'),
    h('label', {}, 'Provider', provider), h('label', {}, 'From email', h('input', { name: 'fromEmail', type: 'email', value: em.fromEmail ?? '', required: true })), h('label', {}, 'From name', h('input', { name: 'fromName', value: em.fromName ?? 'HAMXELL', maxlength: 80 })),
    h('label', {}, 'API key / SMTP password', h('input', { name: 'apiKey', type: 'password', autocomplete: 'off', required: true, minlength: 8 })), h('label', {}, 'Mailgun domain (Mailgun only)', h('input', { name: 'domain', value: em.domain ?? '', maxlength: 200 })),
    h('label', {}, 'Cloudflare account ID (Cloudflare only)', h('input', { name: 'accountId', value: em.accountId ?? '', maxlength: 32 })),
    h('label', {}, 'SMTP host (SMTP only)', h('input', { name: 'host', value: em.host ?? '', maxlength: 253 })),
    h('label', {}, 'SMTP port (SMTP only)', h('select', { name: 'port' }, ['', '465', '587', '2525', '25'].map((o) => h('option', { value: o, selected: o === String(em.port ?? '') }, o || '—')))),
    h('label', {}, 'SMTP username (SMTP only)', h('input', { name: 'username', value: em.username ?? '', maxlength: 254, autocomplete: 'off' })), msg,
    h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, 'Save provider'), em.configured && h('button', { type: 'button', class: 'danger', onclick: async () => { if (await confirmDanger('Remove the email provider?', 'Remove')) { await api('DELETE', '/api/admin/settings/integrations/email'); reload(); } } }, 'Remove')));
  const gForm = h('form', { class: 'panel', onsubmit: async (e) => {
    e.preventDefault(); const t = gForm.elements.token; const r = await api('PUT', '/api/admin/settings/integrations/github', { token: t.value });
    if (r.ok) { t.value = ''; gmsg.className = 'msg ok'; gmsg.textContent = 'Saved encrypted.'; } else { gmsg.className = 'msg err'; gmsg.textContent = errText(r); }
  } }, h('h2', { class: 'tight' }, 'GitHub import token'), h('p', { class: 'muted' }, data.integrations.githubConfigured ? 'A token is stored. Enter a new one to replace it.' : 'Optional. Needed only for private repositories or higher rate limits. Use a read-only token.'),
    h('label', {}, 'Token', h('input', { name: 'token', type: 'password', autocomplete: 'off', required: true, minlength: 8 })), gmsg, h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, 'Save token')));
  const amsg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const aForm = h('form', { class: 'panel', onsubmit: async (e) => {
    e.preventDefault(); const f = aForm.elements; amsg.className = 'msg'; amsg.textContent = 'Saving…';
    const body = { primary: f.primary.value };
    for (const k of ['geminiKey', 'openaiKey', 'geminiModel', 'openaiModel']) if (f[k].value.trim()) body[k] = f[k].value.trim();
    const r = await api('PUT', '/api/admin/settings/integrations/ai', body);
    if (r.ok) { f.geminiKey.value = ''; f.openaiKey.value = ''; amsg.className = 'msg ok'; amsg.textContent = 'Saved. Keys are stored encrypted and never shown again.'; } else { amsg.className = 'msg err'; amsg.textContent = errText(r); }
  } }, h('h2', { class: 'tight' }, 'AI writing assistant'),
    h('p', { class: 'muted' }, data.integrations.aiConfigured ? 'Configured. Saving replaces all stored AI keys, so enter every key you want to keep.' : 'Not configured. Add a Gemini key, an OpenAI key, or both. If the first provider is rate limited or down, the other is used.'),
    h('label', {}, 'Preferred provider', h('select', { name: 'primary' }, ['gemini', 'openai'].map((o) => h('option', { value: o }, o)))),
    h('label', {}, 'Gemini API key', h('input', { name: 'geminiKey', type: 'password', autocomplete: 'off', minlength: 10 })),
    h('label', {}, 'Gemini model (optional)', h('input', { name: 'geminiModel', maxlength: 64, placeholder: 'gemini-2.5-flash' })),
    h('label', {}, 'OpenAI API key (fallback)', h('input', { name: 'openaiKey', type: 'password', autocomplete: 'off', minlength: 10 })),
    h('label', {}, 'OpenAI model (optional)', h('input', { name: 'openaiModel', maxlength: 64, placeholder: 'gpt-4.1-mini' })), amsg,
    h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, 'Save AI settings'), data.integrations.aiConfigured && h('button', { type: 'button', class: 'danger', onclick: async () => { if (await confirmDanger('Remove the stored AI keys?', 'Remove')) { await api('DELETE', '/api/admin/settings/integrations/ai'); reload(); } } }, 'Remove')));
  const imsg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const iState = h('p', { class: 'muted' }, 'Checking…');
  const iProvider = h('select', { name: 'provider' }, ['MAILGUN', 'SIGNED_JSON'].map((o) => h('option', { value: o }, o)));
  const iForm = h('form', { class: 'panel', onsubmit: async (e) => {
    e.preventDefault(); const f = iForm.elements; imsg.className = 'msg'; imsg.textContent = 'Saving…';
    const r = await api('PUT', '/api/admin/settings/integrations/inbound-email', { provider: iProvider.value, address: f.address.value, signingKey: f.signingKey.value });
    if (r.ok) { f.signingKey.value = ''; imsg.className = 'msg ok'; imsg.textContent = 'Saved. The signing key is stored encrypted.'; } else { imsg.className = 'msg err'; imsg.textContent = errText(r); }
  } }, h('h2', { class: 'tight' }, 'Inbound email'), iState,
    h('p', { class: 'muted' }, `Point your mail provider at ${location.origin}/api/v1/webhooks/inbound-email.`),
    h('label', {}, 'Format', iProvider), h('label', {}, 'Inbound address (used as Reply-To)', h('input', { name: 'address', type: 'email', required: true, maxlength: 254 })),
    h('label', {}, 'Signing key', h('input', { name: 'signingKey', type: 'password', autocomplete: 'off', required: true, minlength: 24, maxlength: 300 })), imsg,
    h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, 'Save inbound email'), h('button', { type: 'button', class: 'danger', onclick: async () => { if (await confirmDanger('Turn off inbound email? Scheduled follow-ups will fail.', 'Turn off')) { await api('DELETE', '/api/admin/settings/integrations/inbound-email'); reload(); } } }, 'Turn off')));
  api('GET', '/api/admin/settings/integrations/inbound-email').then((r) => {
    const s = r.data ?? {};
    iState.textContent = s.configured ? `Configured: ${s.provider} at ${s.address}. Enter a key to replace the settings.` : 'Not configured. Automatic follow-ups need this so recipients can opt out.';
    if (s.configured) { iProvider.value = s.provider; iForm.elements.address.value = s.address; }
  });
  sh('settings', [h('h1', {}, 'Integrations'), emailForm, iForm, gForm, aForm]);
}
