import { and, eq, sql, gte, lte, gt, isNull, or, ne, desc, asc, inArray } from 'drizzle-orm';
import { analyticsEvents, projects, contactMessages, projectReleases, announcements, notifications } from '../../database/schema.js';
import { hmac } from '../../core/crypto.js';
import { AppError } from '../../core/errors.js';
import { VITAL_METRICS, rateVital, validVitalValue, normalizeVitalPath, weightedPercentile, ratio } from './vitals.js';
import { dailyRows, projectRows } from './rollup.js';

export const EVENT_TYPES = ['PAGE_VIEW', 'PROJECT_VIEW', 'STAR', 'UNSTAR', 'INQUIRY_OPEN', 'GATE_SWITCH', 'GATE_VIEW', 'GATE_RETURN', 'PROJECT_CLICK', 'WEB_VITAL'];
export const GATE_TYPES = ['GATE_SWITCH', 'GATE_VIEW', 'GATE_COMPLETE', 'GATE_RETURN'];
export const deviceOf = (ua = '') => /ipad|tablet/i.test(ua) ? 'tablet' : /mobi|android|iphone/i.test(ua) ? 'mobile' : 'desktop';
const uaFamily = (ua = '') => /firefox/i.test(ua) ? 'firefox' : /chrome|chromium|edg/i.test(ua) ? 'chromium' : /safari/i.test(ua) ? 'safari' : 'other';
const today = () => new Date().toISOString().slice(0, 10);
// Two-letter code from the CDN/proxy header, or null. XX (unknown) and T1 (Tor) are not countries.
export const countryOf = (value) => { const c = String(value ?? '').trim().toUpperCase(); return /^[A-Z]{2}$/.test(c) && c !== 'XX' ? c : null; };

export const RECENT_RELEASE_DAYS = 30;
const LIST_SIZE = 5;
const iso = (d) => d?.toISOString() ?? null;

