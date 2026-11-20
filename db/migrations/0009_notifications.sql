-- Phase 6: sending notifications (PRD 5.15, DESIGN 9).

-- Web Push subscriptions, one per browser (NOTIF-2). A subscription the push service
-- reports as gone is kept with `revoked_at` so the history stays readable.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id),
  endpoint text NOT NULL UNIQUE CHECK (endpoint ~ '^https://'),
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx
  ON push_subscriptions (user_id) WHERE revoked_at IS NULL;

-- A push-only notification for someone with no subscription isn't sent anywhere: it is
-- recorded as skipped (the in-app list is P1, NOTIF-5).
ALTER TABLE notifications_outbox DROP CONSTRAINT IF EXISTS notifications_outbox_state_check;
ALTER TABLE notifications_outbox ADD CONSTRAINT notifications_outbox_state_check
  CHECK (state IN ('pending', 'sent', 'failed', 'skipped'));
