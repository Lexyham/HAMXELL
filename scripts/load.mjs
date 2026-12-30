// @ts-nocheck - autocannon ships CommonJS implementation types incompatible with checkJs.
// Usage: node scripts/load.mjs http://localhost:4399  (never point at production without planning it)
import autocannon from 'autocannon';
const base = process.argv[2] ?? 'http://localhost:4399';
let bad = false;
for (const path of ['/', '/projects', '/api/v1/projects?limit=12', '/api/v1/projects?q=app']) {
  const r = await autocannon({ url: base + path, connections: 20, duration: 10 });
  console.log(path, `p97.5 ${r.latency.p97_5} ms, ${Math.round(r.requests.average)} req/s, non-2xx ${r.non2xx}, errors ${r.errors}`);
  bad ||= r.non2xx > 0 || r.errors > 0;
}
process.exit(bad ? 1 : 0);
