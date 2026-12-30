import { describe, it, expect } from 'vitest';
import pg from 'pg';
import { createCache } from '../../server/src/modules/cache/cache.js';

const connectionString = process.env.TEST_DATABASE_URL ?? 'postgres://hamxell:hamxell_dev@127.0.0.1:5432/hamxell_test';

describe('HTML cache across instances', () => {
  it('is flushed by another instance over LISTEN/NOTIFY, and expires', async () => {
    const pool = new pg.Pool({ connectionString });
    const a = createCache({ pool, connectionString }); const b = createCache({ pool, connectionString, ttlMs: 50 });
    await a.start(); await b.start();
    a.setPage('k', Buffer.from('x'), a.generation);
    await b.invalidate(['projects']);
    await expect.poll(() => a.getPage('k')).toBeNull();
    b.setPage('k', Buffer.from('y'), b.generation);
    await expect.poll(() => b.getPage('k')).toBeNull();
    await a.stop(); await b.stop(); await pool.end();
  });
});
