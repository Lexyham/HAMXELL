import { describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { staticHandler } from '../../server/src/app/staticFiles.js';

describe('static handler: malformed paths are 404, never errors', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hxc-static2-'));
  await fs.mkdir(path.join(dir, '_astro')); await fs.writeFile(path.join(dir, '_astro', 'a.css'), 'body{}');
  const h = staticHandler(dir); const NF = Symbol('notFound');
  const call = (p) => h({ req: { path: p }, notFound: () => NF });
  it.each(['/_astro/%', '/_astro/%E0%A4%A', '/_astro/%zz.css', '/_astro/a.css%00', '/_astro/%00', '/_astro/..%2f..%2fetc%2fpasswd'])('404 for %s', async (p) => {
    expect(await call(p)).toBe(NF);
  });
  it('still serves a valid asset', async () => { const r = await call('/_astro/a.css'); expect(r.status).toBe(200); });
});
