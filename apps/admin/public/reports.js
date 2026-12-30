import { h, api, errText } from './lib.js';

const NAMES = { pageViews: 'Page views', projectViews: 'Project views', stars: 'Stars', unstars: 'Unstars', inquiryOpens: 'Inquiry forms opened', inquiriesReceived: 'Inquiries received', reactions: 'Reactions', announcementImpressions: 'Announcement shows', announcementClicks: 'Announcement clicks', projectClicks: 'Project card clicks' };
const VITAL_NAMES = { LCP: 'Largest contentful paint', FCP: 'First contentful paint', INP: 'Interaction to next paint', CLS: 'Cumulative layout shift', TTFB: 'Time to first byte' };
const pct = (v) => (v === null || v === undefined ? 'n/a' : `${v}%`);
const vitalValue = (m, v) => (v === null || v === undefined ? 'n/a' : m === 'CLS' ? String(Math.round(v * 1000) / 1000) : `${Math.round(v)} ms`);
const RATING = { good: 'Good', 'needs-improvement': 'Needs work', poor: 'Poor' };
const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const countryName = (code) => (code === 'unknown' ? 'Unknown' : regionNames.of(code) ?? code);
const table = (heads, rows) => h('div', { class: 'scroll-x' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map((t) => h('th', {}, t)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c)))))));

function bars(series, key) {
  const max = Math.max(1, ...series.map((d) => d[key] ?? 0));
  return h('div', { class: 'bars', role: 'img', 'aria-label': `${NAMES[key === 'PROJECT_VIEW' ? 'projectViews' : 'pageViews']} per day` }, series.map((d) => h('div', { class: 'bar', title: `${d.day}: ${d[key] ?? 0}`, 'data-h': String(Math.round(((d[key] ?? 0) / max) * 100)) })));
}

