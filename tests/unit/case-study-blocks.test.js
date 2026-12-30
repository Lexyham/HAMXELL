import { describe, it, expect } from 'vitest';
import { validateBlock, upgradeBlock } from '../../shared/validation/blocks.js';
import { toLines, fromLines } from '../../apps/admin/public/block-lines.js';
import { SAMPLES, INVALID } from '../case-study-samples.js';

describe('case-study block validation', () => {
  for (const [type, data] of Object.entries(SAMPLES)) {
    it(`accepts valid ${type} data and reads it back unchanged`, () => {
      const first = validateBlock(type, data);
      expect(first.ok).toBe(true);
      expect(upgradeBlock(type, first.data)).toEqual({ data: first.data, recovered: false });
    });
    it(`marks broken ${type} data for repair instead of passing it on`, () => {
      for (const bad of [null, {}, { legacy: true }, ...(INVALID[type] ?? [])]) {
        expect(validateBlock(type, bad).ok).toBe(false);
        expect(upgradeBlock(type, bad).recovered).toBe(true);
      }
    });
  }
});

describe('block form lines', () => {
  it('round-trips pipes inside values', () => {
    const items = [{ label: 'A | B', value: '1', source: 'logs | dashboard' }];
    expect(fromLines(toLines(items, ['label', 'value', 'source']), ['label', 'value', 'source'])).toEqual(items);
  });
  it('keeps extra pipes in the last field and fills missing ones', () => {
    expect(fromLines('a | b | c\n\nd', ['label', 'text'])).toEqual([{ label: 'a', text: 'b | c' }, { label: 'd', text: '' }]);
  });
});
