/**
 * A small job scheduler for the worker (DESIGN 5.8). Each job says which "run key" is due
 * now (for a daily job, today's local date). The worker claims the key in the job_runs
 * table, so a run happens once even with several workers, and a failed run is retried on
 * the next tick, up to MAX_ATTEMPTS times.
 */
import type { Pool } from 'pg';
import type { Logger } from 'pino';
import { localDate, localTime, type BankTimeZone } from '@setorsampah/shared';
import { q } from '../db/tx';

export const MAX_ATTEMPTS = 3;

export interface JobContext {
  pool: Pool;
  log: Logger;
  now: Date;
}

export interface Job {
  name: string;
  /** The key of the run that is due at `now`, or null when nothing is due. */
  runKey(now: Date): string | null;
  run(ctx: JobContext): Promise<Record<string, unknown>>;
}

/** Due once per local day, from the given local time (HH:MM) onwards. */
export function dailyAt(time: string, tz: BankTimeZone): (now: Date) => string | null {
  return (now) => (localTime(now, tz) >= time ? localDate(now, tz) : null);
}

export interface JobOutcome {
  job: string;
  runKey: string;
  status: 'ok' | 'failed';
  details: Record<string, unknown>;
}

export async function runDueJobs(
  pool: Pool,
  jobs: readonly Job[],
  log: Logger,
  now: Date = new Date(),
): Promise<JobOutcome[]> {
  const outcomes: JobOutcome[] = [];
  for (const job of jobs) {
    const runKey = job.runKey(now);
    if (runKey === null) continue;

    const claim = await q<{ attempts: number }>(
      pool,
      `INSERT INTO job_runs (job, run_key, status) VALUES ($1, $2, 'running')
       ON CONFLICT (job, run_key) DO UPDATE
         SET status = 'running', attempts = job_runs.attempts + 1,
             started_at = now(), finished_at = NULL
         WHERE job_runs.status = 'failed' AND job_runs.attempts < $3
       RETURNING attempts`,
      [job.name, runKey, MAX_ATTEMPTS],
    );
    const attempt = claim.rows[0]?.attempts;
    if (attempt === undefined) continue;

    const started = Date.now();
    try {
      const details = await job.run({ pool, log, now });
      await q(
        pool,
        `UPDATE job_runs SET status = 'ok', finished_at = now(), details = $3
         WHERE job = $1 AND run_key = $2`,
        [job.name, runKey, JSON.stringify(details)],
      );
      log.info(
        { job: job.name, runKey, attempt, ms: Date.now() - started, ...details },
        'job finished',
      );
      outcomes.push({ job: job.name, runKey, status: 'ok', details });
    } catch (err) {
      const details = { error: err instanceof Error ? err.message : String(err) };
      await q(
        pool,
        `UPDATE job_runs SET status = 'failed', finished_at = now(), details = $3
         WHERE job = $1 AND run_key = $2`,
        [job.name, runKey, JSON.stringify(details)],
      );
      log.error({ job: job.name, runKey, attempt, err }, 'job failed');
      outcomes.push({ job: job.name, runKey, status: 'failed', details });
    }
  }
  return outcomes;
}
