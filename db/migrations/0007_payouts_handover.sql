-- Phase 5: payouts and handover (PRD 4.7 to 4.9; DESIGN 5.5, 5.7).

-- The operator's problem list also covers payouts (PAY-11) and collectors (HAND-6).
ALTER TABLE ops_alerts ALTER COLUMN pickup_id DROP NOT NULL;
ALTER TABLE ops_alerts ADD COLUMN IF NOT EXISTS payout_id uuid REFERENCES payout_requests (id);
ALTER TABLE ops_alerts ADD COLUMN IF NOT EXISTS collector_id uuid REFERENCES users (id);
ALTER TABLE ops_alerts DROP CONSTRAINT IF EXISTS ops_alerts_kind_check;
ALTER TABLE ops_alerts ADD CONSTRAINT ops_alerts_kind_check CHECK (kind IN (
  'unassigned_soon', 'never_started', 'running_late', 'code_rejected', 'late_code',
  'return_waste', 'price_mismatch', 'payout_overdue', 'payout_not_received', 'handover_missing'));
ALTER TABLE ops_alerts ADD CONSTRAINT ops_alerts_one_subject
  CHECK (num_nonnulls(pickup_id, payout_id, collector_id) = 1);
CREATE UNIQUE INDEX IF NOT EXISTS ops_alerts_payout_once ON ops_alerts (kind, payout_id)
  WHERE payout_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ops_alerts_collector_open ON ops_alerts (kind, collector_id)
  WHERE collector_id IS NOT NULL AND resolved_at IS NULL;

-- The platform admin is told once when a payout is 7 days old (PAY-11).
ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS admin_alerted_at timestamptz;

-- One open handover per collector (HAND-1).
CREATE UNIQUE INDEX IF NOT EXISTS handovers_one_open ON handovers (collector_id)
  WHERE completed_at IS NULL;
CREATE INDEX IF NOT EXISTS payout_requests_account_idx ON payout_requests (account_id, created_at);
