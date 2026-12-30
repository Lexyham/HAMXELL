import { describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { staticHandler } from '../../server/src/app/staticFiles.js';

describe('static asset handler', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hxc-static-'));
  await fs.mkdir(path.join(dir, '_astro')); await fs.writeFile(path.join(dir, '_astro', 'a.css'), 'body{}'); await fs.writeFile(path.join(dir, 'secret.txt'), 'nope');
  const app = new Hono(); app.get('/_astro/*', staticHandler(dir));
  it('serves with correct MIME and immutable caching', async () => {
    const r = await app.request('/_astro/a.css'); expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/text\/css/); expect(r.headers.get('cache-control')).toMatch(/immutable/);
  });
  it.each(['/_astro/../secret.txt', '/_astro/%2e%2e/secret.txt', '/_astro/..%2fsecret.txt', '/_astro/missing.css', '/_astro/a.exe'])('refuses %s', async (u) => {
    expect((await app.request(u)).status).toBe(404);
  });
});
