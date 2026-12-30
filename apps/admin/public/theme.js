import { confirmDanger } from './widgets.js';
import { h, api, errText, fmt } from './lib.js';
import { APPROVED, APPROVED_ROLES, THEME_MODES, approvedChecks, normalizeTheme } from './theme-rules.js';

const title = (mode) => (mode === 'light' ? 'Light' : 'Dark');
const reloadColours = () => { const link = document.querySelector('link[href^="/theme.css"]'); if (link) link.href = `/theme.css?v=${Date.now()}`; };

// One owner setting (the site's default mode). The colours are fixed; a visitor's own choice wins on their device.
export function themeEditor(sh, saved) {
  let current = normalizeTheme(saved);
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const points = h('div', {});
  const say = (ok, text) => { msg.className = ok ? 'msg ok' : 'msg err'; msg.textContent = text; };
  const select = h('select', { id: 'theme-default' }, THEME_MODES.map((m) => h('option', { value: m, selected: m === current }, title(m))));
  const save = h('button', { type: 'button', class: 'primary', onclick: async () => {
    const r = await api('PUT', '/api/admin/settings/site.theme', { value: select.value });
    if (!r.ok) return say(false, errText(r));
    current = select.value; reloadColours(); loadPoints();
    return say(true, `Saved. Visitors who have not chosen a mode now see ${title(current)}.`);
  } }, 'Save default mode');
  const preview = h('button', { type: 'button', onclick: async () => {
    const tab = window.open('', '_blank');
    if (!tab) return say(false, 'Allow pop-ups to open the private preview.');
    const r = await api('POST', '/api/admin/settings/preview-link', { settings: { 'site.theme': select.value } });
    if (!r.ok) { tab.close(); return say(false, errText(r)); }
    tab.opener = null; tab.location = r.data.url;
    return say(true, 'Private preview opened. It expires automatically.');
  } }, 'Preview the website');
  const table = h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Token'), h('th', {}, 'Dark'), h('th', {}, 'Light'))),
    h('tbody', {}, APPROVED_ROLES.map(([key, label]) => h('tr', {}, h('th', { scope: 'row' }, label), h('td', {}, APPROVED.dark[key]), h('td', {}, APPROVED.light[key])))));
  const name = Object.fromEntries(APPROVED_ROLES);
  const fails = approvedChecks().filter((c) => !c.pass);

  async function loadPoints() {
    const r = await api('GET', '/api/admin/settings/site.theme/snapshots');
    points.replaceChildren(...(r.data?.length ? r.data.map((s) => {
      const mode = normalizeTheme(s.snapshot);
      const what = typeof s.snapshot === 'string' ? `${title(mode)} default` : `Older custom colours (restores as ${title(mode)}; colours kept on record)`;
      return h('div', { class: 'row' }, h('span', {}, `${fmt(s.createdAt)} · ${what}`),
        h('button', { type: 'button', 'aria-label': `Restore theme from ${fmt(s.createdAt)}`, onclick: async () => {
          if (!await confirmDanger(`Restore ${title(mode)} as the site's default mode?`, 'Restore')) return;
          const rr = await api('POST', '/api/admin/settings/site.theme/rollback', { snapshotId: s.id });
          if (!rr.ok) return say(false, errText(rr));
          current = mode; select.value = mode; reloadColours(); loadPoints();
          return say(true, `Restored: ${title(mode)} is the default.`);
        } }, 'Restore'));
    }) : [h('p', { class: 'muted' }, 'No earlier settings yet.')]));
  }
  loadPoints();
  sh('settings', [h('h1', {}, 'Theme'),
    h('p', {}, 'Choose which mode visitors see first. Anyone can switch on their own device, and that choice wins there, including in this workspace.'),
    h('label', {}, 'Default mode', select), h('div', { class: 'actions' }, save, preview), msg,
    h('h2', { class: 'mt' }, 'Approved colours (fixed)'), h('div', { class: 'panel' }, table),
    h('h2', { class: 'mt' }, 'Contrast below WCAG AA'),
    h('ul', {}, fails.map((c) => h('li', {}, `${c.mode}: ${name[c.fg]} on ${name[c.bg]}, ${c.ratio.toFixed(2)}:1`))),
    h('h2', { class: 'mt' }, 'Restore points'), points]);
}
