import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, projectBody, png } from '../helpers.js';
import { createApp } from '../../server/src/app/createApp.js';

const PIN = '482915';
let t; let sent = [];
const fakeFetch = (status = 200, body = { id: 'msg_1' }) => async (url, init) => { sent.push({ url, init }); return { ok: status < 300, status, json: async () => body }; };
let providerFetch = fakeFetch();
beforeAll(async () => { t = await boot(); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => {
  await t.reset(); await t.pool.query('truncate restricted_grants'); await t.services.auth.createOwner(OWNER.email, OWNER.password);
  sent = []; providerFetch = fakeFetch(); t.cache.clear?.();
});

const withEmail = async () => {
  const built = createApp({ config: t.config, db: t.db, pool: t.pool, cache: t.cache, storage: { put: async () => {}, get: async () => Buffer.alloc(0) }, logger: { error() {}, warn() {}, log() {} },
    integrations: { email: { fetchImpl: (u, i) => providerFetch(u, i) } } });
  const c = client(built.app); await c.login(); return { c, app: built.app };
};
const admin = async () => { const c = client(t.app); await c.login(); return c; };
const json = (r) => r.json();
const post = (c, body) => c.post('/api/admin/journal', { slug: 'hello-world', title: 'Hello world', excerpt: 'First post', body: 'Body text.', ...body });

describe('journal (§2.7)', () => {
  it('keeps drafts private, publishes with a date, lists newest first with cursor paging, and filters by tag', async () => {
    const c = await admin(); const ids = [];
    for (const [i, tags] of [['a', ['css']], ['b', ['js']], ['c', ['css', 'js']]].map((x, n) => [x[0], x[1], n])) {
      const p = (await json(await post(c, { slug: `post-${i}`, title: `Post ${i}`, tags }))).data; ids.push(p);
    }
    expect((await json(await t.app.request('/api/v1/journal'))).data.items).toHaveLength(0);
    expect((await t.app.request('/api/v1/journal/post-a')).status).toBe(404);
    for (const p of ids) { await c.patch(`/api/admin/journal/${p.id}`, { isPublished: true, expectedRevision: p.revision }); await new Promise((r) => setTimeout(r, 5)); }
    const all = (await json(await t.app.request('/api/v1/journal?limit=2'))).data;
    expect(all.items.map((i) => i.slug)).toEqual(['post-c', 'post-b']); expect(all.nextCursor).toBeTruthy();
    const next = (await json(await t.app.request(`/api/v1/journal?limit=2&cursor=${encodeURIComponent(all.nextCursor)}`))).data;
    expect(next.items.map((i) => i.slug)).toEqual(['post-a']); expect(next.nextCursor).toBeNull();
    expect((await json(await t.app.request('/api/v1/journal?tag=css'))).data.items.map((i) => i.slug)).toEqual(['post-c', 'post-a']);
    expect((await t.app.request('/api/v1/journal?cursor=garbage')).status).toBe(400);
    const one = (await json(await t.app.request('/api/v1/journal/post-a'))).data; expect(one).toMatchObject({ body: 'Body text.', readingMinutes: 1 });
  });
  it('locks the slug after publication, refuses empty publishes, enforces revisions and records history', async () => {
    const c = await admin(); const p = (await json(await post(c))).data;
    expect((await post(c)).status).toBe(409);
    const empty = (await json(await post(c, { slug: 'empty', body: '' }))).data;
    expect((await c.patch(`/api/admin/journal/${empty.id}`, { isPublished: true, expectedRevision: 1 })).status).toBe(422);
    const pub = (await json(await c.patch(`/api/admin/journal/${p.id}`, { isPublished: true, expectedRevision: 1 }))).data;
    expect(pub.revision).toBe(2);
    expect((await c.patch(`/api/admin/journal/${p.id}`, { slug: 'renamed', expectedRevision: 2 })).status).toBe(409);
    expect((await c.patch(`/api/admin/journal/${p.id}`, { title: 'x', expectedRevision: 1 })).status).toBe(409);
    const revs = (await json(await c.get(`/api/admin/journal/${p.id}/revisions`))).data; expect(revs.map((r) => r.reason)).toEqual(['published', 'created']);
    await c.del(`/api/admin/journal/${p.id}`); expect((await t.app.request('/api/v1/journal/hello-world')).status).toBe(404);
  });
  it('can publish directly on creation, but not an empty post', async () => {
    const c = await admin();
    expect((await post(c, { slug: 'direct', isPublished: true })).status).toBe(201);
    expect((await json(await t.app.request('/api/v1/journal/direct'))).data.title).toBe('Hello world');
    expect((await post(c, { slug: 'direct-empty', body: '', isPublished: true })).status).toBe(422);
  });
  it('serves RSS with escaped content and only published posts', async () => {
    const c = await admin(); const p = (await json(await post(c, { title: 'A <b>&</b> B', slug: 'rss-1' }))).data; await post(c, { slug: 'draft-only' });
    await c.patch(`/api/admin/journal/${p.id}`, { isPublished: true, expectedRevision: 1 });
    const res = await t.app.request('/journal/rss.xml'); const xml = await res.text();
    expect(res.headers.get('content-type')).toMatch(/rss\+xml/); expect(xml).toContain('A &lt;b&gt;&amp;&lt;/b&gt; B'); expect(xml).not.toContain('draft-only');
    expect(await (await t.app.request('/sitemap.xml')).text()).toContain('/journal/rss-1');
  });
  it('keeps an empty journal RSS feed valid and explains that no posts are published', async () => {
    const res = await t.app.request('/journal/rss.xml'); const xml = await res.text();
    expect(res.headers.get('content-type')).toMatch(/rss\+xml/);
    expect(xml).toContain('<link>http://localhost:4321/journal</link>');
    expect(xml).toContain('<description>No journal posts have been published yet.</description>');
    expect(xml).not.toContain('<item>');
  });
  it('requires admin for writes', async () => { expect((await post(client(t.app))).status).toBe(401); });

  it('links related projects: unknown ids are refused and only published, non-restricted projects reach the public post', async () => {
    const c = await admin();
    const mk = async (slug, publicationStatus) => {
      const p = (await json(await c.post('/api/admin/projects', projectBody({ name: slug, slug, summary: 'Summary for ' + slug })))).data;
      if (publicationStatus) await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus, expectedVersion: p.version });
      return p;
    };
    const pub = await mk('shown-one', 'PUBLISHED'); const draft = await mk('hidden-draft'); const restricted = await mk('hidden-restricted', 'RESTRICTED');
    expect((await post(c, { relatedProjectIds: ['00000000-0000-4000-8000-000000000000'] })).status).toBe(422);
    const created = (await json(await post(c, { isPublished: true, relatedProjectIds: [pub.id, draft.id, restricted.id] }))).data;
    expect(created.relatedProjectIds).toHaveLength(3);
    const pubView = (await json(await t.app.request('/api/v1/journal/hello-world'))).data;
    expect(pubView.relatedProjects.map((p) => p.slug)).toEqual(['shown-one']);
    expect(JSON.stringify(pubView)).not.toMatch(/hidden-draft|hidden-restricted/);
    const list = (await json(await t.app.request('/api/v1/journal'))).data.items[0];
    expect(list.relatedProjects).toBeUndefined();
    const upd = await c.patch(`/api/admin/journal/${created.id}`, { relatedProjectIds: [], expectedRevision: created.revision });
    expect(upd.status).toBe(200);
    expect((await json(await t.app.request('/api/v1/journal/hello-world'))).data.relatedProjects).toEqual([]);
  });
});

