import { sql } from 'drizzle-orm';
import { loadConfig } from '../../server/src/config/index.js';
import { createDb } from '../../server/src/database/client.js';
import { createAuthService } from '../../server/src/modules/auth/auth.service.js';
export default async function setup() {
  const url = 'postgres://hamxell:hamxell_dev@127.0.0.1:5432/hamxell_test';
  const cfg = loadConfig({ NODE_ENV: 'test', DATABASE_URL: url }); const { db, close } = createDb(url);
  await db.execute(sql`TRUNCATE content_drafts, analytics_daily_aggregates, analytics_project_aggregates, users, sessions, media, projects, contact_messages, audit_logs, analytics_events, vault_keys, vault_notes, vault_security_events, vault_settings, recovery_codes, revisions, notifications, entity_reactions, pages, capabilities, background_jobs, email_templates, site_config_snapshots, site_settings, journal_posts, announcements, contact_replies, project_sync_jobs, project_sources, redirects, password_resets, categories, tags, technologies RESTART IDENTITY CASCADE`);
  await createAuthService({ db, config: cfg }).createOwner('owner@hamxell.test', 'correct horse battery staple');
  await close();
}
