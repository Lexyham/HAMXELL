// The theme contract: a mode is 'dark' or 'light'. Colours are fixed here and cannot be configured.
// Precedence: the visitor's choice in their browser, then the site default stored in 'site.theme'.
export const THEME_MODES = Object.freeze(['dark', 'light']);
export const DEFAULT_THEME = 'dark';
/** Reading stored data: anything that is not a mode (legacy colour objects, junk, nothing) means the default. */
export const normalizeTheme = (value) => (THEME_MODES.includes(value) ? value : DEFAULT_THEME);
/** Runs before first paint. A private preview shows the previewed default, not this browser's choice. */
export const THEME_INIT = "try{var m=localStorage.getItem('hx-mode');if((m==='light'||m==='dark')&&location.search.indexOf('preview=')<0)document.documentElement.dataset.mode=m}catch(e){}\n";

const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
export const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

// The approved identity. Both public and admin pages get exactly these from /theme.css.
/** @type {[string, string, string[], string, string][]} */
const ROLES = [
  // key, label, CSS custom properties, dark, light
  ['bg', 'Background', ['--bg-canvas'], '#101513', '#F4F1E8'],
  ['bg2', 'Background secondary', ['--bg-secondary'], '#151D19', '#EBE8DE'],
  ['surface', 'Surface', ['--surface-1'], '#1B2420', '#FFFFFF'],
  ['elevated', 'Surface elevated', ['--surface-2'], '#29342E', '#EAEFE8'],
  ['text', 'Primary text', ['--text-primary'], '#F4F1E8', '#17211C'],
  ['secondary', 'Secondary text', ['--text-muted'], '#A7B2AA', '#59635B'],
  ['muted', 'Muted text', ['--text-faint'], '#7F8B82', '#737C73'],
  ['border', 'Border', ['--border-subtle'], '#303C35', '#D8DCD2'],
  ['accent', 'Primary accent', ['--accent-gold', '--accent-link'], '#65E6B4', '#087B5A'],
  ['coral', 'Secondary accent', ['--accent-coral'], '#FF765E', '#D94F3B'],
  ['creative', 'Creative accent', ['--accent-blue'], '#9A8CFF', '#6657D8'],
  ['highlight', 'Highlight', ['--highlight'], '#F2C66D', '#896116'],
];
const mode = (i) => Object.freeze(Object.fromEntries(ROLES.map((r) => [r[0], r[3 + i]])));
export const APPROVED = Object.freeze({ dark: mode(0), light: mode(1) });
export const APPROVED_ROLES = ROLES.map(([key, label]) => [key, label]);

// Reporting only: the approved values are fixed, so failures are listed for the owner rather than "corrected".
export function approvedChecks() {
  return Object.entries(APPROVED).flatMap(([name, t]) => [
    ...['bg', 'bg2', 'surface', 'elevated'].flatMap((s) => ['text', 'secondary', 'muted', 'accent', 'coral', 'highlight', 'creative']
      .map((k) => ({ mode: name, fg: k, bg: s, min: k === 'creative' ? 3 : 4.5, ratio: contrast(t[k], t[s]) }))),
    { mode: name, fg: 'bg', bg: 'accent', min: 4.5, ratio: contrast(t.bg, t.accent) },
  ]).map((c) => ({ ...c, pass: c.ratio >= c.min }));
}

const block = (name) => `${ROLES.flatMap((r) => r[2].map((v) => `${v}:${APPROVED[name][r[0]]}`)).join(';')};--logo-word:${name === 'dark' ? '#FFFFFF' : '#000000'};color-scheme:${name}`;
// A section marked data-tone="light" is the counterpart of the page mode: it swaps when the mode does.
const sheet = (root, page) => `${root},${root} [data-tone=dark]{${block(page)}}\n${root} [data-tone=light]{${block(page === 'dark' ? 'light' : 'dark')}}`;
// Shared foundations: the public site and the admin read the same type, space, shape and control values.
export const FOUNDATIONS = Object.freeze({
  'font-sans': 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  'font-mono': 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
  'text-xs': '.75rem', 'text-sm': '.875rem', 'text-md': '1rem', 'text-lg': '1.125rem', 'text-xl': '1.5rem',
  'leading-ui': '1.5', 'leading-reading': '1.6',
  'space-1': '.25rem', 'space-2': '.5rem', 'space-3': '.75rem', 'space-4': '1rem', 'space-5': '1.5rem', 'space-6': '2rem',
  'radius-xs': '4px', 'radius-sm': '8px', 'radius-md': '12px', 'radius-lg': '16px', 'radius-pill': '999px', 'border-width': '1px', 'control-height': '44px',
  'content-width': '1200px', 'workspace-width': '1000px', 'measure': '68ch', 'gutter': 'clamp(1rem, 3vw, 2rem)',
});
const foundations = `:root{${Object.entries(FOUNDATIONS).map(([k, v]) => `--${k}:${v}`).join(';')}}`;
export const themeCss = (siteDefault) => [
  sheet(':root', normalizeTheme(siteDefault)),
  ...THEME_MODES.map((m) => sheet(`:root[data-mode=${m}]`, m)),
  foundations,
].join('\n') + '\n';
