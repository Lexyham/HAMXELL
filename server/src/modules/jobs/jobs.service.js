import { and, eq, lt, sql, desc, inArray } from 'drizzle-orm';
import { backgroundJobs } from '../../database/schema.js';
import { AppError, notFound, safeErrorMessage } from '../../core/errors.js';
import { workerStatus } from './heartbeat.js';

const view = (j) => ({ id: j.id, kind: j.kind, status: j.status, attempts: j.attempts, maxAttempts: j.maxAttempts, runAt: j.runAt.toISOString(), lastError: j.lastError, createdAt: j.createdAt.toISOString(), finishedAt: j.finishedAt?.toISOString() ?? null });

export function createJobsService({ db, logger = console, backoffBaseMs = 30_000, staleLockMs = 5 * 60_000 }) {
  const handlers = new Map(); let timer = null; let running = false; let lastTickAt = null; let inFlight = Promise.resolve(); let stopping = false;
  const svc = {
    register(kind, fn) { handlers.set(kind, fn); },
    async enqueue(kind, payload = {}, { idempotencyKey = null, runAt = new Date(), maxAttempts = 3 } = {}) {
      const rows = await db.insert(backgroundJobs).values({ kind, payload, idempotencyKey, runAt, maxAttempts }).onConflictDoNothing({ target: backgroundJobs.idempotencyKey }).returning();
      return rows[0] ? view(rows[0]) : null;
    },
    /** `kinds` limits recovery to jobs that are safe to run twice; without it (startup) every stale job is requeued. */
    async recoverInterrupted(kinds = null) {
      const rows = await db.update(backgroundJobs).set({ status: 'QUEUED', lockedAt: null, lastError: 'recovered after interruption' })
        .where(and(eq(backgroundJobs.status, 'RUNNING'), kinds ? inArray(backgroundJobs.kind, kinds) : undefined, lt(backgroundJobs.lockedAt, new Date(Date.now() - staleLockMs)))).returning({ id: backgroundJobs.id });
      return rows.length;
    },
    async claim() {
      const r = await db.execute(sql`update background_jobs set status = 'RUNNING', locked_at = now(), attempts = attempts + 1
        where id = (select id from background_jobs where status = 'QUEUED' and run_at <= now() order by run_at, created_at for update skip locked limit 1) returning *`);
      const row = r.rows?.[0]; if (!row) return null;
      return { id: row.id, kind: row.kind, payload: row.payload, attempts: row.attempts, maxAttempts: row.max_attempts };
    },
    async runOnce() {
      const job = await svc.claim(); if (!job) return false;
      const fn = handlers.get(job.kind);
      try {
        if (!fn) throw new Error(`no handler for ${job.kind}`);
        await fn(job.payload, job);
        await db.update(backgroundJobs).set({ status: 'DONE', finishedAt: new Date(), lockedAt: null, lastError: null }).where(eq(backgroundJobs.id, job.id));
      } catch (e) {
        const msg = safeErrorMessage(e).slice(0, 500);
        if (job.attempts >= job.maxAttempts) await db.update(backgroundJobs).set({ status: 'DEAD', finishedAt: new Date(), lockedAt: null, lastError: msg }).where(eq(backgroundJobs.id, job.id));
        else await db.update(backgroundJobs).set({ status: 'QUEUED', lockedAt: null, lastError: msg, runAt: new Date(Date.now() + backoffBaseMs * 2 ** (job.attempts - 1)) }).where(eq(backgroundJobs.id, job.id));
        logger.warn?.('job failed', job.kind, msg);
      }
      return true;
    },
    async drain(limit = 50) { let n = 0; while (!stopping && n < limit && (await svc.runOnce())) n++; return n; },
    start({ intervalMs = 5000, recoverKinds = [] } = {}) {
      svc.recoverInterrupted().catch(() => {});
      lastTickAt = Date.now(); stopping = false;
      timer = setInterval(() => { lastTickAt = Date.now();
        if (recoverKinds.length) svc.recoverInterrupted(recoverKinds).catch(() => {});
        if (running) return; running = true; inFlight = svc.drain(10).then(() => {}, () => {}).finally(() => { running = false; }); }, intervalMs);
      timer.unref?.();
    },
    /** Stops claiming jobs; resolves when the job already running has finished. */
    stop() { stopping = true; clearInterval(timer); timer = null; return inFlight; },
    async heartbeat(now = Date.now()) {
      const [row] = await db.select({ at: sql`min(run_at)` }).from(backgroundJobs).where(and(eq(backgroundJobs.status, 'QUEUED'), sql`run_at <= now()`));
      return workerStatus({ started: timer !== null && timer !== undefined, lastTickAt, oldestQueuedAt: row?.at ? new Date(row.at).getTime() : null }, now);
    },
    async list(status) {
      const where = status ? eq(backgroundJobs.status, status) : undefined;
      return (await db.select().from(backgroundJobs).where(where).orderBy(desc(backgroundJobs.createdAt)).limit(100)).map(view);
    },
    async counts() {
      const rows = await db.select({ s: backgroundJobs.status, n: sql`count(*)::int` }).from(backgroundJobs).groupBy(backgroundJobs.status);
      return Object.fromEntries(rows.map((r) => [r.s, r.n]));
    },
    async retryDead(id) {
      const rows = await db.update(backgroundJobs).set({ status: 'QUEUED', attempts: 0, runAt: new Date(), finishedAt: null, lastError: null }).where(and(eq(backgroundJobs.id, id), inArray(backgroundJobs.status, ['DEAD']))).returning();
      if (!rows.length) { const [j] = await db.select().from(backgroundJobs).where(eq(backgroundJobs.id, id)); if (!j) throw notFound('job'); throw new AppError(409, 'NOT_DEAD', 'Only dead jobs can be retried'); }
      return view(rows[0]);
    },
  };
  return svc;
}
