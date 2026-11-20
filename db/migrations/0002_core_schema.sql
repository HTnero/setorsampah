-- Stage 1.1: every table in DESIGN.md section 4.2.
-- Conventions (DESIGN 4.1): money is bigint whole rupiah; weight is integer tenths of a kilogram
-- (columns ending in _hg); times are timestamptz (UTC); status values are text with CHECK lists.

-- Identity -------------------------------------------------------------------

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text UNIQUE CHECK (phone ~ '^\+62[0-9]{8,13}$'),
  email text UNIQUE,
  password_hash text,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  date_of_birth date,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'pending_guardian_consent', 'suspended', 'deleted')),
  pin_hash text,
  pin_failed_count integer NOT NULL DEFAULT 0 CHECK (pin_failed_count >= 0),
  pin_failed_since timestamptz,
  pin_locked_until timestamptz,
  pin_reset_required boolean NOT NULL DEFAULT false,
  photo_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bank_sampah (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  hub geography(Point, 4326) NOT NULL,
  service_area geography(Polygon, 4326) NOT NULL,
  tz text NOT NULL DEFAULT 'Asia/Jakarta'
    CHECK (tz IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')),
  min_weight_hg integer NOT NULL DEFAULT 30 CHECK (min_weight_hg > 0),
  pickup_fee bigint NOT NULL DEFAULT 0 CHECK (pickup_fee >= 0),
  min_payout bigint NOT NULL DEFAULT 10000 CHECK (min_payout > 0),
  payout_methods text[] NOT NULL DEFAULT ARRAY['cash']
    CHECK (cardinality(payout_methods) >= 1 AND payout_methods <@ ARRAY['cash', 'ewallet', 'bank']),
  payout_note text CHECK (char_length(payout_note) <= 300),
  auto_assign boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bank_sampah_service_area_idx ON bank_sampah USING gist (service_area);

CREATE TABLE staff_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id),
  bank_sampah_id uuid NOT NULL REFERENCES bank_sampah (id),
  role text NOT NULL CHECK (role IN ('collector', 'operator')),
  shift_days smallint[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- A collector or operator belongs to exactly one bank sampah (PRD 3.2).
CREATE UNIQUE INDEX staff_memberships_one_active ON staff_memberships (user_id) WHERE active;

CREATE TABLE platform_admins (
  user_id uuid PRIMARY KEY REFERENCES users (id),
  totp_secret_ciphertext text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE devices (
  id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users (id),
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  trusted_at timestamptz,
  user_agent_hash text,
  PRIMARY KEY (id, user_id)
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id),
  device_id uuid NOT NULL,
  mode text NOT NULL CHECK (mode IN ('depositor', 'collector', 'operator', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  FOREIGN KEY (device_id, user_id) REFERENCES devices (id, user_id)
);
CREATE INDEX sessions_user_idx ON sessions (user_id) WHERE revoked_at IS NULL;

CREATE TABLE otp_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL,
  purpose text NOT NULL
    CHECK (purpose IN ('login', 'register', 'phone_change', 'pin_reset', 'guardian_consent')),
  code_hash text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'sms')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_challenges_phone_idx ON otp_challenges (phone, created_at DESC);

CREATE TABLE guardians (
  depositor_id uuid PRIMARY KEY REFERENCES users (id),
  name text NOT NULL,
  phone text NOT NULL CHECK (phone ~ '^\+62[0-9]{8,13}$'),
  consent_status text NOT NULL DEFAULT 'pending'
    CHECK (consent_status IN ('pending', 'given', 'withdrawn')),
  consent_at timestamptz,
  consent_evidence jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id),
  kind text NOT NULL CHECK (kind IN ('terms', 'privacy_processing', 'guardian')),
  version text NOT NULL,
  given_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz
);
CREATE INDEX consents_user_idx ON consents (user_id);

-- Areas and catalogue --------------------------------------------------------

CREATE TABLE addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  depositor_id uuid NOT NULL UNIQUE REFERENCES users (id),
  pin geography(Point, 4326) NOT NULL,
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 300),
  landmark text CHECK (char_length(landmark) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE interest_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text,
  pin geography(Point, 4326) NOT NULL,
  kelurahan text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE waste_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_]*$'),
  name text NOT NULL,
  icon text,
  guidance text,
  unit text NOT NULL DEFAULT 'kg' CHECK (unit = 'kg'),
  active boolean NOT NULL DEFAULT true,
  min_price bigint CHECK (min_price >= 0),
  max_price bigint CHECK (max_price >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (min_price IS NULL OR max_price IS NULL OR min_price <= max_price)
);

CREATE TABLE bank_categories (
  bank_sampah_id uuid NOT NULL REFERENCES bank_sampah (id),
  category_id uuid NOT NULL REFERENCES waste_categories (id),
  accepted boolean NOT NULL DEFAULT true,
  PRIMARY KEY (bank_sampah_id, category_id)
);

-- A new row is a new price; rows are never changed (PRICE-3).
CREATE TABLE prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_sampah_id uuid NOT NULL REFERENCES bank_sampah (id),
  category_id uuid NOT NULL REFERENCES waste_categories (id),
  price_per_kg bigint NOT NULL CHECK (price_per_kg >= 0),
  effective_from timestamptz NOT NULL,
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bank_sampah_id, category_id, effective_from)
);
CREATE INDEX prices_lookup_idx ON prices (bank_sampah_id, category_id, effective_from DESC);

