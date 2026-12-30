import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, png, projectBody, ORIGIN } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const admin = async () => { const c = client(t.app); await c.login(); return c; };
const ACKS = { responsibility: true, risksRead: true, ageDeclaration: true };
const json = (body, headers = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers }, body: JSON.stringify(body) });

async function restrictedProject(c, { slug = 'forge', name = 'Forge', status = 'RESTRICTED', withCover = true } = {}) {
  let coverMediaId = null;
  if (withCover) coverMediaId = (await (await c.post(`/api/admin/media?alt=cover`, await png(64, 48), { raw: true })).json()).data.id;
  const p = (await (await c.post('/api/admin/projects', projectBody({ slug, name, coverMediaId, tags: ['security'], technologies: ['node'] }))).json()).data;
  const out = (await (await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: status, expectedVersion: p.version })).json()).data;
  return { ...out, coverMediaId };
}
async function publishedProject(c, o = {}) {
  const p = (await (await c.post('/api/admin/projects', projectBody({ slug: 'atlas', name: 'Atlas', tags: ['security'], technologies: ['node'], ...o }))).json()).data;
  return (await (await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: p.version })).json()).data;
}
async function grant(headers = {}) {
  const r = await t.app.request('/api/v1/restricted/access', json(ACKS, headers));
  return { r, cookie: r.headers.get('set-cookie')?.split(';')[0] ?? '' };
}
const withCookie = (cookie, extra = {}) => ({ headers: { cookie, ...extra } });

describe('restricted collection: server-side enforcement (§5.2)', () => {
  it('restricted projects never appear in standard list, search, detail, related or counts', async () => {
    const c = await admin(); await restrictedProject(c); await publishedProject(c);
    const list = await (await t.app.request('/api/v1/projects')).json();
    expect(list.data.items.map((p) => p.slug)).toEqual(['atlas']); expect(list.data.total).toBe(1);
    const search = await (await t.app.request('/api/v1/projects?q=forge')).json();
    expect(search.data.items).toEqual([]); expect(search.data.total).toBe(0);
    expect((await t.app.request('/api/v1/projects/forge')).status).toBe(404);
    const atlas = await (await t.app.request('/api/v1/projects/atlas')).json();
    expect(JSON.stringify(atlas)).not.toMatch(/forge/i);
  });

  it('every restricted endpoint refuses a visitor without a valid grant, identically for real and unknown slugs', async () => {
    const c = await admin(); await restrictedProject(c);
    const a = await t.app.request('/api/v1/restricted/projects'); expect(a.status).toBe(403); expect((await a.json()).error.code).toBe('GATE_REQUIRED');
    const real = await t.app.request('/api/v1/restricted/projects/forge'); const fake = await t.app.request('/api/v1/restricted/projects/does-not-exist');
    expect([real.status, fake.status]).toEqual([403, 403]);
    expect(await real.text()).toBe(await fake.text());
    expect(real.headers.get('cache-control')).toBe('private, no-store');
  });

  it('restricted cover media is not served without a grant, and the response does not reveal that it exists', async () => {
    const c = await admin(); const p = await restrictedProject(c);
    const r = await t.app.request(`/media/${p.coverMediaId}`);
    expect(r.status).toBe(404);
    const unknown = await t.app.request('/media/00000000-0000-4000-8000-000000000000');
    expect(await r.text()).toBe(await unknown.text());
  });

  it('inquiries and analytics events about a restricted project are rejected or ignored without a grant', async () => {
    const c = await admin(); const p = await restrictedProject(c);
    const inq = await t.app.request('/api/v1/inquiries', json({ name: 'Ada', email: 'ada@example.com', message: 'Interested in this build.', projectId: p.id }));
    expect(inq.status).toBe(422);
    await t.app.request('/api/v1/events', json({ type: 'PROJECT_VIEW', projectId: p.id, visitId: 'visit-12345678' }));
    const { rows } = await t.pool.query('select count(*)::int n from analytics_events where project_id = $1', [p.id]);
    expect(rows[0].n).toBe(0);
  });
});

