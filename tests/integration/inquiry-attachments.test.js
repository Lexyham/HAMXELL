import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import net from 'node:net';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { boot, client, OWNER, pdf, png } from '../helpers.js';
import { resetRateLimits } from '../../server/src/middleware/security.js';
import { createClamAv, createScanner } from '../../server/src/modules/inquiries/scanner.js';
import { purgeExpired } from '../../server/src/modules/jobs/retention.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await fs.rm(path.join(t.dir, 'inquiry-attachments'), { recursive: true, force: true }); await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const admin = async (app = t.app) => { const c = client(app); await c.login(); return c; };
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
const fields = { name: 'Ada', email: 'ada@example.com', message: 'Please see the attached brief and screenshot.' };
const send = (app, files = [], extra = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ ...fields, ...extra })) f.append(k, v);
  for (const x of files) f.append('attachments', new File([x.bytes], x.name, { type: x.type ?? 'application/octet-stream' }));
  return app.request('/api/v1/inquiries', { method: 'POST', body: f });
};
const stored = async () => { try { return (await fs.readdir(path.join(t.dir, 'inquiry-attachments'), { recursive: true })).filter((n) => n.includes(path.sep)); } catch { return []; } };
const count = async () => (await t.pool.query('select count(*)::int n from contact_messages')).rows[0].n;
const details = async (r) => (await r.json()).error.details;
const first = async (c) => (await (await c.get('/api/admin/inquiries')).json()).data[0];