-- Scheduling -----------------------------------------------------------------

CREATE TABLE slot_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_sampah_id uuid NOT NULL REFERENCES bank_sampah (id),
  weekday smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time time NOT NULL,
  end_time time NOT NULL,
  capacity integer NOT NULL CHECK (capacity > 0),
  CHECK (end_time > start_time),
  UNIQUE (bank_sampah_id, weekday, start_time)
);

-- booked may exceed capacity after an operator lowers capacity (SLOT-4); new bookings
-- are refused by the conditional UPDATE in DESIGN 4.3, not by a constraint.
CREATE TABLE time_windows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_sampah_id uuid NOT NULL REFERENCES bank_sampah (id),
  date date NOT NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  capacity integer NOT NULL CHECK (capacity >= 0),
  booked integer NOT NULL DEFAULT 0 CHECK (booked >= 0),
  closed boolean NOT NULL DEFAULT false,
  CHECK (end_at > start_at),
  UNIQUE (bank_sampah_id, start_at)
);
CREATE INDEX time_windows_date_idx ON time_windows (bank_sampah_id, date);

CREATE TABLE closures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_sampah_id uuid NOT NULL REFERENCES bank_sampah (id),
  date date NOT NULL,
  window_id uuid REFERENCES time_windows (id),
  reason text,
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Pickups --------------------------------------------------------------------

CREATE TABLE pickups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  depositor_id uuid NOT NULL REFERENCES users (id),
  bank_sampah_id uuid NOT NULL REFERENCES bank_sampah (id),
  window_id uuid NOT NULL REFERENCES time_windows (id),
  collector_id uuid REFERENCES users (id),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN (
    'requested', 'assigned', 'en_route', 'arrived', 'awaiting_confirmation',
    'completed', 'cancelled', 'failed', 'expired')),
  attempt smallint NOT NULL DEFAULT 1 CHECK (attempt IN (1, 2)),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  address_snapshot jsonb NOT NULL,
  note text CHECK (char_length(note) <= 200),
  fee_snapshot bigint NOT NULL CHECK (fee_snapshot >= 0),
  estimate_gross bigint CHECK (estimate_gross >= 0),
  gross bigint CHECK (gross >= 0),
  net bigint CHECK (net >= 0),
  code_ciphertext text NOT NULL,
  code_attempts smallint NOT NULL DEFAULT 0 CHECK (code_attempts >= 0),
  code_locked boolean NOT NULL DEFAULT false,
  submitted_at timestamptz,
  submitted_at_source text CHECK (submitted_at_source IN ('device', 'server')),
  completed_at timestamptz,
  failure_reason text
    CHECK (failure_reason IN ('not_present', 'not_found', 'not_sorted', 'not_accepted', 'other')),
  failure_note text,
  cancel_reason text,
  cancelled_by_role text CHECK (cancelled_by_role IN ('depositor', 'operator', 'admin', 'system')),
  flags text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'completed' OR (gross IS NOT NULL AND net IS NOT NULL AND completed_at IS NOT NULL)),
  CHECK (status <> 'failed' OR failure_reason IS NOT NULL),
  CHECK (net IS NULL OR gross IS NULL OR net <= gross)
);
CREATE INDEX pickups_open_by_depositor_idx ON pickups (depositor_id)
  WHERE status IN ('requested', 'assigned', 'en_route', 'arrived', 'awaiting_confirmation');
CREATE INDEX pickups_bank_status_idx ON pickups (bank_sampah_id, status);
CREATE INDEX pickups_collector_idx ON pickups (collector_id, status);
CREATE INDEX pickups_window_idx ON pickups (window_id);

CREATE TABLE pickup_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pickup_id uuid NOT NULL REFERENCES pickups (id),
  attempt smallint NOT NULL DEFAULT 1 CHECK (attempt IN (1, 2)),
  category_id uuid NOT NULL REFERENCES waste_categories (id),
  estimated_hg integer CHECK (estimated_hg >= 0),
  actual_hg integer CHECK (actual_hg >= 0),
  price_per_kg bigint CHECK (price_per_kg >= 0),
  subtotal bigint CHECK (subtotal >= 0),
  UNIQUE (pickup_id, attempt, category_id)
);