describe('restricted collection: gate and grant lifecycle (§5.1, HXC §3.3)', () => {
  it('refuses a cross-site or origin-less grant request', async () => {
    expect((await t.app.request('/api/v1/restricted/access', json(ACKS, { origin: 'https://evil.example' }))).status).toBe(403);
    const noOrigin = await t.app.request('/api/v1/restricted/access', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ACKS) });
    expect(noOrigin.status).toBe(403);
  });

  it('requires all three acknowledgments as strict booleans', async () => {
    for (const missing of Object.keys(ACKS)) {
      const r = await t.app.request('/api/v1/restricted/access', json({ ...ACKS, [missing]: false })); expect(r.status, missing).toBe(422);
      expect(r.headers.get('set-cookie')).toBeNull();
    }
    expect((await t.app.request('/api/v1/restricted/access', json({ ...ACKS, ageDeclaration: 'true' }))).status).toBe(422);
    expect((await t.app.request('/api/v1/restricted/access', json({ responsibility: true, risksRead: true }))).status).toBe(422);
    expect((await t.app.request('/api/v1/restricted/access', json({ ...ACKS, extra: 1 }))).status).toBe(422);
  });

  it('issues an HttpOnly, SameSite=Strict session cookie that has no Max-Age or Expires, and a no-store response', async () => {
    const { r } = await grant();
    expect(r.status).toBe(200);
    const sc = r.headers.get('set-cookie');
    expect(sc).toMatch(/^hxc_restricted_grant=/); expect(sc).toMatch(/HttpOnly/i); expect(sc).toMatch(/SameSite=Strict/i);
    expect(sc).not.toMatch(/Max-Age|Expires/i);
    expect(r.headers.get('cache-control')).toBe('private, no-store');
    const body = (await r.json()).data; expect(body.granted).toBe(true); expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 3.9 * 3600_000);
  });

  it('with a valid grant, the restricted list, detail and media are served with private no-store', async () => {
    const c = await admin(); const p = await restrictedProject(c); await publishedProject(c);
    const { cookie } = await grant();
    const list = await t.app.request('/api/v1/restricted/projects', withCookie(cookie));
    expect(list.status).toBe(200); expect(list.headers.get('cache-control')).toBe('private, no-store');
    const data = (await list.json()).data; expect(data.items.map((i) => i.slug)).toEqual(['forge']); expect(data.items[0].isRestricted).toBe(true);
    const detail = await t.app.request('/api/v1/restricted/projects/forge', withCookie(cookie)); expect(detail.status).toBe(200);
    expect((await detail.json()).data.project.id).toBe(p.id);
    const media = await t.app.request(`/media/${p.coverMediaId}`, withCookie(cookie));
    expect(media.status).toBe(200); expect(media.headers.get('cache-control')).toBe('private, no-store'); expect(media.headers.get('content-type')).toBe('image/webp');
    expect((await t.app.request('/api/v1/restricted/projects/missing', withCookie(cookie))).status).toBe(404);
  });

  it('standard list and recommendations still exclude restricted projects when the visitor holds a grant', async () => {
    const c = await admin(); await restrictedProject(c); await publishedProject(c, { slug: 'atlas2', name: 'Atlas Two' });
    const { cookie } = await grant();
    const list = await (await t.app.request('/api/v1/projects', withCookie(cookie))).json();
    expect(list.data.items.map((p) => p.slug)).toEqual(['atlas2']);
    const detail = await (await t.app.request('/api/v1/projects/atlas2', withCookie(cookie))).json();
    expect(detail.data.related.map((p) => p.slug)).not.toContain('forge');
    const restrictedDetail = await (await t.app.request('/api/v1/restricted/projects/forge', withCookie(cookie))).json();
    expect(restrictedDetail.data.related.map((p) => p.slug)).not.toContain('forge');
  });

  it('a holder of a grant can inquire about a restricted project and it lands in the CRM with context', async () => {
    const c = await admin(); const p = await restrictedProject(c);
    const { cookie } = await grant();
    const r = await t.app.request('/api/v1/inquiries', json({ name: 'Ada', email: 'ada@example.com', message: 'Interested in this build.', projectId: p.id }, { cookie }));
    expect(r.status).toBe(202);
    const rows = (await (await c.get('/api/admin/inquiries')).json()).data;
    expect(rows[0]).toMatchObject({ projectId: p.id, projectName: 'Forge', projectUrl: '/projects/forge' });
  });

  it('rejects forged, tampered, expired and revoked grant cookies', async () => {
    const c = await admin(); await restrictedProject(c);
    const { cookie } = await grant(); const value = cookie.split('=')[1]; const parts = value.split('.');
    const bad = [
      'hxc_restricted_grant=garbage',
      `hxc_restricted_grant=${parts[0]}.${parts[1]}.${parts[2]}.${parts[3].replace(/.$/, parts[3].endsWith('A') ? 'B' : 'A')}`,
      `hxc_restricted_grant=${parts[0]}.${parts[1]}.${Number(parts[2]) + 3_600_000}.${parts[3]}`,
      `hxc_restricted_grant=${parts[0]}.${'A'.repeat(22)}.${parts[2]}.${parts[3]}`,
    ];
    for (const b of bad) expect((await t.app.request('/api/v1/restricted/projects', withCookie(b))).status, b).toBe(403);
    expect((await t.app.request('/api/v1/restricted/projects', withCookie(cookie))).status).toBe(200);
    await t.pool.query(`update restricted_grants set expires_at = now() - interval '1 second'`);
    expect((await t.app.request('/api/v1/restricted/projects', withCookie(cookie))).status).toBe(403);
  });

  it('switching back to standard revokes the grant on the server, so the old cookie stops working', async () => {
    const c = await admin(); await restrictedProject(c);
    const { cookie } = await grant();
    expect((await (await t.app.request('/api/v1/restricted/status', withCookie(cookie))).json()).data.granted).toBe(true);
    const leave = await t.app.request('/api/v1/restricted/leave', { method: 'POST', headers: { origin: ORIGIN, cookie } });
    expect(leave.status).toBe(200); expect(leave.headers.get('set-cookie')).toMatch(/hxc_restricted_grant=;/);
    expect((await t.app.request('/api/v1/restricted/projects', withCookie(cookie))).status).toBe(403);
    expect((await t.app.request('/api/v1/restricted/leave', { method: 'POST', headers: { origin: 'https://evil.example', cookie } })).status).toBe(403);
  });

  it('an administrator changing a project into or out of RESTRICTED revokes every active grant', async () => {
    const c = await admin(); const p = await restrictedProject(c);
    const { cookie } = await grant();
    expect((await t.app.request('/api/v1/restricted/projects', withCookie(cookie))).status).toBe(200);
    const cur = (await (await c.get(`/api/admin/projects/${p.id}`)).json()).data;
    expect((await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: 'PUBLISHED', expectedVersion: cur.version })).status).toBe(200);
    expect((await t.app.request('/api/v1/restricted/projects', withCookie(cookie))).status).toBe(403);
    expect((await t.app.request('/api/v1/projects/forge')).status).toBe(200);
  });

  it('deleting a restricted project also revokes grants and the media stops being served', async () => {
    const c = await admin(); const p = await restrictedProject(c);
    const { cookie } = await grant();
    expect((await t.app.request(`/media/${p.coverMediaId}`, withCookie(cookie))).status).toBe(200);
    expect((await c.del(`/api/admin/projects/${p.id}`)).status).toBe(204);
    expect((await t.app.request(`/media/${p.coverMediaId}`, withCookie(cookie))).status).toBe(404);
    expect((await t.app.request('/api/v1/restricted/projects', withCookie(cookie))).status).toBe(403);
  });
});

