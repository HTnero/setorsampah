/**
 * Pickup codes kept on this phone, so the code card works offline once it has been
 * loaded (BOOK-6, DESIGN 5.3). Only the depositor's own session ever receives a code.
 */
const KEY = 'ss_pickup_codes';

function read(): Record<string, string> {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function write(codes: Record<string, string>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(codes));
  } catch {
    // Storage can be unavailable; the code is then shown only while online.
  }
}

export function rememberCode(pickupId: string, code: string): void {
  write({ ...read(), [pickupId]: code });
}

export function rememberedCode(pickupId: string): string | null {
  return read()[pickupId] ?? null;
}

export function forgetCode(pickupId: string): void {
  const codes = read();
  delete codes[pickupId];
  write(codes);
}

/** On sign-out, so the next person on this phone can't see them. */
export function forgetAllCodes(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to remove.
  }
}
