/**
 * Booking beyond PRD 8.2: coverage and routing (AREA-1 to AREA-4), prices (PRICE-5),
 * minimum weight (BOOK-2), the same-day cut-off (BOOK-3), the open-pickup limit
 * (BOOK-4), minors (D-2), the last place in a window (PRD 7.1) and repeated requests.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, signInWithOtp, startApp, type TestApp } from '../../test/app';
import {
  AREA_B,
  book,
  depositorAt,
  HUB_B,
  PIN_A_ONLY,
  PIN_BOTH,
  PIN_OUTSIDE,
  setupBank,
  windowAt,
  type TestBank,
} from '../../test/booking';
import { closePools, resetDatabase } from '../../test/db';
import { q } from '../db/tx';

let t: TestApp;
let bank: TestBank;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp(); // Friday 20 November 2026, 10:00 WIB
  bank = await setupBank(t);
});
afterEach(() => t.close());
afterAll(closePools);

const TODAY = '2026-11-20';
const TOMORROW = '2026-11-21';

describe('coverage and routing (AREA-1 to AREA-4)', () => {
  it('says whether an address is covered, nearest bank sampah first', async () => {
    const other = await setupBank(t, { name: 'Bank Sampah B', area: AREA_B, hub: HUB_B });
    const depositor = await depositorAt(t, '081200002001', PIN_BOTH);

    const covered = await depositor.get('/v1/me/address');
    expect(covered.body.coverage.covered).toBe(true);
    expect(covered.body.coverage.banks.map((b: { id: string }) => b.id)).toEqual([
      bank.id,
      other.id,
    ]);

    const outside = await depositor.get(
      `/v1/coverage?lat=${PIN_OUTSIDE.lat}&lng=${PIN_OUTSIDE.lng}`,
    );
    expect(outside.body).toEqual({ covered: false, banks: [] });
  });

  it('offers the next-nearest bank sampah when the nearest has no open window that day', async () => {
    const other = await setupBank(t, { name: 'Bank Sampah B', area: AREA_B, hub: HUB_B });
    const depositor = await depositorAt(t, '081200002002', PIN_BOTH);
    await q(
      t.services.pool,
      `UPDATE time_windows SET closed = true WHERE bank_sampah_id = $1 AND date = $2`,
      [bank.id, TOMORROW],
    );

    const res = await depositor.get(`/v1/windows?date=${TOMORROW}`);

    expect(res.body.bankSampah.id).toBe(other.id);
    expect(res.body.fromNextNearest).toBe(true);
    expect(res.body.windows.every((w: { state: string }) => w.state === 'open')).toBe(true);
  });

  it('refuses a window of a bank sampah that does not cover the address', async () => {
    const other = await setupBank(t, { name: 'Bank Sampah B', area: AREA_B, hub: HUB_B });
    const depositor = await depositorAt(t, '081200002003', PIN_A_ONLY);
    const res = await book(depositor, other, await windowAt(t, other.id, TOMORROW, '08:00'));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('OUTSIDE_AREA');
  });

  it('keeps the address and bank sampah on an open booking when the address changes', async () => {
    const depositor = await depositorAt(t, '081200002004', PIN_BOTH);
    const created = await book(depositor, bank, await windowAt(t, bank.id, TOMORROW, '08:00'));
    await depositor.put('/v1/me/address', { ...PIN_A_ONLY, text: 'Jl. Melati No. 3' });

    const pickup = await depositor.get(`/v1/pickups/${created.body.id}`);
    expect(pickup.body.address.text).toBe('Jl. Mawar No. 12, RT 03/RW 05');
    expect(pickup.body.bankSampah.id).toBe(bank.id);
  });

  it('records interest from someone outside every area', async () => {
    const depositor = await depositorAt(t, '081200002005', PIN_OUTSIDE);
    const res = await depositor.post('/v1/interest', { ...PIN_OUTSIDE, kelurahan: 'Kemanggisan' });
    expect(res.status).toBe(201);
    const { rows } = await q(t.services.pool, 'SELECT kelurahan FROM interest_registrations');
    expect(rows).toEqual([{ kelurahan: 'Kemanggisan' }]);
  });
});

describe('prices and windows for the depositor', () => {
  it('shows the price list of the bank sampah serving the address (PRICE-5)', async () => {
    const depositor = await depositorAt(t, '081200002006');
    const res = await depositor.get('/v1/prices');
    const prices = Object.fromEntries(
      res.body.banks[0].categories.map((c: { id: string; pricePerKg: number }) => [
        c.id,
        c.pricePerKg,
      ]),
    );
    expect(prices).toEqual({ [bank.categories.pet]: 3000, [bank.categories.kardus]: 1250 });
    expect(res.body.banks[0].pickupFee).toBe(2000);
  });

  it('lists 8 booking days and closes same-day windows 2 hours before they start (BOOK-3)', async () => {
    const depositor = await depositorAt(t, '081200002007');
    const res = await depositor.get(`/v1/windows?date=${TODAY}`);
    expect(res.body.dates).toHaveLength(8);
    expect(res.body.dates[0]).toBe(TODAY);
    // It is about 10:00: 08.00 and 10.00 have started, 13.00 is more than 2 hours away.
    expect(res.body.windows.map((w: { state: string }) => w.state)).toEqual([
      'booking_closed',
      'booking_closed',
      'open',
      'open',
    ]);

    t.advance(1.5 * 60 * 60_000); // 11:30: 13.00 is now less than 2 hours away
    const later = await book(depositor, bank, await windowAt(t, bank.id, TODAY, '13:00'));
    expect(later.status).toBe(409);
    expect(later.body.error.code).toBe('WINDOW_BOOKING_CLOSED');
  });
});

describe('booking rules', () => {
  it('needs at least the minimum weight (BOOK-2)', async () => {
    const depositor = await depositorAt(t, '081200002008');
    const res = await depositor.postOnce('/v1/pickups', {
      windowId: await windowAt(t, bank.id, TOMORROW, '08:00'),
      items: [{ categoryId: bank.categories.pet, estimatedHg: 25 }],
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'BELOW_MINIMUM_WEIGHT',
      details: { minWeightHg: 30, totalHg: 25 },
    });
  });

  it('allows at most 2 open pickups (BOOK-4)', async () => {
    const depositor = await depositorAt(t, '081200002009');
    for (const start of ['08:00', '10:00']) {
      expect(
        (await book(depositor, bank, await windowAt(t, bank.id, TOMORROW, start))).status,
      ).toBe(201);
    }
    const third = await book(depositor, bank, await windowAt(t, bank.id, TOMORROW, '13:00'));
    expect(third.status).toBe(409);
    expect(third.body.error.code).toBe('TOO_MANY_OPEN_PICKUPS');
  });

  it('refuses categories the bank sampah does not accept', async () => {
    await q(
      t.services.pool,
      'UPDATE bank_categories SET accepted = false WHERE bank_sampah_id = $1 AND category_id = $2',
      [bank.id, bank.categories.kardus],
    );
    const depositor = await depositorAt(t, '081200002010');
    const res = await book(depositor, bank, await windowAt(t, bank.id, TOMORROW, '08:00'));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CATEGORY_NOT_ACCEPTED');
  });

  it('lets a minor see prices but not book until the guardian consents (D-2)', async () => {
    const client = new Client(t.app);
    const verified = await signInWithOtp(t, client, '081200002011');
    await client.post('/v1/auth/register', {
      proof: verified.body.proof,
      name: 'Adik Pelajar',
      dateOfBirth: '2012-03-15',
      acceptTerms: true,
      acceptPrivacy: true,
      pin: '482916',
      guardian: { name: 'Ibu Wali', phone: '081300002011' },
    });
    await client.put('/v1/me/address', { ...PIN_BOTH, text: 'Jl. Mawar No. 1' });

    expect((await client.get('/v1/prices')).status).toBe(200);
    const res = await book(client, bank, await windowAt(t, bank.id, TOMORROW, '08:00'));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('GUARDIAN_CONSENT_PENDING');
  });

  it('gives the last place in a window to only one of two people booking at once', async () => {
    await q(t.services.pool, 'UPDATE time_windows SET capacity = 1 WHERE bank_sampah_id = $1', [
      bank.id,
    ]);
    const first = await depositorAt(t, '081200002012');
    const second = await depositorAt(t, '081200002013');
    const windowId = await windowAt(t, bank.id, TOMORROW, '08:00');

    const results = await Promise.all([book(first, bank, windowId), book(second, bank, windowId)]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const { rows } = await q<{ booked: number }>(
      t.services.pool,
      'SELECT booked FROM time_windows WHERE id = $1',
      [windowId],
    );
    expect(rows[0]?.booked).toBe(1);
  });

  it('answers a repeated request with the same booking instead of a second one', async () => {
    const depositor = await depositorAt(t, '081200002014');
    const windowId = await windowAt(t, bank.id, TOMORROW, '08:00');
    const first = await book(depositor, bank, windowId, 'repeat-key-0001');
    const again = await book(depositor, bank, windowId, 'repeat-key-0001');

    expect(again.status).toBe(201);
    expect(again.body.id).toBe(first.body.id);
    const list = await depositor.get('/v1/pickups');
    expect(list.body.pickups).toHaveLength(1);
  });

  it("shows only the depositor's own bookings", async () => {
    const owner = await depositorAt(t, '081200002015');
    const other = await depositorAt(t, '081200002016');
    const created = await book(owner, bank, await windowAt(t, bank.id, TOMORROW, '08:00'));
    expect((await other.get(`/v1/pickups/${created.body.id}`)).status).toBe(404);
    expect((await other.post(`/v1/pickups/${created.body.id}/cancel`)).status).toBe(404);
  });
});
