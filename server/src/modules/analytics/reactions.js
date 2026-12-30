import { sql } from 'drizzle-orm';

/** Reconcile cached public reaction counters against the authoritative reaction ledger. */
export async function reconcileReactionCounters(db) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('analytics.reactions.reconcile'))`);
    const project = await tx.execute(sql`update projects p set
      thumbs_up_count = coalesce(r.up, 0), fire_count = coalesce(r.fire, 0)
      from (select target_id, count(*) filter (where reaction_type = 'THUMBS_UP')::int as up,
        count(*) filter (where reaction_type = 'FIRE')::int as fire
        from entity_reactions where target_type = 'PROJECT' group by target_id) r
      where p.id = r.target_id`);
    await tx.execute(sql`update projects p set thumbs_up_count = 0, fire_count = 0
      where not exists (select 1 from entity_reactions r where r.target_type = 'PROJECT' and r.target_id = p.id)
      and (p.thumbs_up_count <> 0 or p.fire_count <> 0)`);
    await tx.execute(sql`update journal_posts p set
      thumbs_up_count = coalesce(r.up, 0), fire_count = coalesce(r.fire, 0)
      from (select target_id, count(*) filter (where reaction_type = 'THUMBS_UP')::int as up,
        count(*) filter (where reaction_type = 'FIRE')::int as fire
        from entity_reactions where target_type = 'JOURNAL_POST' group by target_id) r
      where p.id = r.target_id`);
    await tx.execute(sql`update journal_posts p set thumbs_up_count = 0, fire_count = 0
      where not exists (select 1 from entity_reactions r where r.target_type = 'JOURNAL_POST' and r.target_id = p.id)
      and (p.thumbs_up_count <> 0 or p.fire_count <> 0)`);
    await tx.execute(sql`update project_releases p set
      thumbs_up_count = coalesce(r.up, 0), fire_count = coalesce(r.fire, 0)
      from (select target_id, count(*) filter (where reaction_type = 'THUMBS_UP')::int as up,
        count(*) filter (where reaction_type = 'FIRE')::int as fire
        from entity_reactions where target_type = 'PROJECT_RELEASE' group by target_id) r
      where p.id = r.target_id`);
    await tx.execute(sql`update project_releases p set thumbs_up_count = 0, fire_count = 0
      where not exists (select 1 from entity_reactions r where r.target_type = 'PROJECT_RELEASE' and r.target_id = p.id)
      and (p.thumbs_up_count <> 0 or p.fire_count <> 0)`);
    return { reconciled: true, projects: project.rowCount ?? null };
  });
}


const dayOf = (date) => date.toISOString().slice(0, 10);
/** Queue a catch-up reconciliation and a predictable daily run after the analytics rollup. */
export async function scheduleReactionReconciliation(jobs, now = new Date()) {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 45));
  await jobs.enqueue('analytics.reactions.reconcile', {}, { idempotencyKey: `analytics.reactions.catchup:${dayOf(now)}` });
  await jobs.enqueue('analytics.reactions.reconcile', {}, { idempotencyKey: `analytics.reactions.reconcile:${dayOf(next)}`, runAt: next });
}
