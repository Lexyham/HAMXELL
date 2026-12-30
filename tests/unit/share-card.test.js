import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import { wrapText, buildCardSvg, lifecycleLabel } from '../../server/src/modules/seo/share-card.js';

describe('share card', () => {
  it('wraps text and ellipsises overflow without exceeding the line width', () => {
    const lines = wrapText('one two three four five six seven eight nine ten eleven twelve', 16, 2);
    expect(lines).toHaveLength(2); expect(lines.at(-1).endsWith('…')).toBe(true); for (const l of lines) expect(l.length).toBeLessThanOrEqual(16);
    expect(wrapText('x'.repeat(100), 20, 9).every((l) => l.length <= 20)).toBe(true); expect(wrapText('', 10, 2)).toEqual([]);
  });
  it('escapes markup and control characters', () => {
    const svg = buildCardSvg({ name: '<script>alert(1)</script> & "co"', summary: 'a\u0000b', lifecycleStatus: 'IN_DEVELOPMENT', technologies: ['<b>x'] });
    expect(svg).not.toContain('<script'); expect(svg).not.toContain('<b>'); expect(svg).toContain('&lt;script&gt;'); expect(svg).toContain('In development'); expect(svg).not.toContain('\u0000');
  });
  it('never lets the summary run into the technology line', () => {
    const long = { name: 'A Considerably Longer Project Name That Needs Wrapping', summary: 'word '.repeat(80), lifecycleStatus: 'LIVE', technologies: ['Astro'] };
    const ys = (svg) => [...svg.matchAll(/y="(\d+)"[^>]*font-size="30"/g)].map((m) => Number(m[1]));
    expect(Math.max(...ys(buildCardSvg(long)))).toBeLessThan(545);
    expect(ys(buildCardSvg({ ...long, name: 'Atlas' })).length).toBe(3);
  });
  it('labels lifecycle values and renders a 1200x630 PNG', async () => {
    expect(lifecycleLabel('LIVE')).toBe('Live'); expect(lifecycleLabel('SOME_NEW_STATE')).toBe('Some new state');
    const png = await sharp(Buffer.from(buildCardSvg({ name: 'Atlas', summary: 'A working summary.', lifecycleStatus: 'LIVE', technologies: ['Astro'] }))).png().toBuffer();
    const m = await sharp(png).metadata(); expect([m.width, m.height, m.format]).toEqual([1200, 630, 'png']);
  });
});
