import { describeDb } from '../config/devGuard.js';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import { createDb } from './client.js';
import { loadConfig } from '../config/index.js';
import { safeErrorMessage } from '../core/errors.js';

export async function runMigrations(db) {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../../migrations', import.meta.url)) });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const cfg = loadConfig(); console.log(`target database: ${describeDb(cfg.DATABASE_URL)}`); const { db, close } = createDb(cfg.DATABASE_URL);
    await runMigrations(db); await close(); console.log('migrations applied');
  } catch (e) {
    console.error(`migration failed: ${safeErrorMessage(e)}`); process.exit(1);
  }
}
