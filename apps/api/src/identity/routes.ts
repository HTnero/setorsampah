/**
 * Sign-in and account endpoints (PRD 4.1, 5.1, 7.3, 8.1; DESIGN 7.2, 8.1, 8.2).
 *
 * Depositors and collectors sign in with their phone: an OTP, then the PIN on a new
 * device. Staff also sign in to the web admin with email and password, and platform
 * admins with an authenticator code too.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { ageOn, isMinor, localDate, maskPhone, normalizePhone } from '@setorsampah/shared';
import { one, q, withTransaction, type Db } from '../db/tx';
import {
  actorOf,
  clearSessionCookie,
  parse,
  requireAuth,
  requireDevice,
  setSessionCookie,
} from '../http/auth';
import type { Services } from '../http/services';
import { writeAudit } from '../lib/audit';
import { AppError } from '../lib/errors';
import { authorize, type SessionRole } from '../lib/policy';
import { uuidv7 } from '../lib/uuid';
import { guardianConsentMessage, phoneChangedMessage, sendWithFallback } from '../notify/messages';
import { notifyOperators } from '../notify/outbox';
import { consumeProof, readProof, requestOtp, verifyOtp } from './otp';
import { newPinHash, verifyUserPin } from './pin';
import { hmac, randomToken, verifySecret } from './secrets';
import {
  createSession,
  isDeviceTrusted,
  revokeSession,
  revokeUserSessions,
  setSessionMode,
  trustDevice,
  type SessionKind,
} from './sessions';
import { verifyTotp } from './totp';
import {
  anonymizeUser,
  describeMe,
  findUserByEmail,
  findUserById,
  findUserByPhone,
  rolesOf,
  totalBalance,
  type Me,
  type UserRow,
} from './users';

/** Version of the terms of use and privacy notice accepted at registration. */
export const TERMS_VERSION = '2026-11';
const GUARDIAN_LINK_DAYS = 7;
const PIN_RESET_APPROVAL_DAYS = 7;
const DAY_MS = 24 * 60 * 60_000;

// --- Request shapes --------------------------------------------------------------

const phoneField = z.string().transform((value, ctx) => {
  const phone = normalizePhone(value);
  if (!phone) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'not an Indonesian mobile number' });
    return z.NEVER;
  }
  return phone;
});
const codeField = z.string().regex(/^\d{6}$/);
const proofField = z.string().min(20).max(100);
const nameField = z.string().trim().min(1).max(120);
const dateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, 'not a real date');
const idParams = z.object({ id: z.string().uuid() });
const tokenParams = z.object({ token: z.string().min(20).max(100) });

const otpRequestBody = z.object({
  phone: phoneField,
  channel: z.enum(['whatsapp', 'sms']).optional(),
});
const otpVerifyBody = z.object({ challengeId: z.string().uuid(), code: codeField });
const registerBody = z.object({
  proof: proofField,
  name: nameField,
  dateOfBirth: dateField,
  acceptTerms: z.literal(true),
  acceptPrivacy: z.literal(true),
  pin: z.string(),
  guardian: z.object({ name: nameField, phone: phoneField }).optional(),
});
const proofAndPinBody = z.object({ proof: proofField, pin: z.string() });

// --- Helpers ---------------------------------------------------------------------

const suspended = () => new AppError(403, 'ACCOUNT_SUSPENDED', 'auth.account_suspended');
const notFound = () => new AppError(404, 'ACCOUNT_NOT_FOUND', 'auth.account_not_found');

