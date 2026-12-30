import { devViolations } from './src/config/devGuard.js';

if (process.env.NODE_ENV !== 'production' && devViolations({ DATABASE_URL: process.env.DATABASE_URL }).length) {
  throw new Error('drizzle-kit: DATABASE_URL is not local. Set NODE_ENV=production if that is intended.');
}

export default {
  dialect: 'postgresql',
  schema: './server/src/database/schema.js',
  out: './server/migrations',
  dbCredentials: { url: process.env.DATABASE_URL ?? 'postgres://hamxell:hamxell_dev@127.0.0.1:5432/hamxell_dev' },
};
