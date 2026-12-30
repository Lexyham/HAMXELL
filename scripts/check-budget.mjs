// Gzipped JavaScript budgets from blueprint §18. Run after build:web.
import { readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
const dir = 'apps/web/dist/client/_astro';
const read = (f) => readFileSync(`${dir}/${f}`, 'utf8');
const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
const size = (f) => gzipSync(read(f)).length / 1024;
const lazy = files.filter((f) => /^(pin|lab|field)\./.test(f));
const three = files.find((f) => f.startsWith('lab.'));
// Upper bound: every chunk that is not lazy counts as initial.
const initial = files.filter((f) => !lazy.includes(f)).reduce((n, f) => n + size(f), 0);
for (const f of files) console.log(f, size(f).toFixed(1), 'KB');
console.log(`initial <= ${initial.toFixed(1)} KB (budget 100), three chunk ${three ? size(three).toFixed(1) : 'missing'} KB (budget 180)`);
process.exit(initial <= 100 && three && size(three) <= 180 ? 0 : 1);