CREATE TABLE pickup_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pickup_id uuid NOT NULL REFERENCES pickups (id),
  from_status text,
  to_status text NOT NULL,
  actor_id uuid REFERENCES users (id),
  actor_role text NOT NULL CHECK (actor_role IN ('depositor', 'collector', 'operator', 'admin', 'system')),
  device_id uuid,
  client_time timestamptz,
  server_time timestamptz NOT NULL DEFAULT now(),
  location geography(Point, 4326),
  action_id uuid,
  details jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX pickup_events_pickup_idx ON pickup_events (pickup_id, id);
CREATE UNIQUE INDEX pickup_events_action_idx ON pickup_events (action_id) WHERE action_id IS NOT NULL;

CREATE TABLE pickup_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pickup_id uuid NOT NULL REFERENCES pickups (id),
  kind text NOT NULL CHECK (kind IN ('booking', 'scale', 'failure')),
  object_key text NOT NULL,
  client_id uuid NOT NULL,
  upload_state text NOT NULL DEFAULT 'pending' CHECK (upload_state IN ('pending', 'stored')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pickup_id, client_id)
);

CREATE TABLE code_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pickup_id uuid NOT NULL REFERENCES pickups (id),
  entered_by uuid NOT NULL REFERENCES users (id),
  mode text NOT NULL CHECK (mode IN ('online', 'offline')),
  entered_at timestamptz NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now(),
  result text NOT NULL CHECK (result IN ('valid', 'invalid', 'locked', 'ignored'))
);
CREATE INDEX code_attempts_pickup_idx ON code_attempts (pickup_id);

-- Ledger (DESIGN 5.4) --------------------------------------------------------

CREATE TABLE ledger_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  depositor_id uuid NOT NULL REFERENCES users (id),
  bank_sampah_id uuid NOT NULL REFERENCES bank_sampah (id),
  available bigint NOT NULL DEFAULT 0 CHECK (available >= 0),
  reserved bigint NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  owed bigint NOT NULL DEFAULT 0 CHECK (owed >= 0),
  version bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (depositor_id, bank_sampah_id)
);

CREATE TABLE ledger_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES ledger_accounts (id),
  txn_id uuid NOT NULL,
  type text NOT NULL CHECK (type IN (
    'pickup_credit', 'pickup_fee', 'owed_offset', 'payout_reserve', 'payout_release',
    'payout_paid', 'payout_unpaid', 'adjustment')),
  bucket text NOT NULL CHECK (bucket IN ('available', 'reserved', 'owed')),
  amount bigint NOT NULL CHECK (amount <> 0),
  bucket_balance_after bigint NOT NULL CHECK (bucket_balance_after >= 0),
  reference_type text NOT NULL CHECK (reference_type IN ('pickup', 'payout', 'dispute')),
  reference_id uuid NOT NULL,
  reason text,
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ledger_entries_account_idx ON ledger_entries (account_id, id);
CREATE INDEX ledger_entries_txn_idx ON ledger_entries (txn_id);
CREATE INDEX ledger_entries_reference_idx ON ledger_entries (reference_type, reference_id);
-- A pickup is credited at most once.
CREATE UNIQUE INDEX ledger_entries_one_credit_per_pickup
  ON ledger_entries (reference_id) WHERE type = 'pickup_credit';
-- A payout request reserves money at most once.
CREATE UNIQUE INDEX ledger_entries_one_reserve_per_payout
  ON ledger_entries (reference_id) WHERE type = 'payout_reserve' AND bucket = 'reserved';

