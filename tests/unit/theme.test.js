import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { SETTING_SCHEMAS } from '../../shared/validation/cms.js';
import { APPROVED, FOUNDATIONS, contrast, normalizeTheme, themeCss } from '../../shared/validation/theme.js';

const schema = SETTING_SCHEMAS['site.theme'];
const legacy = { bg: '#07080A', gold: '#F5AE00' };

describe('theme contract', () => {
  it('accepts only the two modes', () => {
    for (const ok of ['dark', 'light']) expect(schema.safeParse(ok).success).toBe(true);
    for (const bad of [legacy, 'DARK', 'auto', 'system', '', null, 1, ['dark']]) expect(schema.safeParse(bad).success).toBe(false);
  });
  it('reads legacy, missing and junk values as the default', () => {
    for (const v of [legacy, undefined, null, 'auto']) expect(normalizeTheme(v)).toBe('dark');
    expect(normalizeTheme('light')).toBe('light');
  });
  it('emits the twelve approved pairs, follows the site default and swaps section tones', () => {
    expect(Object.keys(APPROVED.dark)).toHaveLength(12);
    expect(themeCss(legacy)).toBe(themeCss('dark'));
    expect(themeCss('dark')).not.toMatch(/F5AE00|07080A|prefers-color-scheme/);
    expect(themeCss('light')).toMatch(/^:root,:root \[data-tone=dark\]\{--bg-canvas:#F4F1E8/);
    expect(themeCss('light')).toMatch(/:root \[data-tone=light\]\{--bg-canvas:#101513/);
    expect(themeCss('light')).toMatch(/:root\[data-mode=dark\],:root\[data-mode=dark\] \[data-tone=dark\]\{--bg-canvas:#101513/);
  });
  it('computes contrast', () => expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 0));
  it('gives both interfaces one set of foundations and no one-off shapes or colours', () => {
    const css = themeCss('dark');
    for (const name of Object.keys(FOUNDATIONS)) expect(css).toContain(`--${name}:`);
    for (const file of ['apps/web/src/styles/global.css', 'apps/admin/public/admin.css']) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(/border[a-z-]*radius:[^;}]*\d(?:\d)?px/);
      expect(source, file).not.toMatch(/rgba?\(\s*40\s*,\s*101\s*,\s*245|ui-sans-serif,system-ui,sans-serif;/);
      expect(source, file).toContain('var(--radius-md)');
      expect(source, file).toContain('var(--space-4)');
    }
  });
});
