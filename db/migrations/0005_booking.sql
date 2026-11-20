-- Phase 3: bank sampah setup and booking (PRD 4.2, 4.3, 4.4; DESIGN 4.2, 5.6).

-- One full-day closure per date, and one closure per window (SLOT-3).
CREATE UNIQUE INDEX IF NOT EXISTS closures_one_full_day_idx
  ON closures (bank_sampah_id, date) WHERE window_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS closures_one_per_window_idx
  ON closures (window_id) WHERE window_id IS NOT NULL;

-- The notification sender (phase 6) reads pending rows in order.
CREATE INDEX IF NOT EXISTS notifications_outbox_pending_idx
  ON notifications_outbox (next_attempt_at) WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS notifications_outbox_recipient_idx
  ON notifications_outbox (recipient_id, created_at);

-- Where the hub is, in words: shown to depositors who must visit it (AUTH-5, PAY-8).
ALTER TABLE bank_sampah ADD COLUMN IF NOT EXISTS hub_address text
  CHECK (char_length(hub_address) <= 300);

-- Price-drop notices look up the price in effect when each booking was made (PRICE-6).
CREATE INDEX IF NOT EXISTS pickup_items_category_idx ON pickup_items (category_id);
