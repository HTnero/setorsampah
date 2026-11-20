/**
 * Notifications are written to the outbox in the same transaction as the event that
 * caused them, and sent later by the worker (`dispatch.ts`), so sending never blocks
 * the action (DESIGN 9).
 */
import { q, type Db } from '../db/tx';

export type NotificationTemplate =
  | 'pickup_cancelled'
  | 'pickup_cancelled_collector'
  | 'price_drop'
  | 'category_disabled'
  | 'pickup_assigned'
  | 'pickup_assigned_collector'
  | 'pickup_reassigned_collector'
  | 'pickup_started'
  | 'pickup_arrived'
  | 'pickup_awaiting_confirmation'
  | 'pickup_confirm_needed'
  | 'pickup_completed'
  | 'pickup_rejected_collector'
  | 'pickup_failed'
  | 'confirmation_reminder'
  | 'pickup_expired'
  | 'booking_blocked'
  | 'payout_requested'
  | 'payout_paid'
  | 'payout_paid_guardian'
  | 'payout_cancelled'
  | 'dispute_opened'
  | 'dispute_decided'
  | 'ops_alert'
  | 'pin_reset_requested';

/**
 * Templates that go by WhatsApp when the person has no push subscription (DESIGN 9,
 * NOTIF-2): the PRD's arrived, awaiting confirmation, cancelled, expired and payout
 * paid, plus the other messages DESIGN 9 lists for template approval.
 */
export const WHATSAPP_TEMPLATES: ReadonlySet<string> = new Set<NotificationTemplate>([
  'pickup_cancelled',
  'pickup_arrived',
  'pickup_awaiting_confirmation',
  'pickup_confirm_needed',
  'confirmation_reminder',
  'pickup_expired',
  'price_drop',
  'booking_blocked',
  'payout_paid',
  'payout_paid_guardian',
  'pin_reset_requested',
]);

/**
 * Queues a notification. Someone with a push subscription gets a push (the worker
 * falls back to WhatsApp if every subscription has gone); otherwise the WhatsApp
 * templates go by WhatsApp and the rest are recorded as skipped when sent.
 */
export async function enqueueNotification(
  db: Db,
  input: {
    recipientId: string;
    template: NotificationTemplate;
    payload: Record<string, unknown>;
    now: Date;
  },
): Promise<void> {
  const subscribed = await q(
    db,
    'SELECT 1 FROM push_subscriptions WHERE user_id = $1 AND revoked_at IS NULL LIMIT 1',
    [input.recipientId],
  );
  const channel =
    subscribed.rows.length > 0 || !WHATSAPP_TEMPLATES.has(input.template) ? 'push' : 'whatsapp';
  await q(
    db,
    `INSERT INTO notifications_outbox (recipient_id, template, payload, channel, next_attempt_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $5)`,
    [input.recipientId, input.template, JSON.stringify(input.payload), channel, input.now],
  );
}

/** Tells every active operator of a bank sampah (NOTIF-4). */
export async function notifyOperators(
  db: Db,
  bankSampahId: string,
  template: NotificationTemplate,
  payload: Record<string, unknown>,
  now: Date,
): Promise<void> {
  const { rows } = await q<{ user_id: string }>(
    db,
    `SELECT user_id FROM staff_memberships WHERE bank_sampah_id = $1 AND role = 'operator' AND active`,
    [bankSampahId],
  );
  for (const row of rows) {
    await enqueueNotification(db, { recipientId: row.user_id, template, payload, now });
  }
}
