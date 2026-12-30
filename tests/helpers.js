import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { sql } from 'drizzle-orm';
import { loadConfig } from '../server/src/config/index.js';
import { createDb } from '../server/src/database/client.js';
import { runMigrations } from '../server/src/database/migrate.js';
import { createCache } from '../server/src/modules/cache/cache.js';
import { createLocalStorage } from '../server/src/modules/media/media.service.js';
import { resetRateLimits } from '../server/src/middleware/security.js';
import { createApp } from '../server/src/app/createApp.js';

export const OWNER = { email: 'owner@hamxell.test', password: 'correct horse battery staple' };
export const ORIGIN = 'http://localhost:4321';
export const silent = { error() {}, warn() {}, log() {} };

export async function boot(extraEnv = {}, integrations = {}) {
  const DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://hamxell:hamxell_dev@127.0.0.1:5432/hamxell_test';
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL, PUBLIC_ORIGIN: ORIGIN, ...extraEnv });
  const { db, pool, close } = createDb(DATABASE_URL);
  await runMigrations(db);
  const cache = createCache({ pool, connectionString: DATABASE_URL }); await cache.start();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hxc-media-'));
  const built = createApp({ config, db, pool, cache, storage: createLocalStorage(dir), logger: silent, integrations });
  const reset = async () => { resetRateLimits(); cache.clear(); await db.execute(sql`TRUNCATE inquiry_attachments, media_uploads, content_drafts, analytics_daily_aggregates, analytics_project_aggregates, users, sessions, media, projects, contact_messages, audit_logs, analytics_events, cache_invalidation_events, vault_keys, vault_notes, vault_security_events, vault_settings, recovery_codes, revisions, notifications, entity_reactions, pages, capabilities, background_jobs, email_templates, site_config_snapshots, site_settings, journal_posts, announcements, contact_replies, project_sync_jobs, project_sources, redirects, password_resets, inbound_emails, follow_ups, email_suppressions, categories, tags, technologies RESTART IDENTITY CASCADE`); };
  await reset();
  return { ...built, config, db, pool, cache, dir, reset, DATABASE_URL, async stop() { await cache.stop(); await close(); await fs.rm(dir, { recursive: true, force: true }); } };
}

export function client(app) {
  let cookie = ''; let csrf = '';
  const call = (method, url, { body, headers = {}, raw, admin = true } = {}) => {
    const h = { ...headers };
    if (cookie) h.cookie = cookie;
    if (method !== 'GET' && admin) { h.origin = h.origin ?? ORIGIN; if (csrf) h['x-csrf-token'] = h['x-csrf-token'] ?? csrf; }
    if (body !== undefined && !raw) { h['content-type'] = 'application/json'; }
    return app.request(url, { method, headers: h, body: raw ? body : body !== undefined ? JSON.stringify(body) : undefined });
  };
  return {
    call, get: (u, o) => call('GET', u, o), post: (u, body, o) => call('POST', u, { body, ...o }),
    patch: (u, body, o) => call('PATCH', u, { body, ...o }), put: (u, body, o) => call('PUT', u, { body, ...o }), del: (u, o) => call('DELETE', u, o),
    async login(creds = OWNER) {
      const r = await call('POST', '/api/admin/auth/login', { body: creds, headers: { origin: ORIGIN } });
      const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      const j = await r.json(); csrf = j.data?.csrfToken ?? ''; return { res: r, json: j };
    },
    setCsrf: (v) => { csrf = v; }, clearCookie: () => { cookie = ''; },
    get cookie() { return cookie; },
  };
}

export const png = (w = 40, h = 30) => sharp({ create: { width: w, height: h, channels: 3, background: '#F5AE00' } }).png().toBuffer();
export const projectBody = (o = {}) => ({ name: 'Atlas', slug: 'atlas', summary: 'A working summary.', ...o });

/** A minimal, valid one-triangle GLB. `patch` edits the JSON before packing so tests can break exactly one rule. */
export function makeGlb(patch = (j) => j, { bin = Buffer.alloc(36) } = {}) {
  const json = patch({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: bin.length }], bufferViews: [{ buffer: 0, byteLength: bin.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
  });
  const text = Buffer.from(JSON.stringify(json)); const jsonChunk = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const binChunk = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  const head = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(type, 4); return b; };
  const parts = [head(jsonChunk.length, 0x4e4f534a), jsonChunk, ...(json.buffers.length && json.buffers[0].uri === undefined ? [head(binChunk.length, 0x004e4942), binChunk] : [])];
  const body = Buffer.concat(parts); const hdr = Buffer.alloc(12); hdr.write('glTF', 0, 'latin1'); hdr.writeUInt32LE(2, 4); hdr.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([hdr, body]);
}

export const pdf = (extra = '') => Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]${extra}>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`, 'latin1');
