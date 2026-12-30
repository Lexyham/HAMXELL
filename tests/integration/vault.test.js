import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot, client, OWNER, projectBody, png } from '../helpers.js';
import { totpAt, decrypt, encrypt } from '../../server/src/core/crypto.js';
import { rotateMasterKey } from '../../server/src/modules/vault/vault.service.js';

const PIN = '482915'; const SECRET = 'sk_live_SUPER_SECRET_VALUE_12345';
let t;
beforeAll(async () => { t = await boot({ VAULT_IDLE_SECONDS: '30' }); });
afterAll(async () => { await t.stop(); });
beforeEach(async () => { await t.reset(); await t.services.auth.createOwner(OWNER.email, OWNER.password); });

const setup = async ({ unlock = true } = {}) => {
  const c = client(t.app); await c.login();
  expect((await c.post('/api/admin/vault/pin/setup', { password: OWNER.password, pin: PIN })).status).toBe(201);
  if (unlock) expect((await c.post('/api/admin/vault/unlock', { pin: PIN })).status).toBe(200);
  return c;
};
const note = async (c, o = {}) => (await (await c.post('/api/admin/vault/notes', { title: 'Stripe', body: 'billing keys', secrets: [{ label: 'API key', environment: 'PROD', value: SECRET }], ...o })).json()).data;

describe('PIN gate & session lock', () => {
  it('everything is locked until the PIN is verified; wrong PIN fails; setup needs the password', async () => {
    const c = client(t.app); await c.login();
    expect((await c.post('/api/admin/vault/pin/setup', { password: 'wrong-password-1', pin: PIN })).status).toBe(403);
    expect((await c.post('/api/admin/vault/pin/setup', { password: OWNER.password, pin: '12' })).status).toBe(422);
    await c.post('/api/admin/vault/pin/setup', { password: OWNER.password, pin: PIN });
    expect((await c.post('/api/admin/vault/pin/setup', { password: OWNER.password, pin: PIN })).status).toBe(409);
    for (const [m, u] of [['GET', '/api/admin/vault/notes'], ['POST', '/api/admin/vault/notes'], ['GET', '/api/admin/vault/expiring'], ['POST', '/api/admin/vault/backup']]) {
      const r = await c.call(m, u, { body: m === 'POST' ? {} : undefined }); expect(r.status, u).toBe(423);
    }
    expect((await c.post('/api/admin/vault/unlock', { pin: '000000' })).status).toBe(403);
    expect((await c.post('/api/admin/vault/unlock', { pin: PIN })).status).toBe(200);
    expect((await c.get('/api/admin/vault/notes')).status).toBe(200);
  });
  it('locks explicitly, and the lock is enforced server-side after idle time', async () => {
    const c = await setup(); await note(c);
    await c.post('/api/admin/vault/lock'); expect((await c.get('/api/admin/vault/notes')).status).toBe(423);
    await c.post('/api/admin/vault/unlock', { pin: PIN });
    await t.pool.query("update sessions set vault_last_active_at = now() - interval '31 seconds'");
    const r = await c.get('/api/admin/vault/notes'); expect(r.status).toBe(423); expect((await r.json()).error.code).toBe('VAULT_LOCKED');
  });
  it('unlock state is per session; another session stays locked', async () => {
    await setup(); const other = client(t.app); await other.login();
    expect((await other.get('/api/admin/vault/notes')).status).toBe(423);
  });
  it('5 wrong PINs lock out guessing, even for the right PIN, and record a high-severity event', async () => {
    const c = await setup({ unlock: false });
    for (let i = 0; i < 5; i++) await c.post('/api/admin/vault/unlock', { pin: '111111' });
    const r = await c.post('/api/admin/vault/unlock', { pin: PIN }); expect(r.status).toBe(429); expect((await r.json()).error.code).toBe('PIN_LOCKED');
    const { rows } = await t.pool.query("select severity from vault_security_events where type='PIN_LOCKOUT'"); expect(rows[0].severity).toBe('high');
  });
});

