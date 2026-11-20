/** OTP limits (AUTH-2), the SMS fallback (AUTH-1), sessions (AUTH-8) and CSRF (DESIGN 7.1). */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Client,
  lastCode,
  registerDepositor,
  signInWithOtp,
  startApp,
  type TestApp,
} from '../../test/app';
import { closePools, resetDatabase } from '../../test/db';

let t: TestApp;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp();
});
afterEach(() => t.close());
afterAll(closePools);

const PHONE = '081234567890';
const E164 = '+6281234567890';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

describe('OTP (AUTH-1, AUTH-2)', () => {
  it('accepts a phone number written in any usual way and refuses other numbers', async () => {
    const client = new Client(t.app);
    const ok = await client.post('/v1/auth/otp', { phone: '+62 812-3456-7890' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ channel: 'whatsapp', phoneMasked: '0812••••7890' });
    const landline = await client.post('/v1/auth/otp', { phone: '021 555 1234' });
    expect(landline.status).toBe(400);
  });

  it('expires a code after 5 minutes', async () => {
    const client = new Client(t.app);
    const requested = await client.post('/v1/auth/otp', { phone: PHONE });
    t.advance(5 * MINUTE + 1000);
    const late = await client.post('/v1/auth/otp/verify', {
      challengeId: requested.body.challengeId,
      code: lastCode(t.sender, E164),
    });
    expect(late.status).toBe(410);
    expect(late.body.error.code).toBe('OTP_EXPIRED');
  });

  it('allows 5 attempts, then refuses even the right code', async () => {
    const client = new Client(t.app);
    const requested = await client.post('/v1/auth/otp', { phone: PHONE });
    const code = lastCode(t.sender, E164);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) {
      const res = await client.post('/v1/auth/otp/verify', {
        challengeId: requested.body.challengeId,
        code: wrong,
      });
      expect(res.body.error.code).toBe('OTP_WRONG');
      expect(res.body.error.details.attemptsLeft).toBe(4 - i);
    }
    const right = await client.post('/v1/auth/otp/verify', {
      challengeId: requested.body.challengeId,
      code,
    });
    expect(right.status).toBe(429);
    expect(right.body.error.code).toBe('OTP_ATTEMPTS_EXCEEDED');
  });

  it('allows a resend after 60 seconds and at most 5 codes an hour', async () => {
    const client = new Client(t.app);
    expect((await client.post('/v1/auth/otp', { phone: PHONE })).status).toBe(200);
    const tooSoon = await client.post('/v1/auth/otp', { phone: PHONE });
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.error).toMatchObject({
      code: 'OTP_RESEND_TOO_SOON',
      details: { retryAfterSeconds: 60 },
    });

    for (let i = 2; i <= 5; i += 1) {
      t.advance(61_000);
      expect((await client.post('/v1/auth/otp', { phone: PHONE })).status).toBe(200);
    }
    t.advance(61_000);
    const sixth = await client.post('/v1/auth/otp', { phone: PHONE });
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe('OTP_HOURLY_LIMIT');

    t.advance(60 * MINUTE);
    expect((await client.post('/v1/auth/otp', { phone: PHONE })).status).toBe(200);
  });

  it('falls back to SMS when WhatsApp fails, and sends by SMS when asked to', async () => {
    const client = new Client(t.app);
    t.sender.down.add('whatsapp');
    const fallback = await client.post('/v1/auth/otp', { phone: PHONE });
    expect(fallback.body.channel).toBe('sms');
    t.sender.down.clear();
    t.advance(61_000);
    const asked = await client.post('/v1/auth/otp', { phone: PHONE, channel: 'sms' });
    expect(asked.body.channel).toBe('sms');
  });

  it('uses each proof only once', async () => {
    const client = new Client(t.app);
    const verified = await signInWithOtp(t, client, PHONE);
    const body = {
      proof: verified.body.proof,
      name: 'Sari',
      dateOfBirth: '1990-05-01',
      acceptTerms: true,
      acceptPrivacy: true,
      pin: '482916',
    };
    expect((await client.post('/v1/auth/register', body)).status).toBe(201);
    const again = await new Client(t.app).post('/v1/auth/register', body);
    expect(again.status).toBe(401);
    expect(again.body.error.code).toBe('PROOF_INVALID');
  });
});

describe('sessions (AUTH-1, AUTH-8)', () => {
  it('signs a trusted device in with an OTP alone', async () => {
    const client = await registerDepositor(t, PHONE);
    await client.post('/v1/auth/logout');
    expect((await client.get('/v1/me')).status).toBe(401);

    const verified = await signInWithOtp(t, client, PHONE);
    expect(verified.body.next).toBe('done');
    expect((await client.get('/v1/me')).status).toBe(200);
  });

  it('ends a PWA session after 30 days without activity, and activity extends it', async () => {
    const client = await registerDepositor(t, PHONE);
    t.advance(29 * DAY);
    expect((await client.get('/v1/me')).status).toBe(200);
    t.advance(29 * DAY);
    expect((await client.get('/v1/me')).status).toBe(200);
    t.advance(31 * DAY);
    expect((await client.get('/v1/me')).status).toBe(401);
  });

  it('needs the CSRF header on every write', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/otp',
      payload: { phone: PHONE },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('CSRF_HEADER_MISSING');
  });

  it('needs a device ID to sign in', async () => {
    const client = new Client(t.app);
    const requested = await client.post('/v1/auth/otp', { phone: PHONE });
    const res = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      headers: { 'x-requested-with': 'setorsampah' },
      payload: { challengeId: requested.body.challengeId, code: lastCode(t.sender, E164) },
    });
    expect(res.json().error.code).toBe('DEVICE_ID_REQUIRED');
  });

  it('sets an HttpOnly session cookie and never returns the token in the body', async () => {
    const client = new Client(t.app);
    const verified = await signInWithOtp(t, client, PHONE);
    const res = await client.post('/v1/auth/register', {
      proof: verified.body.proof,
      name: 'Sari',
      dateOfBirth: '1990-05-01',
      acceptTerms: true,
      acceptPrivacy: true,
      pin: '482916',
    });
    const cookie = String(res.raw.headers['set-cookie']);
    expect(cookie).toMatch(/^ss_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/);
    const token = cookie.split(';')[0]?.split('=')[1] ?? '';
    expect(res.raw.body).not.toContain(token);
  });
});