export async function reportsView(shell) {
  const state = { preset: '7d', compare: true, from: '', to: '' };
  const out = h('div', {});
  async function load() {
    out.replaceChildren(h('p', { class: 'muted', role: 'status', 'aria-live': 'polite' }, 'Loading analytics report…'));
    const qs = new URLSearchParams(); if (state.from && state.to) { qs.set('from', state.from); qs.set('to', state.to); } else qs.set('preset', state.preset); if (state.compare) qs.set('compare', 'true');
    const r = await api('GET', `/api/admin/analytics/report?${qs}`);
    if (!r.ok) { out.replaceChildren(h('p', { class: 'msg err', role: 'alert' }, errText(r)), h('button', { type: 'button', onclick: load }, 'Retry')); return; }
    const d = r.data;
    const change = (k) => { const c = d.changePercent?.[k]; return c === undefined ? '' : c === null ? ' (new)' : ` (${c > 0 ? '+' : ''}${c}%)`; };
    out.replaceChildren(
      h('p', { class: 'muted' }, `${d.range.from} to ${d.range.to} (${d.range.days} days)${d.previous ? ` · compared with ${d.previous.range.from} to ${d.previous.range.to}` : ''}`),
      h('div', { class: 'cards' }, Object.entries(NAMES).map(([k, label]) => h('div', { class: 'card' }, h('b', {}, d.totals[k]), h('span', { class: 'muted' }, label + change(k))))),
      h('h2', {}, 'Daily activity trends'), h('p', { class: 'muted' }, 'Project views'), bars(d.series, 'PROJECT_VIEW'), h('p', { class: 'muted' }, 'Page views'), bars(d.series, 'PAGE_VIEW'), h('p', { class: 'muted' }, 'Stars'), bars(d.series, 'STAR'), h('p', { class: 'muted' }, 'Inquiry opens'), bars(d.series, 'INQUIRY_OPEN'), h('h2', {}, 'Devices'), h('p', {}, Object.entries(d.devices).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'No data'),
      h('h2', {}, 'Countries'), Object.keys(d.countries).length ? table(['Country', 'Events'], Object.entries(d.countries).sort((a, b) => b[1] - a[1]).map(([k, v]) => [countryName(k), v])) : h('p', { class: 'muted' }, 'No data'),
      h('h2', {}, 'Where visits start'), h('p', {}, Object.entries(d.sources).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'No data'),
      h('h2', {}, 'Restricted access funnel'), table(['Stage', 'Events'], [['Switch activations', d.gate.switchActivations], ['Warning page views', d.gate.warningPageViews], ['Acknowledgements / grants', d.gate.acknowledgementsAndGrants], ['Returns to standard', d.gate.returnsToStandard]]),
      h('h2', {}, 'Top projects'), d.mostClickedProject ? h('p', {}, `Most clicked from the project lists: ${d.mostClickedProject.name} (${d.mostClickedProject.clicks}).`) : h('p', { class: 'muted' }, 'No project card clicks in this range.'),
      h('h2', {}, 'Most saved projects'),
      d.savedProjects.length ? table(['Project', 'Times starred', 'Attached to inquiries'], d.savedProjects.map((p) => [p.name, p.stars, p.attached])) : h('p', { class: 'muted' }, 'Nothing was starred in this range.'),
      h('h2', {}, 'Reactions by content'),
      d.reactionBreakdown.length ? table(['Content', 'Reaction', 'Count'], d.reactionBreakdown.map((r) => [r.targetType.replaceAll('_', ' ').toLowerCase(), r.reactionType === 'FIRE' ? '🔥' : '👍', r.count])) : h('p', { class: 'muted' }, 'No reactions in this range.'),
      h('h2', {}, 'Project performance'),
      d.topProjects.length ? table(['Project', 'Views', 'Clicks', 'Stars', 'Star rate', 'Inquiry opens', 'Open rate', 'Inquiries sent', 'Conversion rate'], d.topProjects.map((p) => [p.name, p.views, p.clicks, p.stars, pct(p.starRate), p.opens, pct(p.conversionRate), p.inquiries, pct(p.submissionRate)])) : h('p', { class: 'muted' }, 'No project activity in this range.'),
      h('h2', {}, 'Announcements'), d.announcements.length ? table(['Announcement', 'Shown', 'Clicks', 'Click-through'], d.announcements.map((a) => [a.caption, a.impressions, a.clicks, pct(a.clickThroughRate)])) : h('p', { class: 'muted' }, 'No announcement activity in this range.'),
      h('h2', {}, 'Page speed (75th percentile)'),
      Object.values(d.webVitals).some((v) => v.samples > 0) ? table(['Measure', 'Value', 'Rating', 'Samples'], Object.entries(d.webVitals).map(([m, v]) => [`${m} · ${VITAL_NAMES[m]}`, vitalValue(m, v.p75), v.rating ? RATING[v.rating] : 'n/a', v.samples])) : h('p', { class: 'muted' }, 'No page speed samples in this range.'),
      h('h3', {}, 'Slowest pages'), d.slowPages.length ? table(['Page', 'LCP (p75)', 'Samples'], d.slowPages.map((x) => [x.path, vitalValue('LCP', x.lcpP75), x.samples])) : h('p', { class: 'muted' }, 'No slow pages found.'),
      h('p', { class: 'muted' }, d.note));
    out.querySelectorAll('.bar').forEach((b) => b.style.setProperty('height', `${Math.max(2, Number(b.dataset.h))}%`));
  }
  const presets = h('div', { class: 'toolbar', role: 'group', 'aria-label': 'Range' }, [['today', 'Today'], ['7d', '7 days'], ['30d', '30 days']].map(([k, l]) => h('button', { 'aria-pressed': String(state.preset === k), onclick: (e) => { state.preset = k; state.from = state.to = ''; presets.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.target))); load(); } }, l)));
  const from = h('input', { type: 'date', 'aria-label': 'From' }); const to = h('input', { type: 'date', 'aria-label': 'To' });
  shell('reports', [h('h1', {}, 'Reports'), presets, h('div', { class: 'toolbar' }, h('label', {}, 'From', from), h('label', {}, 'To', to), h('button', { onclick: () => { state.from = from.value; state.to = to.value; if (!state.from || !state.to) { out.replaceChildren(h('p', { class: 'msg err', role: 'alert' }, 'Choose both a start and end date.')); return; } if (state.from > state.to) { out.replaceChildren(h('p', { class: 'msg err', role: 'alert' }, 'Start date must be on or before end date.')); return; } load(); } }, 'Apply dates'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: true, onchange: (e) => { state.compare = e.target.checked; load(); } }), ' Compare with the previous period')), out]);
  await load();
}