describe('secret protection', () => {
  it('encrypts at rest and never returns the value in any ordinary response', async () => {
    const c = await setup(); const n = await note(c);
    const { rows } = await t.pool.query('select ciphertext from vault_secrets'); expect(rows[0].ciphertext).not.toContain(SECRET); expect(rows[0].ciphertext.startsWith('v1.')).toBe(true);
    const bodies = [JSON.stringify(n), await (await c.get('/api/admin/vault/notes')).text(), await (await c.get(`/api/admin/vault/notes/${n.id}`)).text(), await (await c.get(`/api/admin/vault/notes/${n.id}/versions`)).text()];
    for (const b of bodies) expect(b).not.toContain(SECRET);
    expect(n.secrets[0]).toMatchObject({ label: 'API key', environment: 'PROD', masked: '••••••••' });
    expect(n.secrets[0].value).toBeUndefined(); expect(n.secrets[0].ciphertext).toBeUndefined();
  });
  it('reveal needs a fresh correct PIN every time, and is audited without the value', async () => {
    const c = await setup(); const n = await note(c); const id = n.secrets[0].id;
    expect((await c.post(`/api/admin/vault/secrets/${id}/reveal`, { pin: '999999' })).status).toBe(403);
    const ok = await c.post(`/api/admin/vault/secrets/${id}/reveal`, { pin: PIN });
    expect(ok.status).toBe(200); expect((await ok.json()).data.value).toBe(SECRET); expect(ok.headers.get('cache-control')).toBe('no-store');
    const logs = JSON.stringify((await t.pool.query('select * from audit_logs')).rows) + JSON.stringify((await t.pool.query('select * from vault_security_events')).rows);
    expect(logs).not.toContain(SECRET); expect(logs).toContain('REVEAL');
  });
  it('keeps environments separate and filters by them', async () => {
    const c = await setup();
    await note(c, { title: 'Multi', secrets: [{ label: 'DB', environment: 'DEV', value: 'dev-pass' }, { label: 'DB', environment: 'PROD', value: 'prod-pass' }] });
    const prod = (await (await c.get('/api/admin/vault/notes?environment=PROD')).json()).data; expect(prod[0].secrets.map((s) => s.environment)).toEqual(['PROD']);
    expect((await c.post('/api/admin/vault/notes', { title: 'x', secrets: [{ label: 'a', environment: 'STAGING', value: 'v' }] })).status).toBe(422);
  });
  it('stores isolated environment configuration encrypted, reveals only with PIN, and never auto-loads it', async () => {
    const c = await setup();
    const values = { API_ENDPOINT: 'https://dev.example.test', PRIVATE_TOKEN: 'env-secret-should-not-leak' };
    expect((await c.put('/api/admin/vault/environments/DEV', { projectId: null, values })).status).toBe(200);
    const listed = await c.get('/api/admin/vault/environments');
    const listText = await listed.text(); expect(listText).not.toContain(values.PRIVATE_TOKEN); expect(listText).toContain('••••••••');
    const row = (await t.pool.query('select ciphertext from vault_environments')).rows[0]; expect(row.ciphertext).not.toContain(values.PRIVATE_TOKEN);
    expect((await c.post('/api/admin/vault/environments/reveal', { projectId: null, environment: 'DEV', pin: '000000' })).status).toBe(403);
    const revealedConfig = await c.post('/api/admin/vault/environments/reveal', { projectId: null, environment: 'DEV', pin: PIN });
    expect((await revealedConfig.json()).data.values).toEqual(values);
    expect((await c.get('/api/admin/vault/environments?projectId=00000000-0000-4000-8000-000000000000')).status).toBe(200);
  });
  it('overwritten values are kept encrypted, listed masked, and restorable only with the PIN', async () => {
    const c = await setup(); const n = await note(c); const sid = n.secrets[0].id;
    await c.patch(`/api/admin/vault/secrets/${sid}`, { value: 'rotated-value-2' });
    expect((await (await c.post(`/api/admin/vault/secrets/${sid}/reveal`, { pin: PIN })).json()).data.value).toBe('rotated-value-2');
    const hist = (await (await c.get(`/api/admin/vault/secrets/${sid}/history`)).json()).data; expect(hist).toHaveLength(1); expect(JSON.stringify(hist)).not.toContain(SECRET);
    expect((await c.post(`/api/admin/vault/secrets/${sid}/restore`, { versionId: hist[0].id, pin: '000000' })).status).toBe(403);
    expect((await c.post(`/api/admin/vault/secrets/${sid}/restore`, { versionId: hist[0].id, pin: PIN })).status).toBe(200);
    expect((await (await c.post(`/api/admin/vault/secrets/${sid}/reveal`, { pin: PIN })).json()).data.value).toBe(SECRET);
    const { rows } = await t.pool.query('select ciphertext from vault_secret_versions'); expect(JSON.stringify(rows)).not.toContain('rotated-value-2');
  });
  it('tracks expiry', async () => {
    const c = await setup();
    await note(c, { title: 'Soon', secrets: [{ label: 'token', environment: 'DEV', value: 'v', expiresAt: new Date(Date.now() + 5 * 86400_000).toISOString() }] });
    await note(c, { title: 'Later', secrets: [{ label: 'token2', environment: 'DEV', value: 'v', expiresAt: new Date(Date.now() + 200 * 86400_000).toISOString() }] });
    const exp = (await (await c.get('/api/admin/vault/expiring?days=30')).json()).data; expect(exp.map((e) => e.noteTitle)).toEqual(['Soon']);
    expect((await (await c.get('/api/admin/dashboard')).json()).data.vault.expiringWithin30Days).toBe(1);
  });
});

