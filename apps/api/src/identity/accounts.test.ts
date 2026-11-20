/**
 * Accounts beyond PRD 8.1: minors and guardians (AUTH-10, D-2), modes (PRD 3.2), staff
 * (AUTH-7, AUTH-9, D-11), phone change (AUTH-6), deletion (AUTH-11, PRD 7.3),
 * suspension (AUTH-12) and the 10-wrong-PINs rule (AUTH-4).
 */
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Client,
  lastCode,
  registerDepositor,
  signInAsNewStaff,
  signInWithOtp,
  startApp,
  type TestApp,
} from '../../test/app';
import { appPool, closePools, resetDatabase } from '../../test/db';
import { createBank } from '../../test/fixtures';
import { ADMIN_LOGIN, createAdmin, createStaff, setPassword } from '../../test/staff';
import { one, q, withTransaction } from '../db/tx';
import { guardianConsentCleanupJob } from '../jobs';
import { runDueJobs } from '../jobs/scheduler';
import { creditPickup } from '../ledger/ledger';
import { totpCode } from './totp';

let t: TestApp;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp();
});
afterEach(() => t.close());
afterAll(closePools);

const DEPOSITOR = '081234567890';
const GUARDIAN = '081377778888';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

async function registerMinor(): Promise<Client> {
  const client = new Client(t.app);
  const verified = await signInWithOtp(t, client, DEPOSITOR);
  const res = await client.post('/v1/auth/register', {
    proof: verified.body.proof,
    name: 'Adik Pelajar',
    dateOfBirth: '2011-03-15',
    acceptTerms: true,
    acceptPrivacy: true,
    pin: '482916',
    guardian: { name: 'Ibu Wali', phone: GUARDIAN },
  });
  expect(res.status).toBe(201);
  expect(res.body.me).toMatchObject({
    status: 'pending_guardian_consent',
    isMinor: true,
    guardianConsent: 'pending',
  });
  return client;
}

function guardianToken(): string {
  const message = t.sender.sent.find((m) => m.template === 'guardian_consent_request');
  const link = message?.params?.link ?? '';
  return link.split('/wali/')[1] ?? '';
}

describe('minors and guardian consent (AUTH-10, D-2)', () => {
  it('activates the account once the guardian verifies their number and consents', async () => {
    const minor = await registerMinor();
    const token = guardianToken();
    expect(token.length).toBeGreaterThan(20);

    const guardian = new Client(t.app);
    const info = await guardian.get(`/v1/guardian/${token}`);
    expect(info.body).toMatchObject({
      depositorFirstName: 'Adik',
      guardianPhoneMasked: '0813••••8888',
      status: 'pending',
    });
    const otp = await guardian.post(`/v1/guardian/${token}/otp`);
    const consent = await guardian.post(`/v1/guardian/${token}/consent`, {
      challengeId: otp.body.challengeId,
      code: lastCode(t.sender, '+6281377778888'),
    });
    expect(consent.body).toEqual({ status: 'given' });

    const me = await minor.get('/v1/me');
    expect(me.body).toMatchObject({ status: 'active', guardianConsent: 'given' });
  });

  it("removes the minor's details when no consent arrives within 7 days", async () => {
    await registerMinor();
    t.advance(8 * DAY);
    const outcomes = await runDueJobs(
      appPool(),
      [guardianConsentCleanupJob],
      pino({ level: 'silent' }),
      t.now(),
    );
    expect(outcomes[0]?.details).toEqual({ removed: 1 });
    const { rows } = await q<{ status: string; phone: string | null }>(
      appPool(),
      `SELECT status, phone FROM users WHERE name = 'Pengguna dihapus'`,
    );
    expect(one(rows)).toEqual({ status: 'deleted', phone: null });
  });

  it('refuses a guardian link once it has expired', async () => {
    await registerMinor();
    const token = guardianToken();
    t.advance(8 * DAY);
    expect((await new Client(t.app).get(`/v1/guardian/${token}`)).status).toBe(404);
  });
});

