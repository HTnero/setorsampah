/** Stage 7.6: starting a real deployment without the demo seed. */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, startApp, type TestApp } from '../../test/app';
import { closePools, resetDatabase } from '../../test/db';
import { totpCode } from '../identity/totp';
import { createPlatformAdmin, loadCategoryCatalogue } from './pilot';
import { q } from './tx';

let t: TestApp;

beforeEach(async () => {
  await resetDatabase();
  t = await startApp();
});
afterEach(() => t.close());
afterAll(closePools);

function deps() {
  return { pinPepper: t.services.settings.pinPepper, encryptor: t.services.encryptor };
}

describe('pilot start-up', () => {
  it('creates a first platform admin who can sign in with the password and an authenticator', async () => {
    const admin = await createPlatformAdmin(
      t.services.pool,
      { email: ' Ops@SetorSampah.example.id ', name: 'Admin Pilot' },
      deps(),
    );
    expect(admin.email).toBe('ops@setorsampah.example.id');
    expect(admin.password.length).toBeGreaterThanOrEqual(12);
    expect(admin.otpauthUrl).toContain(`secret=${admin.totpSecret}`);

    const client = new Client(t.app, randomUUID());
    const withoutCode = await client.post('/v1/auth/staff-login', {
      email: admin.email,
      password: admin.password,
    });
    expect(withoutCode.status).toBe(401);
    const signedIn = await client.post('/v1/auth/staff-login', {
      email: admin.email,
      password: admin.password,
      totp: totpCode(admin.totpSecret, t.now()),
    });
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.me.mode).toBe('admin');

    // Neither secret is stored in readable form.
    const { rows } = await q<{ password_hash: string; totp_secret_ciphertext: string }>(
      t.services.pool,
      `SELECT u.password_hash, a.totp_secret_ciphertext
       FROM users u JOIN platform_admins a ON a.user_id = u.id WHERE u.id = $1`,
      [admin.userId],
    );
    expect(JSON.stringify(rows)).not.toContain(admin.password);
    expect(JSON.stringify(rows)).not.toContain(admin.totpSecret);
  });

  it('refuses a second account with the same email', async () => {
    const person = { email: 'ops@setorsampah.example.id', name: 'Admin Pilot' };
    await createPlatformAdmin(t.services.pool, person, deps());
    await expect(createPlatformAdmin(t.services.pool, person, deps())).rejects.toThrow(
      /already exists/,
    );
  });

  it('loads the six standard waste categories once, without prices', async () => {
    expect(await loadCategoryCatalogue(t.services.pool)).toBe(6);
    expect(await loadCategoryCatalogue(t.services.pool)).toBe(0);
    const prices = await q(t.services.pool, 'SELECT 1 FROM prices');
    expect(prices.rows).toHaveLength(0);
  });
});