describe('notes, history & linking', () => {
  it('versions on edit, restores title/body, links a project, searches, and uses optimistic locking', async () => {
    const c = await setup(); await c.post('/api/admin/projects', projectBody()); const proj = (await (await c.get('/api/admin/projects')).json()).data[0];
    const n = await note(c, { projectId: proj.id, tags: ['billing'] });
    const u = (await (await c.patch(`/api/admin/vault/notes/${n.id}`, { body: 'changed', expectedVersion: n.version })).json()).data; expect(u.version).toBe(2);
    expect((await c.patch(`/api/admin/vault/notes/${n.id}`, { body: 'stale', expectedVersion: 1 })).status).toBe(409);
    const vs = (await (await c.get(`/api/admin/vault/notes/${n.id}/versions`)).json()).data; expect(vs[0]).toMatchObject({ version: 1, body: 'billing keys' });
    const r = (await (await c.post(`/api/admin/vault/notes/${n.id}/versions/1/restore`)).json()).data; expect(r.body).toBe('billing keys'); expect(r.version).toBe(3);
    expect((await (await c.get(`/api/admin/vault/notes?projectId=${proj.id}`)).json()).data).toHaveLength(1);
    expect((await (await c.get('/api/admin/vault/notes?q=billing')).json()).data).toHaveLength(1);
    expect((await (await c.get('/api/admin/vault/notes?q=nomatch')).json()).data).toHaveLength(0);
    expect((await c.post('/api/admin/vault/notes', { title: 'bad', projectId: crypto.randomUUID() })).status).toBe(422);
    expect((await c.patch(`/api/admin/vault/notes/${n.id}`, { projectId: crypto.randomUUID(), expectedVersion: 3 })).status).toBe(422);
  });
  it('promotes only owner-selected public image references and never copies Vault attachments or secrets', async () => {
    const c = await setup();
    const image = (await (await c.post('/api/admin/media?alt=Safe%20image', await png(), { raw: true, headers: { 'content-type': 'image/png' } })).json()).data;
    const unselected = (await (await c.post('/api/admin/media?alt=Unselected%20image', await png(41, 31), { raw: true, headers: { 'content-type': 'image/png' } })).json()).data;
    const body = `Public text\n\n![Safe image](/media/${image.id})\n\n![Unselected image](/media/${unselected.id})\n\n\`\`\`md\n![Code example](/media/${unselected.id})\n\`\`\`\n\nPASSWORD=do-not-copy-this`;
    const n = await note(c, { title: 'Promotion sample', body });
    const candidates = (await (await c.get(`/api/admin/vault/notes/${n.id}/promotion-images`)).json()).data;
    expect(candidates.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: image.id, eligible: true }), expect.objectContaining({ id: unselected.id, eligible: true })]));
    const response = await c.post(`/api/admin/vault/notes/${n.id}/promote-to-journal`, { mediaIds: [image.id] });
    expect(response.status).toBe(201);
    const promoted = (await response.json()).data;
    expect(promoted.promotedImages).toBe(1); expect(promoted.excludedImages).toBe(1);
    expect(promoted.post.body).toContain(`![Safe image](/media/${image.id})`);
    expect(promoted.post.body).not.toContain(`![Unselected image](/media/${unselected.id})`);
    expect(promoted.post.body).toContain(`![Code example](/media/${unselected.id})`);
    expect(promoted.post.body).not.toContain('PASSWORD=do-not-copy-this');
    expect((await (await c.get(`/api/admin/vault/notes/${n.id}`)).json()).data.body).toBe(body);
    const logs = JSON.stringify((await t.pool.query("select action, metadata from audit_logs where action='vault.note.promote'")).rows);
    expect(logs).toContain('vault.note.promote');
    expect((await c.post(`/api/admin/vault/notes/${n.id}/promote-to-journal`, { mediaIds: [crypto.randomUUID()] })).status).toBe(422);
  });

  it('secret edits create a labelled version entry that holds no values', async () => {
    const c = await setup(); const n = await note(c);
    await c.post(`/api/admin/vault/notes/${n.id}/secrets`, { label: 'Webhook', environment: 'TEST', value: 'whsec_ABC' });
    const vs = JSON.stringify((await (await c.get(`/api/admin/vault/notes/${n.id}/versions`)).json()).data);
    expect(vs).toContain('Webhook'); expect(vs).not.toContain('whsec_ABC');
  });
});

