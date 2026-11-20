-- Phase 6: disputes, oversight and fraud flags (PRD 5.13, 5.14; DESIGN 8.4).

-- A payout dispute rejected by the admin closes the request as received; the metric
-- for confirmed payouts counts only the depositor's own confirmations (D-10).
ALTER TABLE payout_requests DROP CONSTRAINT IF EXISTS payout_requests_received_source_check;
ALTER TABLE payout_requests ADD CONSTRAINT payout_requests_received_source_check
  CHECK (received_source IN ('depositor', 'auto', 'dispute'));

-- Disputes keep their bank sampah, the operator who answered, and the adjustment the
-- admin posted when it was upheld (DISP-2 to DISP-4).
ALTER TABLE disputes ADD COLUMN IF NOT EXISTS bank_sampah_id uuid REFERENCES bank_sampah (id);
ALTER TABLE disputes ADD COLUMN IF NOT EXISTS operator_responded_by uuid REFERENCES users (id);
ALTER TABLE disputes ADD COLUMN IF NOT EXISTS adjustment_amount bigint
  CHECK (adjustment_amount IS NULL OR adjustment_amount <> 0);
UPDATE disputes d SET bank_sampah_id = a.bank_sampah_id
  FROM payout_requests r JOIN ledger_accounts a ON a.id = r.account_id
  WHERE d.subject_type = 'payout' AND d.subject_id = r.id AND d.bank_sampah_id IS NULL;
UPDATE disputes d SET bank_sampah_id = p.bank_sampah_id
  FROM pickups p
  WHERE d.subject_type = 'pickup' AND d.subject_id = p.id AND d.bank_sampah_id IS NULL;
CREATE INDEX IF NOT EXISTS disputes_bank_idx ON disputes (bank_sampah_id, status, created_at);

-- One open flag per kind and person; a dismissed or confirmed flag can be raised again
-- by new evidence (ADM-6, D-13).
CREATE UNIQUE INDEX IF NOT EXISTS fraud_flags_one_open
  ON fraud_flags (kind, subject_id) WHERE status = 'open';
ALTER TABLE fraud_flags DROP CONSTRAINT IF EXISTS fraud_flags_kind_check;
ALTER TABLE fraud_flags ADD CONSTRAINT fraud_flags_kind_check CHECK (kind IN (
  'shared_identity', 'self_confirmation', 'rejected_codes', 'expired_pickups', 'price_mismatch'));

CREATE INDEX IF NOT EXISTS audit_log_actor_idx ON audit_log (actor_id, at);
CREATE INDEX IF NOT EXISTS audit_log_at_idx ON audit_log (at);
