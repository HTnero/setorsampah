/**
 * Sends what the outbox holds (DESIGN 9): a push to every live subscription, or a
 * WhatsApp message (SMS if WhatsApp fails) for the templates that may use it. Run by the
 * worker on every tick, so a push goes out within a minute of the change (PRD 8.8). A
 * failed send is retried with backoff for up to an hour, then marked failed.
 */
import type { Pool } from 'pg';
import { q } from '../db/tx';
import { sendWithFallback, type MessageSender } from './messages';
import { WHATSAPP_TEMPLATES } from './outbox';
import { render, whatsappText } from './templates';
import type { PushSender } from './webpush';

const MINUTE = 60_000;
export const RETRY_FOR_MS = 60 * MINUTE;
const BATCH = 50;

export interface DispatchDeps {
  pool: Pool;
  sender: MessageSender;
  push: PushSender;
  now: Date;
  publicBaseUrl: string;
}

interface OutboxRow {
  id: string;
  recipient_id: string | null;
  template: string;
  payload: Record<string, unknown>;
  channel: 'push' | 'whatsapp' | 'sms';
  attempts: number;
  created_at: Date;
  phone: string | null;
  user_status: string | null;
}

type Outcome =
  { state: 'sent'; channel: 'push' | 'whatsapp' | 'sms' } | { state: 'skipped'; reason: string };

async function deliver(deps: DispatchDeps, row: OutboxRow): Promise<Outcome> {
  if (row.user_status === 'deleted') return { state: 'skipped', reason: 'deleted' };
  const rendered = render(row.template, row.payload);
  if (row.channel === 'push' && row.recipient_id) {
    const { rows: subscriptions } = await q<{
      id: string;
      endpoint: string;
      p256dh: string;
      auth: string;
    }>(
      deps.pool,
      'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1 AND revoked_at IS NULL',
      [row.recipient_id],
    );
    let delivered = 0;
    let lastError: unknown = null;
    for (const subscription of subscriptions) {
      try {
        const result = await deps.push.send(subscription, {
          title: rendered.title,
          body: rendered.body,
          url: rendered.path,
          tag: row.template,
        });
        if (result === 'gone') {
          await q(deps.pool, 'UPDATE push_subscriptions SET revoked_at = $2 WHERE id = $1', [
            subscription.id,
            deps.now,
          ]);
        } else {
          delivered += 1;
          await q(deps.pool, 'UPDATE push_subscriptions SET last_sent_at = $2 WHERE id = $1', [
            subscription.id,
            deps.now,
          ]);
        }
      } catch (err) {
        lastError = err;
      }
    }
    if (delivered > 0) return { state: 'sent', channel: 'push' };
    // A push that reached nobody: retry if the service failed, else try WhatsApp.
    if (lastError) throw lastError;
    if (!WHATSAPP_TEMPLATES.has(row.template))
      return { state: 'skipped', reason: 'no_subscription' };
  }
  const to = row.phone ?? (typeof row.payload.phone === 'string' ? row.payload.phone : null);
  if (!to) return { state: 'skipped', reason: 'no_phone' };
  const channel = await sendWithFallback(deps.sender, {
    to,
    template: row.template,
    text: whatsappText(rendered, deps.publicBaseUrl),
    params: { title: rendered.title, link: `${deps.publicBaseUrl}${rendered.path}` },
  });
  return { state: 'sent', channel };
}

export async function dispatchNotifications(
  deps: DispatchDeps,
): Promise<{ sent: number; skipped: number; retried: number; failed: number }> {
  // Claim a batch, so a second worker doesn't send the same rows.
  const { rows } = await q<OutboxRow>(
    deps.pool,
    `WITH due AS (
       SELECT id FROM notifications_outbox
       WHERE state = 'pending' AND next_attempt_at <= $1
       ORDER BY next_attempt_at LIMIT $2 FOR UPDATE SKIP LOCKED
     )
     UPDATE notifications_outbox o SET next_attempt_at = $1::timestamptz + interval '5 minutes'
     FROM due
     WHERE o.id = due.id
     RETURNING o.id, o.recipient_id, o.template, o.payload, o.channel, o.attempts, o.created_at,
               (SELECT phone FROM users WHERE id = o.recipient_id) AS phone,
               (SELECT status FROM users WHERE id = o.recipient_id) AS user_status`,
    [deps.now, BATCH],
  );
  const counts = { sent: 0, skipped: 0, retried: 0, failed: 0 };
  for (const row of rows) {
    try {
      const outcome = await deliver(deps, row);
      if (outcome.state === 'sent') {
        counts.sent += 1;
        await q(
          deps.pool,
          `UPDATE notifications_outbox SET state = 'sent', channel = $2, sent_at = $3, attempts = attempts + 1
           WHERE id = $1`,
          [row.id, outcome.channel, deps.now],
        );
      } else {
        counts.skipped += 1;
        await q(
          deps.pool,
          `UPDATE notifications_outbox SET state = 'skipped', last_error = $2 WHERE id = $1`,
          [row.id, outcome.reason],
        );
      }
    } catch (err) {
      const attempts = row.attempts + 1;
      const message = err instanceof Error ? err.message : String(err);
      if (deps.now.getTime() - row.created_at.getTime() >= RETRY_FOR_MS) {
        counts.failed += 1;
        await q(
          deps.pool,
          `UPDATE notifications_outbox SET state = 'failed', attempts = $2, last_error = $3 WHERE id = $1`,
          [row.id, attempts, message.slice(0, 500)],
        );
      } else {
        counts.retried += 1;
        // 1, 2, 4, 8 then every 15 minutes.
        const wait = Math.min(2 ** (attempts - 1), 15) * MINUTE;
        await q(
          deps.pool,
          `UPDATE notifications_outbox SET attempts = $2, last_error = $3, next_attempt_at = $4 WHERE id = $1`,
          [row.id, attempts, message.slice(0, 500), new Date(deps.now.getTime() + wait)],
        );
      }
    }
  }
  return counts;
}
