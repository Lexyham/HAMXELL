import { describe, it, expect } from 'vitest';
import { TIMING, shouldPlayIntro, particleCount, makeParticles, particleState, phaseAt } from '../../apps/web/src/scripts/intro-core.js';

const seeded = (seed) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };

describe('opening sequence timing (blueprint Part A)', () => {
  it('runs about 2.2 seconds with the three specified phases in order', () => {
    expect(TIMING.total).toBe(2.2);
    expect(TIMING.ignite).toEqual([0, 0.4]);
    expect(TIMING.petals).toEqual([0.4, 0.9]);
    expect(TIMING.lockup).toEqual([0.9, 1.4]);
    expect(TIMING.part[1]).toBe(TIMING.total);
    expect(TIMING.repeatHeaderDraw).toBe(0.5);
  });
  it('reports the phase for a point in time', () => {
    expect(phaseAt(0)).toBe('ignite');
    expect(phaseAt(0.5)).toBe('petals');
    expect(phaseAt(1.0)).toBe('lockup');
    expect(phaseAt(1.5)).toBe('hold');
    expect(phaseAt(2.0)).toBe('part');
    expect(phaseAt(2.2)).toBe('done');
  });
});

describe('who sees the intro', () => {
  it('plays on every home page load unless reduced motion is requested', () => {
    expect(shouldPlayIntro({ pathname: '/', reducedMotion: false })).toBe(true);
    expect(shouldPlayIntro({ pathname: '/', reducedMotion: false })).toBe(true);
    expect(shouldPlayIntro({ pathname: '/', reducedMotion: true })).toBe(false);
    expect(shouldPlayIntro({ pathname: '/projects', reducedMotion: false })).toBe(false);
  });
});

describe('particle sweep', () => {
  it('uses fewer particles on weak devices and none when data saving is on', () => {
    expect(particleCount({ saveData: true, cores: 16 })).toBe(0);
    expect(particleCount({ cores: 2 })).toBeLessThan(particleCount({ cores: 8 }));
  });
  it('is deterministic for a seeded generator and mixes both brand colours', () => {
    const a = makeParticles(40, seeded(7)); const b = makeParticles(40, seeded(7));
    expect(a).toEqual(b);
    expect(a.some((p) => p.gold)).toBe(true);
    expect(a.some((p) => !p.gold)).toBe(true);
  });
  it('keeps every visible particle inside the viewport vertically and fades at both ends', () => {
    const ps = makeParticles(64, seeded(3));
    for (const p of ps) {
      for (let t = 0; t <= 1; t += 0.05) {
        const s = particleState(p, t, 1000, 600);
        if (!s) continue;
        expect(s.y).toBeGreaterThan(0);
        expect(s.y).toBeLessThan(600);
        expect(s.alpha).toBeGreaterThanOrEqual(0);
        expect(s.alpha).toBeLessThanOrEqual(1);
      }
      expect(particleState(p, 0, 1000, 600)).toBeNull();
    }
  });
});
