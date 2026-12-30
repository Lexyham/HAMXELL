import { describe, it, expect } from 'vitest';
import { referencedMediaIds, imageIdsOf } from '../../shared/validation/blocks.js';
import { layoutDiagram } from '../../apps/web/src/lib/diagram.js';
import { SAMPLES, ID } from '../case-study-samples.js';

describe('which files a block grants access to', () => {
  it('reads only the media fields of a valid block', () => {
    expect(referencedMediaIds('image', SAMPLES.image)).toEqual([ID]);
    expect(referencedMediaIds('gallery', SAMPLES.gallery)).toEqual([ID]);
    expect(referencedMediaIds('before_after', SAMPLES.before_after)).toEqual([ID, ID]);
    for (const type of ['audio', 'document', 'model']) {
      const data = { mediaId: ID, ...(type === 'document' ? { title: 'T' } : {}), ...(type === 'model' ? { alt: 'A' } : {}) };
      expect(referencedMediaIds(type, data), type).toEqual([ID]);
    }
    expect(referencedMediaIds('video', { url: 'https://example.com/v', posterMediaId: ID.toUpperCase() })).toEqual([ID]);
  });

  it('ignores ids that only appear in text, links or an invalid block', () => {
    expect(referencedMediaIds('code', { code: ID, caption: ID })).toEqual([]);
    expect(referencedMediaIds('rich_text', { text: `/media/${ID}` })).toEqual([]);
    expect(referencedMediaIds('statement', { text: ID })).toEqual([]);
    expect(referencedMediaIds('link_list', { items: [{ label: ID, url: `https://example.com/media/${ID}` }] })).toEqual([]);
    expect(referencedMediaIds('image', { mediaId: ID })).toEqual([]); // no alt text, so never rendered
    expect(referencedMediaIds('unknown', { mediaId: ID })).toEqual([]);
  });

  it('names the fields that must hold images', () => {
    expect(imageIdsOf('video', { mediaId: ID, posterMediaId: null })).toEqual([]);
    expect(imageIdsOf('document', { mediaId: ID })).toEqual([]);
    expect(imageIdsOf('image', { mediaId: ID })).toEqual([ID]);
  });
});

describe('architecture diagram layout', () => {
  const nodes = (n) => Array.from({ length: n }, (_x, i) => ({ id: `n${i}`, label: `Node ${i}` }));
  const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const check = (d) => {
    for (const a of d.nodes) {
      expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= d.width && a.y + a.h <= d.height).toBe(true);
      for (const b of d.nodes) if (a !== b) expect(overlaps(a, b)).toBe(false);
    }
    for (const e of d.edges) expect(e.path).not.toMatch(/NaN|undefined|-/);
  };

  it('places a chain top to bottom', () => {
    const d = layoutDiagram(nodes(3), [{ from: 'n0', to: 'n1', label: 'a' }, { from: 'n1', to: 'n2', label: '' }]);
    check(d);
    expect(d.nodes.map((n) => n.row)).toEqual([0, 1, 2]);
    expect(d.edges.map((e) => e.number)).toEqual([1, null]);
  });

  it('handles cycles, self links, skipped rows and the largest allowed diagram', () => {
    check(layoutDiagram(nodes(3), [{ from: 'n0', to: 'n1' }, { from: 'n1', to: 'n2' }, { from: 'n2', to: 'n0' }, { from: 'n1', to: 'n1' }, { from: 'n0', to: 'n2' }]));
    const many = Array.from({ length: 60 }, (_x, i) => ({ from: `n${i % 30}`, to: `n${(i * 7) % 30}`, label: 'x' }));
    check(layoutDiagram(nodes(30), many));
    check(layoutDiagram(nodes(30), []));
  });

  it('wraps and truncates long labels', () => {
    const [box] = layoutDiagram([{ id: 'a', label: 'word '.repeat(16).trim() }]).nodes;
    expect(box.lines).toHaveLength(3);
    expect(box.lines.every((l) => l.length <= 20)).toBe(true);
  });
});
