import { isMinor, localDate, maskPhone } from '@setorsampah/shared';
import { q, type Db } from '../db/tx';
import type { SessionRole } from '../lib/policy';

export type UserStatus = 'active' | 'pending_guardian_consent' | 'suspended' | 'deleted';

export interface UserRow {
  id: string;
  phone: string | null;
  email: string | null;
  name: string;
  date_of_birth: string | null;
  status: UserStatus;
  is_depositor: boolean;
  pin_hash: string | null;
  password_hash: string | null;
}

const USER_COLUMNS =
  'id, phone, email, name, date_of_birth, status, is_depositor, pin_hash, password_hash';

export async function findUserByPhone(db: Db, phone: string): Promise<UserRow | null> {
  const { rows } = await q<UserRow>(db, `SELECT ${USER_COLUMNS} FROM users WHERE phone = $1`, [
    phone,
  ]);
  return rows[0] ?? null;
}

export async function findUserById(db: Db, id: string): Promise<UserRow | null> {
  const { rows } = await q<UserRow>(db, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function findUserByEmail(db: Db, email: string): Promise<UserRow | null> {
  const { rows } = await q<UserRow>(db, `SELECT ${USER_COLUMNS} FROM users WHERE email = $1`, [
    email.trim().toLowerCase(),
  ]);
  return rows[0] ?? null;
}

export interface Roles {
  /** Modes the user may use in the PWA, in the order the mode picker shows them. */
  pwaModes: SessionRole[];
  staffRole: 'collector' | 'operator' | null;
  bankSampahId: string | null;
  isAdmin: boolean;
}

export async function rolesOf(db: Db, user: Pick<UserRow, 'id' | 'is_depositor'>): Promise<Roles> {
  const { rows } = await q<{ role: 'collector' | 'operator'; bank_sampah_id: string }>(
    db,
    'SELECT role, bank_sampah_id FROM staff_memberships WHERE user_id = $1 AND active',
    [user.id],
  );
  const admin = await q(db, 'SELECT 1 FROM platform_admins WHERE user_id = $1 AND active', [
    user.id,
  ]);
  const membership = rows[0];
  const pwaModes: SessionRole[] = [];
  if (user.is_depositor) pwaModes.push('depositor');
  if (membership) pwaModes.push(membership.role);
  return {
    pwaModes,
    staffRole: membership?.role ?? null,
    bankSampahId: membership?.bank_sampah_id ?? null,
    isAdmin: admin.rows.length > 0,
  };
}

/** Total money a depositor has with all bank sampah: available plus reserved (AUTH-5). */
export async function totalBalance(db: Db, userId: string): Promise<number> {
  const { rows } = await q<{ total: number }>(
    db,
    'SELECT COALESCE(SUM(available + reserved), 0)::bigint AS total FROM ledger_accounts WHERE depositor_id = $1',
    [userId],
  );
  return rows[0]?.total ?? 0;
}

/** What GET /v1/me and every sign-in step return about the signed-in user. */
export interface Me {
  id: string;
  name: string;
  phoneMasked: string | null;
  status: UserStatus;
  mode: SessionRole;
  modes: SessionRole[];
  bankSampahId: string | null;
  hasPin: boolean;
  isMinor: boolean;
  guardianConsent: 'pending' | 'given' | 'withdrawn' | null;
}

export async function describeMe(db: Db, user: UserRow, mode: SessionRole, now: Date): Promise<Me> {
  const roles = await rolesOf(db, user);
  const guardian = await q<{ consent_status: 'pending' | 'given' | 'withdrawn' }>(
    db,
    'SELECT consent_status FROM guardians WHERE depositor_id = $1',
    [user.id],
  );
  const today = localDate(now, 'Asia/Jakarta');
  return {
    id: user.id,
    name: user.name,
    phoneMasked: user.phone ? maskPhone(user.phone) : null,
    status: user.status,
    mode,
    modes: mode === 'admin' ? ['admin'] : roles.pwaModes,
    bankSampahId: roles.bankSampahId,
    hasPin: user.pin_hash !== null,
    isMinor: user.date_of_birth ? isMinor(user.date_of_birth, today) : false,
    guardianConsent: guardian.rows[0]?.consent_status ?? null,
  };
}

/**
 * Removes a person's details while keeping ledger, pickup and payout records (PRD 6.5,
 * DESIGN 8.3). Used for account deletion and for minors whose guardian never consented.
 */
export async function anonymizeUser(db: Db, userId: string, now: Date): Promise<void> {
  await q(db, 'DELETE FROM addresses WHERE depositor_id = $1', [userId]);
  await q(
    db,
    'DELETE FROM interest_registrations WHERE phone = (SELECT phone FROM users WHERE id = $1)',
    [userId],
  );
  await q(db, 'DELETE FROM guardians WHERE depositor_id = $1', [userId]);
  await q(db, 'DELETE FROM payout_accounts WHERE depositor_id = $1', [userId]);
  await q(db, 'UPDATE staff_memberships SET active = false WHERE user_id = $1', [userId]);
  await q(
    db,
    `UPDATE users SET name = 'Pengguna dihapus', phone = NULL, email = NULL, date_of_birth = NULL,
       pin_hash = NULL, password_hash = NULL, photo_key = NULL, status = 'deleted', updated_at = $2
     WHERE id = $1`,
    [userId, now],
  );
  await q(db, 'UPDATE sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL', [
    userId,
    now,
  ]);
}
