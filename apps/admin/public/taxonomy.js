import { confirmDanger } from './widgets.js';
import { h, api, errText } from './lib.js';

const KINDS = [['categories', 'Categories'], ['technologies', 'Technologies'], ['tags', 'Tags']];
const ONE = { categories: 'category', technologies: 'technology', tags: 'tag' };

export function suggestChips(input, entries, limit = 12) {
  const wrap = h('div', { class: 'chips', 'aria-label': 'Suggestions' });
  const current = () => new Set(input.value.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
  const render = () => {
    const have = current();
    const left = entries.filter((e) => !have.has(e.name.toLowerCase())).slice(0, limit);
    wrap.replaceChildren(...left.map((e) => h('button', { type: 'button', class: 'chip', onclick: () => {
      const parts = input.value.split(',').map((x) => x.trim()).filter(Boolean);
      input.value = (input.dataset.single ? [e.name] : [...parts, e.name]).join(', '); render();
    } }, `+ ${e.name}`)));
  };
  input.addEventListener('input', render); render();
  return wrap;
}

export async function loadTaxonomy() {
  const r = await api('GET', '/api/admin/taxonomy');
  const by = (list) => [...(list ?? [])].sort((a, b) => b.usage - a.usage || a.name.localeCompare(b.name));
  return r.ok ? { categories: by(r.data.categories), tags: by(r.data.tags), technologies: by(r.data.technologies) } : { categories: [], tags: [], technologies: [] };
}

export async function taxonomyView(shell, kind = 'categories') {
  const data = await api('GET', `/api/admin/taxonomy/${kind}`);
  const items = data.ok ? data.data : [];
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const say = (text, ok = false) => { msg.className = ok ? 'msg ok' : 'msg err'; msg.textContent = text; };
  const reload = () => taxonomyView(shell, kind);

  const nav = h('div', { class: 'toolbar', role: 'tablist', 'aria-label': 'Taxonomy' }, KINDS.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(k === kind), onclick: () => taxonomyView(shell, k) }, l)));

  const addName = h('input', { 'aria-label': `New ${ONE[kind]} name`, maxlength: 60, required: true });
  const addForm = h('form', { class: 'row', onsubmit: async (e) => {
    e.preventDefault(); const r = await api('POST', `/api/admin/taxonomy/${kind}`, { name: addName.value });
    if (!r.ok) return say(errText(r)); await reload();
  } }, h('label', {}, `Add a ${ONE[kind]}`, addName), h('button', { class: 'primary', type: 'submit' }, 'Add'));

  const row = (it) => {
    const name = h('input', { value: it.name, maxlength: 60, 'aria-label': `Name of ${it.name}` });
    const desc = kind === 'tags' ? null : h('input', { value: it.description, maxlength: 300, 'aria-label': `Description of ${it.name}` });
    const target = h('select', { 'aria-label': `Merge ${it.name} into` }, [h('option', { value: '' }, 'Merge into…'), ...items.filter((o) => o.id !== it.id).map((o) => h('option', { value: o.id }, o.name))]);
    return h('li', { class: 'panel taxonomy-row' },
      h('div', { class: 'row' }, h('label', {}, 'Name', name), desc && h('label', {}, 'Description', desc)),
      h('p', { class: 'muted' }, `${it.usage} project${it.usage === 1 ? '' : 's'} · /${it.slug}`),
      h('div', { class: 'actions' },
        h('button', { class: 'primary', type: 'button', onclick: async () => {
          const body = { expectedRevision: it.revision, ...(name.value !== it.name ? { name: name.value } : {}), ...(desc && desc.value !== it.description ? { description: desc.value } : {}) };
          const r = await api('PATCH', `/api/admin/taxonomy/${kind}/${it.id}`, body);
          if (!r.ok) return say(r.error?.code === 'REVISION_CONFLICT' ? 'Changed elsewhere. Reload and try again.' : errText(r)); await reload();
        } }, 'Save'),
        target,
        h('button', { type: 'button', onclick: async () => {
          if (!target.value) return say('Choose where to merge it into first.');
          if (!await confirmDanger(`Merge "${it.name}" into the chosen entry? Projects using it switch over, and "${it.name}" is removed.`, 'Merge')) return;
          const r = await api('POST', `/api/admin/taxonomy/${kind}/${it.id}/merge`, { intoId: target.value });
          if (!r.ok) return say(errText(r)); await reload();
        } }, 'Merge'),
        h('button', { type: 'button', class: 'danger', onclick: async () => {
          const force = it.usage > 0;
          if (!await confirmDanger(force ? `"${it.name}" is used by ${it.usage} project(s). Delete it and remove it from them?` : `Delete "${it.name}"?`, 'Delete')) return;
          const r = await api('DELETE', `/api/admin/taxonomy/${kind}/${it.id}${force ? '?force=true' : ''}`);
          if (!r.ok) return say(errText(r)); await reload();
        } }, 'Delete')));
  };

  shell('content', [nav, h('h1', {}, 'Categories, technologies and tags'),
    h('p', { class: 'muted' }, 'Renaming changes the name on every project that uses it. Merging moves projects to another entry. New names typed in a project are added here automatically.'),
    addForm, msg, items.length ? h('ul', { class: 'list taxonomy-list' }, items.map(row)) : h('p', { class: 'muted' }, 'Nothing here yet. Entries appear when you add them or save a project that uses them.')]);
}
