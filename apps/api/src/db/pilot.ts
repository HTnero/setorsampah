/**
 * Getting a real deployment started (stage 7.6). The demo seed must never be loaded
 * there, so this creates only what nobody can create from the app itself:
 *
 * - the first platform admin, with a random password and authenticator secret that
 *   are shown once (AUTH-7); every other account is then made in the web admin;
 * - the standard waste category catalogue (PRICE-1), without prices: each bank
 *   sampah's operator sets its own.
 *
 * Bank sampah, service areas, operators, prices and timetables are then set up in the
 * web admin and operator settings (docs/PILOT_CHECKLIST.md).
 */
import { randomBytes } from 'node:crypto';
import { hashSecret } from '../identity/secrets';
import { base32Encode } from '../identity/totp';
import type { Encryptor } from '../lib/crypto';
import { uuidv7 } from '../lib/uuid';
import { CATEGORIES } from './seed';
import { q, type Db } from './tx';

export interface NewAdmin {
  userId: string;
  email: string;
  /** Shown once; at least 12 characters (PRD 9). */
  password: string;
  /** Base32, for any authenticator app. */
  totpSecret: string;
  /** The same secret as a link authenticator apps can read from a QR code. */
  otpauthUrl: string;
}

export async function createPlatformAdmin(
  db: Db,
  person: { email: string; name: string },
  deps: { pinPepper: string; encryptor: Encryptor },
  now: Date = new Date(),
): Promise<NewAdmin> {
  const email = person.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`not an email address: ${email}`);
  const name = person.name.trim();
  if (name.length < 1 || name.length > 120) throw new Error('the name must be 1 to 120 characters');
  const existing = await q(db, 'SELECT 1 FROM users WHERE email = $1', [email]);
  if (existing.rows.length > 0) throw new Error(`an account with ${email} already exists`);

  const password = randomBytes(15).toString('base64url'); // 20 characters
  const totpSecret = base32Encode(randomBytes(20));
  const userId = uuidv7(now.getTime());
  await q(
    db,
    `INSERT INTO users (id, name, email, password_hash, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $5)`,
    [userId, name, email, await hashSecret(password, deps.pinPepper), now],
  );
  await q(db, 'INSERT INTO platform_admins (user_id, totp_secret_ciphertext) VALUES ($1, $2)', [
    userId,
    deps.encryptor.encrypt(totpSecret),
  ]);
  const label = encodeURIComponent(`SetorSampah:${email}`);
  return {
    userId,
    email,
    password,
    totpSecret,
    otpauthUrl: `otpauth://totp/${label}?secret=${totpSecret}&issuer=SetorSampah&digits=6&period=30`,
  };
}

/** Adds the categories that aren't there yet (by code); returns how many were added. */
export async function loadCategoryCatalogue(db: Db): Promise<number> {
  let added = 0;
  for (const c of CATEGORIES) {
    const { rowCount } = await q(
      db,
      `INSERT INTO waste_categories (code, name, icon, guidance) VALUES ($1, $2, $3, $4)
       ON CONFLICT (code) DO NOTHING`,
      [c.code, c.name, c.icon, c.guidance],
    );
    added += rowCount ?? 0;
  }
  return added;
}
