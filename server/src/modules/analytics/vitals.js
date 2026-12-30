export const VITAL_METRICS = ['LCP', 'CLS', 'INP', 'FCP', 'TTFB'];

const LIMITS = {
  LCP: [2500, 4000], FCP: [1800, 3000], INP: [200, 500], TTFB: [800, 1800], CLS: [0.1, 0.25],
};
const MAX_VALUE = { LCP: 60000, FCP: 60000, INP: 60000, TTFB: 60000, CLS: 10 };

export function rateVital(metric, value) {
  const l = LIMITS[metric];
  if (!l || !Number.isFinite(value)) return null;
  return value <= l[0] ? 'good' : value <= l[1] ? 'needs-improvement' : 'poor';
}

export function validVitalValue(metric, value) {
  return VITAL_METRICS.includes(metric) && Number.isFinite(value) && value >= 0 && value <= MAX_VALUE[metric];
}

export function normalizeVitalPath(input) {
  if (typeof input !== 'string' || input.length > 200) return null;
  const path = input.split(/[?#]/)[0];
  if (!path.startsWith('/') || /\/restricted(\/|$)/.test(path) || /\/(preview|backdoor)(\/|$)/.test(path)) return null;
  const clean = path.replace(/\/+$/, '') || '/';
  const m = /^\/(projects|journal)\/[a-z0-9-]+$/.exec(clean);
  if (m) return `/${m[1]}/:slug`;
  return ['/', '/projects', '/journal', '/lab', '/capabilities', '/about', '/changelog', '/contact', '/privacy', '/terms'].includes(clean) ? clean : null;
}

// Rows are { bucket, n } counts; returns the bucket holding the p-th percentile sample.
export function weightedPercentile(rows, p) {
  const total = rows.reduce((sum, r) => sum + r.n, 0);
  if (!total) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * total)); let seen = 0;
  for (const r of [...rows].sort((a, b) => a.bucket - b.bucket)) { seen += r.n; if (seen >= rank) return r.bucket; }
  return null;
}

export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

export const ratio = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : null);
