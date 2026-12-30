import { randomBytes } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { loadConfig } from '../../server/src/config/index.js';
import { safeErrorMessage } from '../../server/src/core/errors.js';
import { bootstrapDevelopmentOwner } from '../../server/src/modules/auth/dev-owner.js';
import { createJobsService } from '../../server/src/modules/jobs/jobs.service.js';

const key = randomBytes(32).toString('base64');
const prod = { NODE_ENV: 'production', DATABASE_URL: 'postgres://u:p@db/x', MASTER_ENCRYPTION_KEY: key, SERVER_SECRET: randomBytes(48).toString('base64url') };

describe('production configuration', () => {
  it('accepts a complete environment', () => { expect(loadConfig(prod).isProd).toBe(true); });
  it('requires an explicit database', () => { expect(() => loadConfig({ ...prod, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/); });
  it('refuses the built-in development secrets', () => {
    const dev = loadConfig({});
    expect(() => loadConfig({ ...prod, SERVER_SECRET: dev.SERVER_SECRET })).toThrow(/development secrets/);
    expect(() => loadConfig({ ...prod, MASTER_ENCRYPTION_KEY: dev.MASTER_ENCRYPTION_KEY })).toThrow(/development secrets/);
  });
  it('requires a 32-byte master key', () => { expect(() => loadConfig({ ...prod, MASTER_ENCRYPTION_KEY: 'c2hvcnQ=' })).toThrow(/32 bytes/); });
  it('rejects development owner credentials outside development', () => {
    expect(() => loadConfig({ ...prod, DEV_OWNER_EMAIL: 'dev@example.test', DEV_OWNER_PASSWORD: 'dev-password-long-enough' })).toThrow(/development-only/);
  });
});

describe('start commands', () => {
  it('npm start runs the real server, never the preview', () => {
    const { scripts } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    expect(scripts.start).toContain('scripts/start.mjs');
    expect(scripts.start).not.toContain('preview');
    expect(fs.readFileSync('scripts/start.mjs', 'utf8')).toContain("process.env.NODE_ENV = 'production'");
  });
  it('the synthetic preview refuses to run in production', () => {
    const r = spawnSync(process.execPath, ['scripts/preview-server.mjs'], { env: { ...process.env, NODE_ENV: 'production' }, encoding: 'utf8', timeout: 10_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/synthetic data/);
  });
});

describe('development owner bootstrap', () => {
  const ownerDb = (existing) => ({ select: () => ({ from: () => ({ limit: async () => existing ? [existing] : [] }) }) });

  it('creates the first owner only in development when both credentials are set', async () => {
    const createOwner = vi.fn();
    const created = await bootstrapDevelopmentOwner({ nodeEnv: 'development', db: ownerDb(null), auth: { createOwner }, email: 'owner@localhost', password: 'dev-password-long-enough' });
    expect(created).toBe(true);
    expect(createOwner).toHaveBeenCalledWith('owner@localhost', 'dev-password-long-enough');
  });

  it('does not overwrite an existing development owner', async () => {
    const createOwner = vi.fn();
    const created = await bootstrapDevelopmentOwner({ nodeEnv: 'development', db: ownerDb({ id: 'existing' }), auth: { createOwner }, email: 'owner@localhost', password: 'dev-password-long-enough' });
    expect(created).toBe(false);
    expect(createOwner).not.toHaveBeenCalled();
  });

  it('rejects partial credentials and rejects dev credentials outside development', async () => {
    await expect(bootstrapDevelopmentOwner({ nodeEnv: 'development', db: ownerDb(null), auth: { createOwner: vi.fn() }, email: 'owner@localhost', password: '' })).rejects.toThrow(/both be set/);
    await expect(bootstrapDevelopmentOwner({ nodeEnv: 'production', db: ownerDb(null), auth: { createOwner: vi.fn() }, email: 'owner@localhost', password: 'dev-password-long-enough' })).rejects.toThrow(/development-only/);
  });

  it('does nothing in production when no development credentials are configured', async () => {
    const createOwner = vi.fn();
    expect(await bootstrapDevelopmentOwner({ nodeEnv: 'production', db: ownerDb(null), auth: { createOwner } })).toBe(false);
    expect(createOwner).not.toHaveBeenCalled();
  });
});

describe('log safety', () => {
  it('drops query parameters from database errors', () => {
    const error = new Error('Failed query: insert into t values ($1)\nparams: hunter2', { cause: Object.assign(new Error('relation "t" does not exist'), { code: '42P01' }) });
    expect(safeErrorMessage(error)).toBe('database query failed: 42P01 relation "t" does not exist');
  });
});

describe('worker shutdown', () => {
  it('stop() resolves only after the running job has finished, and claims no further job', async () => {
    let release; let claimed = 0; let finished = false;
    const gate = new Promise((resolve) => { release = resolve; });
    const db = { update: () => ({ set: () => ({ where: () => Object.assign(Promise.resolve(), { returning: async () => [] }) }) }), execute: async () => ({ rows: [{ id: String(++claimed), kind: 'slow', payload: {}, attempts: 1, max_attempts: 3 }] }) };
    const jobs = createJobsService({ db });
    jobs.register('slow', async () => { await gate; finished = true; });
    jobs.start({ intervalMs: 5 });
    await new Promise((resolve) => setTimeout(resolve, 40));
    const stopped = jobs.stop();
    expect(finished).toBe(false);
    release(); await stopped;
    expect(finished).toBe(true);
    expect(claimed).toBe(1);
  });
});
