/**
 * Stage 7.3 security pass, over the whole route table rather than chosen endpoints:
 * - tenant isolation: an operator and a collector of bank sampah B call every staff
 *   route with bank sampah A's ids and never succeed or see A's records (PRD 8.7);
 * - response contract: no collector or operator response carries a pickup code, its
 *   ciphertext, or the code itself (BOOK-6, DESIGN 12);
 * - rate limits (DESIGN 8.3).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, startApp, type Response, type TestApp } from '../../test/app';
import { AREA_B, HUB_B, collectorOf, operatorOf, setupBank, userIdOf } from '../../test/booking';
import { codeOf, scene, weighed, type Scene } from '../../test/collection';
import { closePools, resetDatabase } from '../../test/db';
import { credit, SLIP } from '../../test/payouts';
import { q } from '../db/tx';

let t: TestApp;
let s: Scene;
let code: string;
/** Every id that belongs to bank sampah A. */
let ids: Record<string, string>;
let operatorB: Client;
let collectorB: Client;

const METHODS = ['GET', 'POST', 'PUT'] as const;
type Method = (typeof METHODS)[number];

/**
 * Routes whose id is a platform-wide record rather than one of a bank sampah's: the
 * price history of a waste category is the caller's own bank's prices for it, so bank
 * B's operator gets B's (empty) history for any category id. The first test still
 * checks the answer carries none of A's ids.
 */
const SHARED_ID_ROUTES = ['GET /v1/ops/prices/'];

const STAFF_PREFIXES = [
  '/v1/ops/',
  '/v1/collector',
  '/v1/handovers',
  '/v1/reports',
  '/v1/sync',
  '/v1/admin/',
];

beforeAll(async () => {
  await resetDatabase();
  t = await startApp();
  s = await scene(t);
  code = await codeOf(s);
  await weighed(t, s);
  const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
  await s.depositor.post(`/v1/pickups/${s.pickupId}/confirm`, { version: pickup.body.version });
  const depositorId = await userIdOf(s.depositor);
  await credit(t, depositorId, s.bank.id, 20_000);
  const payout = await s.depositor.post('/v1/payouts', {
    bankSampahId: s.bank.id,
    amount: 10_000,
    method: 'cash',
    pin: '482916',
  });
  const handover = await s.phone.client.post('/v1/handovers/start');
  const dispute = await s.depositor.post(`/v1/pickups/${s.pickupId}/disputes`, {
    reason: 'Berat kardus kurang',
  });
  await q(
    t.services.pool,
    `INSERT INTO ops_alerts (bank_sampah_id, pickup_id, kind, details) VALUES ($1, $2, 'running_late', '{}')`,
    [s.bank.id, s.pickupId],
  );
  const alert = (await s.operator.get('/v1/ops/alerts')).body.alerts[0];
  ids = {
    bankSampah: s.bank.id,
    pickup: s.pickupId,
    payout: payout.body.id,
    handover: handover.body.id,
    dispute: dispute.body.id,
    alert: alert.id,
    depositor: depositorId,
    collector: s.phone.userId,
  };
  expect(Object.values(ids).every(Boolean)).toBe(true);

  const bankB = await setupBank(t, { name: 'Bank Sampah B', area: AREA_B, hub: HUB_B });
  operatorB = await operatorOf(t, bankB.id, '081200099101');
  collectorB = (await collectorOf(t, bankB.id, '081200099102')).client;
}, 60_000);
afterAll(async () => {
  await t.close();
  await closePools();
});

/** Every concrete URL for a route: each of A's ids in each parameter. */
function urlsFor(url: string): string[] {
  if (!url.includes(':')) return [url];
  const values = Object.values(ids);
  let urls = [url];
  for (const param of url.match(/:[A-Za-z]+/g) ?? []) {
    urls = urls.flatMap((u) => values.map((v) => u.replace(param, param === ':n' ? '1' : v)));
  }
  return urls;
}

async function callAll(
  client: Client,
  prefixes: string[],
): Promise<Array<{ url: string; res: Response }>> {
  const calls: Array<{ url: string; res: Response }> = [];
  const routes = t.app.routeList.filter(
    (r): r is { method: Method; url: string } =>
      (METHODS as readonly string[]).includes(r.method) &&
      prefixes.some((p) => r.url.startsWith(p)),
  );
  for (const route of routes) {
    for (const url of urlsFor(route.url)) {
      const res =
        route.method === 'PUT' && url.includes('/slip')
          ? await client.call('PUT', url, SLIP, { 'content-type': 'image/jpeg' })
          : await client.call(route.method, url, route.method === 'GET' ? undefined : {});
      calls.push({ url: `${route.method} ${url}`, res });
    }
  }
  return calls;
}

