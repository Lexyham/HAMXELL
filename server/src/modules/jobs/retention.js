import { sql } from 'drizzle-orm';
import { rollupDays } from '../analytics/rollup.js';

export const RETENTION = Object.freeze({ analyticsDays: 400, engagementDays: 400, sessionDays: 30, jobDays: 30, grantDays: 2, contactYears: 3, unmatchedInboundDays: 90 });

export async function purgeExpired(db, now = new Date(), { storage = null } = {}) {
  const ago = (days) => new Date(now.getTime() - days * 86_400_000);
  const del = async (q) => (await db.execute(q)).rowCount ?? 0;
  // Roll up first so no event is deleted before it is counted. If this fails, nothing is purged and the job retries.
  await rollupDays(db, now);
  // Inquiry attachment files go first; an inquiry whose files could not be deleted is kept and retried next run.
  const inquiryCutoff = new Date(now.getTime() - RETENTION.contactYears * 365 * 86_400_000);
  const keep = new Set();
  if (storage) {
    const files = (await db.execute(sql`select a.inquiry_id, a.storage_key from inquiry_attachments a join contact_messages m on m.id = a.inquiry_id where m.status = 'CLOSED' and m.updated_at < ${inquiryCutoff}`)).rows;
    for (const f of files) { try { await storage.remove(f.storage_key); } catch { keep.add(f.inquiry_id); } }
  }
  const keepSql = keep.size ? sql` and id not in (${sql.join([...keep].map((i) => sql`${i}::uuid`), sql`, `)})` : sql``;
  return {
    analyticsEvents: await del(sql`delete from analytics_events where created_at < ${ago(RETENTION.analyticsDays)}`),
    announcementImpressions: await del(sql`delete from announcement_impressions where created_at < ${ago(RETENTION.engagementDays)}`),
    announcementClicks: await del(sql`delete from announcement_clicks where created_at < ${ago(RETENTION.engagementDays)}`),
    expiredSessions: await del(sql`delete from sessions where expires_at < ${ago(RETENTION.sessionDays)} or revoked_at < ${ago(RETENTION.sessionDays)}`),
    finishedJobs: await del(sql`delete from background_jobs where status = 'DONE' and finished_at < ${ago(RETENTION.jobDays)}`),
    restrictedGrants: await del(sql`delete from restricted_grants where expires_at < ${ago(RETENTION.grantDays)}`),
    unmatchedInbound: await del(sql`delete from inbound_emails where inquiry_id is null and received_at < ${ago(RETENTION.unmatchedInboundDays)}`),
    closedInquiries: await del(sql`delete from contact_messages where status = 'CLOSED' and updated_at < ${inquiryCutoff}${keepSql}`),
  };
}
