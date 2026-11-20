/**
 * Notifications are written to the outbox in the same transaction as the event that
 * caused them, and sent later by the worker, so sending never blocks the action
 * (DESIGN 9). The sender itself arrives with phase 6.
 */
import { q, type Db } from '../db/tx';

/**
 * Templates that go by WhatsApp when the person has no push subscription (DESIGN 9,
 * NOTIF-2). Push subscriptions arrive in phase 6, so for now these always use WhatsApp
 * and the rest wait for push.
 */
const WHATSAPP_TEMPLATES = new Set<NotificationTemplate>([
  'pickup_cancelled',
  'pickup_arrived',
  'pickup_awaiting_confirmation',
  'pickup_confirm_needed',
  'confirmation_reminder',
  'pickup_expired',
  'price_drop',
  'booking_blocked',
  'payout_paid',
  'payout_cancelled',
]);

export type NotificationTemplate =
  | 'pickup_cancelled'
  | 'pickup_cancelled_collector'
  | 'price_drop'
  | 'category_disabled'
  | 'pickup_assigned'
  | 'pickup_assigned_collector'
  | 'pickup_reassigned_collector'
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
  | 'payout_cancelled'
  | 'dispute_opened'
  | 'dispute_decided';

export async function enqueueNotification(
  db: Db,
  input: {
    recipientId: string;
    template: NotificationTemplate;
    payload: Record<string, unknown>;
    now: Date;
  },
): Promise<void> {
  const channel = WHATSAPP_TEMPLATES.has(input.template) ? 'whatsapp' : 'push';
  await q(
    db,
    `INSERT INTO notifications_outbox (recipient_id, template, payload, channel, next_attempt_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $5)`,
    [input.recipientId, input.template, JSON.stringify(input.payload), channel, input.now],
  );
}
