/**
 * One-time codes by WhatsApp or SMS (AUTH-1, AUTH-2). A verified code gives a single-use
 * proof, valid for 10 minutes, that the next step presents: registering, entering the PIN,
 * setting or resetting the PIN.
 */
import { one, q, withTransaction, type Db } from '../db/tx';
import type { Services } from '../http/services';
import { AppError } from '../lib/errors';
import { uuidv7 } from '../lib/uuid';
import { otpMessage, sendWithFallback, type Channel } from '../notify/messages';
import { hmac, randomDigits, randomToken, safeEqual, sha256 } from './secrets';

export type OtpPurpose = 'login' | 'phone_change' | 'guardian_consent';

export const OTP_TTL_MS = 5 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_AFTER_MS = 60_000;
export const OTP_HOURLY_LIMIT = 5;
export const PROOF_TTL_MS = 10 * 60_000;
const HOUR_MS = 60 * 60_000;

export interface OtpRequest {
  phone: string;
  purpose: OtpPurpose;
  channel?: Channel;
  userId?: string | null;
}

export interface OtpChallenge {
  challengeId: string;
  channel: Channel;
  expiresAt: Date;
  resendAfter: Date;
}

export async function requestOtp(s: Services, request: OtpRequest): Promise<OtpChallenge> {
  const now = s.clock();
  const { rows: recent } = await q<{ created_at: Date }>(
    s.pool,
    `SELECT created_at FROM otp_challenges
     WHERE phone = $1 AND created_at > $2
     ORDER BY created_at DESC`,
    [request.phone, new Date(now.getTime() - HOUR_MS)],
  );

  const latest = recent[0];
  if (latest && now.getTime() - latest.created_at.getTime() < OTP_RESEND_AFTER_MS) {
    const wait = OTP_RESEND_AFTER_MS - (now.getTime() - latest.created_at.getTime());
    throw new AppError(429, 'OTP_RESEND_TOO_SOON', 'auth.otp_resend_too_soon', {
      retryAfterSeconds: Math.ceil(wait / 1000),
    });
  }
  const oldest = recent[recent.length - 1];
  if (recent.length >= OTP_HOURLY_LIMIT && oldest) {
    const wait = oldest.created_at.getTime() + HOUR_MS - now.getTime();
    throw new AppError(429, 'OTP_HOURLY_LIMIT', 'auth.otp_hourly_limit', {
      retryAfterSeconds: Math.ceil(wait / 1000),
    });
  }

  const id = uuidv7(now.getTime());
  const code = randomDigits(6);
  const channel = await sendWithFallback(
    s.sender,
    otpMessage(request.phone, code),
    request.channel,
  );
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);
  await q(
    s.pool,
    `INSERT INTO otp_challenges (id, phone, purpose, code_hash, channel, expires_at, created_at, user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      request.phone,
      request.purpose,
      hmac(s.settings.authSecret, `${id}:${code}`),
      channel,
      expiresAt,
      now,
      request.userId ?? null,
    ],
  );
  return {
    challengeId: id,
    channel,
    expiresAt,
    resendAfter: new Date(now.getTime() + OTP_RESEND_AFTER_MS),
  };
}

export interface VerifiedOtp {
  challengeId: string;
  phone: string;
  purpose: OtpPurpose;
  userId: string | null;
  proof: string;
}

interface ChallengeRow {
  id: string;
  phone: string;
  purpose: OtpPurpose;
  code_hash: string;
  attempts: number;
  expires_at: Date;
  consumed_at: Date | null;
  user_id: string | null;
}

export async function verifyOtp(
  s: Services,
  input: { challengeId: string; code: string },
): Promise<VerifiedOtp> {
  const now = s.clock();
  // The attempt counter must be saved even when the code is wrong, so the outcome is
  // decided inside the transaction and any error is thrown after it commits.
  const outcome = await withTransaction(s.pool, async (tx) => {
    const { rows } = await q<ChallengeRow>(
      tx,
      `SELECT id, phone, purpose, code_hash, attempts, expires_at, consumed_at, user_id
       FROM otp_challenges WHERE id = $1 FOR UPDATE`,
      [input.challengeId],
    );
    const row = rows[0];
    if (!row) return new AppError(404, 'OTP_NOT_FOUND', 'auth.otp_invalid');
    if (row.consumed_at) return new AppError(409, 'OTP_ALREADY_USED', 'auth.otp_invalid');
    if (row.expires_at.getTime() <= now.getTime()) {
      return new AppError(410, 'OTP_EXPIRED', 'auth.otp_expired');
    }
    if (row.attempts >= OTP_MAX_ATTEMPTS) {
      return new AppError(429, 'OTP_ATTEMPTS_EXCEEDED', 'auth.otp_attempts_exceeded');
    }
    const expected = hmac(s.settings.authSecret, `${row.id}:${input.code}`);
    if (!safeEqual(expected, row.code_hash)) {
      await q(tx, 'UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = $1', [row.id]);
      return new AppError(400, 'OTP_WRONG', 'auth.otp_wrong', {
        attemptsLeft: OTP_MAX_ATTEMPTS - row.attempts - 1,
      });
    }
    const proof = randomToken();
    await q(
      tx,
      `UPDATE otp_challenges SET consumed_at = $2, proof_hash = $3, proof_expires_at = $4
       WHERE id = $1`,
      [row.id, now, sha256(proof), new Date(now.getTime() + PROOF_TTL_MS)],
    );
    const verified: VerifiedOtp = {
      challengeId: row.id,
      phone: row.phone,
      purpose: row.purpose,
      userId: row.user_id,
      proof,
    };
    return verified;
  });
  if (outcome instanceof AppError) throw outcome;
  return outcome;
}

export interface ProofDetails {
  challengeId: string;
  phone: string;
  userId: string | null;
}

const PROOF_INVALID = () => new AppError(401, 'PROOF_INVALID', 'auth.proof_invalid');

/** Checks a proof without using it up (for steps that may be retried, like a wrong PIN). */
export async function readProof(
  s: Services,
  proof: string,
  purpose: OtpPurpose,
): Promise<ProofDetails> {
  const { rows } = await q<{ id: string; phone: string; user_id: string | null }>(
    s.pool,
    `SELECT id, phone, user_id FROM otp_challenges
     WHERE proof_hash = $1 AND purpose = $2 AND proof_used_at IS NULL AND proof_expires_at > $3`,
    [sha256(proof), purpose, s.clock()],
  );
  const row = rows[0];
  if (!row) throw PROOF_INVALID();
  return { challengeId: row.id, phone: row.phone, userId: row.user_id };
}

/** Uses up a proof. Call it inside the transaction that completes the step. */
export async function consumeProof(
  s: Services,
  tx: Db,
  proof: string,
  purpose: OtpPurpose,
): Promise<ProofDetails> {
  const { rows } = await q<{ id: string; phone: string; user_id: string | null }>(
    tx,
    `UPDATE otp_challenges SET proof_used_at = $3
     WHERE proof_hash = $1 AND purpose = $2 AND proof_used_at IS NULL AND proof_expires_at > $3
     RETURNING id, phone, user_id`,
    [sha256(proof), purpose, s.clock()],
  );
  if (rows.length === 0) throw PROOF_INVALID();
  const row = one(rows);
  return { challengeId: row.id, phone: row.phone, userId: row.user_id };
}
