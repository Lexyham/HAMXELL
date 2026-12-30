// Pure bookmark and comparison logic (no DOM), shared by the browser code and unit tests.
export const MAX_SAVED = 50;
export const MAX_ATTACHED = 3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Keeps only id, name and slug, so nothing else (tokens, grants) can ever persist in bookmark data. */
export function sanitizeStars(value) {
  const seen = new Set(); const out = [];
  for (const x of Array.isArray(value) ? value : []) {
    if (!x || typeof x.id !== 'string' || !UUID.test(x.id) || seen.has(x.id) || typeof x.slug !== 'string') continue;
    seen.add(x.id); out.push({ id: x.id, name: String(x.name ?? x.slug).slice(0, 200), slug: x.slug.slice(0, 200) });
  }
  return out.slice(-MAX_SAVED);
}

/** Saved projects that can be attached to an inquiry: never the project the inquiry is already about. */
export const attachable = (list, currentId) => list.filter((s) => s.id !== currentId);
/** `chosen` is null until the visitor touches a checkbox; then their choice wins. */
export const attachedIds = (list, currentId, chosen) => attachable(list, currentId).map((s) => s.id).filter((id, i) => (chosen ? chosen.has(id) : i < MAX_ATTACHED)).slice(0, MAX_ATTACHED);

const words = (v) => (v ? String(v).replaceAll('_', ' ').toLowerCase() : '');
const dash = (v) => (v === null || v === undefined || v === '' ? '—' : String(v));
export const COMPARE_ROWS = [
  ['Status', (p) => words(p.lifecycleStatus)], ['Project type', (p) => words(p.projectType)], ['Category', (p) => p.category],
  ['Technologies', (p) => (p.technologies ?? []).join(', ')], ['Release year', (p) => p.releaseYear],
  ['Capabilities', (p) => (p.capabilities ?? []).join(', ')], ['Summary', (p) => p.summary],
];
export const compareCell = (item, read) => (item.state === 'ok' ? dash(read(item)) : '—');
