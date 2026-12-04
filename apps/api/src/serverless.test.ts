/**
 * The pieces the Vercel demo adds (docs/VERCEL.md): its settings, the path it passes to
 * the API, photos kept in the database, and the demo message page.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { appPool, closePools, resetDatabase } from '../test/db';
import { buildApp } from './app';
import { createLocalEncryptor } from './lib/crypto';
import { memoryPhotoStore, pgPhotoStore } from './lib/photos';
import { applyVercelDefaults, originalUrl } from './lib/vercel-env';
import { DEMO_MESSAGE_LIMIT, demoSender } from './notify/demo';

beforeEach(resetDatabase);
afterAll(closePools);

describe('Vercel settings', () => {
  it('changes nothing outside Vercel', () => {
    const env: Record<string, string | undefined> = { DATABASE_URL: 'postgres://a:b@h/db' };
    expect(applyVercelDefaults(env)).toEqual([]);
    expect(env).toEqual({ DATABASE_URL: 'postgres://a:b@h/db' });
  });

  it('fills in the demo defaults and connects as the restricted app role', () => {
    const env: Record<string, string | undefined> = {
      VERCEL: '1',
      VERCEL_PROJECT_PRODUCTION_URL: 'setorsampah.vercel.app',
      DATABASE_URL:
        'postgresql://neondb_owner:ownerpw@ep-x-pooler.neon.tech/neondb?sslmode=require',
      APP_DB_PASSWORD: 'app pw/with:symbols',
      NOTIFY_PROVIDER: 'live',
    };
    applyVercelDefaults(env);
    expect(env).toMatchObject({
      COOKIE_SECURE: 'true',
      TRUST_PROXY: 'true',
      NOTIFY_PROVIDER: 'live',
      PHOTO_STORE: 'db',
      PUBLIC_BASE_URL: 'https://setorsampah.vercel.app',
    });
    const url = new URL(env.DATABASE_URL ?? '');
    expect(url.username).toBe('setorsampah_app');
    expect(decodeURIComponent(url.password)).toBe('app pw/with:symbols');
    expect(url.host).toBe('ep-x-pooler.neon.tech');
    expect(url.searchParams.get('sslmode')).toBe('require');
    // Applying twice (a second import) leaves it as it is.
    const once = env.DATABASE_URL;
    applyVercelDefaults(env);
    expect(env.DATABASE_URL).toBe(once);
  });

  it('restores the path Vercel passes as __path', () => {
    expect(originalUrl('/api?__path=/v1/pickups/abc')).toBe('/v1/pickups/abc');
    expect(originalUrl('/api?__path=/v1/reports&from=2026-11-01')).toBe(
      '/v1/reports?from=2026-11-01',
    );
    expect(originalUrl('/v1/meta?x=1')).toBe('/v1/meta?x=1');
    expect(originalUrl('/api?__path=//evil.example/x')).toBe('/api?__path=//evil.example/x');
  });
});

describe('photos in the database', () => {
  it('stores, replaces and returns photos', async () => {
    const store = pgPhotoStore(appPool());
    await store.ensureReady();
    expect(await store.get('pickups/p1/scale.jpg')).toBeNull();
    await store.put('pickups/p1/scale.jpg', Buffer.from([1, 2, 3]), 'image/jpeg');
    await store.put('pickups/p1/scale.jpg', Buffer.from([4, 5]), 'image/webp');
    expect(await store.get('pickups/p1/scale.jpg')).toEqual({
      body: Buffer.from([4, 5]),
      contentType: 'image/webp',
    });
  });
});

describe('demo message page', () => {
  async function demoApp(demoMessages: boolean) {
    const pool = appPool();
    const app = buildApp({
      checks: {},
      demoMessages,
      services: {
        pool,
        sender: demoSender(pool),
        encryptor: createLocalEncryptor(randomBytes(32).toString('base64')),
        photos: memoryPhotoStore(),
        clock: () => new Date(),
        settings: {
          authSecret: 'test-auth-secret',
          pinPepper: 'test-pin-pepper',
          cookieSecure: false,
          publicBaseUrl: 'http://app.test',
        },
      },
    });
    await app.ready();
    return app;
  }

  it('shows a sign-in code sent through the demo sender', async () => {
    const app = await demoApp(true);
    try {
      const otp = await app.inject({
        method: 'POST',
        url: '/v1/auth/otp',
        headers: {
          'x-requested-with': 'setorsampah',
          'x-device-id': '6f1f6a3e-6f0b-4d6e-9a59-2f3b5f0c7d11',
        },
        payload: { phone: '081200000003' },
      });
      expect(otp.statusCode).toBeLessThan(300);

      const list = await app.inject({ method: 'GET', url: '/v1/demo/messages' });
      const { messages } = list.json() as {
        messages: Array<{ to: string; template: string; params?: { code?: string } }>;
      };
      // Numbers are stored in international form.
      expect(messages[0]).toMatchObject({ to: '+6281200000003', template: 'otp' });
      expect(messages[0]?.params?.code).toMatch(/^\d{6}$/);

      const page = await app.inject({ method: 'GET', url: '/pesan' });
      expect(page.statusCode).toBe(200);
      expect(page.headers['content-type']).toContain('text/html');
      expect(page.body).toContain('+6281200000003');
      expect(page.body).toContain(messages[0]?.params?.code ?? 'missing');
    } finally {
      await app.close();
    }
  });

  it('keeps only the latest messages', async () => {
    const sender = demoSender(appPool());
    for (let i = 0; i < DEMO_MESSAGE_LIMIT + 5; i += 1) {
      await sender.send('whatsapp', { to: `0812${i}`, template: 'otp', text: `kode ${i}` });
    }
    const { rows } = await appPool().query<{ n: string }>(
      'SELECT count(*) AS n FROM demo_messages',
    );
    expect(Number(rows[0]?.n)).toBe(DEMO_MESSAGE_LIMIT);
  });

  it('does not exist unless switched on', async () => {
    const app = await demoApp(false);
    try {
      expect((await app.inject({ method: 'GET', url: '/pesan' })).statusCode).toBe(404);
      expect((await app.inject({ method: 'GET', url: '/v1/demo/messages' })).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});
