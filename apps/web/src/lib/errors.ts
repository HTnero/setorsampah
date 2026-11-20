/**
 * Turns an API error into the sentence the person sees (DESIGN 10.6: say what happened
 * and what to do). Uses the numbers in `details` where the API sends them.
 */
import type { PinProblem } from '@setorsampah/shared';
import { ApiError } from './api';
import { formatKg } from './booking';
import { isMessageKey, t, type MessageKey } from './i18n';

function numberDetail(details: Record<string, unknown>, name: string): number | null {
  const value = details[name];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** "14.20" in WIB, as DESIGN 10.6 writes times. */
export function clockTime(iso: string, timeZone = 'Asia/Jakarta'): string {
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  })
    .format(new Date(iso))
    .replace(':', '.');
}

const PIN_PROBLEM_TEXT: Record<PinProblem, MessageKey> = {
  format: 'pin.problem.format',
  repeated: 'pin.problem.repeated',
  sequence: 'pin.problem.sequence',
  common: 'pin.problem.common',
};

export function pinProblemText(problem: PinProblem): string {
  return t(PIN_PROBLEM_TEXT[problem]);
}

export function errorText(err: unknown): string {
  if (!(err instanceof ApiError)) return t('error.internal');
  const { messageKey, details } = err;

  switch (messageKey) {
    case 'auth.otp_wrong': {
      const left = numberDetail(details, 'attemptsLeft');
      if (left !== null && left > 0) return t('auth.otp_wrong_left', { n: left });
      return t('auth.otp_attempts_exceeded');
    }
    case 'auth.otp_resend_too_soon': {
      const seconds = numberDetail(details, 'retryAfterSeconds');
      return seconds !== null ? t('auth.otp_wait_seconds', { n: seconds }) : t(messageKey);
    }
    case 'auth.otp_hourly_limit': {
      const seconds = numberDetail(details, 'retryAfterSeconds');
      return seconds !== null
        ? t('auth.otp_wait_minutes', { n: Math.max(1, Math.ceil(seconds / 60)) })
        : t(messageKey);
    }
    case 'auth.pin_wrong': {
      const left = numberDetail(details, 'attemptsBeforeLock');
      return left !== null ? t('auth.pin_wrong_left', { n: left }) : t(messageKey);
    }
    case 'auth.pin_locked': {
      const until = details.lockedUntil;
      return typeof until === 'string'
        ? t('auth.pin_locked_until', { time: clockTime(until) })
        : t(messageKey);
    }
    case 'booking.below_minimum': {
      const minimum = numberDetail(details, 'minWeightHg');
      return minimum !== null
        ? t('booking.below_minimum_kg', { kg: formatKg(minimum) })
        : t(messageKey);
    }
    case 'auth.pin_weak': {
      const problem = details.problem;
      if (
        problem === 'format' ||
        problem === 'repeated' ||
        problem === 'sequence' ||
        problem === 'common'
      ) {
        return pinProblemText(problem);
      }
      return t(messageKey);
    }
  }
  return isMessageKey(messageKey) ? t(messageKey) : t('error.internal');
}

/** Whether an error means the sign-in proof has run out, so the person must start again. */
export function isProofExpired(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    (err.code === 'PROOF_INVALID' || err.messageKey === 'auth.proof_invalid')
  );
}