function usable(user: UserRow | null): UserRow {
  if (!user || user.status === 'deleted') throw notFound();
  if (user.status === 'suspended') throw suspended();
  return user;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

async function signIn(
  reply: FastifyReply,
  s: Services,
  db: Db,
  user: UserRow,
  deviceId: string,
  kind: SessionKind,
  mode?: SessionRole,
): Promise<Me> {
  const roles = await rolesOf(db, user);
  const chosen = mode ?? roles.pwaModes[0];
  if (!chosen) throw new AppError(403, 'NO_ACCESS', 'auth.no_access');
  const now = s.clock();
  const session = await createSession(db, { userId: user.id, deviceId, mode: chosen, kind, now });
  setSessionCookie(reply, s, session);
  return describeMe(db, user, chosen, now);
}

async function banksHoldingBalance(
  db: Db,
  userId: string,
): Promise<Array<{ id: string; name: string }>> {
  const { rows } = await q<{ id: string; name: string }>(
    db,
    `SELECT b.id, b.name FROM ledger_accounts a JOIN bank_sampah b ON b.id = a.bank_sampah_id
     WHERE a.depositor_id = $1 AND a.available + a.reserved > 0
     ORDER BY b.name`,
    [userId],
  );
  return rows;
}

interface GuardianRow {
  depositor_id: string;
  phone: string;
  consent_status: 'pending' | 'given' | 'withdrawn';
  consent_token_expires_at: Date | null;
  depositor_name: string;
}

async function guardianByToken(s: Services, db: Db, token: string): Promise<GuardianRow> {
  const { rows } = await q<GuardianRow>(
    db,
    `SELECT g.depositor_id, g.phone, g.consent_status, g.consent_token_expires_at,
            u.name AS depositor_name
     FROM guardians g JOIN users u ON u.id = g.depositor_id
     WHERE g.consent_token_hash = $1`,
    [hmac(s.settings.authSecret, token)],
  );
  const row = rows[0];
  const expired =
    row?.consent_status === 'pending' &&
    (!row.consent_token_expires_at ||
      row.consent_token_expires_at.getTime() <= s.clock().getTime());
  if (!row || expired)
    throw new AppError(404, 'GUARDIAN_LINK_INVALID', 'auth.guardian_link_invalid');
  return row;
}

// --- Routes ----------------------------------------------------------------------

export function identityRoutes(app: FastifyInstance, s: Services): void {
  // 1. Ask for a code (AUTH-1, AUTH-2).
  app.post('/v1/auth/otp', async (request) => {
    const body = parse(otpRequestBody, request.body);
    const challenge = await requestOtp(s, {
      phone: body.phone,
      purpose: 'login',
      channel: body.channel,
    });
    return { ...challenge, phoneMasked: maskPhone(body.phone) };
  });

  // 2. Enter the code. A trusted device is signed in straight away; otherwise the
  //    answer says what comes next: register, enter the PIN, or set a first PIN.
  app.post('/v1/auth/otp/verify', async (request, reply) => {
    const deviceId = requireDevice(request);
    const body = parse(otpVerifyBody, request.body);
    const verified = await verifyOtp(s, body);
    if (verified.purpose !== 'login')
      throw new AppError(400, 'OTP_WRONG_PURPOSE', 'auth.otp_invalid');

    const user = await findUserByPhone(s.pool, verified.phone);
    if (!user) return { next: 'register', proof: verified.proof };
    if (user.status === 'suspended') throw suspended();
    if (!user.pin_hash) return { next: 'set_pin', proof: verified.proof };
    if (await isDeviceTrusted(s.pool, user.id, deviceId)) {
      const me = await withTransaction(s.pool, async (tx) => {
        await consumeProof(s, tx, verified.proof, 'login');
        return signIn(reply, s, tx, user, deviceId, 'pwa');
      });
      return { next: 'done', me };
    }
    return { next: 'pin', proof: verified.proof };
  });

  // 3a. Register (PRD 4.1, AUTH-3, AUTH-10, D-2).
  app.post('/v1/auth/register', async (request, reply) => {
    const deviceId = requireDevice(request);
    const body = parse(registerBody, request.body);
    const now = s.clock();
    const today = localDate(now, 'Asia/Jakarta');
    if (body.dateOfBirth > today || ageOn(body.dateOfBirth, today) > 120) {
      throw new AppError(400, 'DATE_OF_BIRTH_INVALID', 'auth.date_of_birth_invalid');
    }
    const minor = isMinor(body.dateOfBirth, today);
    if (minor && !body.guardian)
      throw new AppError(400, 'GUARDIAN_REQUIRED', 'auth.guardian_required');
    const pinHash = await newPinHash(s, body.pin);
    const guardianToken = minor ? randomToken() : null;

    const me = await withTransaction(s.pool, async (tx) => {
      const proof = await consumeProof(s, tx, body.proof, 'login');
      if (await findUserByPhone(tx, proof.phone)) {
        throw new AppError(409, 'ACCOUNT_EXISTS', 'auth.account_exists');
      }
      if (body.guardian && body.guardian.phone === proof.phone) {
        throw new AppError(400, 'GUARDIAN_PHONE_SAME', 'auth.guardian_phone_same');
      }
      const userId = uuidv7(now.getTime());
      await q(
        tx,
        `INSERT INTO users (id, phone, name, date_of_birth, status, is_depositor, pin_hash, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, true, $6, $7, $7)`,
        [
          userId,
          proof.phone,
          body.name,
          body.dateOfBirth,
          minor ? 'pending_guardian_consent' : 'active',
          pinHash,
          now,
        ],
      );
      // Separate consents for the terms and for data processing (D-2).
      await q(
        tx,
        `INSERT INTO consents (user_id, kind, version, given_at)
         VALUES ($1, 'terms', $2, $3), ($1, 'privacy_processing', $2, $3)`,
        [userId, TERMS_VERSION, now],
      );
      if (body.guardian && guardianToken) {
        await q(
          tx,
          `INSERT INTO guardians (depositor_id, name, phone, consent_status, consent_token_hash,
                                  consent_token_expires_at, created_at)
           VALUES ($1, $2, $3, 'pending', $4, $5, $6)`,
          [
            userId,
            body.guardian.name,
            body.guardian.phone,
            hmac(s.settings.authSecret, guardianToken),
            new Date(now.getTime() + GUARDIAN_LINK_DAYS * DAY_MS),
            now,
          ],
        );
      }
      await trustDevice(tx, userId, deviceId, now);
      const user = usable(await findUserById(tx, userId));
      return signIn(reply, s, tx, user, deviceId, 'pwa');
    });

    if (body.guardian && guardianToken) {
      const link = `${s.settings.publicBaseUrl}/wali/${guardianToken}`;
      try {
        await sendWithFallback(
          s.sender,
          guardianConsentMessage(body.guardian.phone, firstName(body.name), link),
        );
      } catch (err) {
        request.log.warn({ err }, 'guardian consent message not sent');
      }
    }
    reply.code(201);
    return { next: 'address', me };
  });

  // 3b. Enter the PIN on a new device (AUTH-1, AUTH-4).
  app.post('/v1/auth/pin/login', async (request, reply) => {
    const deviceId = requireDevice(request);
    const body = parse(proofAndPinBody, request.body);
    const proof = await readProof(s, body.proof, 'login');
    const user = usable(await findUserByPhone(s.pool, proof.phone));
    await verifyUserPin(s, user.id, body.pin);
    const me = await withTransaction(s.pool, async (tx) => {
      await consumeProof(s, tx, body.proof, 'login');
      await trustDevice(tx, user.id, deviceId, s.clock());
      return signIn(reply, s, tx, user, deviceId, 'pwa');
    });
    return { next: 'done', me };
  });

  // 3c. Set a first PIN: staff created by an operator, or demo accounts (D-11).
  app.post('/v1/auth/pin/setup', async (request, reply) => {
    const deviceId = requireDevice(request);
    const body = parse(proofAndPinBody, request.body);
    const pinHash = await newPinHash(s, body.pin);
    const me = await withTransaction(s.pool, async (tx) => {
      const proof = await consumeProof(s, tx, body.proof, 'login');
      const user = usable(await findUserByPhone(tx, proof.phone));
      if (user.pin_hash) throw new AppError(409, 'PIN_ALREADY_SET', 'auth.pin_already_set');
      const now = s.clock();
      await q(tx, 'UPDATE users SET pin_hash = $2, updated_at = $3 WHERE id = $1', [
        user.id,
        pinHash,
        now,
      ]);
      await trustDevice(tx, user.id, deviceId, now);
      return signIn(reply, s, tx, { ...user, pin_hash: pinHash }, deviceId, 'pwa');
    });
    return { next: 'done', me };
  });

  // 4. Forgotten PIN (AUTH-5). With no money on the account an OTP is enough; with a
  //    balance, an operator of a bank sampah holding it must check the person first.
  app.post('/v1/auth/pin-reset', async (request) => {
    const body = parse(z.object({ proof: proofField }), request.body);
    const proof = await readProof(s, body.proof, 'login');
    const user = usable(await findUserByPhone(s.pool, proof.phone));
    const banks = await banksHoldingBalance(s.pool, user.id);
    if (banks.length === 0) return { route: 'direct' };

    const created = await q(
      s.pool,
      `INSERT INTO pin_reset_requests (user_id, bank_sampah_ids, created_at) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) WHERE status IN ('pending', 'approved') DO NOTHING`,
      [user.id, banks.map((bank) => bank.id), s.clock()],
    );
    if ((created.rowCount ?? 0) > 0) {
      // NOTIF-4: the operators who can check this person in person.
      for (const bank of banks) {
        await notifyOperators(s.pool, bank.id, 'pin_reset_requested', {}, s.clock());
      }
    }
    const { rows } = await q<{ status: string }>(
      s.pool,
      `SELECT status FROM pin_reset_requests WHERE user_id = $1 AND status IN ('pending', 'approved')`,
      [user.id],
    );
    return { route: 'operator_approval', status: one(rows).status, bankSampah: banks };
  });

  app.post('/v1/auth/pin-reset/complete', async (request, reply) => {
    const deviceId = requireDevice(request);
    const body = parse(proofAndPinBody, request.body);
    const pinHash = await newPinHash(s, body.pin);
    const me = await withTransaction(s.pool, async (tx) => {
      const proof = await consumeProof(s, tx, body.proof, 'login');
      const user = usable(await findUserByPhone(tx, proof.phone));
      const now = s.clock();
      if ((await totalBalance(tx, user.id)) > 0) {
        const { rows } = await q<{ id: string }>(
          tx,
          `SELECT id FROM pin_reset_requests
           WHERE user_id = $1 AND status = 'approved' AND approved_at > $2 FOR UPDATE`,
          [user.id, new Date(now.getTime() - PIN_RESET_APPROVAL_DAYS * DAY_MS)],
        );
        if (!rows[0]) {
          throw new AppError(403, 'PIN_RESET_NEEDS_APPROVAL', 'auth.pin_reset_needs_approval');
        }
      }
      await q(
        tx,
        `UPDATE pin_reset_requests SET status = 'completed', completed_at = $2
         WHERE user_id = $1 AND status IN ('pending', 'approved')`,
        [user.id, now],
      );
      await q(
        tx,
        `UPDATE users SET pin_hash = $2, pin_failed_count = 0, pin_failed_since = NULL,
           pin_locked_until = NULL, pin_reset_required = false, updated_at = $3
         WHERE id = $1`,
        [user.id, pinHash, now],
      );
      await trustDevice(tx, user.id, deviceId, now);
      return signIn(reply, s, tx, { ...user, pin_hash: pinHash }, deviceId, 'pwa');
    });
    return { next: 'done', me };
  });

  app.get('/v1/ops/pin-resets', async (request) => {
    const auth = requireAuth(request, 'operator');
    const { rows } = await q<{ id: string; name: string; phone: string | null; created_at: Date }>(
      s.pool,
      `SELECT r.id, u.name, u.phone, r.created_at
       FROM pin_reset_requests r JOIN users u ON u.id = r.user_id
       WHERE r.status = 'pending' AND $1::uuid = ANY (r.bank_sampah_ids)
       ORDER BY r.created_at`,
      [auth.bankSampahId],
    );
    return {
      requests: rows.map((row) => ({
        id: row.id,
        name: row.name,
        phoneMasked: row.phone ? maskPhone(row.phone) : null,
        createdAt: row.created_at,
      })),
    };
  });

  app.post('/v1/ops/pin-resets/:id/approve', async (request) => {
    const auth = requireAuth(request, 'operator');
    const { id } = parse(idParams, request.params);
    parse(z.object({ nameChecked: z.literal(true) }), request.body);
    return withTransaction(s.pool, async (tx) => {
      const { rows } = await q<{ user_id: string; status: string; bank_sampah_ids: string[] }>(
        tx,
        'SELECT user_id, status, bank_sampah_ids FROM pin_reset_requests WHERE id = $1 FOR UPDATE',
        [id],
      );
      const reset = rows[0];
      if (!reset) throw new AppError(404, 'PIN_RESET_NOT_FOUND', 'error.not_found');
      const holdsBalance =
        auth.bankSampahId !== null && reset.bank_sampah_ids.includes(auth.bankSampahId);
      authorize(actorOf(auth), 'pin_reset.approve', {
        bankSampahId: holdsBalance ? auth.bankSampahId : null,
      });
      if (reset.status !== 'pending') {
        throw new AppError(409, 'PIN_RESET_NOT_PENDING', 'error.request_failed', {
          status: reset.status,
        });
      }
      await q(
        tx,
        `UPDATE pin_reset_requests SET status = 'approved', approved_by = $2, approved_at = $3 WHERE id = $1`,
        [id, auth.userId, s.clock()],
      );
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'operator',
        action: 'pin_reset.approve',
        targetType: 'user',
        targetId: reset.user_id,
        before: { status: 'pending' },
        after: { status: 'approved', inPersonCheck: true },
      });
      return { id, status: 'approved' };
    });
  });

  // 5. Session: who am I, switch mode, sign out (AUTH-8, PRD 3.2).
  app.get('/v1/me', async (request) => {
    const auth = requireAuth(request);
    const user = usable(await findUserById(s.pool, auth.userId));
    return describeMe(s.pool, user, auth.mode, s.clock());
  });

  app.post('/v1/auth/mode', async (request) => {
    const auth = requireAuth(request);
    const { mode } = parse(
      z.object({ mode: z.enum(['depositor', 'collector', 'operator']) }),
      request.body,
    );
    const user = usable(await findUserById(s.pool, auth.userId));
    const roles = await rolesOf(s.pool, user);
    if (auth.kind !== 'pwa' || !roles.pwaModes.includes(mode)) {
      throw new AppError(403, 'MODE_NOT_AVAILABLE', 'auth.mode_not_available');
    }
    await setSessionMode(s.pool, auth.tokenHash, mode);
    return describeMe(s.pool, user, mode, s.clock());
  });

  app.post('/v1/auth/logout', async (request, reply) => {
    if (request.auth) await revokeSession(s.pool, request.auth.tokenHash, s.clock());
    clearSessionCookie(reply, s);
    return reply.code(204).send();
  });

  // 6. Web admin sign-in (AUTH-7): email and password; platform admins also need a TOTP.
  app.post('/v1/auth/staff-login', async (request, reply) => {
    const deviceId = requireDevice(request);
    const body = parse(
      z.object({
        email: z.string().trim().toLowerCase().email().max(200),
        password: z.string().min(1).max(200),
        totp: z.string().optional(),
      }),
      request.body,
    );
    const user = await findUserByEmail(s.pool, body.email);
    const passwordOk =
      user && user.password_hash
        ? await verifySecret(user.password_hash, body.password, s.settings.pinPepper)
        : false;
    if (!user || !passwordOk || user.status === 'deleted') {
      throw new AppError(401, 'LOGIN_FAILED', 'auth.login_failed');
    }
    if (user.status === 'suspended') throw suspended();

    const roles = await rolesOf(s.pool, user);
    let mode: SessionRole;
    if (roles.isAdmin) {
      if (!body.totp) throw new AppError(401, 'TOTP_REQUIRED', 'auth.totp_required');
      const { rows } = await q<{ totp_secret_ciphertext: string | null }>(
        s.pool,
        'SELECT totp_secret_ciphertext FROM platform_admins WHERE user_id = $1 AND active',
        [user.id],
      );
      const ciphertext = rows[0]?.totp_secret_ciphertext;
      const secret = ciphertext ? s.encryptor.decrypt(ciphertext) : null;
      if (!secret || !verifyTotp(secret, body.totp, s.clock())) {
        throw new AppError(401, 'TOTP_WRONG', 'auth.totp_wrong');
      }
      mode = 'admin';
    } else if (roles.staffRole === 'operator') {
      mode = 'operator';
    } else {
      throw new AppError(403, 'NO_ACCESS', 'auth.no_access');
    }
    const me = await signIn(reply, s, s.pool, user, deviceId, 'web', mode);
    return { next: 'done', me };
  });

  // 7. Profile, phone number and deletion (AUTH-6, AUTH-11, PRD 7.3).
  app.put('/v1/me', async (request) => {
    const auth = requireAuth(request);
    const body = parse(z.object({ name: nameField }), request.body);
    await q(s.pool, 'UPDATE users SET name = $2, updated_at = $3 WHERE id = $1', [
      auth.userId,
      body.name,
      s.clock(),
    ]);
    const user = usable(await findUserById(s.pool, auth.userId));
    return describeMe(s.pool, user, auth.mode, s.clock());
  });

  app.post('/v1/me/phone/otp', async (request) => {
    const auth = requireAuth(request);
    const { phone } = parse(z.object({ phone: phoneField }), request.body);
    if (await findUserByPhone(s.pool, phone))
      throw new AppError(409, 'PHONE_TAKEN', 'auth.phone_taken');
    const challenge = await requestOtp(s, { phone, purpose: 'phone_change', userId: auth.userId });
    return { ...challenge, phoneMasked: maskPhone(phone) };
  });

  app.post('/v1/me/phone', async (request) => {
    const auth = requireAuth(request);
    const body = parse(
      z.object({ challengeId: z.string().uuid(), code: codeField, pin: z.string() }),
      request.body,
    );
    await verifyUserPin(s, auth.userId, body.pin);
    const verified = await verifyOtp(s, { challengeId: body.challengeId, code: body.code });
    if (verified.purpose !== 'phone_change' || verified.userId !== auth.userId) {
      throw new AppError(400, 'OTP_WRONG_PURPOSE', 'auth.otp_invalid');
    }
    const oldPhone = await withTransaction(s.pool, async (tx) => {
      await consumeProof(s, tx, verified.proof, 'phone_change');
      const user = usable(await findUserById(tx, auth.userId));
      if (await findUserByPhone(tx, verified.phone)) {
        throw new AppError(409, 'PHONE_TAKEN', 'auth.phone_taken');
      }
      await q(tx, 'UPDATE users SET phone = $2, updated_at = $3 WHERE id = $1', [
        auth.userId,
        verified.phone,
        s.clock(),
      ]);
      return user.phone;
    });
    if (oldPhone) {
      try {
        await sendWithFallback(s.sender, phoneChangedMessage(oldPhone));
      } catch (err) {
        request.log.warn({ err }, 'phone change notice not sent');
      }
    }
    const user = usable(await findUserById(s.pool, auth.userId));
    return describeMe(s.pool, user, auth.mode, s.clock());
  });

  app.post('/v1/me/delete', async (request, reply) => {
    const auth = requireAuth(request);
    const body = parse(
      z.object({ pin: z.string(), forfeitBalance: z.boolean().default(false) }),
      request.body,
    );
    await verifyUserPin(s, auth.userId, body.pin);
    await withTransaction(s.pool, async (tx) => {
      const balance = await totalBalance(tx, auth.userId);
      if (balance > 0 && !body.forfeitBalance) {
        throw new AppError(409, 'BALANCE_REMAINING', 'auth.balance_remaining', { balance });
      }
      await anonymizeUser(tx, auth.userId, s.clock());
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: auth.mode,
        action: 'account.delete',
        targetType: 'user',
        targetId: auth.userId,
        after: { forfeitedBalance: balance },
      });
    });
    clearSessionCookie(reply, s);
    return reply.code(204).send();
  });

  // 8. Guardian consent for a minor (AUTH-10, D-2), through the link sent by WhatsApp.
  app.get('/v1/guardian/:token', async (request) => {
    const { token } = parse(tokenParams, request.params);
    const guardian = await guardianByToken(s, s.pool, token);
    return {
      depositorFirstName: firstName(guardian.depositor_name),
      guardianPhoneMasked: maskPhone(guardian.phone),
      status: guardian.consent_status,
      expiresAt: guardian.consent_token_expires_at,
    };
  });

  app.post('/v1/guardian/:token/otp', async (request) => {
    const { token } = parse(tokenParams, request.params);
    const guardian = await guardianByToken(s, s.pool, token);
    if (guardian.consent_status !== 'pending') {
      throw new AppError(409, 'GUARDIAN_ALREADY_ANSWERED', 'auth.guardian_already_answered');
    }
    return requestOtp(s, {
      phone: guardian.phone,
      purpose: 'guardian_consent',
      userId: guardian.depositor_id,
    });
  });

  app.post('/v1/guardian/:token/consent', async (request) => {
    const { token } = parse(tokenParams, request.params);
    const body = parse(otpVerifyBody, request.body);
    const guardian = await guardianByToken(s, s.pool, token);
    if (guardian.consent_status !== 'pending') {
      throw new AppError(409, 'GUARDIAN_ALREADY_ANSWERED', 'auth.guardian_already_answered');
    }
    const verified = await verifyOtp(s, body);
    if (
      verified.purpose !== 'guardian_consent' ||
      verified.phone !== guardian.phone ||
      verified.userId !== guardian.depositor_id
    ) {
      throw new AppError(400, 'OTP_WRONG_PURPOSE', 'auth.otp_invalid');
    }
    const now = s.clock();
    await withTransaction(s.pool, async (tx) => {
      await consumeProof(s, tx, verified.proof, 'guardian_consent');
      await q(
        tx,
        `UPDATE guardians SET consent_status = 'given', consent_at = $2, consent_evidence = $3
         WHERE depositor_id = $1`,
        [
          guardian.depositor_id,
          now,
          JSON.stringify({ challengeId: verified.challengeId, verifiedPhone: true, at: now }),
        ],
      );
      await q(
        tx,
        `UPDATE users SET status = 'active', updated_at = $2
         WHERE id = $1 AND status = 'pending_guardian_consent'`,
        [guardian.depositor_id, now],
      );
      await q(
        tx,
        `INSERT INTO consents (user_id, kind, version, given_at) VALUES ($1, 'guardian', $2, $3)`,
        [guardian.depositor_id, TERMS_VERSION, now],
      );
    });
    return { status: 'given' };
  });

  // 9. Collectors are created by an operator, with a photo (AUTH-9).
  app.post('/v1/ops/collectors', async (request, reply) => {
    const auth = requireAuth(request, 'operator');
    const body = parse(
      z.object({ name: nameField, phone: phoneField, photoKey: z.string().min(1).max(300) }),
      request.body,
    );
    authorize(actorOf(auth), 'collectors.manage', { bankSampahId: auth.bankSampahId });
    const bankSampahId = auth.bankSampahId as string;
    const result = await withTransaction(s.pool, async (tx) => {
      const now = s.clock();
      let user = await findUserByPhone(tx, body.phone);
      if (user && user.status !== 'active') {
        throw new AppError(409, 'ACCOUNT_NOT_ACTIVE', 'auth.account_not_active');
      }
      if (!user) {
        const id = uuidv7(now.getTime());
        await q(
          tx,
          `INSERT INTO users (id, phone, name, photo_key, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $5)`,
          [id, body.phone, body.name, body.photoKey, now],
        );
        user = usable(await findUserById(tx, id));
      } else {
        await q(tx, 'UPDATE users SET photo_key = $2, updated_at = $3 WHERE id = $1', [
          user.id,
          body.photoKey,
          now,
        ]);
      }
      const existing = await q(
        tx,
        'SELECT 1 FROM staff_memberships WHERE user_id = $1 AND active',
        [user.id],
      );
      if (existing.rows.length > 0) throw new AppError(409, 'ALREADY_STAFF', 'auth.already_staff');
      await q(
        tx,
        `INSERT INTO staff_memberships (user_id, bank_sampah_id, role, created_at)
         VALUES ($1, $2, 'collector', $3)`,
        [user.id, bankSampahId, now],
      );
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'operator',
        action: 'collector.create',
        targetType: 'user',
        targetId: user.id,
        after: { bankSampahId, role: 'collector' },
      });
      return { id: user.id, name: user.name, phoneMasked: maskPhone(body.phone) };
    });
    reply.code(201);
    return result;
  });

  app.get('/v1/ops/collectors', async (request) => {
    const auth = requireAuth(request, 'operator');
    authorize(actorOf(auth), 'collectors.manage', { bankSampahId: auth.bankSampahId });
    const { rows } = await q<{
      id: string;
      name: string;
      phone: string | null;
      shift_days: number[];
    }>(
      s.pool,
      `SELECT u.id, u.name, u.phone, m.shift_days
       FROM staff_memberships m JOIN users u ON u.id = m.user_id
       WHERE m.bank_sampah_id = $1 AND m.role = 'collector' AND m.active
       ORDER BY u.name`,
      [auth.bankSampahId],
    );
    return {
      collectors: rows.map((row) => ({
        id: row.id,
        name: row.name,
        phoneMasked: row.phone ? maskPhone(row.phone) : null,
        shiftDays: row.shift_days,
      })),
    };
  });

  // 10. Suspension by a platform admin (AUTH-12, ADM-2).
  app.post('/v1/admin/users/:id/suspend', async (request) => {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), 'user.suspend');
    const { id } = parse(idParams, request.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), request.body);
    return withTransaction(s.pool, async (tx) => {
      const user = await findUserById(tx, id);
      if (!user || user.status === 'deleted') throw notFound();
      const now = s.clock();
      await q(tx, `UPDATE users SET status = 'suspended', updated_at = $2 WHERE id = $1`, [
        id,
        now,
      ]);
      await revokeUserSessions(tx, id, now);
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'admin',
        action: 'user.suspend',
        targetType: 'user',
        targetId: id,
        before: { status: user.status },
        after: { status: 'suspended', reason },
      });
      return { id, status: 'suspended' };
    });
  });

  app.post('/v1/admin/users/:id/reinstate', async (request) => {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), 'user.suspend');
    const { id } = parse(idParams, request.params);
    return withTransaction(s.pool, async (tx) => {
      const user = await findUserById(tx, id);
      if (!user || user.status !== 'suspended') throw notFound();
      const guardian = await q<{ consent_status: string }>(
        tx,
        'SELECT consent_status FROM guardians WHERE depositor_id = $1',
        [id],
      );
      const status =
        guardian.rows[0]?.consent_status === 'pending' ? 'pending_guardian_consent' : 'active';
      await q(tx, 'UPDATE users SET status = $2, updated_at = $3 WHERE id = $1', [
        id,
        status,
        s.clock(),
      ]);
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'admin',
        action: 'user.reinstate',
        targetType: 'user',
        targetId: id,
        before: { status: 'suspended' },
        after: { status },
      });
      return { id, status };
    });
  });
}
