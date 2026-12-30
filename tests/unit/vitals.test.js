import { describe, it, expect } from 'vitest';
import { rateVital, validVitalValue, normalizeVitalPath, percentile, ratio } from '../../server/src/modules/analytics/vitals.js';

describe('web vitals helpers', () => {
  it('rates values against the published thresholds', () => {
    expect(rateVital('LCP', 2400)).toBe('good'); expect(rateVital('LCP', 3000)).toBe('needs-improvement'); expect(rateVital('LCP', 5000)).toBe('poor');
    expect(rateVital('CLS', 0.05)).toBe('good'); expect(rateVital('CLS', 0.3)).toBe('poor'); expect(rateVital('NOPE', 1)).toBeNull();
  });
  it('rejects impossible values', () => {
    expect(validVitalValue('LCP', -1)).toBe(false); expect(validVitalValue('LCP', NaN)).toBe(false); expect(validVitalValue('LCP', 1e9)).toBe(false);
    expect(validVitalValue('CLS', 11)).toBe(false); expect(validVitalValue('XYZ', 1)).toBe(false); expect(validVitalValue('INP', 120)).toBe(true);
  });
  it('collapses paths to templates and never reports restricted or admin pages', () => {
    expect(normalizeVitalPath('/projects/atlas?utm=1')).toBe('/projects/:slug');
    expect(normalizeVitalPath('/journal/my-post/')).toBe('/journal/:slug');
    expect(normalizeVitalPath('/')).toBe('/'); expect(normalizeVitalPath('/lab')).toBe('/lab');
    for (const bad of ['/restricted/projects', '/projects/secret/restricted', '/preview/abc', '/backdoor', '/random/path', 'projects', 'x'.repeat(300)]) expect(normalizeVitalPath(bad)).toBeNull();
  });
  it('computes nearest-rank percentiles and ratios', () => {
    expect(percentile([], 75)).toBeNull(); expect(percentile([10, 20, 30, 40], 75)).toBe(30); expect(percentile([5], 75)).toBe(5);
    expect(ratio(1, 4)).toBe(25); expect(ratio(1, 0)).toBeNull();
  });
});
