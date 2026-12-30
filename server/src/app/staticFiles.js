import fs from 'node:fs/promises';
import path from 'node:path';

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml' };

export function staticHandler(rootDir, { prefix = '/_astro/', immutable = true } = {}) {
  const root = path.resolve(rootDir);
  return async (c) => {
    let rel;
    try { rel = decodeURIComponent(c.req.path); } catch { return c.notFound(); }
    if (rel.includes('\0')) return c.notFound();
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, '.' + rel);
    const allowed = path.resolve(root, '.' + prefix) + path.sep;
    if (!file.startsWith(allowed)) return c.notFound();
    const type = MIME[path.extname(file)];
    if (!type) return c.notFound();
    try {
      const bytes = await fs.readFile(file);
      return new Response(bytes, { headers: { 'Content-Type': type, 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=300' } });
    } catch { return c.notFound(); }
  };
}
