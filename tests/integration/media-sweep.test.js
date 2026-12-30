import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { sql, eq } from 'drizzle-orm';
import fs from 'node:fs/promises';
import path from 'node:path';
import { boot, client, OWNER, png, projectBody } from '../helpers.js';
import { media } from '../../server/src/database/schema.js';
import { createLocalStorage } from '../../server/src/modules/media/media.service.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const DAY = 86_400_000;
const admin = async () => { const c = client(t.app); await c.login(); return c; };
const upload = async (c, w = 1200, h = 800, shade = 0) => (await (await c.post('/api/admin/media?alt=x', await png(w + shade, h), { raw: true, headers: { 'content-type': 'image/png' } })).json()).data;
const exists = (key) => fs.access(path.join(t.dir, key)).then(() => true, () => false);
const row = async (id) => (await t.db.select().from(media).where(eq(media.id, id)))[0];
const age = (id, days) => t.db.execute(sql`update media set created_at = created_at - ${days * DAY} * interval '1 millisecond' where id = ${id}`);
const sweep = (days) => t.services.media.sweepOrphans({ now: new Date(Date.now() + days * DAY) });

describe('orphan media sweep (§17)', () => {
  it('does not touch media that is still in use, however old', async () => {
    const c = await admin(); const m = await upload(c);
    const p = (await (await c.post('/api/admin/projects', projectBody({ coverMediaId: m.id }))).json()).data;
    await age(m.id, 30);
    expect(await sweep(30)).toMatchObject({ marked: 0, purged: 0 });
    expect((await row(m.id)).orphanedAt).toBeNull(); expect(p.coverUrl).toContain(m.id);
  });

  it('marks an unused upload, keeps it through the grace period, then deletes the file, its variants and the row', async () => {
    const c = await admin(); const m = await upload(c);
    await t.services.media.generateVariants(m.id);
    const variants = (await t.db.execute(sql`select storage_key k from media_variants where media_id = ${m.id}`)).rows.map((r) => r.k);
    const key = (await row(m.id)).storageKey;
    expect(variants.length).toBeGreaterThan(0);
    expect(await sweep(0)).toMatchObject({ marked: 1, purged: 0 });
    expect(await sweep(6)).toMatchObject({ marked: 0, purged: 0 });
    expect(await exists(key)).toBe(true);
    await age(m.id, 8);
    const done = await sweep(8);
    expect(done).toMatchObject({ purged: 1, failed: 0 });
    expect(await row(m.id)).toBeUndefined(); expect(await exists(key)).toBe(false);
    for (const k of variants) expect(await exists(k)).toBe(false);
    expect((await t.db.execute(sql`select 1 from media_variants`)).rows).toHaveLength(0);
    expect((await t.db.execute(sql`select 1 from audit_logs where action = 'media.purged'`)).rows).toHaveLength(1);
  });

  it('never deletes a file younger than the grace period even if marked long ago', async () => {
    const c = await admin(); const m = await upload(c);
    await t.db.execute(sql`update media set orphaned_at = now() - interval '30 days'`);
    expect(await sweep(0)).toMatchObject({ purged: 0 });
    expect(await row(m.id)).toBeDefined();
  });

  it('rescues media that is used again before the deadline', async () => {
    const c = await admin(); const m = await upload(c);
    await sweep(0); expect((await row(m.id)).orphanedAt).not.toBeNull();
    await c.post('/api/admin/projects', projectBody({ coverMediaId: m.id }));
    await age(m.id, 10);
    expect(await sweep(10)).toMatchObject({ cleared: 1, purged: 0 });
    expect(await row(m.id)).toBeDefined(); expect((await row(m.id)).orphanedAt).toBeNull();
  });

  it('keeps media referenced by sections, releases, settings and saved revisions', async () => {
    const c = await admin();
    const p = (await (await c.post('/api/admin/projects', projectBody({ slug: 'holder' }))).json()).data;
    const inSection = await upload(c, 1100); const inRelease = await upload(c, 1101); const inRevision = await upload(c, 1102); const inSettings = await upload(c, 1103);
    const sec = await c.post(`/api/admin/projects/${p.id}/sections`, { heading: 'Shot', blockType: 'image', data: { mediaId: inSection.id, alt: 'a shot' }, isVisible: true });
    expect([200, 201]).toContain(sec.status);
    await c.post(`/api/admin/projects/${p.id}/releases`, { version: '1.0.0', releasedAt: '2026-11-01T10:00:00Z', title: 'R', featuresAdded: ['x'], visibility: 'PRIVATE', mediaIds: [inRelease.id] });
    let cur = (await (await c.get(`/api/admin/projects/${p.id}`)).json()).data;
    cur = (await (await c.patch(`/api/admin/projects/${p.id}`, { coverMediaId: inRevision.id, expectedVersion: cur.version })).json()).data;
    await c.patch(`/api/admin/projects/${p.id}`, { coverMediaId: null, expectedVersion: cur.version });
    await t.db.execute(sql`insert into site_settings (key, value) values ('test.image', ${JSON.stringify({ id: inSettings.id })}::jsonb) on conflict (key) do update set value = excluded.value`);
    for (const m of [inSection, inRelease, inRevision, inSettings]) await age(m.id, 30);
    const r = await sweep(30);
    expect(r.purged, JSON.stringify(r)).toBe(0);
    for (const m of [inSection, inRelease, inRevision, inSettings]) expect(await row(m.id), m.id).toBeDefined();
  });

  it('re-uploading identical bytes cancels a pending deletion', async () => {
    const c = await admin(); const m = await upload(c);
    await sweep(0); expect((await row(m.id)).orphanedAt).not.toBeNull();
    const again = await upload(c);
    expect(again.id).toBe(m.id); expect((await row(m.id)).orphanedAt).toBeNull();
  });

  it('keeps the row when the file cannot be removed, and reports it', async () => {
    const c = await admin(); const m = await upload(c); await age(m.id, 10); await sweep(0);
    const broken = { ...createLocalStorage(t.dir), remove: async () => { throw new Error('bucket unreachable'); } };
    const { createMediaService } = await import('../../server/src/modules/media/media.service.js');
    const svc = createMediaService({ db: t.db, storage: broken, audit: async () => {} });
    const r = await svc.sweepOrphans({ now: new Date(Date.now() + 10 * DAY) });
    expect(r).toMatchObject({ purged: 0, failed: 1 }); expect(await row(m.id)).toBeDefined();
    expect((await t.services.media.sweepOrphans({ now: new Date(Date.now() + 10 * DAY) })).purged).toBe(1);
  });

  it('can be run by the owner only, and removes a missing file without error', async () => {
    expect((await t.app.request('/api/admin/media/sweep', { method: 'POST' })).status).toBeGreaterThanOrEqual(401);
    const c = await admin(); const m = await upload(c); await age(m.id, 10); await sweep(0);
    await fs.rm(path.join(t.dir, (await row(m.id)).storageKey));
    await t.db.execute(sql`update media set orphaned_at = now() - interval '8 days'`);
    const r = await (await c.post('/api/admin/media/sweep', {})).json();
    expect(r.data).toMatchObject({ purged: 1, failed: 0 });
  });
});
