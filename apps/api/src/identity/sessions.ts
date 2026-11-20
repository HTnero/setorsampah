/**
 * Devices and sessions (AUTH-1, AUTH-8, DESIGN 8.1). A browser becomes a trusted device
 * once the PIN has been entered on it; after that an OTP alone signs in. The session
 * token lives only in an HttpOnly cookie; the database keeps its hash.
 */
import type { SessionRole } from '../lib/policy';
import { q, type Db } from '../db/tx';
import { randomToken, sha256 } from './secrets';

export const SESSION_COOKIE = 'ss_session';
export type SessionKind = 'pwa' | 'web';

/** Sessions end after this much inactivity (AUTH-8). */
export const SESSION_LIFETIME_MS: Record<SessionKind, number> = {
  pwa: 30 * 24 * 60 * 60_000,
  web: 12 * 60 * 60_000,
};

/** How often activity moves the expiry forward, to avoid a write on every request. */
const TOUCH_INTERVAL_MS = 60_000;

export async function touchDevice(
  db: Db,
  userId: string,
  deviceId: string,
  now: Date,
): Promise<void> {
  await q(
    db,
    `INSERT INTO devices (id, user_id, first_seen, last_seen) VALUES ($1, $2, $3, $3)
     ON CONFLICT (id, user_id) DO UPDATE SET last_seen = EXCLUDED.last_seen`,
    [deviceId, userId, now],
  );
}

export async function trustDevice(
  db: Db,
  userId: string,
  deviceId: string,
  now: Date,
): Promise<void> {
  await q(
    db,
    `INSERT INTO devices (id, user_id, first_seen, last_seen, trusted_at) VALUES ($1, $2, $3, $3, $3)
     ON CONFLICT (id, user_id) DO UPDATE
       SET last_seen = EXCLUDED.last_seen, trusted_at = COALESCE(devices.trusted_at, EXCLUDED.trusted_at)`,
    [deviceId, userId, now],
  );
}

export async function isDeviceTrusted(db: Db, userId: string, deviceId: string): Promise<boolean> {
  const { rows } = await q(
    db,
    'SELECT 1 FROM devices WHERE id = $1 AND user_id = $2 AND trusted_at IS NOT NULL',
    [deviceId, userId],
  );
  return rows.length > 0;
}

export interface NewSession {
  token: string;
  expiresAt: Date;
}

export async function createSession(
  db: Db,
  input: { userId: string; deviceId: string; mode: SessionRole; kind: SessionKind; now: Date },
): Promise<NewSession> {
  const token = randomToken();
  const expiresAt = new Date(input.now.getTime() + SESSION_LIFETIME_MS[input.kind]);
  await touchDevice(db, input.userId, input.deviceId, input.now);
  await q(
    db,
    `INSERT INTO sessions (token_hash, user_id, device_id, mode, kind, created_at, last_active_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $6, $7)`,
    [sha256(token), input.userId, input.deviceId, input.mode, input.kind, input.now, expiresAt],
  );
  return { token, expiresAt };
}

export interface SessionRow {
  token_hash: string;
  user_id: string;
  device_id: string;
  mode: SessionRole;
  kind: SessionKind;
  last_active_at: Date;
  expires_at: Date;
  user_status: string;
}

export async function loadSession(db: Db, token: string, now: Date): Promise<SessionRow | null> {
  const { rows } = await q<SessionRow>(
    db,
    `SELECT s.token_hash, s.user_id, s.device_id, s.mode, s.kind, s.last_active_at, s.expires_at,
            u.status AS user_status
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > $2`,
    [sha256(token), now],
  );
  return rows[0] ?? null;
}

/** Moves the expiry forward on activity: "30 days of inactivity", not 30 days in all. */
export async function touchSession(db: Db, session: SessionRow, now: Date): Promise<void> {
  if (now.getTime() - session.last_active_at.getTime() < TOUCH_INTERVAL_MS) return;
  await q(db, 'UPDATE sessions SET last_active_at = $2, expires_at = $3 WHERE token_hash = $1', [
    session.token_hash,
    now,
    new Date(now.getTime() + SESSION_LIFETIME_MS[session.kind]),
  ]);
}

export async function setSessionMode(db: Db, tokenHash: string, mode: SessionRole): Promise<void> {
  await q(db, 'UPDATE sessions SET mode = $2 WHERE token_hash = $1', [tokenHash, mode]);
}

export async function revokeSession(db: Db, tokenHash: string, now: Date): Promise<void> {
  await q(db, 'UPDATE sessions SET revoked_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL', [
    tokenHash,
    now,
  ]);
}

/** Signs a user out everywhere: suspension, phone change, account deletion (AUTH-12). */
export async function revokeUserSessions(db: Db, userId: string, now: Date): Promise<void> {
  await q(db, 'UPDATE sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL', [
    userId,
    now,
  ]);
}
