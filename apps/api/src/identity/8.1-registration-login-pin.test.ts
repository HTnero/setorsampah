/** PRD 8.1: registration, login and PIN — every acceptance criterion, in order. */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Client,
  registerDepositor,
  signInAsNewStaff,
  signInWithOtp,
  startApp,
  type TestApp,
} from '../../test/app';
import { appPool, closePools, resetDatabase } from '../../test/db';
import { createBank } from '../../test/fixtures';
import { ADMIN_LOGIN, createAdmin, createStaff } from '../../test/staff';
import { q, withTransaction } from '../db/tx';
import { creditPickup } from '../ledger/ledger';
import { totpCode } from './totp';

let t: TestApp;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp();
});
afterEach(() => t.close());
afterAll(closePools);

const PHONE = '081234567890';
const PHONE_E164 = '+6281234567890';

describe('PRD 8.1', () => {
  it('creates an account from a new number with a correct OTP, a valid PIN and the terms', async () => {
    const client = new Client(t.app);
    const verified = await signInWithOtp(t, client, PHONE);
    expect(verified.status).toBe(200);
    expect(verified.body.next).toBe('register');

    const registered = await client.post('/v1/auth/register', {
      proof: verified.body.proof,
      name: 'Sari Penyetor',
      dateOfBirth: '1990-05-01',
      acceptTerms: true,
      acceptPrivacy: true,
      pin: '482916',
    });
    expect(registered.status).toBe(201);
    // ...and they reach address setup.
    expect(registered.body.next).toBe('address');
    expect(registered.body.me).toMatchObject({
      name: 'Sari Penyetor',
      phoneMasked: '0812••••7890',
      status: 'active',
      mode: 'depositor',
      modes: ['depositor'],
      hasPin: true,
      isMinor: false,
    });

    const me = await client.get('/v1/me');
    expect(me.status).toBe(200);

    const { rows } = await q<{ kind: string }>(
      appPool(),
      `SELECT c.kind FROM consents c JOIN users u ON u.id = c.user_id WHERE u.phone = $1 ORDER BY c.kind`,
      [PHONE_E164],
    );
    expect(rows.map((row) => row.kind)).toEqual(['privacy_processing', 'terms']);
  });

  it('refuses to register someone under 18 without a guardian', async () => {
    const client = new Client(t.app);
    const verified = await signInWithOtp(t, client, PHONE);
    const registered = await client.post('/v1/auth/register', {
      proof: verified.body.proof,
      name: 'Adik Pelajar',
      dateOfBirth: '2011-03-15',
      acceptTerms: true,
      acceptPrivacy: true,
      pin: '482916',
    });
    expect(registered.status).toBe(400);
    expect(registered.body.error.code).toBe('GUARDIAN_REQUIRED');
    const { rows } = await q(appPool(), 'SELECT 1 FROM users WHERE phone = $1', [PHONE_E164]);
    expect(rows).toHaveLength(0);
  });

  it('rejects the PIN 123456', async () => {
    const client = new Client(t.app);
    const verified = await signInWithOtp(t, client, PHONE);
    const registered = await client.post('/v1/auth/register', {
      proof: verified.body.proof,
      name: 'Sari Penyetor',
      dateOfBirth: '1990-05-01',
      acceptTerms: true,
      acceptPrivacy: true,
      pin: '123456',
    });
    expect(registered.status).toBe(400);
    expect(registered.body.error).toMatchObject({
      code: 'PIN_WEAK',
      details: { problem: 'sequence' },
    });
  });

  it('refuses access on a new device with a correct OTP but no PIN', async () => {
    await registerDepositor(t, PHONE);
    const newDevice = new Client(t.app);
    const verified = await signInWithOtp(t, newDevice, PHONE);
    expect(verified.status).toBe(200);
    expect(verified.body.next).toBe('pin');
    expect(newDevice.signedIn).toBe(false);
    expect((await newDevice.get('/v1/me')).status).toBe(401);
  });

  it('locks PIN entry for 30 minutes after 5 wrong PINs', async () => {
    await registerDepositor(t, PHONE, { pin: '482916' });
    const newDevice = new Client(t.app);
    const verified = await signInWithOtp(t, newDevice, PHONE);
    const proof = verified.body.proof;

    for (let i = 1; i <= 4; i += 1) {
      const wrong = await newDevice.post('/v1/auth/pin/login', { proof, pin: '000001' });
      expect(wrong.body.error.code).toBe('PIN_WRONG');
    }
    const fifth = await newDevice.post('/v1/auth/pin/login', { proof, pin: '000001' });
    expect(fifth.status).toBe(423);
    expect(fifth.body.error.code).toBe('PIN_LOCKED');

    // Even the right PIN is refused while locked.
    const locked = await newDevice.post('/v1/auth/pin/login', { proof, pin: '482916' });
    expect(locked.body.error.code).toBe('PIN_LOCKED');

    t.advance(31 * 60_000);
    const again = await signInWithOtp(t, newDevice, PHONE);
    const ok = await newDevice.post('/v1/auth/pin/login', {
      proof: again.body.proof,
      pin: '482916',
    });
    expect(ok.status).toBe(200);
    expect(newDevice.signedIn).toBe(true);
  });

  it('completes a PIN reset with a balance only after an operator of that bank sampah approves it', async () => {
    const bankSampahId = await createBank(appPool(), 'Bank Sampah Melati');
    const depositor = await registerDepositor(t, PHONE);
    const me = await depositor.get('/v1/me');
    await withTransaction(appPool(), (tx) =>
      creditPickup(tx, {
        depositorId: me.body.id,
        bankSampahId,
        pickupId: randomUUID(),
        gross: 25000,
        fee: 0,
      }),
    );

    // The depositor forgets the PIN and asks for a reset on a new phone.
    const newPhone = new Client(t.app);
    const verified = await signInWithOtp(t, newPhone, PHONE);
    const reset = await newPhone.post('/v1/auth/pin-reset', { proof: verified.body.proof });
    expect(reset.body).toMatchObject({
      route: 'operator_approval',
      status: 'pending',
      bankSampah: [{ id: bankSampahId, name: 'Bank Sampah Melati' }],
    });
    const early = await newPhone.post('/v1/auth/pin-reset/complete', {
      proof: verified.body.proof,
      pin: '739104',
    });
    expect(early.status).toBe(403);
    expect(early.body.error.code).toBe('PIN_RESET_NEEDS_APPROVAL');

    // An operator of another bank sampah can't approve it.
    const otherBank = await createBank(appPool(), 'Bank Sampah Lain');
    await createStaff(appPool(), {
      bankSampahId: otherBank,
      role: 'operator',
      phone: '+6281299990002',
    });
    const otherOperator = await signInAsNewStaff(t, '081299990002');
    expect((await otherOperator.get('/v1/ops/pin-resets')).body.requests).toEqual([]);

    // The operator of the bank sampah holding the balance checks the name in person.
    await createStaff(appPool(), { bankSampahId, role: 'operator', phone: '+6281299990001' });
    const operator = await signInAsNewStaff(t, '081299990001');
    const queue = await operator.get('/v1/ops/pin-resets');
    expect(queue.body.requests).toHaveLength(1);
    const requestId = queue.body.requests[0].id;
    const refused = await otherOperator.post(`/v1/ops/pin-resets/${requestId}/approve`, {
      nameChecked: true,
    });
    expect(refused.status).toBe(403);
    const approved = await operator.post(`/v1/ops/pin-resets/${requestId}/approve`, {
      nameChecked: true,
    });
    expect(approved.body.status).toBe('approved');

    const completed = await newPhone.post('/v1/auth/pin-reset/complete', {
      proof: verified.body.proof,
      pin: '739104',
    });
    expect(completed.status).toBe(200);
    expect(newPhone.signedIn).toBe(true);

    const { rows } = await q<{ action: string }>(appPool(), 'SELECT action FROM audit_log');
    expect(rows.map((row) => row.action)).toContain('pin_reset.approve');
  });

  it('refuses an admin with the right password but no second factor', async () => {
    await createAdmin(t.services);
    const browser = new Client(t.app);
    const noTotp = await browser.post('/v1/auth/staff-login', {
      email: ADMIN_LOGIN.email,
      password: ADMIN_LOGIN.password,
    });
    expect(noTotp.status).toBe(401);
    expect(noTotp.body.error.code).toBe('TOTP_REQUIRED');
    expect(browser.signedIn).toBe(false);

    const wrongTotp = await browser.post('/v1/auth/staff-login', {
      email: ADMIN_LOGIN.email,
      password: ADMIN_LOGIN.password,
      totp: '000000',
    });
    expect(wrongTotp.body.error.code).toBe('TOTP_WRONG');

    const ok = await browser.post('/v1/auth/staff-login', {
      email: ADMIN_LOGIN.email,
      password: ADMIN_LOGIN.password,
      totp: totpCode(ADMIN_LOGIN.totpSecret, t.now()),
    });
    expect(ok.status).toBe(200);
    expect(ok.body.me.mode).toBe('admin');
  });
});
