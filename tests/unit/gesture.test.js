import { describe, it, expect } from 'vitest';
import { dragIntent, dragOffset, shouldDismiss, outsideRect } from '../../apps/web/src/scripts/gesture-core.js';

describe('drag-to-dismiss decisions', () => {
  it('closes only past 30% of the drawer', () => {
    expect(shouldDismiss(120, 400)).toBe(false);
    expect(shouldDismiss(121, 400)).toBe(true);
    expect(shouldDismiss(50, 0)).toBe(false);
  });
  it('leaves scrolling, diagonal and wrong-way movement alone', () => {
    expect(dragIntent(3, 3, 'x', 1)).toBe('pending');
    expect(dragIntent(4, 40, 'x', 1)).toBe('ignore');
    expect(dragIntent(20, 19, 'x', 1)).toBe('ignore');
    expect(dragIntent(-40, 0, 'x', 1)).toBe('ignore');
    expect(dragIntent(40, 5, 'x', 1)).toBe('drag');
    expect(dragIntent(2, -40, 'y', -1)).toBe('drag');
  });
  it('follows 1:1 in the dismiss direction only', () => {
    expect(dragOffset(75, 1)).toBe(75);
    expect(dragOffset(-75, 1)).toBe(0);
    expect(dragOffset(-75, -1)).toBe(75);
  });
  it('tells the backdrop from the dialog', () => {
    const r = { left: 100, right: 200, top: 0, bottom: 100 };
    expect(outsideRect(99, 50, r)).toBe(true);
    expect(outsideRect(101, 50, r)).toBe(false);
  });
});