describe('export, backup, restore, rotation, PIN reset', () => {
  it('export requires the PIN and is audited', async () => {
    const c = await setup(); const n = await note(c);
    expect((await c.post(`/api/admin/vault/notes/${n.id}/export`, { pin: '123123' })).status).toBe(403);
    const out = (await (await c.post(`/api/admin/vault/notes/${n.id}/export`, { pin: PIN })).json()).data;
    expect(out.secrets[0].value).toBe(SECRET);
    expect((await t.pool.query("select 1 from vault_security_events where type='EXPORT'")).rowCount).toBe(1);
  });
  it('encrypted .hxcvault backup: wrong passphrase fails, tampering is detected, verify + restore work', async () => {
    const c = await setup(); await note(c); await note(c, { title: 'Second', secrets: [] });
    expect((await c.post('/api/admin/vault/backup', { pin: PIN, passphrase: 'short' })).status).toBe(422);
    const res = await c.post('/api/admin/vault/backup', { pin: PIN, passphrase: 'correct-backup-passphrase' });
    expect(res.headers.get('content-disposition')).toMatch(/\.hxcvault/); const archive = await res.text();
    expect(archive).not.toContain(SECRET); expect(archive).not.toContain('Stripe');
    expect((await c.post('/api/admin/vault/backup/verify', { archive, passphrase: 'wrong-passphrase-xx' })).status).toBe(422);
    const tampered = JSON.parse(archive); tampered.kdf.t = 4;
    expect((await c.post('/api/admin/vault/backup/verify', { archive: JSON.stringify(tampered), passphrase: 'correct-backup-passphrase' })).status).toBe(422);
    const bomb = JSON.parse(archive); bomb.kdf.m = 4194304;
    expect((await c.post('/api/admin/vault/backup/verify', { archive: JSON.stringify(bomb), passphrase: 'correct-backup-passphrase' })).status).toBe(422);
    expect((await (await c.post('/api/admin/vault/backup/verify', { archive, passphrase: 'correct-backup-passphrase' })).json()).data).toMatchObject({ ok: true, notes: 2, secrets: 1 });
    expect((await c.post('/api/admin/vault/backup/restore', { pin: '000000', archive, passphrase: 'correct-backup-passphrase' })).status).toBe(403);
    const r = (await (await c.post('/api/admin/vault/backup/restore', { pin: PIN, archive, passphrase: 'correct-backup-passphrase' })).json()).data; expect(r).toEqual({ notes: 2, secrets: 1 });
    const restored = (await (await c.get('/api/admin/vault/notes?q=restored')).json()).data;
    expect(restored).toHaveLength(2);
    const sid = restored.find((x) => x.title.startsWith('Stripe')).secrets[0].id;
    expect((await (await c.post(`/api/admin/vault/secrets/${sid}/reveal`, { pin: PIN })).json()).data.value).toBe(SECRET);
  });
  it('master-key rotation re-wraps the DEK atomically without touching secret rows', async () => {
    const c = await setup(); const n = await note(c); const sid = n.secrets[0].id;
    const before = (await t.pool.query('select ciphertext from vault_secrets')).rows[0].ciphertext;
    const newKey = Buffer.alloc(32, 42).toString('base64');
    await expect(rotateMasterKey(t.db, Buffer.alloc(32, 1).toString('base64'), newKey)).rejects.toThrow();
    await rotateMasterKey(t.db, t.config.MASTER_ENCRYPTION_KEY, newKey);
    expect((await t.pool.query('select ciphertext from vault_secrets')).rows[0].ciphertext).toBe(before);
    const wrapped = (await t.pool.query('select wrapped_dek from vault_keys')).rows[0].wrapped_dek;
    expect(() => decrypt(wrapped, t.config.MASTER_ENCRYPTION_KEY)).toThrow();
    const dek = decrypt(wrapped, newKey); expect(decrypt(before, dek)).toBe(SECRET);
    await rotateMasterKey(t.db, newKey, t.config.MASTER_ENCRYPTION_KEY);
    expect((await (await c.post(`/api/admin/vault/secrets/${sid}/reveal`, { pin: PIN })).json()).data.value).toBe(SECRET);
    void encrypt;
  });
  it('PIN reset needs password + second factor, invalidates all vault sessions, and keeps secrets readable', async () => {
    const c = await setup(); const n = await note(c); const sid = n.secrets[0].id;
    expect((await c.post('/api/admin/vault/pin/reset', { password: OWNER.password, newPin: '735190' })).status).toBe(200);
    expect((await c.get('/api/admin/vault/notes')).status).toBe(423);
    expect((await c.post('/api/admin/vault/unlock', { pin: PIN })).status).toBe(403);
    await c.post('/api/admin/vault/unlock', { pin: '735190' });
    expect((await (await c.post(`/api/admin/vault/secrets/${sid}/reveal`, { pin: '735190' })).json()).data.value).toBe(SECRET);
    const { secret } = (await (await c.post('/api/admin/auth/totp/setup')).json()).data;
    const { recoveryCodes } = (await (await c.post('/api/admin/auth/totp/confirm', { code: totpAt(secret) })).json()).data;
    expect((await c.post('/api/admin/vault/pin/reset', { password: OWNER.password, newPin: '222333' })).status).toBe(403);
    expect((await c.post('/api/admin/vault/pin/reset', { password: OWNER.password, totp: '000000', newPin: '222333' })).status).toBe(403);
    expect((await c.post('/api/admin/vault/pin/reset', { password: OWNER.password, totp: recoveryCodes[0], newPin: '222333' })).status).toBe(200);
    expect((await c.post('/api/admin/vault/pin/reset', { password: OWNER.password, totp: recoveryCodes[0], newPin: '444555' })).status).toBe(403);
    expect((await t.pool.query("select severity from vault_security_events where type='PIN_RESET'")).rows.every((r) => r.severity === 'high')).toBe(true);
  });
});