describe('staff (AUTH-7, AUTH-9, D-11, PRD 3.2)', () => {
  it('lets an operator create a collector, who sets a PIN on first sign-in', async () => {
    const bankSampahId = await createBank(appPool());
    await createStaff(appPool(), { bankSampahId, role: 'operator', phone: '+6281299990001' });
    const operator = await signInAsNewStaff(t, '081299990001');

    const noPhoto = await operator.post('/v1/ops/collectors', {
      name: 'Budi',
      phone: '081255550001',
    });
    expect(noPhoto.status).toBe(400);

    const created = await operator.post('/v1/ops/collectors', {
      name: 'Budi Petugas',
      phone: '081255550001',
      photoKey: 'collectors/budi.jpg',
    });
    expect(created.status).toBe(201);

    const collector = await signInAsNewStaff(t, '081255550001');
    const me = await collector.get('/v1/me');
    expect(me.body).toMatchObject({ mode: 'collector', modes: ['collector'], bankSampahId });

    const list = await operator.get('/v1/ops/collectors');
    expect(list.body.collectors).toEqual([
      expect.objectContaining({ name: 'Budi Petugas', phoneMasked: '0812••••0001' }),
    ]);
  });

  it('offers both modes to a depositor who is also a collector', async () => {
    const bankSampahId = await createBank(appPool());
    await createStaff(appPool(), { bankSampahId, role: 'operator', phone: '+6281299990001' });
    const operator = await signInAsNewStaff(t, '081299990001');
    const depositor = await registerDepositor(t, DEPOSITOR);
    await operator.post('/v1/ops/collectors', {
      name: 'Sari Penyetor',
      phone: DEPOSITOR,
      photoKey: 'collectors/sari.jpg',
    });

    const me = await depositor.get('/v1/me');
    expect(me.body.modes).toEqual(['depositor', 'collector']);
    const switched = await depositor.post('/v1/auth/mode', { mode: 'collector' });
    expect(switched.body).toMatchObject({ mode: 'collector', bankSampahId });
    const notAllowed = await depositor.post('/v1/auth/mode', { mode: 'operator' });
    expect(notAllowed.status).toBe(403);
  });

  it('signs an operator in to the web admin with email and password, for 12 hours', async () => {
    const bankSampahId = await createBank(appPool());
    const operatorId = await createStaff(appPool(), {
      bankSampahId,
      role: 'operator',
      phone: '+6281299990001',
    });
    await setPassword(t.services, operatorId, 'operator@test.example', 'operator-password-1');

    const browser = new Client(t.app);
    const wrong = await browser.post('/v1/auth/staff-login', {
      email: 'operator@test.example',
      password: 'not-the-password',
    });
    expect(wrong.body.error.code).toBe('LOGIN_FAILED');

    const ok = await browser.post('/v1/auth/staff-login', {
      email: 'OPERATOR@test.example',
      password: 'operator-password-1',
    });
    expect(ok.body.me.mode).toBe('operator');
    expect(String(ok.raw.headers['set-cookie'])).toContain('Max-Age=43200');
    t.advance(13 * 60 * MINUTE);
    expect((await browser.get('/v1/me')).status).toBe(401);
  });
});

describe('suspension (AUTH-12)', () => {
  it('signs a suspended user out and refuses sign-in until reinstated', async () => {
    await createAdmin(t.services);
    const admin = new Client(t.app);
    await admin.post('/v1/auth/staff-login', {
      email: ADMIN_LOGIN.email,
      password: ADMIN_LOGIN.password,
      totp: totpCode(ADMIN_LOGIN.totpSecret, t.now()),
    });
    const depositor = await registerDepositor(t, DEPOSITOR);
    const id = (await depositor.get('/v1/me')).body.id;

    const suspended = await admin.post(`/v1/admin/users/${id}/suspend`, {
      reason: 'Laporan penipuan',
    });
    expect(suspended.body.status).toBe('suspended');
    const me = await depositor.get('/v1/me');
    expect(me.status).toBe(401); // the session was revoked

    const again = await signInWithOtp(t, depositor, DEPOSITOR);
    expect(again.status).toBe(403);
    expect(again.body.error.code).toBe('ACCOUNT_SUSPENDED');

    await admin.post(`/v1/admin/users/${id}/reinstate`);
    const back = await signInWithOtp(t, depositor, DEPOSITOR);
    expect(back.body.next).toBe('done');
  });

  it('lets only a platform admin suspend users', async () => {
    const depositor = await registerDepositor(t, DEPOSITOR);
    const id = (await depositor.get('/v1/me')).body.id;
    const res = await depositor.post(`/v1/admin/users/${id}/suspend`, { reason: 'coba-coba' });
    expect(res.status).toBe(403);
  });
});

