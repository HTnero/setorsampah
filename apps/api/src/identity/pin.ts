/**
 * Checking a PIN, with lockouts (AUTH-4): 5 wrong entries lock PIN use for 30 minutes;
 * 10 within 24 hours lock it until the PIN is reset.
 */
import { pinProblem } from '@setorsampah/shared';
import { q, withTransaction } from '../db/tx';
import type { Services } from '../http/services';
import { AppError } from '../lib/errors';
import { hashSecret, verifySecret } from './secrets';

export const PIN_LOCK_EVERY = 5;
export const PIN_LOCK_MS = 30 * 60_000;
export const PIN_RESET_AFTER = 10;
export const PIN_WINDOW_MS = 24 * 60 * 60_000;

interface PinState {
  pin_hash: string | null;
  pin_failed_count: number;
  pin_failed_since: Date | null;
  pin_locked_until: Date | null;
  pin_reset_required: boolean;
}

/**
 * Throws unless the PIN is right. Runs in its own transaction, so a wrong attempt is
 * counted even when the caller's own work is then abandoned.
 */
export async function verifyUserPin(s: Services, userId: string, pin: string): Promise<void> {
  const now = s.clock();
  const failure = await withTransaction(s.pool, async (tx) => {
    const { rows } = await q<PinState>(
      tx,
      `SELECT pin_hash, pin_failed_count, pin_failed_since, pin_locked_until, pin_reset_required
       FROM users WHERE id = $1 FOR UPDATE`,
      [userId],
    );
    const state = rows[0];
    if (!state || !state.pin_hash) return new AppError(409, 'PIN_NOT_SET', 'auth.pin_not_set');
    if (state.pin_reset_required) {
      return new AppError(423, 'PIN_RESET_REQUIRED', 'auth.pin_reset_required');
    }
    if (state.pin_locked_until && state.pin_locked_until.getTime() > now.getTime()) {
      return new AppError(423, 'PIN_LOCKED', 'auth.pin_locked', {
        lockedUntil: state.pin_locked_until.toISOString(),
      });
    }

    if (await verifySecret(state.pin_hash, pin, s.settings.pinPepper)) {
      await q(
        tx,
        `UPDATE users SET pin_failed_count = 0, pin_failed_since = NULL, pin_locked_until = NULL
         WHERE id = $1`,
        [userId],
      );
      return null;
    }

    const windowExpired =
      !state.pin_failed_since || now.getTime() - state.pin_failed_since.getTime() > PIN_WINDOW_MS;
    const count = windowExpired ? 1 : state.pin_failed_count + 1;
    const since = windowExpired ? now : state.pin_failed_since;
    const resetRequired = count >= PIN_RESET_AFTER;
    const lockedUntil =
      !resetRequired && count % PIN_LOCK_EVERY === 0 ? new Date(now.getTime() + PIN_LOCK_MS) : null;
    await q(
      tx,
      `UPDATE users SET pin_failed_count = $2, pin_failed_since = $3, pin_locked_until = $4,
         pin_reset_required = $5
       WHERE id = $1`,
      [userId, count, since, lockedUntil, resetRequired],
    );
    if (resetRequired) return new AppError(423, 'PIN_RESET_REQUIRED', 'auth.pin_reset_required');
    if (lockedUntil) {
      return new AppError(423, 'PIN_LOCKED', 'auth.pin_locked', {
        lockedUntil: lockedUntil.toISOString(),
      });
    }
    return new AppError(401, 'PIN_WRONG', 'auth.pin_wrong', {
      attemptsBeforeLock: PIN_LOCK_EVERY - (count % PIN_LOCK_EVERY),
    });
  });
  if (failure) throw failure;
}

/** Hashes a new PIN after checking it isn't too easy to guess (AUTH-3). */
export async function newPinHash(s: Services, pin: string): Promise<string> {
  const problem = pinProblem(pin);
  if (problem) throw new AppError(400, 'PIN_WEAK', 'auth.pin_weak', { problem });
  return hashSecret(pin, s.settings.pinPepper);
}