describe('restricted collection: no-JavaScript form path and redirects', () => {
  const form = (fields, headers = {}) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN, ...headers }, body: new URLSearchParams(fields).toString() });
  it('a complete form post sets the cookie and redirects (303) to the requested restricted path', async () => {
    const r = await t.app.request('/api/v1/restricted/access', form({ responsibility: 'on', risksRead: 'on', ageDeclaration: 'on', next: '/projects/forge' }));
    expect(r.status).toBe(303); expect(r.headers.get('location')).toBe('/projects/forge'); expect(r.headers.get('set-cookie')).toMatch(/hxc_restricted_grant=/);
  });
  it('an incomplete form post sets no cookie and returns to the gate page', async () => {
    const r = await t.app.request('/api/v1/restricted/access', form({ responsibility: 'on', risksRead: 'on', next: '/projects/forge' }));
    expect(r.status).toBe(303); expect(r.headers.get('location')).toBe('/restricted?incomplete=1&next=%2Fprojects%2Fforge'); expect(r.headers.get('set-cookie')).toBeNull();
  });
  it('never redirects to an external or protocol-relative location', async () => {
    for (const next of ['//evil.example', 'https://evil.example', '/\\evil.example', '/backdoor', 'javascript:alert(1)', '/projects//evil.example']) {
      const r = await t.app.request('/api/v1/restricted/access', form({ responsibility: 'on', risksRead: 'on', ageDeclaration: 'on', next }));
      expect(r.headers.get('location'), next).toBe('/restricted/projects');
    }
  });
});