describe('vault attachments', () => {
  it('requires a session for file routes', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    for (const [method, path] of [['GET', `notes/${id}/files`], ['POST', `notes/${id}/files`], ['POST', `files/${id}/open`], ['DELETE', `files/${id}`]]) {
      expect([401, 403]).toContain((await t.app.request(`/api/admin/vault/${path}`, { method })).status);
    }
  });
});
describe('vault attachment round trip', () => {
  it('stores ciphertext and needs the PIN to open', async () => {
    const c = client(t.app); await c.login();
    await c.post('/api/admin/vault/pin/setup', { password: OWNER.password, pin: PIN }); await c.post('/api/admin/vault/unlock', { pin: PIN });
    const note = (await (await c.post('/api/admin/vault/notes', { title: 'Files', body: '', secrets: [] })).json()).data;
    const data = Buffer.from('API_KEY=plain-value').toString('base64');
    const added = await c.post(`/api/admin/vault/notes/${note.id}/files`, { name: 'a.env', mime: 'text/plain', data });
    expect(added.status).toBe(201);
    const id = (await added.json()).data.id;
    const stored = (await t.pool.query('select storage_key, ciphertext from vault_attachments')).rows[0];
    expect(stored.storage_key).toMatch(/^vault\//); expect(stored.ciphertext).toBeNull();
    const encryptedObject = await (await import('node:fs/promises')).readFile(`${t.dir}/${stored.storage_key}`, 'utf8');
    expect(encryptedObject).not.toContain(data); expect(encryptedObject.startsWith('v1.')).toBe(true);
    expect((await c.post(`/api/admin/vault/files/${id}/open`, { pin: '000000' })).status).not.toBe(200);
    expect((await (await c.post(`/api/admin/vault/files/${id}/open`, { pin: PIN })).json()).data.data).toBe(data);
  });
});

describe('microphone policy', () => {
  it('is allowed only in the admin workspace', async () => {
    const policy = async (p) => (await t.app.request(p)).headers.get('permissions-policy');
    expect(await policy('/backdoor')).toContain('microphone=(self)');
    expect(await policy('/api/v1/projects')).toContain('microphone=()');
  });
});
