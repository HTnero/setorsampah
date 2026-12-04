/**
 * The background work done on every tick (DESIGN 5.8): scheduled jobs that are due, then
 * the notification outbox. The worker runs it every 30 seconds; on Vercel, where nothing
 * runs between requests, the API runs it after a request at most once a minute, and a
 * daily cron run covers quiet days (docs/VERCEL.md).
 */
import type { Pool } from 'pg';
import type { Logger } from 'pino';
import { dispatchNotifications } from '../notify/dispatch';
import type { MessageSender } from '../notify/messages';
import type { PushSender } from '../notify/webpush';
import { ALL_JOBS } from './index';
import { runDueJobs } from './scheduler';

export interface BackgroundDeps {
  pool: Pool;
  sender: MessageSender;
  push: PushSender;
  log: Logger;
  publicBaseUrl: string;
  now?: Date;
}

export async function runBackgroundWork(
  deps: BackgroundDeps,
): Promise<{ jobs: number; sent: number; skipped: number; retried: number; failed: number }> {
  const now = deps.now ?? new Date();
  const outcomes = await runDueJobs(deps.pool, ALL_JOBS, deps.log, now);
  // Notifications on every tick, so a push goes out within a minute (PRD 8.8).
  const sent = await dispatchNotifications({
    pool: deps.pool,
    sender: deps.sender,
    push: deps.push,
    now,
    publicBaseUrl: deps.publicBaseUrl,
  });
  if (sent.sent + sent.skipped + sent.retried + sent.failed > 0) {
    deps.log.info(sent, 'notifications dispatched');
  }
  return { jobs: outcomes.length, ...sent };
}