export async function opsView(shell) {
  const jobs = (await api('GET', '/api/admin/jobs')).data; const media = (await api('GET', '/api/admin/media')).data ?? []; const orphans = (await api('GET', '/api/admin/media/unreferenced')).data.ids;
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const kind = h('select', { 'aria-label': 'Filter media by type' }, [['', 'All media'], ['IMAGE', 'Images'], ['VIDEO', 'Video'], ['AUDIO', 'Audio'], ['DOCUMENT', 'Documents'], ['MODEL', '3D models']].map(([value, label]) => h('option', { value }, label)));
  const search = h('input', { type: 'search', placeholder: 'Search files', 'aria-label': 'Search media files' });
  const mediaList = h('div', {});
  const renderMedia = () => {
    const q = search.value.trim().toLowerCase();
    const rows = media.filter((m) => (!kind.value || m.kind === kind.value) && (!q || `${m.originalName} ${m.altText} ${m.mimeType} ${m.id}`.toLowerCase().includes(q)));
    mediaList.replaceChildren(rows.length ? table(['File', 'Type', 'Status', 'Size', 'Details', 'Use', ''], rows.map((m) => {
      const details = m.durationMs ? `${Math.round(m.durationMs / 1000)} sec` : m.width && m.height ? `${m.width} × ${m.height}` : m.meta?.pages ? `${m.meta.pages} page(s)` : m.meta?.format?.toUpperCase() || m.mimeType;
      return [h('span', {}, m.originalName || m.altText || m.id.slice(0, 8), h('div', { class: 'muted' }, m.altText || m.id)), m.kind, m.processingStatus,
        `${Math.ceil(m.byteSize / 1024)} KB`, details, orphans.includes(m.id) ? 'Unused' : 'In use',
        h('a', { href: `/api/admin/media/${m.id}/raw`, target: '_blank', rel: 'noopener noreferrer' }, 'Download')];
    })) : h('p', { class: 'muted' }, 'No matching media files.'));
  };
  kind.addEventListener('change', renderMedia); search.addEventListener('input', renderMedia); renderMedia();
  shell('ops', [h('h1', {}, 'Operations'), h('h2', {}, 'Background jobs'), h('div', { class: 'cards' }, ['QUEUED', 'RUNNING', 'DONE', 'DEAD'].map((s) => h('div', { class: 'card' }, h('b', {}, jobs.counts[s] ?? 0), h('span', { class: 'muted' }, s)))),
    jobs.items.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Job', 'Status', 'Attempts', 'Last error', ''].map((t) => h('th', {}, t)))), h('tbody', {}, jobs.items.slice(0, 30).map((j) => h('tr', {}, h('td', {}, j.kind), h('td', {}, j.status), h('td', {}, `${j.attempts}/${j.maxAttempts}`), h('td', { class: 'muted' }, j.lastError ?? ''),
      h('td', {}, j.status === 'DEAD' && h('button', { onclick: async () => { const r = await api('POST', `/api/admin/jobs/${j.id}/retry`, {}); msg.className = r.ok ? 'msg ok' : 'msg err'; msg.textContent = r.ok ? 'Queued again.' : errText(r); } }, 'Retry')))))) : h('p', { class: 'muted' }, 'No jobs yet.'), msg,
    h('h2', {}, 'Media library'), h('p', { class: 'muted' }, `${media.length} file(s). ${orphans.length} not used anywhere.`), h('div', { class: 'toolbar' }, kind, search), mediaList]);
}
