/** PRD 8.4: collection, fee and confirmation. One test per acceptance criterion. */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../../test/app';
import { outboxFor } from '../../test/booking';
import {
  alertsOf,
  arrive,
  balanceOf,
  codeOf,
  scene,
  statusOf,
  weighed,
  weighing,
  wrongCode,
} from '../../test/collection';
import { closePools, resetDatabase } from '../../test/db';

let t: TestApp;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp(); // Friday 20 November 2026, 10:00 WIB
});
afterEach(() => t.close());
afterAll(closePools);

describe('PRD 8.4', () => {
  it('blocks a weighing without a scale photo', async () => {
    const s = await scene(t);
    await arrive(t, s);

    const result = await s.phone.send(
      t,
      'submit_weighing',
      s.pickupId,
      weighing(s, { photoClientIds: [] }),
    );

    expect(result).toMatchObject({
      status: 'rejected',
      messageKey: 'collect.scale_photo_required',
    });
    expect(await statusOf(t, s.pickupId)).toBe('arrived');
  });

  it('computes 7.500 + 1.625 = 9.125 gross and 7.125 net with a 2.000 fee', async () => {
    const s = await scene(t);
    const result = await weighed(t, s);

    expect(result.details).toEqual({ gross: 9125, net: 7125, priceCheck: 'match' });
    const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
    expect(pickup.body.items.map((i: { subtotal: number }) => i.subtotal).sort()).toEqual([
      1625, 7500,
    ]);
    expect(pickup.body).toMatchObject({ gross: 9125, fee: 2000, net: 7125 });
  });

  it('shows Rp 0 net for 1.500 gross and a 2.000 fee, and leaves the balance unchanged', async () => {
    const s = await scene(t);
    // 5 kg of cardboard at Rp 300/kg would be 1.500; use PET at Rp 3.000 and 0,5 kg.
    await weighed(
      t,
      s,
      weighing(s, { items: [{ categoryId: s.bank.categories.pet, actualHg: 5 }] }),
    );

    const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
    expect(pickup.body).toMatchObject({ gross: 1500, net: 0 });
    const state = await s.phone.client.get('/v1/collector/state');
    expect(state.body.pickups[0]).toMatchObject({ gross: 1500, net: 0, fee: 2000 });

    const confirmed = await s.depositor.post(`/v1/pickups/${s.pickupId}/confirm`, {
      version: pickup.body.version,
    });
    expect(confirmed.body).toMatchObject({ status: 'completed', net: 0 });
    expect(await balanceOf(t, s)).toBe(0);
  });

  it('completes on the depositor confirming on their own device, and credits the net', async () => {
    const s = await scene(t);
    await weighed(t, s);
    const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);

    const res = await s.depositor.post(`/v1/pickups/${s.pickupId}/confirm`, {
      version: pickup.body.version,
    });

    expect(res.body).toEqual({ id: s.pickupId, status: 'completed', net: 7125 });
    expect(await balanceOf(t, s)).toBe(7125);
  });

  it('completes at once on a correct code online, and locks code entry after 3 wrong codes', async () => {
    const right = await scene(t, '1');
    await weighed(t, right);
    const ok = await right.phone.send(t, 'enter_code', right.pickupId, {
      code: await codeOf(right),
      mode: 'online',
    });
    expect(ok.status).toBe('code_valid');
    expect(await statusOf(t, right.pickupId)).toBe('completed');

    const wrong = await scene(t, '2');
    await weighed(t, wrong);
    const bad = await wrongCode(wrong);
    const results = [];
    for (let i = 0; i < 3; i += 1) {
      results.push(
        (await wrong.phone.send(t, 'enter_code', wrong.pickupId, { code: bad, mode: 'online' }))
          .status,
      );
    }
    expect(results).toEqual(['code_invalid', 'code_invalid', 'code_locked']);
    const afterLock = await wrong.phone.send(t, 'enter_code', wrong.pickupId, {
      code: await codeOf(wrong),
      mode: 'online',
    });
    expect(afterLock.status).toBe('code_locked');
    expect(await statusOf(t, wrong.pickupId)).toBe('awaiting_confirmation');
  });

  it('credits nothing for an offline code until it reaches the server, then completes', async () => {
    const s = await scene(t);
    await weighed(t, s);
    const enteredAt = t.now();
    // The phone is offline: the code waits in its queue, and the server knows nothing.
    t.advance(20 * 60_000);
    expect(await balanceOf(t, s)).toBe(0);
    expect(await statusOf(t, s.pickupId)).toBe('awaiting_confirmation');

    const result = await s.phone.send(
      t,
      'enter_code',
      s.pickupId,
      { code: await codeOf(s), mode: 'offline' },
      { clientTime: enteredAt },
    );

    expect(result.status).toBe('code_valid');
    expect(await statusOf(t, s.pickupId)).toBe('completed');
    expect(await balanceOf(t, s)).toBe(7125);
  });

  it('returns to Awaiting confirmation on a rejected offline code, asks the depositor, and shows the operator', async () => {
    const s = await scene(t);
    await weighed(t, s);

    const result = await s.phone.send(t, 'enter_code', s.pickupId, {
      code: await wrongCode(s),
      mode: 'offline',
    });

    expect(result.status).toBe('code_invalid');
    expect(await statusOf(t, s.pickupId)).toBe('awaiting_confirmation');
    const depositorId = (await s.depositor.get('/v1/me')).body.id as string;
    expect((await outboxFor(t, depositorId)).map((n) => n.template)).toContain(
      'pickup_confirm_needed',
    );
    expect(await alertsOf(t, s.pickupId)).toEqual(['code_rejected']);
    const alerts = await s.operator.get('/v1/ops/alerts');
    expect(alerts.body.alerts.map((a: { kind: string }) => a.kind)).toEqual(['code_rejected']);
  });

  it('gives an operator no way to confirm a weighing', async () => {
    const s = await scene(t);
    await weighed(t, s);
    const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);

    const routes = [
      () => s.operator.post(`/v1/pickups/${s.pickupId}/confirm`, { version: pickup.body.version }),
      () =>
        s.operator.post('/v1/sync', {
          actions: [s.phone.action('enter_code', s.pickupId, { code: '1234', mode: 'online' })],
        }),
    ];
    for (const call of routes) expect((await call()).status).toBe(403);
    expect(await statusOf(t, s.pickupId)).toBe('awaiting_confirmation');
  });
});
