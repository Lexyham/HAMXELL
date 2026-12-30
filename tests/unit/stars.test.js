import { describe, it, expect } from 'vitest';
import { sanitizeStars, attachedIds, compareCell, COMPARE_ROWS, MAX_SAVED } from '../../apps/web/src/scripts/stars-core.js';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const star = (n) => ({ id: id(n), name: `P${n}`, slug: `p${n}` });

describe('bookmark data', () => {
  it('keeps only id, name and slug, dropping anything resembling authorization', () => {
    expect(sanitizeStars([{ ...star(1), grant: 'secret', token: 'x' }])).toEqual([star(1)]);
  });
  it('drops junk and duplicates and caps the list', () => {
    expect(sanitizeStars([null, 'x', { id: 'nope', slug: 'a' }, star(1), star(1)])).toEqual([star(1)]);
    expect(sanitizeStars(Array.from({ length: 80 }, (_, i) => star(i)))).toHaveLength(MAX_SAVED);
    expect(sanitizeStars({})).toEqual([]);
  });
  it('attaches at most three, never the current project, and honours the visitor choice', () => {
    const list = [1, 2, 3, 4, 5].map(star);
    expect(attachedIds(list, id(1), null)).toEqual([id(2), id(3), id(4)]);
    expect(attachedIds(list, null, new Set([id(5)]))).toEqual([id(5)]);
    expect(attachedIds(list, null, new Set())).toEqual([]);
  });
  it('shows a dash for missing values and for columns that are not visible', () => {
    for (const [, read] of COMPARE_ROWS) {
      expect(compareCell({ state: 'ok' }, read)).toBe('—');
      expect(compareCell({ state: 'locked', summary: 'leak' }, read)).toBe('—');
    }
  });
});
