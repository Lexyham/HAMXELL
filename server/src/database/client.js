import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

export function createDb(connectionString) {
  const pool = new pg.Pool({ connectionString, max: process.env.NODE_ENV === 'development' ? 1 : 10 });
  const db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}
