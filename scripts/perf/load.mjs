// Usage: node scripts/perf/load.mjs http://localhost:4399  (only against a server you own)
const base = process.argv[2] ?? 'http://localhost:4399';
let bad = false;
for (const path of ['/', '/projects', '/api/v1/projects', '/api/v1/health']) {
  const times = []; const codes = {}; const end = Date.now() + 10_000;
  await Promise.all(Array.from({ length: 20 }, async () => {
    while (Date.now() < end) {
      const t = performance.now(); const r = await fetch(base + path); await r.arrayBuffer();
      times.push(performance.now() - t); codes[r.status] = (codes[r.status] ?? 0) + 1;
    }
  }));
  times.sort((a, b) => a - b);
  console.log(path, `${(times.length / 10).toFixed(0)} req/s`, `p95 ${times[Math.floor(times.length * 0.95)].toFixed(0)} ms`, JSON.stringify(codes));
  if (Object.keys(codes).some((c) => Number(c) >= 500)) bad = true;
}
process.exit(bad ? 1 : 0);