describe('vault note promotion (§2.5)', () => {
  it('needs the unlocked Vault, copies the note as a draft, and strips environment-variable lines', async () => {
    const c = await admin();
    await c.post('/api/admin/vault/pin/setup', { password: OWNER.password, pin: PIN });
    await c.post('/api/admin/vault/unlock', { pin: PIN });
    const n = (await json(await c.post('/api/admin/vault/notes', { title: 'Deploy notes', body: 'Run the build.\nDATABASE_URL=postgres://u:p@h/db\nexport API_KEY=abc123\nThen restart.', secrets: [] }))).data;
    await c.post('/api/admin/vault/lock');
    expect((await c.post('/api/admin/vault/notes/' + n.id + '/promote-to-journal', {})).status).toBe(423);
    await c.post('/api/admin/vault/unlock', { pin: PIN });
    const r = await c.post(`/api/admin/vault/notes/${n.id}/promote-to-journal`, {}); expect(r.status).toBe(201);
    const out = (await json(r)).data;
    expect(out.strippedLines).toBe(2); expect(out.post).toMatchObject({ slug: 'deploy-notes', isPublished: false, sourceNoteId: n.id });
    expect(out.post.body).toBe('Run the build.\nThen restart.');
    const again = (await json(await c.post(`/api/admin/vault/notes/${n.id}/promote-to-journal`, {}))).data; expect(again.post.slug).toBe('deploy-notes-2');
  });
});

