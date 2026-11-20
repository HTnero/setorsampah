/** Staff accounts for tests: collectors, operators and platform admins. */
import { randomUUID } from 'node:crypto';
import { q, type Db } from '../src/db/tx';
import type { Services } from '../src/http/services';
import { hashSecret } from '../src/identity/secrets';

export async function createStaff(
  db: Db,
  input: { bankSampahId: string; role: 'collector' | 'operator'; phone: string; name?: string },
): Promise<string> {
  const id = randomUUID();
  await q(db, 'INSERT INTO users (id, name, phone, photo_key) VALUES ($1, $2, $3, $4)', [
    id,
    input.name ?? (input.role === 'operator' ? 'Operator Uji' : 'Petugas Uji'),
    input.phone,
    'test/photo.jpg',
  ]);
  await q(db, 'INSERT INTO staff_memberships (user_id, bank_sampah_id, role) VALUES ($1, $2, $3)', [
    id,
    input.bankSampahId,
    input.role,
  ]);
  return id;
}

export const ADMIN_LOGIN = {
  email: 'admin@test.example',
  password: 'admin-password-123',
  totpSecret: 'JBSWY3DPEHPK3PXP',
};

export async function createAdmin(s: Services): Promise<string> {
  const id = randomUUID();
  await q(s.pool, 'INSERT INTO users (id, name, email, password_hash) VALUES ($1, $2, $3, $4)', [
    id,
    'Admin Uji',
    ADMIN_LOGIN.email,
    await hashSecret(ADMIN_LOGIN.password, s.settings.pinPepper),
  ]);
  await q(s.pool, 'INSERT INTO platform_admins (user_id, totp_secret_ciphertext) VALUES ($1, $2)', [
    id,
    s.encryptor.encrypt(ADMIN_LOGIN.totpSecret),
  ]);
  return id;
}

/** Gives an existing user a web password (operators sign in to the web admin by email). */
export async function setPassword(
  s: Services,
  userId: string,
  email: string,
  password: string,
): Promise<void> {
  await q(s.pool, 'UPDATE users SET email = $2, password_hash = $3 WHERE id = $1', [
    userId,
    email,
    await hashSecret(password, s.settings.pinPepper),
  ]);
}
