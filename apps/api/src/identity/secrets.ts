import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

/** Argon2id settings: OWASP's recommended minimum (19 MiB, 2 passes). */
const ARGON2 = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function hmac(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value).digest('hex');
}

/** Compares two strings in constant time. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** A random, URL-safe token (256 bits by default). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function randomDigits(length: number): string {
  return String(randomInt(0, 10 ** length)).padStart(length, '0');
}

/**
 * Hashes a PIN or password with Argon2id (DESIGN 8.1). The value is first combined with a
 * server-side pepper, so a copy of the database alone isn't enough to guess PINs.
 */
export async function hashSecret(value: string, pepper: string): Promise<string> {
  return hash(hmac(pepper, value), ARGON2);
}

export async function verifySecret(
  stored: string,
  value: string,
  pepper: string,
): Promise<boolean> {
  try {
    return await verify(stored, hmac(pepper, value));
  } catch {
    return false;
  }
}