describe('restricted collection: gate analytics (§12.1) never fabricated', () => {
  it('counts warning views, switch activations, returns and issued grants; clients cannot forge completions', async () => {
    const ev = (type) => t.app.request('/api/v1/events', json({ type, visitId: 'visit-12345678' }, { 'user-agent': 'Mozilla/5.0 Chrome/120' }));
    expect((await ev('GATE_SWITCH')).status).toBe(204); await ev('GATE_VIEW'); await ev('GATE_VIEW'); await ev('GATE_RETURN');
    expect((await ev('GATE_COMPLETE')).status).toBe(422);
    await grant();
    const c = await admin();
    const d = (await (await c.get('/api/admin/dashboard')).json()).data;
    expect(d.restrictedGate).toMatchObject({ switchActivations: 1, warningPageViews: 2, returnsToStandard: 1, grantsIssued: 1 });
  });
});

describe('request contracts (§22): strict schemas and safe identifiers', () => {
  it('rejects unknown fields, bad types and malformed identifiers with structured errors, never a 500', async () => {
    const c = await admin();
    expect((await c.patch('/api/admin/inquiries/not-a-uuid', { status: 'CLOSED' })).status).toBe(404);
    expect((await c.get('/api/admin/inquiries/not-a-uuid')).status).toBe(404);
    expect((await c.get('/api/admin/projects/not-a-uuid')).status).toBe(404);
    expect((await c.get('/api/admin/inquiries?status=BOGUS')).status).toBe(422);
    expect((await c.get('/api/admin/vault/notes?environment=STAGING')).status).toBe(423);
    expect((await c.post('/api/admin/auth/totp/confirm', { code: 123456 })).status).toBe(422);
    expect((await c.post('/api/admin/auth/password', { currentPassword: 'x' })).status).toBe(422);
    expect((await c.post('/api/admin/auth/recovery-codes', { password: ['x'] })).status).toBe(422);
    const bad = await c.post('/api/admin/auth/totp/confirm', '[]', { raw: true, headers: { 'content-type': 'application/json' } });
    expect(bad.status).toBe(422); expect((await bad.json()).error.code).toBe('VALIDATION_FAILED');
    expect((await t.app.request('/api/v1/projects?limit=abc')).status).toBe(422);
    expect((await t.app.request('/api/v1/projects?sort=popularity')).status).toBe(422);
    expect((await t.app.request('/api/v1/preview/projects/00000000-0000-4000-8000-000000000000?exp=x&sig=y')).status).toBe(422);
  });
  it('lead conversion creates an IN_DEVELOPMENT draft, per blueprint §2.6', async () => {
    const c = await admin(); const p = await publishedProject(c);
    await t.app.request('/api/v1/inquiries', json({ name: 'Ada', email: 'ada@example.com', message: 'Need an API like Atlas.', projectId: p.id }));
    const id = (await (await c.get('/api/admin/inquiries')).json()).data[0].id;
    const conv = (await (await c.post(`/api/admin/inquiries/${id}/convert`)).json()).data;
    const proj = (await (await c.get(`/api/admin/projects/${conv.projectId}`)).json()).data;
    expect(proj).toMatchObject({ lifecycleStatus: 'IN_DEVELOPMENT', publicationStatus: 'DRAFT' });
  });
});
