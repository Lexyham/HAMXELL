export const STALE_AFTER_MS = 30_000;

const isNil = (v) => v === null || v === undefined;

export function workerStatus({ started, lastTickAt, oldestQueuedAt }, now = Date.now(), staleAfterMs = STALE_AFTER_MS) {
  if (!started) return { running: false, healthy: true, lastTickAgeSeconds: null, oldestQueuedAgeSeconds: null };
  const tickAge = isNil(lastTickAt) ? null : Math.max(0, now - lastTickAt);
  const queuedAge = isNil(oldestQueuedAt) ? null : Math.max(0, now - oldestQueuedAt);
  const ticking = !isNil(tickAge) && tickAge <= staleAfterMs;
  const backlogged = !isNil(queuedAge) && queuedAge > 10 * 60_000;
  return {
    running: true,
    healthy: ticking && !backlogged,
    lastTickAgeSeconds: isNil(tickAge) ? null : Math.round(tickAge / 1000),
    oldestQueuedAgeSeconds: isNil(queuedAge) ? null : Math.round(queuedAge / 1000),
  };
}
