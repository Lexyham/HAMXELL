// Pure decisions for drag-to-dismiss (blueprint: drawers follow the pointer 1:1 and close past 30%).
export const DISMISS_RATIO = 0.3;
export const SLOP = 8;

/** 'pending' until the pointer has moved enough, then 'drag' if it clearly heads toward dismissal, else 'ignore'. */
export function dragIntent(dx, dy, axis, direction) {
  if (Math.hypot(dx, dy) < SLOP) return 'pending';
  const along = (axis === 'x' ? dx : dy) * direction;
  const across = Math.abs(axis === 'x' ? dy : dx);
  return along > 0 && along > across * 1.2 ? 'drag' : 'ignore';
}
export const dragOffset = (delta, direction) => Math.max(0, delta * direction);
export const shouldDismiss = (offset, size) => size > 0 && offset > size * DISMISS_RATIO;
export const outsideRect = (x, y, r) => x < r.left || x > r.right || y < r.top || y > r.bottom;