/** True if any key named like a pickup code, or the code itself, is in the value. */
function leaksCode(value: unknown, path = ''): string | null {
  if (typeof value === 'string') return value === code ? path : null;
  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) {
      const found = leaksCode(item, `${path}[${i}]`);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (/^(codeCiphertext|code_ciphertext|codeHash|code_hash)$/.test(key))
        return `${path}.${key}`;
      // Categories have a `code` too ("pet"); a pickup code is 4 digits.
      if (key === 'code' && typeof item === 'string' && /^\d{4}$/.test(item))
        return `${path}.${key}`;
      const found = leaksCode(item, `${path}.${key}`);
      if (found) return found;
    }
  }
  return null;
}

describe('tenant isolation over every staff route (stage 7.3, PRD 8.7)', () => {
  it("never lets bank sampah B's operator act on or see bank sampah A's records", async () => {
    const calls = await callAll(operatorB, STAFF_PREFIXES);
    expect(calls.length).toBeGreaterThan(60);
    // No successful answer carries any of A's ids.
    const leaks = calls.filter(({ res }) => {
      if (res.status >= 400) return false;
      const text = typeof res.body === 'string' ? res.body : JSON.stringify(res.body ?? '');
      return Object.values(ids).some((id) => text.includes(id));
    });
    expect(leaks.map((c) => `${c.url} → ${c.res.status}`)).toEqual([]);
    // Every route aimed at one of A's records was refused.
    const aimed = calls.filter(
      ({ url }) =>
        Object.values(ids).some((id) => url.includes(id)) &&
        !SHARED_ID_ROUTES.some((prefix) => url.startsWith(prefix)),
    );
    const accepted = aimed.filter(({ res }) => res.status >= 200 && res.status < 300);
    expect(accepted.map((c) => `${c.url} → ${c.res.status}`)).toEqual([]);
  }, 120_000);

  it("never lets bank sampah B's collector act on bank sampah A's records", async () => {
    const calls = await callAll(collectorB, STAFF_PREFIXES);
    const aimed = calls.filter(({ url }) => Object.values(ids).some((id) => url.includes(id)));
    expect(
      aimed.filter(({ res }) => res.status >= 200 && res.status < 300).map((c) => c.url),
    ).toEqual([]);
    const state = await collectorB.get('/v1/collector/state');
    expect(JSON.stringify(state.body)).not.toContain(ids.pickup);
  }, 120_000);

  it('left bank sampah A as it was', async () => {
    const { rows } = await q<{ status: string }>(
      t.services.pool,
      `SELECT status FROM pickups WHERE id = $1
       UNION ALL SELECT status FROM payout_requests WHERE id = $2
       UNION ALL SELECT CASE WHEN completed_at IS NULL THEN 'open' ELSE 'received' END FROM handovers WHERE id = $3
       UNION ALL SELECT status FROM disputes WHERE id = $4`,
      [ids.pickup, ids.payout, ids.handover, ids.dispute],
    );
    expect(rows.map((r) => r.status)).toEqual(['completed', 'requested', 'open', 'open']);
  });
});

describe('response contract (stage 7.3, BOOK-6)', () => {
  it("never sends a pickup code to bank sampah A's collector or operator", async () => {
    const calls = [
      ...(await callAll(s.phone.client, ['/v1/collector', '/v1/sync', '/v1/handovers'])),
      ...(await callAll(s.operator, ['/v1/ops/', '/v1/reports', '/v1/disputes'])),
    ].filter(({ url }) => url.startsWith('GET'));
    expect(calls.length).toBeGreaterThan(20);
    // Error bodies have their own `code` (the error code), so only answers are checked.
    const answered = calls.filter(({ res }) => res.status >= 200 && res.status < 300);
    expect(answered.length).toBeGreaterThan(10);
    const found = answered
      .map(({ url, res }) => ({ url, at: leaksCode(res.body) }))
      .filter((c) => c.at !== null);
    expect(found).toEqual([]);
  }, 120_000);
});

describe('rate limits (DESIGN 8.3)', () => {
  it('limits staff password attempts per account, with Retry-After', async () => {
    const attempt = () =>
      operatorB.post('/v1/auth/staff-login', {
        email: 'nobody@setorsampah.test',
        password: 'salah-salah',
      });
    for (let i = 0; i < 10; i += 1) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.raw.headers['retry-after'])).toBeGreaterThan(0);
    t.advance(15 * 60_000);
    expect((await attempt()).status).toBe(401);
  });

  it('limits payout requests per depositor', async () => {
    // The depositor already made one request this hour (in the set-up).
    const ask = () =>
      s.depositor.post('/v1/payouts', {
        bankSampahId: s.bank.id,
        amount: 99_000,
        method: 'cash',
        pin: '482916',
      });
    for (let i = 0; i < 9; i += 1) expect((await ask()).status).toBe(400);
    expect((await ask()).status).toBe(429);
  });

  it('limits OTP requests per device across phone numbers', async () => {
    const client = new Client(t.app);
    for (let i = 0; i < 15; i += 1) {
      const res = await client.post('/v1/auth/otp', {
        phone: `0812000777${String(i).padStart(2, '0')}`,
      });
      expect(res.status).toBe(200);
    }
    const blocked = await client.post('/v1/auth/otp', { phone: '081200077799' });
    expect(blocked.status).toBe(429);
  });
});