describe('pages and capabilities (§2.8, §2.9)', () => {
  it('creates and edits About with revision checks; unpublished pages are hidden; unknown keys are rejected', async () => {
    const c = await admin();
    expect((await t.app.request('/api/v1/pages/ABOUT')).status).toBe(404);
    const created = await c.put('/api/admin/pages/ABOUT', { title: 'About', body: 'Hi.' }); expect(created.status).toBe(200);
    expect((await json(await t.app.request('/api/v1/pages/ABOUT'))).data.body).toBe('Hi.');
    expect((await c.put('/api/admin/pages/ABOUT', { title: 'About', body: 'No revision' })).status).toBe(422);
    expect((await c.put('/api/admin/pages/ABOUT', { title: 'About', body: 'Stale', expectedRevision: 5 })).status).toBe(409);
    expect((await c.put('/api/admin/pages/ABOUT', { title: 'About', body: 'Second.', expectedRevision: 1 })).status).toBe(200);
    expect((await json(await t.app.request('/api/v1/pages/ABOUT'))).data.body).toBe('Second.');
    await c.put('/api/admin/pages/ABOUT', { title: 'About', body: 'x', isPublished: false, expectedRevision: 2 });
    expect((await t.app.request('/api/v1/pages/ABOUT')).status).toBe(404);
    expect((await t.app.request('/api/v1/pages/SECRETS')).status).toBe(422);
  });
  it('capabilities link only to published projects as evidence, ordered by position, hidden ones omitted', async () => {
    const c = await admin();
    const mk = async (o, status) => { const p = (await json(await c.post('/api/admin/projects', projectBody(o)))).data; return status ? (await json(await c.patch(`/api/admin/projects/${p.id}`, { publicationStatus: status, expectedVersion: p.version }))).data : p; };
    const live = await mk({ name: 'Live', slug: 'live' }, 'PUBLISHED'); const draft = await mk({ name: 'Draft', slug: 'dr' }); const secret = await mk({ name: 'Secret', slug: 'sc' }, 'RESTRICTED');
    const cap = (o) => c.post('/api/admin/capabilities', { slug: 'frontend', name: 'Front-end', summary: 'UI work', ...o });
    expect((await cap({ projectIds: ['00000000-0000-4000-8000-000000000000'] })).status).toBe(422);
    const a = (await json(await cap({ projectIds: [live.id, draft.id, secret.id], position: 2 }))).data;
    await cap({ slug: 'backend', name: 'Back-end', position: 1 }); await cap({ slug: 'hidden', name: 'Hidden', isVisible: false });
    expect((await cap({})).status).toBe(409);
    const list = (await json(await t.app.request('/api/v1/capabilities'))).data;
    expect(list.map((x) => x.slug)).toEqual(['backend', 'frontend']);
    expect(list[1].projects).toEqual([{ slug: 'live', name: 'Live', lifecycleStatus: 'CONCEPT' }]);
    expect(JSON.stringify(list)).not.toMatch(/Secret|Draft/);
    expect((await c.patch(`/api/admin/capabilities/${a.id}`, { name: 'X', expectedRevision: 9 })).status).toBe(409);
    expect((await c.del(`/api/admin/capabilities/${a.id}`)).status).toBe(204);
  });
});

