-- Phase 4: assignment, collection, weighing and confirmation (PRD 4.4 to 4.6, 7.2).

-- When the collector started and arrived, from the phone's clock (COLL-2, COLL-4).
ALTER TABLE pickups ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE pickups ADD COLUMN IF NOT EXISTS arrived_at timestamptz;
-- Confirmation reminders already sent: 1 after 24 hours, 2 after 6 days (WEIGH-10).
ALTER TABLE pickups ADD COLUMN IF NOT EXISTS reminders_sent smallint NOT NULL DEFAULT 0
  CHECK (reminders_sent BETWEEN 0 AND 2);
-- The prices the collector's phone used, kept for the price check (DESIGN 5.2, D-14).
ALTER TABLE pickup_items ADD COLUMN IF NOT EXISTS device_price_per_kg bigint
  CHECK (device_price_per_kg >= 0);

-- Three "not present" failures in 30 days block booking for 14 days (PRD 7.2).
ALTER TABLE users ADD COLUMN IF NOT EXISTS booking_blocked_until timestamptz;

-- Every action a collector's phone sends, so a repeat is answered, not applied twice
-- (DESIGN 6.1, PRD 7.2 "same action sent twice").
CREATE TABLE IF NOT EXISTS sync_actions (
  action_id uuid PRIMARY KEY,
  collector_id uuid NOT NULL REFERENCES users (id),
  device_id uuid NOT NULL,
  seq bigint NOT NULL CHECK (seq >= 0),
  pickup_id uuid REFERENCES pickups (id),
  type text NOT NULL
    CHECK (type IN ('start', 'arrived', 'submit_weighing', 'enter_code', 'fail')),
  client_time timestamptz,
  result jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sync_actions_collector_idx ON sync_actions (collector_id, received_at);

-- Problems an operator should look at (ASSIGN-3, PRD 7.2, WEIGH-8, D-12, OPS-5). Each
-- kind is raised once per pickup.
CREATE TABLE IF NOT EXISTS ops_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_sampah_id uuid NOT NULL REFERENCES bank_sampah (id),
  pickup_id uuid NOT NULL REFERENCES pickups (id),
  kind text NOT NULL CHECK (kind IN (
    'unassigned_soon', 'never_started', 'running_late', 'code_rejected', 'late_code',
    'return_waste', 'price_mismatch')),
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  UNIQUE (kind, pickup_id)
);
CREATE INDEX IF NOT EXISTS ops_alerts_open_idx ON ops_alerts (bank_sampah_id) WHERE resolved_at IS NULL;

-- Code attempts point at the sync action that carried them.
ALTER TABLE code_attempts ADD COLUMN IF NOT EXISTS action_id uuid;

CREATE INDEX IF NOT EXISTS pickup_photos_client_idx ON pickup_photos (client_id);
CREATE INDEX IF NOT EXISTS pickups_awaiting_idx ON pickups (submitted_at)
  WHERE status = 'awaiting_confirmation';
