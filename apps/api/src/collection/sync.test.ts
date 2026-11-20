/**
 * The collector's queue on reconnect (stage 4.9, PRD 7.2): duplicates, order,
 * reassignment and cancellation while offline, clock skew, and the failure rules (COLL-4).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../../test/app';
import { book, collectorOf, windowAt } from '../../test/booking';
import {
  arrive,
  assign,
  MINUTE,
  Phone,
  scene,
  statusOf,
  TOMORROW,
  weighed,
  weighing,
} from '../../test/collection';
import { closePools, resetDatabase } from '../../test/db';
import { q } from '../db/tx';

let t: TestApp;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp(); // Friday 20 November 2026, 10:00 WIB
});
afterEach(() => t.close());
afterAll(closePools);

describe('replaying the queue', () => {
  it('applies an action sent twice only once', async () => {
    const s = await scene(t);
    await assign(s);
    const start = s.phone.action('start', s.pickupId, {}, { clientTime: t.now() });

    const first = await s.phone.sync([start]);
    const again = await s.phone.sync([start]);

    expect(first.body.results[0].status).toBe('applied');
    expect(again.body.results[0].status).toBe('duplicate');
    const { rows } = await q(
      t.services.pool,
      `SELECT 1 FROM pickup_events WHERE pickup_id = $1 AND to_status = 'en_route'`,
      [s.pickupId],
    );
    expect(rows).toHaveLength(1);
  });

  it("applies a batch in the phone's order even when it arrives shuffled", async () => {
    const s = await scene(t);
    await assign(s);
    const start = s.phone.action('start', s.pickupId, {}, { clientTime: t.now() });
    const arrived = s.phone.action('arrived', s.pickupId, {}, { clientTime: t.now() });
    const weigh = s.phone.action('submit_weighing', s.pickupId, weighing(s), {
      clientTime: t.now(),
    });

    const res = await s.phone.sync([weigh, arrived, start]);

    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual([
      'applied',
      'applied',
      'applied',
    ]);
    expect(await statusOf(t, s.pickupId)).toBe('awaiting_confirmation');
  });

  it("rejects a reassigned pickup's queued actions and says why", async () => {
    const s = await scene(t);
    await assign(s);
    const other = await collectorOf(t, s.bank.id, '081200078888');
    await assign(s, [s.pickupId], other.userId);

    const result = await s.phone.send(t, 'start', s.pickupId);

    expect(result).toMatchObject({ status: 'rejected', reason: 'reassigned', pickup: null });
    expect(await statusOf(t, s.pickupId)).toBe('assigned');
  });

  it('tells the collector to return the waste when the pickup was cancelled after weighing', async () => {
    const s = await scene(t);
    await weighed(t, s);
    const cancel = await s.operator.post(`/v1/ops/pickups/${s.pickupId}/cancel`, {
      reason: 'Penyetor minta batal',
    });
    expect(cancel.body).toEqual({ id: s.pickupId, status: 'cancelled', returnWaste: true });

    const result = await s.phone.send(t, 'enter_code', s.pickupId, {
      code: '1234',
      mode: 'offline',
    });

    expect(result).toMatchObject({
      status: 'rejected',
      reason: 'cancelled',
      details: { returnWaste: true },
    });
    const { rows } = await q<{ kind: string }>(
      t.services.pool,
      'SELECT kind FROM ops_alerts WHERE pickup_id = $1 ORDER BY kind',
      [s.pickupId],
    );
    expect(rows.map((row) => row.kind)).toEqual(['late_code', 'return_waste']);
  });

  it("uses the server's time when the phone's clock is in the future (D-14)", async () => {
    const s = await scene(t);
    await arrive(t, s);
    const future = new Date(t.now().getTime() + 3 * 60 * MINUTE);

    await s.phone.send(t, 'submit_weighing', s.pickupId, weighing(s), { clientTime: future });

    const { rows } = await q<{ submitted_at: Date; submitted_at_source: string }>(
      t.services.pool,
      'SELECT submitted_at, submitted_at_source FROM pickups WHERE id = $1',
      [s.pickupId],
    );
    expect(rows[0]?.submitted_at_source).toBe('server');
    expect(rows[0]?.submitted_at.getTime()).toBe(t.now().getTime());
  });

  it('applies the price in effect when the weighing was made offline, not when it synced (PRICE-4)', async () => {
    const s = await scene(t);
    await arrive(t, s);
    const weighedAt = t.now();
    t.advance(30 * MINUTE);
    await s.operator.post('/v1/ops/prices', {
      categoryId: s.bank.categories.pet,
      pricePerKg: 4000,
    });

    const result = await s.phone.send(t, 'submit_weighing', s.pickupId, weighing(s), {
      clientTime: weighedAt,
    });

    expect(result.details).toMatchObject({ gross: 9125, priceCheck: 'match' });
  });

  it('keeps a rejected action from blocking the rest of the batch', async () => {
    const s = await scene(t);
    await assign(s);
    const res = await s.phone.sync([
      s.phone.action('arrived', s.pickupId, {}, { clientTime: t.now() }),
      { actionId: randomUUID(), type: 'nonsense' },
      s.phone.action('start', s.pickupId, {}, { clientTime: t.now(), seq: 0 }),
    ]);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual([
      'rejected',
      'applied',
      'applied',
    ]);
  });
});

describe('failures (COLL-4, PRD 7.2)', () => {
  it('allows "not present" only 10 minutes after Arrived, and only with a photo', async () => {
    const s = await scene(t);
    await arrive(t, s);
    const tooSoon = await s.phone.send(t, 'fail', s.pickupId, {
      reason: 'not_present',
      photoClientIds: [randomUUID()],
    });
    expect(tooSoon.messageKey).toBe('collect.wait_before_not_present');

    t.advance(11 * MINUTE);
    const noPhoto = await s.phone.send(t, 'fail', s.pickupId, { reason: 'not_present' });
    expect(noPhoto.messageKey).toBe('collect.failure_photo_required');

    const ok = await s.phone.send(t, 'fail', s.pickupId, {
      reason: 'not_present',
      photoClientIds: [randomUUID()],
    });
    expect(ok.status).toBe('applied');
    expect(await statusOf(t, s.pickupId)).toBe('failed');
  });

  it('needs a note for "other"', async () => {
    const s = await scene(t);
    await assign(s);
    expect((await s.phone.send(t, 'fail', s.pickupId, { reason: 'other' })).messageKey).toBe(
      'collect.note_required',
    );
    expect(
      (await s.phone.send(t, 'fail', s.pickupId, { reason: 'other', note: 'Jalan ditutup' }))
        .status,
    ).toBe('applied');
  });

  it('blocks booking for 14 days after 3 "not present" failures in 30 days', async () => {
    const s = await scene(t);
    for (let i = 0; i < 3; i += 1) {
      const windowId = await windowAt(
        t,
        s.bank.id,
        TOMORROW,
        ['08:00', '10:00', '13:00'][i] as string,
      );
      const pickupId = i === 0 ? s.pickupId : (await book(s.depositor, s.bank, windowId)).body.id;
      const scenePickup = { ...s, pickupId };
      await arrive(t, scenePickup);
      t.advance(11 * MINUTE);
      await s.phone.send(t, 'fail', pickupId, {
        reason: 'not_present',
        photoClientIds: [randomUUID()],
      });
    }

    const blocked = await book(
      s.depositor,
      s.bank,
      await windowAt(t, s.bank.id, TOMORROW, '15:00'),
    );
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('BOOKING_BLOCKED');
  });

  it("refuses an action from the wrong status and keeps the collector's phone in step", async () => {
    const s = await scene(t);
    await assign(s);
    const result = await s.phone.send(t, 'arrived', s.pickupId);
    expect(result).toMatchObject({
      status: 'rejected',
      reason: 'invalid',
      messageKey: 'collect.wrong_status',
    });
    expect(result.pickup).toMatchObject({ id: s.pickupId, status: 'assigned' });
  });
});

describe('photos (DESIGN 6.1)', () => {
  it('stores a scale photo from the assigned collector once the weighing has arrived', async () => {
    const s = await scene(t);
    const photoId = randomUUID();
    const unknown = await s.phone.client.call('PUT', `/v1/photos/${photoId}`, Buffer.from('jpeg'), {
      'content-type': 'image/jpeg',
    });
    expect(unknown.status).toBe(404);

    await weighed(t, s, weighing(s, { photoClientIds: [photoId] }));
    const stored = await s.phone.client.call('PUT', `/v1/photos/${photoId}`, Buffer.from('jpeg'), {
      'content-type': 'image/jpeg',
    });
    expect(stored.body).toEqual({ clientId: photoId, stored: true });

    const viewed = await s.operator.get(`/v1/photos/${photoId}`);
    expect(viewed.status).toBe(200);
    const stranger = new Phone((await collectorOf(t, s.bank.id, '081200077777')).client, 'x');
    expect((await stranger.client.get(`/v1/photos/${photoId}`)).status).toBe(403);
  });
});
