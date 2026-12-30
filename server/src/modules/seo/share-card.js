import { emblemMarkup, WORD_PATHS, LOCKUP_BOX } from '../../../../shared/branding/logo.js';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// eslint-disable-next-line no-control-regex
const strip = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

export function wrapText(text, maxChars, maxLines) {
  const words = strip(text).split(' ').filter(Boolean).flatMap((w) => (w.length > maxChars ? w.match(new RegExp(`.{1,${maxChars}}`, 'g')) : [w]));
  const lines = []; let cur = '';
  for (const w of words) {
    if (!cur) cur = w; else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w; else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines); const last = kept[maxLines - 1];
  kept[maxLines - 1] = (last.length > maxChars - 1 ? last.slice(0, maxChars - 1) : last).replace(/[\s.,;:!?-]+$/, '') + '…';
  return kept;
}

const LABELS = { CONCEPT: 'Concept', IN_DEVELOPMENT: 'In development', PROTOTYPE: 'Prototype', BETA: 'Beta', LIVE: 'Live', MAINTENANCE: 'Maintenance', PAUSED: 'Paused', ARCHIVED: 'Archived' };
export const lifecycleLabel = (s) => LABELS[s] ?? strip(s).toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function buildCardSvg({ name, summary, lifecycleStatus, technologies = [] }) {
  const title = wrapText(name, 20, 2);
  const tech = technologies.slice(0, 5).map((t) => strip(t).slice(0, 20)).filter(Boolean).join('  ·  ');
  const titleY = 250; const subY = titleY + title.length * 84 + 20;
  const subLines = Math.max(1, Math.min(3, Math.floor(((tech ? 528 : 590) - (subY + 40)) / 42) + 1));
  const sub = wrapText(summary, 58, subLines);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#101513"/>
<svg x="70" y="24" width="230" height="120" viewBox="${LOCKUP_BOX}">${emblemMarkup()}${WORD_PATHS.map((d) => `<path fill="#FFFFFF" fill-rule="evenodd" d="${d}"/>`).join('')}</svg>
<rect x="80" y="150" width="${Math.max(120, lifecycleLabel(lifecycleStatus).length * 15 + 40)}" height="44" rx="22" fill="none" stroke="#9A8CFF" stroke-width="2"/>
<text x="100" y="180" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#F4F1E8">${esc(lifecycleLabel(lifecycleStatus))}</text>
${title.map((l, i) => `<text x="80" y="${titleY + i * 84 + 60}" font-family="DejaVu Sans, Arial, sans-serif" font-size="72" font-weight="bold" fill="#F4F1E8">${esc(l)}</text>`).join('\n')}
${sub.map((l, i) => `<text x="80" y="${subY + i * 42 + 40}" font-family="DejaVu Sans, Arial, sans-serif" font-size="30" fill="#A7B2AA">${esc(l)}</text>`).join('\n')}
${tech ? `<text x="80" y="570" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" fill="#7F8B82">${esc(tech)}</text>` : ''}
</svg>`;
}