describe('phone number change (AUTH-6)', () => {
  it('needs the PIN and an OTP to the new number, and tells the old number', async () => {
    const client = await registerDepositor(t, DEPOSITOR, { pin: '482916' });
    const otp = await client.post('/v1/me/phone/otp', { phone: '081311112222' });
    expect(otp.status).toBe(200);
    const code = lastCode(t.sender, '+6281311112222');

    const wrongPin = await client.post('/v1/me/phone', {
      challengeId: otp.body.challengeId,
      code,
      pin: '000001',
    });
    expect(wrongPin.body.error.code).toBe('PIN_WRONG');

    const changed = await client.post('/v1/me/phone', {
      challengeId: otp.body.challengeId,
      code,
      pin: '482916',
    });
    expect(changed.body.phoneMasked).toBe('0813••••2222');
    expect(
      t.sender.sent.some((m) => m.to === '+6281234567890' && m.template === 'phone_changed'),
    ).toBe(true);
  });

  it('refuses a number that already has an account', async () => {
    const client = await registerDepositor(t, DEPOSITOR);
    await registerDepositor(t, '081311112222');
    const res = await client.post('/v1/me/phone/otp', { phone: '081311112222' });
    expect(res.body.error.code).toBe('PHONE_TAKEN');
  });
});

describe('account deletion (AUTH-11, PRD 7.3)', () => {
  it('asks a depositor with a balance to request payouts first, unless they forfeit it', async () => {
    const bankSampahId = await createBank(appPool());
    const client = await registerDepositor(t, DEPOSITOR, { pin: '482916' });
    const id = (await client.get('/v1/me')).body.id;
    await withTransaction(appPool(), (tx) =>
      creditPickup(tx, {
        depositorId: id,
        bankSampahId,
        pickupId: randomUUID(),
        gross: 12000,
        fee: 0,
      }),
    );

    const refused = await client.post('/v1/me/delete', { pin: '482916' });
    expect(refused.body.error).toMatchObject({
      code: 'BALANCE_REMAINING',
      details: { balance: 12000 },
    });

    const deleted = await client.post('/v1/me/delete', { pin: '482916', forfeitBalance: true });
    expect(deleted.status).toBe(204);
    expect((await client.get('/v1/me')).status).toBe(401);

    const { rows } = await q<{ name: string; phone: string | null; status: string }>(
      appPool(),
      'SELECT name, phone, status FROM users WHERE id = $1',
      [id],
    );
    expect(one(rows)).toEqual({ name: 'Pengguna dihapus', phone: null, status: 'deleted' });
    // The ledger is kept (PRD 6.5).
    const ledger = await q(appPool(), 'SELECT 1 FROM ledger_entries');
    expect(ledger.rows.length).toBeGreaterThan(0);
  });
});

describe('10 wrong PINs within 24 hours (AUTH-4)', () => {
  it('locks PIN use until the PIN is reset', async () => {
    await registerDepositor(t, DEPOSITOR, { pin: '482916' });
    const device = new Client(t.app);
    let proof = (await signInWithOtp(t, device, DEPOSITOR)).body.proof;
    for (let i = 0; i < 5; i += 1)
      await device.post('/v1/auth/pin/login', { proof, pin: '000001' });
    t.advance(31 * MINUTE);
    proof = (await signInWithOtp(t, device, DEPOSITOR)).body.proof;
    for (let i = 0; i < 4; i += 1)
      await device.post('/v1/auth/pin/login', { proof, pin: '000001' });
    const tenth = await device.post('/v1/auth/pin/login', { proof, pin: '000001' });
    expect(tenth.body.error.code).toBe('PIN_RESET_REQUIRED');

    t.advance(2 * DAY);
    proof = (await signInWithOtp(t, device, DEPOSITOR)).body.proof;
    const stillLocked = await device.post('/v1/auth/pin/login', { proof, pin: '482916' });
    expect(stillLocked.body.error.code).toBe('PIN_RESET_REQUIRED');

    // With no balance, a reset needs only the OTP (AUTH-5).
    const route = await device.post('/v1/auth/pin-reset', { proof });
    expect(route.body).toEqual({ route: 'direct' });
    const reset = await device.post('/v1/auth/pin-reset/complete', { proof, pin: '739104' });
    expect(reset.status).toBe(200);
  });
});