export function createAnalyticsService({ db, config, projects: projectsSvc }) {
  const dailySalt = (day) => hmac(config.SERVER_SECRET, `analytics-salt:${day}`);
  return {
    sessionHash(visitId, userAgent) { const day = today(); return { day, hash: hmac(dailySalt(day), `${visitId}|${uaFamily(userAgent)}`) }; },
    async record({ type, projectId, visitId, userAgent, source = null, country = null, includeRestricted = false }) {
      const day = today();
      if (projectId) { const [p] = await projectsSvc.getPublicByIds([projectId], { includeRestricted }); if (!p) return; }
      const sessionHash = hmac(dailySalt(day), `${visitId}|${uaFamily(userAgent)}`);
      await db.insert(analyticsEvents).values({ type, projectId: projectId ?? null, sessionHash, device: deviceOf(userAgent), day, source, country: countryOf(country) });
    },
    async recordVital({ metric, value, path, visitId, userAgent, country = null }) {
      const clean = normalizeVitalPath(path);
      if (!clean || !validVitalValue(metric, value)) return false;
      const day = today();
      await db.insert(analyticsEvents).values({ type: 'WEB_VITAL', projectId: null, sessionHash: hmac(dailySalt(day), `${visitId}|${uaFamily(userAgent)}`), device: deviceOf(userAgent), day, metric, metricValue: value, path: clean, country: countryOf(country) });
      return true;
    },
    async recordGate({ type, visitId, userAgent }) {
      if (!GATE_TYPES.includes(type)) return;
      const day = today();
      await db.insert(analyticsEvents).values({ type, projectId: null, sessionHash: hmac(dailySalt(day), `${visitId ?? 'none'}|${uaFamily(userAgent)}`), device: deviceOf(userAgent), day });
    },
    async gateStats(days = 7) {
      const since = new Date(Date.now() - (days - 1) * 86400_000).toISOString().slice(0, 10);
      const rows = (await db.execute(sql`select dimension as t, sum(count)::int as n from ${dailyRows(since, today())} where metric = 'type' and dimension like 'GATE%' group by 1`)).rows;
      const by = Object.fromEntries(rows.map((r) => [r.t, r.n]));
      return { days, switchActivations: by.GATE_SWITCH ?? 0, warningPageViews: by.GATE_VIEW ?? 0, grantsIssued: by.GATE_COMPLETE ?? 0, returnsToStandard: by.GATE_RETURN ?? 0 };
    },
    /** @param {{ from?: string, to?: string, preset?: string, compare?: boolean }} [opts] */
    async report({ from, to, preset, compare = false } = {}) {
      const iso = (d) => d.toISOString().slice(0, 10);
      const end = to ?? today(); const startOf = (e, n) => iso(new Date(Date.parse(e) - (n - 1) * 86400_000));
      const start = from ?? startOf(end, preset === 'today' ? 1 : preset === '30d' ? 30 : 7);
      if (start > end) throw new AppError(422, 'VALIDATION_FAILED', 'Request validation failed', [{ path: 'from', message: 'must not be after to' }]);
      const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400_000) + 1;
      if (days > 400) throw new AppError(422, 'VALIDATION_FAILED', 'Request validation failed', [{ path: 'from', message: 'range is limited to 400 days' }]);
      const window = async (s, e) => {
        const rows = (await db.execute(sql`select day, metric, dimension, bucket, sum(count)::int as n from ${dailyRows(s, e)} group by 1, 2, 3, 4`)).rows;
        const sumBy = (list) => list.reduce((o, r) => { o[r.dimension] = (o[r.dimension] ?? 0) + r.n; return o; }, {});
        const visitTypes = rows.filter((r) => r.metric === 'type' && !r.dimension.startsWith('GATE') && r.dimension !== 'WEB_VITAL');
        const t = sumBy(visitTypes);
        const gateTypes = sumBy(rows.filter((r) => r.metric === 'type' && r.dimension.startsWith('GATE')));
        const gate = { switchActivations: gateTypes.GATE_SWITCH ?? 0, warningPageViews: gateTypes.GATE_VIEW ?? 0, acknowledgementsAndGrants: gateTypes.GATE_COMPLETE ?? 0, returnsToStandard: gateTypes.GATE_RETURN ?? 0 };
        const [devices, sources, countries] = ['device', 'source', 'country'].map((m) => sumBy(rows.filter((r) => r.metric === m)));
        const top = (await db.execute(sql`select p.id, p.slug, p.name, sum(a.views)::int as views, sum(a.stars)::int as stars, sum(a.opens)::int as opens, sum(a.clicks)::int as clicks
          from ${projectRows(s, e)} join projects p on p.id = a.project_id group by p.id, p.slug, p.name order by sum(a.views) desc, p.name limit 10`)).rows;
        const [{ n: inquiries }] = await db.select({ n: sql`count(*)::int` }).from(contactMessages).where(and(gte(contactMessages.createdAt, new Date(`${s}T00:00:00Z`)), sql`${contactMessages.createdAt} < ${new Date(Date.parse(e) + 86400_000)}`));
        const [{ n: impressions }] = await db.execute(sql`select count(*)::int as n from announcement_impressions where day >= ${s} and day <= ${e}`).then((r) => r.rows);
        const [{ n: clicks }] = await db.execute(sql`select count(*)::int as n from announcement_clicks where day >= ${s} and day <= ${e}`).then((r) => r.rows);
        const [{ n: reactions }] = await db.execute(sql`select coalesce(sum(count), 0)::int as n from ${dailyRows(s, e)} where metric = 'reaction'`).then((r) => r.rows);
        const sent = (await db.execute(sql`select project_id, count(*)::int as n from contact_messages
          where project_id is not null and created_at >= ${`${s}T00:00:00Z`}::timestamptz and created_at < ${`${e}T00:00:00Z`}::timestamptz + interval '1 day' group by 1`)).rows;
        const sentBy = Object.fromEntries(sent.map((r) => [r.project_id, r.n]));
        // Aggregate only: no visitor or session identifiers leave these queries.
        const savedProjects = (await db.execute(sql`with s as (select project_id as id, sum(stars)::int as stars from ${projectRows(s, e)} group by 1),
          a as (select (x.v)::uuid as id, count(*)::int as n from contact_messages m, jsonb_array_elements_text(m.starred_project_ids) as x(v)
            where m.created_at >= ${`${s}T00:00:00Z`}::timestamptz and m.created_at < ${`${e}T00:00:00Z`}::timestamptz + interval '1 day' group by 1)
          select p.id, p.name, p.slug, coalesce(s.stars, 0)::int as stars, coalesce(a.n, 0)::int as attached
          from projects p left join s on s.id = p.id left join a on a.id = p.id
          where coalesce(s.stars, 0) > 0 or coalesce(a.n, 0) > 0 order by 4 desc, 5 desc, p.name limit 10`)).rows;
        const reactionRows = (await db.execute(sql`select day, split_part(dimension, ':', 1) as "targetType", split_part(dimension, ':', 2) as "reactionType", sum(count)::int as n from ${dailyRows(s, e)} where metric = 'reaction' group by 1, 2, 3`)).rows;
        const reactionBreakdown = Object.values(reactionRows.reduce((m, r) => { const k = `${r.targetType}:${r.reactionType}`; (m[k] ??= { targetType: r.targetType, reactionType: r.reactionType, count: 0 }).count += r.n; return m; }, {}))
          .sort((a, b) => b.count - a.count || a.targetType.localeCompare(b.targetType) || a.reactionType.localeCompare(b.reactionType));
        const withRates = top.map((p) => ({ ...p, inquiries: sentBy[p.id] ?? 0, submissionRate: ratio(sentBy[p.id] ?? 0, p.views), conversionRate: ratio(p.opens, p.views), starRate: ratio(p.stars, p.views) }));
        const mostClicked = [...withRates].filter((p) => p.clicks > 0).sort((a, b) => b.clicks - a.clicks || a.name.localeCompare(b.name))[0] ?? null;
        const annRows = (await db.execute(sql`select a.id, a.caption,
          (select count(*)::int from announcement_impressions i where i.announcement_id = a.id and i.day >= ${s} and i.day <= ${e}) as impressions,
          (select count(*)::int from announcement_clicks k where k.announcement_id = a.id and k.day >= ${s} and k.day <= ${e}) as clicks
          from announcements a where a.deleted_at is null order by a.created_at desc limit 50`)).rows;
        const announcementStats = annRows.filter((r) => r.impressions > 0 || r.clicks > 0).map((r) => ({ id: r.id, caption: r.caption, impressions: r.impressions, clicks: r.clicks, clickThroughRate: ratio(r.clicks, r.impressions) }));
        const vitals = {}; const byPath = {};
        for (const m of VITAL_METRICS) {
          const vals = rows.filter((r) => r.metric === `vital:${m}`);
          const p75 = weightedPercentile(vals, 75);
          vitals[m] = { samples: vals.reduce((n, r) => n + r.n, 0), p75, rating: p75 === null ? null : rateVital(m, p75) };
        }
        for (const r of rows.filter((x) => x.metric === 'vital:LCP')) (byPath[r.dimension] ??= []).push(r);
        const slowPages = Object.entries(byPath).map(([path, vals]) => ({ path, samples: vals.reduce((n, r) => n + r.n, 0), lcpP75: weightedPercentile(vals, 75) }))
          .filter((x) => rateVital('LCP', x.lcpP75) !== 'good').sort((a, b) => b.lcpP75 - a.lcpP75).slice(0, 10);
        const series = []; for (let i = 0; i < days; i++) { const day = iso(new Date(Date.parse(s) + i * 86400_000)); const row = { day }; for (const r of visitTypes.filter((x) => x.day === day)) row[r.dimension] = r.n; const reacted = reactionRows.filter((x) => x.day === day).reduce((n, x) => n + x.n, 0); if (reacted) row.REACTION = reacted; series.push(row); }
        return { range: { from: s, to: e, days }, totals: { pageViews: t.PAGE_VIEW ?? 0, projectViews: t.PROJECT_VIEW ?? 0, stars: t.STAR ?? 0, unstars: t.UNSTAR ?? 0, inquiryOpens: t.INQUIRY_OPEN ?? 0, inquiriesReceived: inquiries, reactions, announcementImpressions: impressions, announcementClicks: clicks, projectClicks: t.PROJECT_CLICK ?? 0 },
          devices, sources, countries, gate, topProjects: withRates, savedProjects, reactionBreakdown, mostClickedProject: mostClicked ? { id: mostClicked.id, slug: mostClicked.slug, name: mostClicked.name, clicks: mostClicked.clicks } : null, announcements: announcementStats, webVitals: vitals, slowPages, series };
      };
      const current = await window(start, end);
      /** @type {any} */
      const out = { ...current, note: 'Counts are events, not people: the daily-rotating salt prevents counting unique people across days.' };
      if (compare) {
        const prevEnd = iso(new Date(Date.parse(start) - 86400_000)); const prevStart = startOf(prevEnd, days); const previous = await window(prevStart, prevEnd);
        const pct = (a, b) => (b === 0 ? (a === 0 ? 0 : null) : Math.round(((a - b) / b) * 1000) / 10);
        out.previous = { range: previous.range, totals: previous.totals };
        out.changePercent = Object.fromEntries(Object.keys(current.totals).map((k) => [k, pct(current.totals[k], previous.totals[k])]));
      }
      return out;
    },
    // Release, announcement and notification figures for the owner's dashboard.
    async publishingActivity(now = new Date()) {
      const liveProject = and(eq(projectReleases.projectId, projects.id), isNull(projects.deletedAt));
      const released = and(isNull(projectReleases.deletedAt), lte(projectReleases.releasedAt, now));
      const recent = await db.select({ id: projectReleases.id, projectId: projects.id, projectName: projects.name, version: projectReleases.version, title: projectReleases.title, releasedAt: projectReleases.releasedAt })
        .from(projectReleases).innerJoin(projects, liveProject).where(released).orderBy(desc(projectReleases.releasedAt), desc(projectReleases.id)).limit(LIST_SIZE);
      const [{ n: releaseCount }] = await db.select({ n: sql`count(*)::int` }).from(projectReleases).innerJoin(projects, liveProject)
        .where(and(released, gte(projectReleases.releasedAt, new Date(now.getTime() - RECENT_RELEASE_DAYS * 86400_000))));

      // "Active" means a visitor can see it now: switched on, in schedule, and not pointing at a hidden project.
      const active = and(eq(announcements.isActive, true), isNull(announcements.deletedAt),
        or(isNull(announcements.startsAt), lte(announcements.startsAt, now)), or(isNull(announcements.expiresAt), gt(announcements.expiresAt, now)),
        or(isNull(announcements.projectId), and(isNull(projects.deletedAt), ne(projects.lifecycleStatus, 'ARCHIVED'), inArray(projects.publicationStatus, ['PUBLISHED', 'RESTRICTED']))));
      const onProject = eq(projects.id, announcements.projectId);
      const activeItems = await db.select({ id: announcements.id, caption: announcements.caption, expiresAt: announcements.expiresAt }).from(announcements).leftJoin(projects, onProject)
        .where(active).orderBy(desc(announcements.priority), asc(announcements.rotationOrder), asc(announcements.createdAt)).limit(LIST_SIZE);
      const [{ n: activeCount }] = await db.select({ n: sql`count(*)::int` }).from(announcements).leftJoin(projects, onProject).where(active);

      const notes = await db.select().from(notifications).where(isNull(notifications.deletedAt)).orderBy(desc(notifications.createdAt)).limit(LIST_SIZE);
      const stateOf = (n) => (!n.isActive ? 'OFF' : n.isPaused ? 'PAUSED' : n.startsAt && n.startsAt > now ? 'SCHEDULED' : n.expiresAt && n.expiresAt <= now ? 'EXPIRED' : 'LIVE');
      return {
        releases: { windowDays: RECENT_RELEASE_DAYS, count: releaseCount, recent: recent.map((r) => ({ ...r, releasedAt: iso(r.releasedAt) })) },
        announcements: { activeCount, active: activeItems.map((x) => ({ ...x, expiresAt: iso(x.expiresAt) })) },
        notifications: { recent: notes.map((n) => ({ id: n.id, title: n.title, severity: n.severity, state: stateOf(n), createdAt: iso(n.createdAt) })) },
      };
    },
    async dashboard() {
      const day = today(); const since = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
      const byStatus = await db.select({ s: projects.publicationStatus, n: sql`count(*)::int` }).from(projects).where(sql`${projects.deletedAt} is null`).groupBy(projects.publicationStatus);
      const byLife = await db.select({ s: projects.lifecycleStatus, n: sql`count(*)::int` }).from(projects).where(sql`${projects.deletedAt} is null`).groupBy(projects.lifecycleStatus);
      const [{ n: unread }] = await db.select({ n: sql`count(*)::int` }).from(contactMessages).where(eq(contactMessages.status, 'NEW'));
      const [{ n: inquiries7 }] = await db.select({ n: sql`count(*)::int` }).from(contactMessages).where(gte(contactMessages.createdAt, new Date(Date.now() - 7 * 86400_000)));
      const [{ n: views }] = await db.select({ n: sql`count(*)::int` }).from(analyticsEvents).where(and(eq(analyticsEvents.day, day), eq(analyticsEvents.type, 'PROJECT_VIEW')));
      const [{ n: uniq }] = await db.select({ n: sql`count(distinct ${analyticsEvents.sessionHash})::int` }).from(analyticsEvents).where(eq(analyticsEvents.day, day));
      const [{ n: stars7 }] = (await db.execute(sql`select coalesce(sum(count), 0)::int as n from ${dailyRows(since, day)} where metric = 'type' and dimension = 'STAR'`)).rows;
      return {
        projects: { total: byStatus.reduce((sum, r) => sum + r.n, 0), byPublication: Object.fromEntries(byStatus.map((r) => [r.s, r.n])), byLifecycle: Object.fromEntries(byLife.map((r) => [r.s, r.n])) },
        inquiries: { unread, last7Days: inquiries7 },
        ...(await this.publishingActivity()),
        restrictedGate: await this.gateStats(7),
        traffic: { projectViewsToday: views, sameDayUniqueVisitsToday: uniq, stars7Days: stars7,
          note: 'Unique counts are same-day only; the hashing salt rotates daily, so cross-day unique people cannot be counted.' },
      };
    },
  };
}
