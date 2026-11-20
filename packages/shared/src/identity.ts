/**
 * Phone numbers and PINs (PRD AUTH-1, AUTH-3, AUTH-13). Shared by the API and the app so
 * both apply exactly the same rules.
 */

/** Indonesian mobile numbers, stored as +628… with 9 to 13 digits after +62. */
const MOBILE = /^\+628\d{7,11}$/;

/**
 * Accepts 0812…, 62812… and +62812…, with spaces, dashes, dots or brackets
 * (DESIGN 10.1); returns +62812… or null when it isn't an Indonesian mobile number.
 */
export function normalizePhone(input: string): string | null {
  const compact = input.replace(/[\s\-().]/g, '');
  let rest: string;
  if (compact.startsWith('+62')) rest = compact.slice(3);
  else if (compact.startsWith('62')) rest = compact.slice(2);
  else if (compact.startsWith('0')) rest = compact.slice(1);
  else return null;
  const phone = `+62${rest}`;
  return MOBILE.test(phone) ? phone : null;
}

/** "0812••••7890": what the app shows where the full number isn't needed (DESIGN 8.3). */
export function maskPhone(phone: string): string {
  const local = phone.startsWith('+62') ? `0${phone.slice(3)}` : phone;
  if (local.length < 8) return '••••';
  return `${local.slice(0, 4)}••••${local.slice(-4)}`;
}

export const PIN_LENGTH = 6;

/** PINs that are too easy to guess, beyond repeated digits and straight runs. */
const COMMON_PINS = new Set([
  '121212',
  '123123',
  '112233',
  '123321',
  '111222',
  '147258',
  '159753',
  '131313',
  '101010',
  '696969',
  '010203',
  '102030',
  '520520',
  '252525',
]);

export type PinProblem = 'format' | 'repeated' | 'sequence' | 'common';

/** Why a new PIN is refused (AUTH-3), or null when it is acceptable. */
export function pinProblem(pin: string): PinProblem | null {
  if (!/^\d{6}$/.test(pin)) return 'format';
  if (/^(\d)\1{5}$/.test(pin)) return 'repeated';
  const digits = [...pin].map(Number);
  const steps = digits.slice(1).map((digit, i) => digit - (digits[i] ?? 0));
  if (steps.every((step) => step === 1) || steps.every((step) => step === -1)) return 'sequence';
  if (COMMON_PINS.has(pin)) return 'common';
  return null;
}
