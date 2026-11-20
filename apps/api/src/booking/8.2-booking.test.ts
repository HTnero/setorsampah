/** PRD 8.2: booking and windows. One test per acceptance criterion. */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../../test/app';
import {
  book,
  collectorOf,
  depositorAt,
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

const TODAY = '2026-11-20';
const TOMORROW = '2026-11-21';

async function booked(windowId: string): Promise<number> {
  const { rows } = await q<{ booked: number }>(
    t.services.pool,
    'SELECT booked FROM time_windows WHERE id = $1',
    [windowId],
  );
  return rows[0]?.booked ?? -1;
}

describe('PRD 8.2', () => {
  it('creates a Requested booking with a 4-digit code and the fee in effect, and counts it in the window', async () => {
    const depositor = await depositorAt(t, '081200001001');
    const windowId = await windowAt(t, bank.id, TODAY, '13:00');

    const res = await book(depositor, bank, windowId);

    expect(res.status).toBe(201);
    expect(res.body.status).toBe('requested');
    expect(res.body.code).toMatch(/^\d{4}$/);
    expect(res.body.fee).toBe(2000);
    expect(res.body.estimateGross).toBe(9125); // 7.500 + 1.625 (PRD 8.4)
    expect(res.body.bankSampah.id).toBe(bank.id);
    expect(await booked(windowId)).toBe(1);
  });

  it('shows a full window as one that cannot be selected', async () => {
    await q(t.services.pool, 'UPDATE time_windows SET capacity = 1 WHERE bank_sampah_id = $1', [
      bank.id,
    ]);
    const first = await depositorAt(t, '081200001002');
    const second = await depositorAt(t, '081200001003');
    const windowId = await windowAt(t, bank.id, TOMORROW, '08:00');
    expect((await book(first, bank, windowId)).status).toBe(201);

    const list = await second.get(`/v1/windows?date=${TOMORROW}`);
    const window = list.body.windows.find((w: { id: string }) => w.id === windowId);
    expect(window.state).toBe('full');

    const refused = await book(second, bank, windowId);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message_key).toBe('booking.window_full');
  });

  it('cancels a Requested or Assigned pickup for the depositor and gives the place back', async () => {
    const depositor = await depositorAt(t, '081200001004');
    const { userId: collectorId } = await collectorOf(t, bank.id, '081200001099');
    const windowA = await windowAt(t, bank.id, TOMORROW, '08:00');
    const windowB = await windowAt(t, bank.id, TOMORROW, '10:00');
    const requested = await book(depositor, bank, windowA);
    const assigned = await book(depositor, bank, windowB);
    await q(
      t.services.pool,
      `UPDATE pickups SET status = 'assigned', collector_id = $2 WHERE id = $1`,
      [assigned.body.id, collectorId],
    );

    for (const [pickup, windowId] of [
      [requested.body, windowA],
      [assigned.body, windowB],
    ] as const) {
      const res = await depositor.post(`/v1/pickups/${pickup.id}/cancel`);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('cancelled');
      expect(await booked(windowId)).toBe(0);
    }
  });

  it('offers no cancel option once the pickup is En route', async () => {
    const depositor = await depositorAt(t, '081200001005');
    const created = await book(depositor, bank, await windowAt(t, bank.id, TOMORROW, '08:00'));
    await q(t.services.pool, `UPDATE pickups SET status = 'en_route' WHERE id = $1`, [
      created.body.id,
    ]);

    const opened = await depositor.get(`/v1/pickups/${created.body.id}`);
    expect(opened.body.canCancel).toBe(false);
    const cancel = await depositor.post(`/v1/pickups/${created.body.id}/cancel`);
    expect(cancel.status).toBe(409);
  });

  it('cancels every booking for tomorrow when the operator closes it, and tells each depositor', async () => {
    const operator = await operatorOf(t, bank.id, '081200001090');
    const depositors = [await depositorAt(t, '081200001006'), await depositorAt(t, '081200001007')];
    const ids = [] as string[];
    for (const [i, depositor] of depositors.entries()) {
      const windowId = await windowAt(t, bank.id, TOMORROW, i === 0 ? '08:00' : '15:00');
      ids.push((await book(depositor, bank, windowId)).body.id);
    }

    const closed = await operator.post('/v1/ops/closures', {
      date: TOMORROW,
      reason: 'Hari libur RW',
    });

    expect(closed.status).toBe(201);
    expect(closed.body.cancelledPickups).toBe(2);
    for (const [i, depositor] of depositors.entries()) {
      const pickup = await depositor.get(`/v1/pickups/${ids[i]}`);
      expect(pickup.body.status).toBe('cancelled');
      const notices = await outboxFor(t, await userIdOf(depositor));
      expect(notices.map((n) => n.template)).toContain('pickup_cancelled');
    }
  });

  it('tells the depositor when a booked category falls from Rp 3.000 to Rp 2.500 per kg', async () => {
    const operator = await operatorOf(t, bank.id, '081200001091');
    const depositor = await depositorAt(t, '081200001008');
    await book(depositor, bank, await windowAt(t, bank.id, TOMORROW, '08:00'));

    const res = await operator.post('/v1/ops/prices', {
      categoryId: bank.categories.pet,
      pricePerKg: 2500,
    });

    expect(res.status).toBe(201);
    expect(res.body.depositorsNotified).toBe(1);
    const notices = await outboxFor(t, await userIdOf(depositor));
    const drop = notices.find((n) => n.template === 'price_drop');
    expect(drop?.payload).toMatchObject({ oldPricePerKg: 3000, newPricePerKg: 2500 });
  });

  it("never sends the pickup code or its hash to the collector's device", async () => {
    const depositor = await depositorAt(t, '081200001009');
    const { client: collector, userId } = await collectorOf(t, bank.id, '081200001098');
    const created = await book(depositor, bank, await windowAt(t, bank.id, TOMORROW, '08:00'));
    await q(
      t.services.pool,
      `UPDATE pickups SET status = 'assigned', collector_id = $2 WHERE id = $1`,
      [created.body.id, userId],
    );
    const { rows } = await q<{ code_ciphertext: string }>(
      t.services.pool,
      'SELECT code_ciphertext FROM pickups WHERE id = $1',
      [created.body.id],
    );

    const res = await collector.get('/v1/collector/pickups');

    expect(res.status).toBe(200);
    expect(res.body.pickups).toHaveLength(1);
    const values: unknown[] = [];
    const keys: string[] = [];
    const walk = (value: unknown): void => {
      if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
          keys.push(key);
          walk(child);
        }
      } else values.push(value);
    };
    walk(res.body);
    expect(values).not.toContain(created.body.code);
    expect(res.raw.body).not.toContain(rows[0]?.code_ciphertext);
    expect(keys.filter((key) => /code/i.test(key))).toEqual([]);
  });
});
