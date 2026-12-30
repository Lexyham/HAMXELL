export const TIMING = Object.freeze({
  ignite: [0, 0.4],
  petals: [0.4, 0.9],
  lockup: [0.9, 1.4],
  hold: [1.4, 1.7],
  part: [1.7, 2.2],
  total: 2.2,
  repeatHeaderDraw: 0.5,
});

export function shouldPlayIntro({ pathname, reducedMotion }) {
  return pathname === '/' && !reducedMotion;
}

export function particleCount({ saveData = false, cores = 8 } = {}) {
  if (saveData) return 0;
  return cores <= 4 ? 28 : 64;
}

export function makeParticles(count, rand = Math.random) {
  return Array.from({ length: count }, (_, i) => ({
    lane: rand(),
    delay: rand() * 0.45,
    speed: 0.55 + rand() * 0.45,
    size: 0.8 + rand() * 1.8,
    drift: (rand() - 0.5) * 0.08,
    gold: i % 3 === 0,
  }));
}

export function particleState(p, progress, width, height) {
  const local = (progress - p.delay) / (1 - p.delay);
  if (local <= 0 || local >= 1) return null;
  const x = (local * p.speed * 1.25 - 0.1) * width;
  const y = (0.3 + p.lane * 0.4 + p.drift * local) * height;
  const alpha = Math.sin(Math.PI * local);
  return { x, y, alpha, size: p.size };
}

export function phaseAt(t) {
  if (t < TIMING.ignite[1]) return 'ignite';
  if (t < TIMING.petals[1]) return 'petals';
  if (t < TIMING.lockup[1]) return 'lockup';
  if (t < TIMING.hold[1]) return 'hold';
  if (t < TIMING.total) return 'part';
  return 'done';
}
