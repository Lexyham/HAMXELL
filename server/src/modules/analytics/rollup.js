import { sql } from 'drizzle-orm';

// A day is rolled up once, after it has ended (UTC), and marked. Reports read aggregates for marked days and raw
// events for every other day (today, or a day the job has not reached), through the same two queries the rollup uses.
const isoDay = (d) => d.toISOString().slice(0, 10);
const marked = (day) => sql`exists (select 1 from analytics_daily_aggregates m where m.day = ${day} and m.metric = 'rolled')`;

const rawDaily = (where) => sql`
  select e.day, v.metric, v.dimension, v.bucket, count(*)::int as count
  from analytics_events e
  cross join lateral (select e.type not like 'GATE%' and e.type <> 'WEB_VITAL' as visit) f
  cross join lateral (values
    ('type', e.type, 0::float8),
    ('device', case when f.visit then coalesce(e.device, 'unknown') end, 0),
    ('source', case when f.visit then e.source end, 0),
    ('country', case when f.visit then coalesce(e.country, 'unknown') end, 0),
    ('vital:' || e.metric, case when e.type = 'WEB_VITAL' then e.path end,
      (case when e.metric = 'CLS' then round(e.metric_value::numeric, 3) else round(e.metric_value::numeric / 10) * 10 end)::float8)
  ) v(metric, dimension, bucket)
  where v.metric is not null and v.dimension is not null and ${where}
  group by 1, 2, 3, 4`;

const rawReactions = (where) => sql`
  select r.day, 'reaction'::text as metric, (r.target_type || ':' || r.reaction_type) as dimension,
    0::float8 as bucket, count(*)::int as count
  from entity_reactions r where ${where} group by 1, 2, 3, 4`;

const rawProjects = (where) => sql`
  select e.day, e.project_id,
    count(*) filter (where e.type = 'PROJECT_VIEW')::int as views, count(*) filter (where e.type = 'STAR')::int as stars,
    count(*) filter (where e.type = 'INQUIRY_OPEN')::int as opens, count(*) filter (where e.type = 'PROJECT_CLICK')::int as clicks
  from analytics_events e
  where e.project_id is not null and e.type not like 'GATE%' and e.type <> 'WEB_VITAL' and ${where}
  group by 1, 2`;

const unrolled = (from, to) => sql`e.day >= ${from} and e.day <= ${to} and not ${marked(sql`e.day`)}`;

export const dailyRows = (from, to) => sql`
  (select day, metric, dimension, bucket, count from analytics_daily_aggregates where day >= ${from} and day <= ${to} and metric <> 'rolled'
   union all ${rawDaily(unrolled(from, to))}
   union all select r.day, 'reaction'::text, (r.target_type || ':' || r.reaction_type), 0::float8, count(*)::int
     from entity_reactions r where r.day >= ${from} and r.day <= ${to} and not ${marked(sql`r.day`)} group by 1, 2, 3, 4) d`;

export const projectRows = (from, to) => sql`
  (select day, project_id, views, stars, opens, clicks from analytics_project_aggregates where day >= ${from} and day <= ${to}
   union all ${rawProjects(unrolled(from, to))}) a`;

export async function rollupDays(db, now = new Date()) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('analytics.rollup'))`);
    const pending = (await tx.execute(sql`select distinct e.day from (select day from analytics_events union select day from entity_reactions) e where e.day < ${isoDay(now)} and not ${marked(sql`e.day`)} order by 1`)).rows;
    for (const { day } of pending) {
      const where = sql`e.day = ${day}`;
      await tx.execute(sql`insert into analytics_daily_aggregates (day, metric, dimension, bucket, count) ${rawDaily(where)}`);
      await tx.execute(sql`insert into analytics_project_aggregates (day, project_id, views, stars, opens, clicks) ${rawProjects(where)}`);
      await tx.execute(sql`insert into analytics_daily_aggregates (day, metric, dimension, bucket, count) ${rawReactions(sql`r.day = ${day}`)}`);
      await tx.execute(sql`insert into analytics_daily_aggregates (day, metric, dimension, count) values (${day}, 'rolled', '', 0)`);
    }
    return pending.length;
  });
}

// One run now to catch up, and one queued for 00:15 UTC so each day is rolled up the night it ends.
export async function scheduleRollup(jobs, now = new Date()) {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 15));
  await jobs.enqueue('analytics.rollup', {}, { idempotencyKey: `analytics.catchup:${isoDay(now)}` });
  await jobs.enqueue('analytics.rollup', {}, { idempotencyKey: `analytics.rollup:${isoDay(next)}`, runAt: next });
}