describe('inquiry attachments (§4.1)', () => {
  it('accepts images, a PDF and text, stores them privately, and shows them only in the owner inbox', async () => {
    const jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#336699' } }).withExif({ IFD0: { Copyright: 'secret-gps-owner' } }).jpeg().toBuffer();
    expect(jpeg.includes('secret-gps-owner')).toBe(true);
    const r = await send(t.app, [{ name: 'shot.jpg', bytes: jpeg }, { name: 'brief.pdf', bytes: pdf() }, { name: 'notes.txt', bytes: Buffer.from('héllo\nplan') }]);
    expect(r.status).toBe(202);
    const c = await admin(); const row = await first(c); expect(row.attachmentCount).toBe(3);
    const d = (await (await c.get(`/api/admin/inquiries/${row.id}`)).json()).data;
    expect(d.attachments.map((a) => [a.kind, a.mimeType, a.name, a.scanStatus])).toEqual([['IMAGE', 'image/webp', 'shot.webp', 'CLEAN'], ['DOCUMENT', 'application/pdf', 'brief.pdf', 'CLEAN'], ['TEXT', 'text/plain', 'notes.txt', 'CLEAN']]);
    expect(d.attachments[0].scanEngine).toBe('builtin');
    const img = await c.get(`/api/admin/inquiries/${row.id}/attachments/${d.attachments[0].id}`);
    expect(img.status).toBe(200); const body = Buffer.from(await img.arrayBuffer());
    expect(img.headers.get('content-type')).toBe('image/webp'); expect(body.includes('secret-gps-owner')).toBe(false); expect((await sharp(body).metadata()).exif).toBeUndefined();
    expect(img.headers.get('content-disposition')).toMatch(/^attachment; filename="shot.webp"/); expect(img.headers.get('content-security-policy')).toBe("sandbox; default-src 'none'");
    expect(img.headers.get('cache-control')).toBe('no-store'); expect(img.headers.get('x-content-type-options')).toBe('nosniff');
    const txt = await c.get(`/api/admin/inquiries/${row.id}/attachments/${d.attachments[2].id}`); expect(txt.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(Buffer.compare(Buffer.from(await (await c.get(`/api/admin/inquiries/${row.id}/attachments/${d.attachments[1].id}`)).arrayBuffer()), pdf())).toBe(0);
    expect((await t.pool.query("select action from audit_logs where action = 'inquiry.attachment_download'")).rowCount).toBe(3);
  });

  it('is invisible to everyone else: no session, another inquiry, or the public media route', async () => {
    await send(t.app, [{ name: 'a.pdf', bytes: pdf() }]); await send(t.app, [], {});
    const c = await admin(); const rows = (await (await c.get('/api/admin/inquiries')).json()).data;
    const withFile = rows.find((r) => r.attachmentCount === 1); const without = rows.find((r) => r.attachmentCount === 0);
    const att = (await (await c.get(`/api/admin/inquiries/${withFile.id}`)).json()).data.attachments[0];
    expect((await t.app.request(`/api/admin/inquiries/${withFile.id}/attachments/${att.id}`)).status).toBe(401);
    expect((await c.get(`/api/admin/inquiries/${without.id}/attachments/${att.id}`)).status).toBe(404);
    expect((await t.app.request(`/media/${att.id}`)).status).toBe(404);
    expect((await t.app.request(`/api/v1/inquiries/${withFile.id}`)).status).toBe(404);
    expect((await t.pool.query('select count(*)::int n from media')).rows[0].n).toBe(0);
  });

  it('rejects by content, not by name, and creates nothing when any file is refused', async () => {
    const good = { name: 'ok.png', bytes: await png() };
    const cases = [
      [{ name: 'invoice.png', bytes: Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200, 1)]) }, /not accepted/],
      [{ name: 'run.pdf', bytes: Buffer.from('#!/bin/sh\nrm -rf /\n') }, /not accepted/],
      [{ name: 'trojan.txt', bytes: Buffer.from(`hello ${EICAR}`) }, /security scan/],
      [{ name: 'active.pdf', bytes: pdf('/OpenAction<</S/JavaScript/JS(1)>>') }, /active or embedded/],
      [{ name: 'bin.txt', bytes: Buffer.from([0x68, 0, 0x69]) }, /control characters/],
      [{ name: 'empty.png', bytes: Buffer.from([0]) }, /not accepted/],
      [{ name: 'zip.zip', bytes: Buffer.from('PK\x03\x04' + 'x'.repeat(60)) }, /not accepted/],
      [{ name: 'huge.pdf', bytes: Buffer.concat([pdf().subarray(0, -7), Buffer.from(`%${'a'.repeat(5 * 1024 * 1024)}\n%%EOF\n`)]) }, /larger than 5 MB/],
      [{ name: 'broken.png', bytes: Buffer.concat([(await png()).subarray(0, 40)]) }, /could not be read/],
    ];
    for (const [bad, re] of cases) {
      resetRateLimits();
      const r = await send(t.app, [good, bad]); expect(r.status, bad.name).toBe(422);
      const d = await details(r); expect(d).toEqual([{ path: 'attachments.1', message: expect.stringMatching(re) }]);
    }
    expect(await count()).toBe(0); expect(await stored()).toEqual([]);
    expect((await t.pool.query("select metadata->>'signature' sig from audit_logs where action = 'inquiry.attachment_rejected'")).rows.map((r) => r.sig)).toContain('EICAR-Test-File');
  });

  it('enforces the file-count and total-size budgets, and keeps JSON bodies tiny', async () => {
    const one = { name: 'a.pdf', bytes: pdf() };
    const r = await send(t.app, [one, one, one, one]); expect(r.status).toBe(422); expect((await details(r))[0].path).toBe('attachments');
    const big = { name: 'big.txt', bytes: Buffer.alloc(5 * 1024 * 1024, 0x61) };
    expect((await send(t.app, [big, big, big, big])).status).toBe(413);
    const json = (body) => t.app.request('/api/v1/inquiries', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    expect((await json(JSON.stringify({ ...fields, message: 'x'.repeat(40_000) }))).status).toBe(413);
    expect((await json(JSON.stringify(fields))).status).toBe(202);
    expect(await count()).toBe(1);
  });

  it('a filled honeypot gets the usual answer and nothing is stored, and a plain form without files still works', async () => {
    const r = await send(t.app, [{ name: 'a.pdf', bytes: pdf() }], { website: 'http://spam.example' });
    expect(r.status).toBe(202); expect(await count()).toBe(0); expect(await stored()).toEqual([]);
    expect((await send(t.app, [], { projectId: '' })).status).toBe(202); expect(await count()).toBe(1);
  });

  it('can be switched off, and records an audit note when optional ClamAV is unavailable', async () => {
    const off = await boot({ INQUIRY_ATTACHMENTS: 'false' });
    try { await off.reset(); const r = await send(off.app, [{ name: 'a.pdf', bytes: pdf() }]); expect(r.status).toBe(415); expect((await r.json()).error.code).toBe('ATTACHMENTS_DISABLED'); } finally { await off.stop(); }
    const broken = await boot({}, { scanner: createScanner({ clamav: createClamAv({ host: '127.0.0.1', port: 1, timeoutMs: 500 }) }) });
    try {
      await broken.reset(); const r = await send(broken.app, [{ name: 'a.pdf', bytes: pdf() }]);
      expect(r.status).toBe(202);
      expect((await broken.pool.query("select action from audit_logs where action = 'inquiry.attachment_scan_skipped'")).rows).toHaveLength(1);
      expect((await broken.pool.query('select count(*)::int n from contact_messages')).rows[0].n).toBe(1);
    } finally { await broken.stop(); }
  });

  it('removes the files with the inquiry after retention, and keeps the inquiry if a file cannot be deleted', async () => {
    await send(t.app, [{ name: 'a.pdf', bytes: pdf() }]); await send(t.app, [{ name: 'b.pdf', bytes: pdf('/Rotate 90') }]);
    await t.pool.query("update contact_messages set status = 'CLOSED', updated_at = now() - interval '4 years'");
    const ids = (await t.pool.query('select inquiry_id from inquiry_attachments order by created_at')).rows.map((r) => r.inquiry_id);
    const keys = (await t.pool.query('select storage_key from inquiry_attachments order by created_at')).rows.map((r) => r.storage_key);
    expect((await stored()).length).toBe(2);
    const real = (await import('../../server/src/modules/media/media.service.js')).createLocalStorage(t.dir);
    await purgeExpired(t.db, new Date(), { storage: { remove: (k) => (k === keys[1] ? Promise.reject(new Error('boom')) : real.remove(k)) } });
    expect((await t.pool.query('select id from contact_messages')).rows.map((r) => r.id)).toEqual([ids[1]]);
    expect((await stored()).length).toBe(1);
    await purgeExpired(t.db, new Date(), { storage: real });
    expect(await count()).toBe(0); expect(await stored()).toEqual([]);
  });
});

