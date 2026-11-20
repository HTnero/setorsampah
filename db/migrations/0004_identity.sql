-- Phase 2: identity and accounts (PRD 5.1, DESIGN 8.1, 8.2).

-- A person can be a depositor, a staff member, or both, on one phone number (PRD 3.2).
ALTER TABLE users ADD COLUMN is_depositor boolean NOT NULL DEFAULT false;
-- Staff log in to the web admin by email (AUTH-7); stored in lower case.
ALTER TABLE users ADD CONSTRAINT users_email_lower CHECK (email IS NULL OR email = lower(email));

-- An OTP, once verified, gives a single-use "proof" that the next step (register, enter
-- the PIN, reset the PIN) presents. A phone-change OTP is tied to the account asking.
ALTER TABLE otp_challenges
  ADD COLUMN user_id uuid REFERENCES users (id),
  ADD COLUMN proof_hash text UNIQUE,
  ADD COLUMN proof_expires_at timestamptz,
  ADD COLUMN proof_used_at timestamptz;
ALTER TABLE otp_challenges DROP CONSTRAINT otp_challenges_purpose_check;
ALTER TABLE otp_challenges ADD CONSTRAINT otp_challenges_purpose_check
  CHECK (purpose IN ('login', 'phone_change', 'guardian_consent'));

-- The guardian of a minor consents through a link sent by WhatsApp (DESIGN D-2).
ALTER TABLE guardians
  ADD COLUMN consent_token_hash text UNIQUE,
  ADD COLUMN consent_token_expires_at timestamptz;

-- PWA sessions last 30 days of inactivity, web admin sessions 12 hours (AUTH-8).
ALTER TABLE sessions ADD COLUMN kind text NOT NULL DEFAULT 'pwa' CHECK (kind IN ('pwa', 'web'));

-- A PIN reset with money on the account needs an operator's in-person check (AUTH-5).
CREATE TABLE pin_reset_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'completed', 'cancelled')),
  -- The bank sampah holding a balance; an operator of any of them may approve.
  bank_sampah_ids uuid[] NOT NULL,
  approved_by uuid REFERENCES users (id),
  approved_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE UNIQUE INDEX pin_reset_requests_one_open ON pin_reset_requests (user_id)
  WHERE status IN ('pending', 'approved');