describe('site settings, snapshots and maintenance (§15, §16)', () => {
  it('serves defaults, validates every setting, and keeps navigation to site paths only', async () => {
    const c = await admin();
    const site = (await json(await t.app.request('/api/v1/site'))).data; expect(site.motion.level).toBe('FULL'); expect(site.navigation.links.length).toBeGreaterThan(3);
    for (const [k, v] of [['site.navigation', { links: [{ label: 'X', href: 'https://evil.test' }] }], ['site.navigation', { links: [{ label: 'X', href: '//evil.test' }] }], ['site.motion', { level: 'WILD' }],
      ['site.identity', { title: 'T', socialLinks: [{ label: 'x', url: 'http://insecure.test' }] }], ['site.maintenance', { enabled: 'yes' }], ['site.identity', { title: '', extra: 1 }]]) expect((await c.put(`/api/admin/settings/${k}`, { value: v })).status, k).toBe(422);
    expect((await c.put('/api/admin/settings/site.nope', { value: {} })).status).toBe(422);
    expect((await c.put('/api/admin/settings/site.motion', { value: { level: 'REDUCED' } })).status).toBe(200);
    expect((await json(await t.app.request('/api/v1/site'))).data.motion.level).toBe('REDUCED');
  });
  it('creates a private, session-bound full-site preview without publishing unsaved settings', async () => {
    const c = await admin();
    const image = (await (await c.post('/api/admin/media?alt=Preview%20hero', await png(), { raw: true, headers: { 'content-type': 'image/png' } })).json()).data;
    const settings = { 'site.theme': 'light', 'site.home': { heroEyebrow: 'PRIVATE DRAFT', heroTitle: 'Preview only', heroBody: 'Not live yet.', heroImageMediaId: image.id, heroImageAlt: 'Draft image', primaryActionLabel: 'Open', primaryActionHref: '/projects', secondaryActionLabel: 'Learn', secondaryActionHref: '/about', sections: [{ id: 'flagship', visible: true }, { id: 'capabilities', visible: false }, { id: 'lab', visible: false }, { id: 'contact', visible: true }] }, 'site.identity': { title: 'HAMXELL Draft', description: 'Private preview', contactEmail: null, footerText: 'Draft footer', socialLinks: [], footerLinks: [] } };
    const created = await c.post('/api/admin/settings/preview-link', { settings }); expect(created.status).toBe(200);
    const previewUrl = (await json(created)).data.url; const token = new URL(previewUrl, 'http://localhost').searchParams.get('preview');
    expect(token).toBeTruthy();
    const preview = await c.get(`/api/v1/preview/site?token=${encodeURIComponent(token)}`);
    expect(preview.status).toBe(200); const previewData = (await json(preview)).data; expect(previewData.home.heroTitle).toBe('Preview only'); expect(previewData.identity.title).toBe('HAMXELL Draft');
    expect(preview.headers.get('cache-control')).toBe('no-store'); expect(preview.headers.get('x-robots-tag')).toContain('noindex');
    const previewCss = await c.get(`/theme.css?preview=${encodeURIComponent(token)}`); expect(previewCss.status).toBe(200); const previewText = await previewCss.text(); expect(previewText).toMatch(/^:root,:root \[data-tone=dark\]\{--bg-canvas:#F4F1E8/); // previewed default mode expect(previewCss.headers.get('cache-control')).toBe('private, no-store');
    expect(await (await t.app.request('/theme.css')).text()).toMatch(/^:root,:root \[data-tone=dark\]\{--bg-canvas:#101513/); // not published
    expect((await json(await t.app.request('/api/v1/site'))).data.home.heroTitle).not.toBe('Preview only');
    const auth = await t.services.auth.authenticate(c.cookie.split('=')[1]); const mediaCookie = t.services.cms.sitePreviewMediaCookie(token, auth.session.id);
    expect(mediaCookie).toBeTruthy();
    const previewMedia = await t.app.request(`/media/${image.id}`, { headers: { cookie: `${c.cookie}; hx_site_preview=${mediaCookie.value}` } });
    expect(previewMedia.status).toBe(200); expect(previewMedia.headers.get('cache-control')).toBe('private, no-store'); expect(previewMedia.headers.get('x-robots-tag')).toContain('noindex');
    expect((await t.app.request(`/media/${image.id}`, { headers: { cookie: `hx_site_preview=${mediaCookie.value}` } })).status).toBe(404);
    const otherSession = await admin();
    expect((await t.app.request(`/media/${image.id}`, { headers: { cookie: `${otherSession.cookie}; hx_site_preview=${mediaCookie.value}` } })).status).toBe(404);
    expect((await t.app.request(`/api/v1/preview/site?token=${encodeURIComponent(token)}`)).status).toBe(404);
    const other = await admin(); expect((await other.get(`/api/v1/preview/site?token=${encodeURIComponent(token)}`)).status).toBe(404);
    const tampered = `${token.slice(0, -1)}${token.endsWith('a') ? 'b' : 'a'}`;
    expect((await c.get(`/api/v1/preview/site?token=${encodeURIComponent(tampered)}`)).status).toBe(404);
  });

  it('snapshots every overwrite, keeps ten, and rolls back', async () => {
    const c = await admin();
    // Settings survive t.reset(), so start this test from an unsaved key.
    await t.pool.query("delete from site_config_snapshots where scope = 'site.motion'"); await t.pool.query("delete from site_settings where key = 'site.motion'");
    for (const level of ['FULL', 'SUBTLE', 'REDUCED', 'FULL']) await c.put('/api/admin/settings/site.motion', { value: { level } });
    const snaps = (await json(await c.get('/api/admin/settings/site.motion/snapshots'))).data; expect(snaps.map((s) => s.snapshot.level)).toEqual(['REDUCED', 'SUBTLE', 'FULL', 'FULL']); // the last one is the default that the first save replaced
    expect((await c.post('/api/admin/settings/site.motion/rollback', { snapshotId: snaps[1].id })).status).toBe(200);
    expect((await json(await t.app.request('/api/v1/site'))).data.motion.level).toBe('SUBTLE');
    expect((await c.post('/api/admin/settings/site.motion/rollback', { snapshotId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
    for (let i = 0; i < 14; i++) await c.put('/api/admin/settings/site.motion', { value: { level: i % 2 ? 'FULL' : 'SUBTLE' } });
    expect((await json(await c.get('/api/admin/settings/site.motion/snapshots'))).data).toHaveLength(10);
  });
  it('maintenance mode is a real 503 for pages (with Retry-After) while the API and admin keep working', async () => {
    const c = await admin(); const html = async (u) => t.app.request(u, {}, { incoming: {}, outgoing: {} });
    await c.put('/api/admin/settings/site.maintenance', { value: { enabled: true, message: 'Back at <noon>' } });
    const r = await html('/projects'); expect(r.status).toBe(503); expect(r.headers.get('retry-after')).toBe('300');
    const body = await r.text(); expect(body).toContain('Back at &lt;noon>'); expect(body).not.toContain('<noon>');
    expect((await t.app.request('/api/v1/projects')).status).toBe(200); expect((await t.app.request('/robots.txt')).status).toBe(200); expect((await c.get('/api/admin/settings')).status).toBe(200);
    await c.put('/api/admin/settings/site.maintenance', { value: { enabled: false } });
    expect((await html('/projects')).status).not.toBe(503);
  });
});

describe('integration secrets (§16.5)', () => {
  it('stores the email key encrypted, never returns it, and clears it', async () => {
    const { c } = await withEmail();
    const bad = [{ provider: 'SMTP', fromEmail: 'a@b.test', apiKey: 'k'.repeat(12) }, { provider: 'CLOUDFLARE', fromEmail: 'a@b.test', apiKey: 'k'.repeat(12) }, { provider: 'MAILGUN', fromEmail: 'a@b.test', apiKey: 'k'.repeat(12) }, { provider: 'RESEND', fromEmail: 'not-email', apiKey: 'k'.repeat(12) }, { provider: 'RESEND', fromEmail: 'a@b.test', apiKey: 'short' }];
    for (const b of bad) expect((await c.put('/api/admin/settings/integrations/email', b)).status).toBe(422);
    const ok = await c.put('/api/admin/settings/integrations/email', { provider: 'RESEND', fromEmail: 'me@hamxell.test', fromName: 'Me', apiKey: 're_SECRET_KEY_123456' });
    expect((await json(ok)).data).toEqual({ configured: true, provider: 'RESEND', fromEmail: 'me@hamxell.test', fromName: 'Me' });
    const raw = (await t.pool.query(`select value::text v from site_settings where key = 'integration.email'`)).rows[0].v;
    expect(raw).not.toContain('re_SECRET_KEY_123456');
    expect(JSON.stringify(await json(await c.get('/api/admin/settings')))).not.toContain('re_SECRET');
    expect((await c.del('/api/admin/settings/integrations/email')).status).toBe(204); expect((await c.del('/api/admin/settings/integrations/email')).status).toBe(404);
  });
});

describe('replying by email (§2.6)', () => {
  const inquiry = async () => (await t.pool.query(`insert into contact_messages (name, email, message, project_name) values ('Ada', 'ada@example.test', 'Hello there, I would like to talk.', 'Atlas') returning id`)).rows[0].id;
  const configure = (c, o = {}) => c.put('/api/admin/settings/integrations/email', { provider: 'RESEND', fromEmail: 'me@hamxell.test', fromName: 'HAMXELL', apiKey: 're_SECRET_KEY_123456', ...o });

  it('refuses to send until a provider is configured', async () => {
    const { c } = await withEmail(); const id = await inquiry();
    const r = await c.post(`/api/admin/inquiries/${id}/replies`, { subject: 'Hi', body: 'Hello' }); expect(r.status).toBe(409); expect((await json(r)).error.code).toBe('EMAIL_NOT_CONFIGURED');
  });
  it('sends through each provider with the right request shape, records the result and marks the inquiry replied', async () => {
    const { c } = await withEmail(); const id = await inquiry();
    const cases = [['RESEND', {}, 'api.resend.com', (i) => i.headers.authorization === 'Bearer re_SECRET_KEY_123456' && JSON.parse(i.body).to[0] === 'ada@example.test', { id: 'r1' }],
      ['BREVO', {}, 'api.brevo.com', (i) => i.headers['api-key'] === 're_SECRET_KEY_123456' && JSON.parse(i.body).to[0].email === 'ada@example.test', { messageId: 'b1' }],
      ['POSTMARK', {}, 'api.postmarkapp.com', (i) => i.headers['x-postmark-server-token'] === 're_SECRET_KEY_123456' && JSON.parse(i.body).To === 'ada@example.test', { MessageID: 'p1' }],
      ['MAILGUN', { domain: 'mg.hamxell.test' }, 'api.mailgun.net/v3/mg.hamxell.test', (i) => i.headers.authorization.startsWith('Basic ') && new URLSearchParams(i.body).get('to') === 'ada@example.test', { id: 'm1' }]];
    for (const [provider, extra, host, check, resp] of cases) {
      await configure(c, { provider, ...extra }); providerFetch = fakeFetch(200, resp); sent = [];
      const r = await c.post(`/api/admin/inquiries/${id}/replies`, { subject: 'Re: Atlas', body: 'Thanks for reaching out.' });
      expect(r.status, provider).toBe(201); const reply = (await json(r)).data;
      expect(reply).toMatchObject({ deliveryStatus: 'SENT', providerUsed: provider, providerMessageId: Object.values(resp)[0], toEmail: 'ada@example.test' });
      expect(sent[0].url).toContain(host); expect(check(sent[0].init), provider).toBe(true);
    }
    const inq = (await t.pool.query('select status, replied_at from contact_messages where id = $1', [id])).rows[0]; expect(inq.status).toBe('REPLIED'); expect(inq.replied_at).not.toBeNull();
    expect((await json(await c.get(`/api/admin/inquiries/${id}/replies`))).data).toHaveLength(4);
  });
  it('records a failure without leaking the key and leaves the inquiry status alone', async () => {
    const { c } = await withEmail(); const id = await inquiry(); await configure(c);
    providerFetch = fakeFetch(401, { message: 'bad key re_SECRET_KEY_123456' });
    const reply = (await json(await c.post(`/api/admin/inquiries/${id}/replies`, { subject: 'Hi', body: 'Hello' }))).data;
    expect(reply).toMatchObject({ deliveryStatus: 'FAILED', errorReason: 'Provider returned HTTP 401' }); expect(JSON.stringify(reply)).not.toContain('SECRET');
    providerFetch = async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); };
    expect((await json(await c.post(`/api/admin/inquiries/${id}/replies`, { subject: 'Hi', body: 'Hello' }))).data.errorReason).toBe('Provider timed out');
    expect((await t.pool.query('select status from contact_messages where id = $1', [id])).rows[0].status).toBe('NEW');
  });
  it('rejects header-injection subjects and unknown inquiries', async () => {
    const { c } = await withEmail(); const id = await inquiry(); await configure(c);
    expect((await c.post(`/api/admin/inquiries/${id}/replies`, { subject: 'Hi\r\nBcc: evil@x.test', body: 'Hello' })).status).toBe(422);
    expect((await c.post('/api/admin/inquiries/00000000-0000-4000-8000-000000000000/replies', { subject: 'Hi', body: 'Hello' })).status).toBe(404);
    expect(sent).toHaveLength(0);
  });
  it('manages reusable templates with placeholders filled from the inquiry', async () => {
    const { c } = await withEmail(); const id = await inquiry();
    const tpl = (await json(await c.post('/api/admin/email-templates', { name: 'Thanks', subject: 'Re: {{project}}', body: 'Hi {{name}}, thanks about {{project}}.' }))).data;
    expect((await c.post('/api/admin/email-templates', { name: 'Thanks', subject: 's', body: 'b' })).status).toBe(409);
    expect((await json(await c.get(`/api/admin/email-templates/${tpl.id}/render/${id}`))).data).toEqual({ subject: 'Re: Atlas', body: 'Hi Ada, thanks about Atlas.' });
    expect((await c.patch(`/api/admin/email-templates/${tpl.id}`, { body: 'New', expectedRevision: 1 })).status).toBe(200);
    expect((await c.patch(`/api/admin/email-templates/${tpl.id}`, { body: 'Stale', expectedRevision: 1 })).status).toBe(409);
    expect((await c.del(`/api/admin/email-templates/${tpl.id}`)).status).toBe(204);
  });
});

describe('GitHub token for imports', () => {
  it('is stored encrypted and never echoed', async () => {
    const c = await admin();
    expect((await c.put('/api/admin/settings/integrations/github', { token: 'ghp_abcdefgh12345' })).status).toBe(200);
    expect((await t.pool.query(`select value::text v from site_settings where key = 'integration.github'`)).rows[0].v).not.toContain('ghp_abcdefgh12345');
    const s = (await json(await c.get('/api/admin/settings'))).data; expect(s.integrations.githubConfigured).toBe(true); expect(JSON.stringify(s)).not.toContain('ghp_');
  });
});