describe('ClamAV client and scanner chain', () => {
  const clamd = (reply) => new Promise((resolve) => {
    const got = [];
    const srv = net.createServer((s) => { const chunks = []; s.on('data', (d) => { chunks.push(d); if (Buffer.concat(chunks).subarray(-4).equals(Buffer.alloc(4))) { got.push(Buffer.concat(chunks)); s.end(reply); } }); });
    srv.listen(0, '127.0.0.1', () => resolve({ port: srv.address().port, got, close: () => new Promise((r) => srv.close(r)) }));
  });
  it('speaks INSTREAM and maps OK, FOUND and garbage replies', async () => {
    const data = Buffer.from('clean content here');
    for (const [reply, expected] of [['stream: OK\0', { status: 'CLEAN' }], ['stream: Win.Test.EICAR_HDB-1 FOUND\0', { status: 'INFECTED', signature: 'Win.Test.EICAR_HDB-1' }], ['INSTREAM size limit exceeded. ERROR\0', { status: 'ERROR' }]]) {
      const s = await clamd(reply);
      try {
        expect(await createClamAv({ host: '127.0.0.1', port: s.port }).scan(data)).toMatchObject({ engine: 'clamav', ...expected });
        const raw = s.got[0]; expect(raw.subarray(0, 10).toString('latin1')).toBe('zINSTREAM\0'); expect(raw.readUInt32BE(10)).toBe(data.length);
      } finally { await s.close(); }
    }
  });
  it('marks the optional engine as skipped when unreachable or hanging, without overriding the built-in verdict', async () => {
    const dead = createClamAv({ host: '127.0.0.1', port: 1, timeoutMs: 500 });
    expect((await dead.scan(Buffer.from('x'))).status).toBe('ERROR');
    const hang = net.createServer((s) => { s.resume(); }); await new Promise((r) => hang.listen(0, '127.0.0.1', r));
    try { expect((await createClamAv({ host: '127.0.0.1', port: hang.address().port, timeoutMs: 200 }).scan(Buffer.from('x'))).status).toBe('ERROR'); } finally { hang.closeAllConnections?.(); await new Promise((r) => hang.close(r)); }
    expect(await createScanner({ clamav: dead }).scan(Buffer.from('plain'))).toMatchObject({ status: 'CLEAN', clamavSkipped: true, skipReason: 'unavailable' });
  });
  it('runs the built-in checks first and only asks the engine about files that pass', async () => {
    let asked = 0; const engine = { scan: async () => { asked++; return { status: 'CLEAN', engine: 'clamav' }; } };
    const chain = createScanner({ clamav: engine });
    expect(await chain.scan(Buffer.from(EICAR))).toMatchObject({ status: 'INFECTED', engine: 'builtin' }); expect(asked).toBe(0);
    expect(await chain.scan(Buffer.from('fine'))).toEqual({ status: 'CLEAN', engine: 'clamav+builtin' }); expect(asked).toBe(1);
  });
});