CREATE TABLE payout_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  depositor_id uuid NOT NULL UNIQUE REFERENCES users (id),
  type text NOT NULL CHECK (type IN ('ewallet', 'bank')),
  provider_or_bank text NOT NULL,
  account_number_ciphertext text NOT NULL,
  account_last4 text NOT NULL CHECK (account_last4 ~ '^[0-9]{1,4}$'),
  holder_name text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE payout_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES ledger_accounts (id),
  amount bigint NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash', 'ewallet', 'bank')),
  account_snapshot_ciphertext text,
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'paid', 'received', 'cancelled')),
  requested_by uuid NOT NULL REFERENCES users (id),
  paid_by uuid REFERENCES users (id),
  paid_at timestamptz,
  transfer_date date,
  transfer_reference text,
  slip_photo_key text,
  received_at timestamptz,
  received_source text CHECK (received_source IN ('depositor', 'auto')),
  cancelled_at timestamptz,
  cancel_reason text,
  cancelled_by_role text CHECK (cancelled_by_role IN ('depositor', 'operator', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (method = 'cash' OR account_snapshot_ciphertext IS NOT NULL),
  CHECK (status NOT IN ('paid', 'received') OR (paid_at IS NOT NULL AND paid_by IS NOT NULL)),
  CHECK (status NOT IN ('paid', 'received') OR method <> 'cash' OR slip_photo_key IS NOT NULL),
  CHECK (status NOT IN ('paid', 'received') OR method = 'cash'
         OR (transfer_reference IS NOT NULL AND transfer_date IS NOT NULL)),
  CHECK (status <> 'received' OR (received_at IS NOT NULL AND received_source IS NOT NULL))
);
-- One open request per depositor per bank sampah (PAY-12).
CREATE UNIQUE INDEX payout_requests_one_open ON payout_requests (account_id) WHERE status = 'requested';
CREATE INDEX payout_requests_status_idx ON payout_requests (status, created_at);

-- Handover -------------------------------------------------------------------

CREATE TABLE handovers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collector_id uuid NOT NULL REFERENCES users (id),
  operator_id uuid REFERENCES users (id),
  bank_sampah_id uuid NOT NULL REFERENCES bank_sampah (id),
  note text,
  needs_note boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CHECK (NOT needs_note OR completed_at IS NULL OR note IS NOT NULL)
);

CREATE TABLE handover_lines (
  handover_id uuid NOT NULL REFERENCES handovers (id),
  category_id uuid NOT NULL REFERENCES waste_categories (id),
  expected_hg integer NOT NULL CHECK (expected_hg >= 0),
  received_hg integer CHECK (received_hg >= 0),
  variance_hg integer GENERATED ALWAYS AS (received_hg - expected_hg) STORED,
  PRIMARY KEY (handover_id, category_id)
);

CREATE TABLE handover_pickups (
  handover_id uuid NOT NULL REFERENCES handovers (id),
  pickup_id uuid NOT NULL UNIQUE REFERENCES pickups (id),
  returned boolean NOT NULL DEFAULT false,
  PRIMARY KEY (handover_id, pickup_id)
);

-- Oversight ------------------------------------------------------------------

CREATE TABLE disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type text NOT NULL CHECK (subject_type IN ('pickup', 'payout')),
  subject_id uuid NOT NULL,
  opened_by uuid NOT NULL REFERENCES users (id),
  reason text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '[]',
  operator_response text,
  operator_responded_at timestamptz,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'decided')),
  decision text CHECK (decision IN ('upheld', 'rejected')),
  decision_reason text,
  decided_by uuid REFERENCES users (id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'decided' OR (decision IS NOT NULL AND decision_reason IS NOT NULL))
);
CREATE UNIQUE INDEX disputes_one_open_per_subject ON disputes (subject_type, subject_id) WHERE status = 'open';

CREATE TABLE audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid REFERENCES users (id),
  actor_role text NOT NULL CHECK (actor_role IN ('depositor', 'collector', 'operator', 'admin', 'system')),
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  before jsonb,
  after jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_target_idx ON audit_log (target_type, target_id);

CREATE TABLE fraud_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  subject_type text NOT NULL CHECK (subject_type IN ('collector', 'depositor')),
  subject_id uuid NOT NULL REFERENCES users (id),
  bank_sampah_id uuid REFERENCES bank_sampah (id),
  evidence jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'confirmed')),
  reviewed_by uuid REFERENCES users (id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid REFERENCES users (id),
  template text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  channel text NOT NULL CHECK (channel IN ('push', 'whatsapp', 'sms')),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_outbox_due_idx ON notifications_outbox (next_attempt_at) WHERE state = 'pending';

-- No personal data in this table (PRD ANL-1).
CREATE TABLE analytics_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL CHECK (name ~ '^[a-z]+(\.[a-z_]+)+$'),
  at timestamptz NOT NULL DEFAULT now(),
  bank_sampah_id uuid REFERENCES bank_sampah (id),
  actor_role text CHECK (actor_role IN ('depositor', 'collector', 'operator', 'admin', 'system')),
  properties jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX analytics_events_name_idx ON analytics_events (name, at);

-- Platform plumbing ----------------------------------------------------------

CREATE TABLE idempotency_keys (
  scope text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  status_code integer,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  PRIMARY KEY (scope, key)
);

CREATE TABLE system_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

CREATE TABLE job_runs (
  job text NOT NULL,
  run_key text NOT NULL,
  status text NOT NULL CHECK (status IN ('running', 'ok', 'failed')),
  attempts integer NOT NULL DEFAULT 1,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  details jsonb,
  PRIMARY KEY (job, run_key)
);
