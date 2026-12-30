import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const dir = 'server/migrations';
/** @type {Array<[RegExp, string]>} */
const banned = [
  [/\bDROP\s+(TABLE|COLUMN|SCHEMA)\b/i, 'DROP TABLE/COLUMN/SCHEMA'],
  [/\bTRUNCATE\b/i, 'TRUNCATE'],
  [/\bRENAME\s+(TABLE|COLUMN)\b/i, 'RENAME TABLE/COLUMN'],
  [/\bALTER\s+(?:TABLE\s+)?["`]?\w+["`]?.*\bTYPE\b/i, 'ALTER COLUMN TYPE'],
];

let failed = false;
const journaled = new Set(JSON.parse(readFileSync(path.join(dir, 'meta', '_journal.json'), 'utf8')).entries.map((e) => `${e.tag}.sql`));
// Drizzle skips any migration whose timestamp is not later than the last one applied.
const entries = JSON.parse(readFileSync(path.join(dir, 'meta', '_journal.json'), 'utf8')).entries;
for (let i = 1; i < entries.length; i++) if (entries[i].when <= entries[i - 1].when) { console.error(`${dir}/${entries[i].tag}: journal "when" must be later than the previous migration, or it is silently skipped`); failed = true; }
const present = new Set(readdirSync(dir).filter((file) => file.endsWith('.sql')));
for (const name of present) if (!journaled.has(name)) { console.error(`${dir}/${name}: not listed in meta/_journal.json, so it would never be applied`); failed = true; }
for (const name of journaled) if (!present.has(name)) { console.error(`${dir}/${name}: listed in meta/_journal.json but missing`); failed = true; }
for (const name of readdirSync(dir).filter((file) => file.endsWith('.sql')).sort()) {
  const file = path.join(dir, name);
  const sql = readFileSync(file, 'utf8');
  for (const [pattern, rule] of banned) {
    if (pattern.test(sql) && !sql.includes('-- expand-and-contract-approved')) {
      console.error(`${file}: prohibited destructive migration (${rule}). Use expand-and-contract with a later removal migration.`);
      failed = true;
    }
  }
}
if (failed) process.exit(1);
console.log(`migration policy: checked ${readdirSync(dir).filter((file) => file.endsWith('.sql')).length} SQL files; expand-and-contract enforced`);
