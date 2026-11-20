import { describe, expect, it } from 'vitest';
import { ApiError, uuid4 } from './api';
import { clockTime, errorText, isProofExpired } from './errors';
import { id } from './i18n/id';

describe('error text (DESIGN 10.6)', () => {
  it('shows the Bahasa text for an API message key', () => {
    expect(errorText(new ApiError(409, 'PHONE_TAKEN', 'auth.phone_taken'))).toBe(
      id['auth.phone_taken'],
    );
  });

  it('falls back to a general message for unknown keys and other errors', () => {
    expect(errorText(new ApiError(500, 'X', 'something.unknown'))).toBe(id['error.internal']);
    expect(errorText(new Error('boom'))).toBe(id['error.internal']);
  });

  it('says how many tries are left', () => {
    expect(
      errorText(new ApiError(401, 'PIN_WRONG', 'auth.pin_wrong', { attemptsBeforeLock: 2 })),
    ).toBe('PIN salah. Sisa 2 kali sebelum PIN dikunci 30 menit.');
    expect(errorText(new ApiError(400, 'OTP_WRONG', 'auth.otp_wrong', { attemptsLeft: 3 }))).toBe(
      'Kode salah. Sisa 3 kali percobaan.',
    );
    expect(errorText(new ApiError(400, 'OTP_WRONG', 'auth.otp_wrong', { attemptsLeft: 0 }))).toBe(
      id['auth.otp_attempts_exceeded'],
    );
  });

  it('says until when the PIN is locked, in WIB (AUTH-4)', () => {
    const err = new ApiError(423, 'PIN_LOCKED', 'auth.pin_locked', {
      lockedUntil: '2026-11-20T07:20:00.000Z',
    });
    expect(errorText(err)).toBe('PIN terkunci sampai pukul 14.20. Coba lagi setelah itu.');
    expect(clockTime('2026-11-20T00:05:00.000Z')).toBe('07.05');
  });

  it('says how long to wait before another code (AUTH-2)', () => {
    expect(
      errorText(
        new ApiError(429, 'OTP_RESEND_TOO_SOON', 'auth.otp_resend_too_soon', {
          retryAfterSeconds: 42,
        }),
      ),
    ).toBe('Tunggu 42 detik sebelum meminta kode lagi.');
    expect(
      errorText(
        new ApiError(429, 'OTP_HOURLY_LIMIT', 'auth.otp_hourly_limit', { retryAfterSeconds: 61 }),
      ),
    ).toBe('Terlalu banyak permintaan kode. Coba lagi dalam 2 menit.');
  });

  it('explains why a PIN is too weak (AUTH-3)', () => {
    expect(errorText(new ApiError(400, 'PIN_WEAK', 'auth.pin_weak', { problem: 'sequence' }))).toBe(
      id['pin.problem.sequence'],
    );
  });

  it('recognises an expired sign-in proof', () => {
    expect(isProofExpired(new ApiError(401, 'PROOF_INVALID', 'auth.proof_invalid'))).toBe(true);
    expect(isProofExpired(new ApiError(401, 'PIN_WRONG', 'auth.pin_wrong'))).toBe(false);
  });
});

describe('device ID', () => {
  it('is a version 4 UUID the API accepts', () => {
    const value = uuid4();
    expect(value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuid4()).not.toBe(value);
  });
});
