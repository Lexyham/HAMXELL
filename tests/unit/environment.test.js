import { randomBytes } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { loadConfig } from '../../server/src/config/index.js';

const s3 = { STORAGE_DRIVER: 's3', S3_ENDPOINT: 'https://s3.example.com', S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'a', S3_SECRET_ACCESS_KEY: 's' };
const prod = { NODE_ENV: 'production', DATABASE_URL: 'postgres://u:p@db.example.com/x', MASTER_ENCRYPTION_KEY: randomBytes(32).toString('base64'), SERVER_SECRET: randomBytes(48).toString('base64url') };

describe('environment separation', () => {
  it('refuses real providers in development', () => { expect(() => loadConfig(s3)).toThrow(/development/); });
  it('keeps configured providers in production', () => { expect(loadConfig({ ...prod, ...s3 }).STORAGE_DRIVER).toBe('s3'); });
  it('treats blank values as unset', () => { expect(loadConfig({ SERVER_SECRET: '' }).SERVER_SECRET).not.toBe(''); });
  it('rejects blank production secrets', () => { expect(() => loadConfig({ ...prod, SERVER_SECRET: '' })).toThrow(/SERVER_SECRET/); });
});
