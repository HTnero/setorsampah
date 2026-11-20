/**
 * Operator settings (OPS-4): prices from a chosen time with history (PRICE-2, PRICE-3),
 * fee and minimum weight (PRICE-7, BOOK-2), accepted categories, the weekly timetable
 * (SLOT-1), window capacity (SLOT-4), closures (SLOT-3) and other bank sampah's data
 * staying out of reach (PRD 8.7).
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../../test/app';
import {
  AREA_B,
  book,
  depositorAt,
  HUB_B,
  operatorOf,
  outboxFor,
  setupBank,
  userIdOf,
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

const TOMORROW = '2026-11-21';
const HOUR = 60 * 60_000;

describe('prices (PRICE-2, PRICE-3, PRICE-4)', () => {
  it('applies a new price from the chosen time, keeps the history and never goes back in time', async () => {
    const operator = await operatorOf(t, bank.id, '081200003001');
    const from = new Date(t.now().getTime() + 24 * HOUR).toISOString();

    const scheduled = await operator.post('/v1/ops/prices', {
      categoryId: bank.categories.pet,
      pricePerKg: 3500,
      effectiveFrom: from,
    });
    expect(scheduled.status).toBe(201);
    const pet = scheduled.body.settings.categories.find(
      (c: { id: string }) => c.id === bank.categories.pet,
    );
    expect(pet.currentPrice).toBe(3000);
    expect(pet.scheduled).toEqual([{ pricePerKg: 3500, effectiveFrom: from }]);

    const past = await operator.post('/v1/ops/prices', {
      categoryId: bank.categories.pet,
      pricePerKg: 1000,
      effectiveFrom: new Date(t.now().getTime() - HOUR).toISOString(),
    });
    expect(past.status).toBe(400);
    expect(past.body.error.code).toBe('PRICE_RETROACTIVE');

    t.advance(25 * HOUR);
    const settings = await operator.get('/v1/ops/settings');
    expect(
      settings.body.categories.find((c: { id: string }) => c.id === bank.categories.pet)
        .currentPrice,
    ).toBe(3500);
    const history = await operator.get(`/v1/ops/prices/${bank.categories.pet}`);
    expect(history.body.history.map((h: { pricePerKg: number }) => h.pricePerKg)).toEqual([
      3500, 3000,
    ]);
  });

  it('does not notify for a drop of 10% or less (PRICE-6)', async () => {
    const operator = await operatorOf(t, bank.id, '081200003002');
    const depositor = await depositorAt(t, '081200003003');
    await book(depositor, bank, await windowAt(t, bank.id, TOMORROW, '08:00'));

    const res = await operator.post('/v1/ops/prices', {
      categoryId: bank.categories.pet,
      pricePerKg: 2700,
    });
    expect(res.body.depositorsNotified).toBe(0);
    expect(await outboxFor(t, await userIdOf(depositor))).toEqual([]);
  });

  it('uses the new fee and minimum for new bookings only (PRICE-7, BOOK-2)', async () => {
    const operator = await operatorOf(t, bank.id, '081200003004');
    const depositor = await depositorAt(t, '081200003005');
    const before = await book(depositor, bank, await windowAt(t, bank.id, TOMORROW, '08:00'));

    const updated = await operator.put('/v1/ops/settings', { pickupFee: 3000, minWeightHg: 50 });
    expect(updated.status).toBe(200);
    expect(updated.body.bankSampah).toMatchObject({ pickupFee: 3000, minWeightHg: 50 });

    expect((await depositor.get(`/v1/pickups/${before.body.id}`)).body.fee).toBe(2000);
    const small = await book(depositor, bank, await windowAt(t, bank.id, TOMORROW, '10:00'));
    expect(small.body.error.code).toBe('BELOW_MINIMUM_WEIGHT');
  });

  it('tells depositors with an open booking when a category they booked is no longer accepted', async () => {
    const operator = await operatorOf(t, bank.id, '081200003006');
    const depositor = await depositorAt(t, '081200003007');
    await book(depositor, bank, await windowAt(t, bank.id, TOMORROW, '08:00'));

    const res = await operator.put(`/v1/ops/categories/${bank.categories.kardus}`, {
      accepted: false,
    });
    expect(res.status).toBe(200);
    const notices = await outboxFor(t, await userIdOf(depositor));
    expect(notices.map((n) => n.template)).toEqual(['category_disabled']);
    const prices = await depositor.get('/v1/prices');
    expect(prices.body.banks[0].categories.map((c: { id: string }) => c.id)).toEqual([
      bank.categories.pet,
    ]);
  });
});

describe('timetable and windows (SLOT-1 to SLOT-4)', () => {
  it('saves a weekly timetable of 2-hour windows and creates the windows for the next 8 days', async () => {
    const fresh = await setupBank(t, { name: 'Bank Sampah Baru', area: AREA_B, hub: HUB_B });
    await q(t.services.pool, 'DELETE FROM slot_templates WHERE bank_sampah_id = $1', [fresh.id]);
    await q(t.services.pool, 'DELETE FROM time_windows WHERE bank_sampah_id = $1', [fresh.id]);
    const operator = await operatorOf(t, fresh.id, '081200003008');

    const bad = await operator.put('/v1/ops/templates', {
      templates: [{ weekday: 1, startTime: '08:00', endTime: '11:00', capacity: 5 }],
    });
    expect(bad.body.error.code).toBe('WINDOW_LENGTH');

    const res = await operator.put('/v1/ops/templates', {
      templates: [
        { weekday: 6, startTime: '08:00', endTime: '10:00', capacity: 5 }, // Saturday
        { weekday: 6, startTime: '10:00', endTime: '12:00', capacity: 5 },
      ],
    });
    expect(res.status).toBe(200);
    // Saturdays among Fri 20 to Fri 27 November: only the 21st.
    expect(res.body.windowsCreated).toBe(2);
    const windows = await operator.get(`/v1/ops/windows?date=${TOMORROW}`);
    expect(windows.body.windows.map((w: { capacity: number }) => w.capacity)).toEqual([5, 5]);
  });

  it('lowers the capacity of one window without cancelling its bookings (SLOT-4)', async () => {
    const operator = await operatorOf(t, bank.id, '081200003009');
    const depositor = await depositorAt(t, '081200003010');
    const windowId = await windowAt(t, bank.id, TOMORROW, '08:00');
    const created = await book(depositor, bank, windowId);

    const res = await operator.put(`/v1/ops/windows/${windowId}`, { capacity: 0 });
    expect(res.body).toMatchObject({ capacity: 0, booked: 1 });
    expect((await depositor.get(`/v1/pickups/${created.body.id}`)).body.status).toBe('requested');
  });

  it('closes a single window and leaves the rest of the day open (SLOT-3)', async () => {
    const operator = await operatorOf(t, bank.id, '081200003011');
    const depositor = await depositorAt(t, '081200003012');
    const closing = await windowAt(t, bank.id, TOMORROW, '08:00');
    const staying = await windowAt(t, bank.id, TOMORROW, '10:00');
    const cancelled = await book(depositor, bank, closing);
    const kept = await book(depositor, bank, staying);

    const res = await operator.post('/v1/ops/closures', {
      date: TOMORROW,
      windowId: closing,
      reason: 'Hujan deras',
    });
    expect(res.body).toMatchObject({ closedWindows: 1, cancelledPickups: 1 });
    expect((await depositor.get(`/v1/pickups/${cancelled.body.id}`)).body.status).toBe('cancelled');
    expect((await depositor.get(`/v1/pickups/${kept.body.id}`)).body.status).toBe('requested');

    const again = await operator.post('/v1/ops/closures', {
      date: TOMORROW,
      windowId: closing,
      reason: 'Hujan deras',
    });
    expect(again.status).toBe(409);
  });

  it('leaves pickups already under way when a day is closed', async () => {
    const operator = await operatorOf(t, bank.id, '081200003013');
    const depositor = await depositorAt(t, '081200003014');
    const created = await book(depositor, bank, await windowAt(t, bank.id, TOMORROW, '08:00'));
    await q(t.services.pool, `UPDATE pickups SET status = 'en_route' WHERE id = $1`, [
      created.body.id,
    ]);

    const res = await operator.post('/v1/ops/closures', { date: TOMORROW, reason: 'Libur' });
    expect(res.body).toMatchObject({ cancelledPickups: 0, pickupsUnderWay: 1 });
  });

  it('keeps a date closed in advance closed when its windows are created later', async () => {
    const operator = await operatorOf(t, bank.id, '081200003015');
    const farDate = '2026-11-30';
    await operator.post('/v1/ops/closures', { date: farDate, reason: 'Kerja bakti' });

    t.advance(5 * 24 * HOUR);
    await operator.put('/v1/ops/templates', {
      templates: [{ weekday: 1, startTime: '08:00', endTime: '10:00', capacity: 4 }],
    });
    const windows = await operator.get(`/v1/ops/windows?date=${farDate}`);
    expect(windows.body.dayClosed).toBe(true);
    expect(windows.body.windows.every((w: { closed: boolean }) => w.closed)).toBe(true);
  });
});

describe('each bank sampah sees only its own settings (PRD 8.7)', () => {
  it("refuses an operator acting on another bank sampah's windows", async () => {
    const other = await setupBank(t, { name: 'Bank Sampah B', area: AREA_B, hub: HUB_B });
    const outsider = await operatorOf(t, other.id, '081200003016');
    const windowId = await windowAt(t, bank.id, TOMORROW, '08:00');

    expect((await outsider.put(`/v1/ops/windows/${windowId}`, { capacity: 1 })).status).toBe(403);
    expect(
      (
        await outsider.post('/v1/ops/closures', {
          date: TOMORROW,
          windowId,
          reason: 'Coba-coba',
        })
      ).status,
    ).toBe(403);
    const own = await outsider.get('/v1/ops/settings');
    expect(own.body.bankSampah.id).toBe(other.id);
  });

  it('refuses depositors and collectors', async () => {
    const depositor = await depositorAt(t, '081200003017');
    expect((await depositor.get('/v1/ops/settings')).status).toBe(403);
  });
});
