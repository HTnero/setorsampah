/**
 * PRD 8.8: notifications and analytics, the criteria the API can check. Installing to
 * the home screen, the offline collector list and the logout block are browser checks
 * (stage 7.2).
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../../test/app';
import { adminClient, userIdOf } from '../../test/booking';
import { arrive, assign, scene, weighed } from '../../test/collection';
import { closePools, resetDatabase } from '../../test/db';
import { credit, SLIP } from '../../test/payouts';
import { q } from '../db/tx';
import { findPersonalKeys } from '../lib/analytics';
import { dispatchNotifications } from './dispatch';
import { memoryPush, type MemoryPush } from './webpush';

const HOUR = 60 * 60_000;
/** The browser keys from the RFC 8291 example: a real P-256 point and secret. */
const KEYS = {
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
};
const ENDPOINT = 'https://push.example.test/send/abc123';

let t: TestApp;
let push: MemoryPush;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp(); // Friday 20 November 2026, 10:00 WIB
  push = memoryPush();
});
afterEach(() => t.close());
afterAll(closePools);

const dispatch = () =>
  dispatchNotifications({
    pool: t.services.pool,
    sender: t.sender,
    push,
    now: t.now(),
    publicBaseUrl: 'http://app.test',
  });

async function outbox(template: string) {
  const { rows } = await q<{
    state: string;
    channel: string;
    created_at: Date;
    sent_at: Date | null;
  }>(
    t.services.pool,
    'SELECT state, channel, created_at, sent_at FROM notifications_outbox WHERE template = $1',
    [template],
  );
  return rows;
}

describe('PRD 8.8', () => {
  it('sends a push within 1 minute of a status change to a depositor with push permission', async () => {
    const s = await scene(t);
    const key = await s.depositor.get('/v1/push/key');
    expect(key.body.publicKey).toMatch(/^B[A-Za-z0-9_-]{86}$/);
    const subscribed = await s.depositor.post('/v1/push/subscriptions', {
      endpoint: ENDPOINT,
      keys: KEYS,
    });
    expect(subscribed.status).toBe(201);

    expect((await assign(s)).status).toBe(200);
    t.advance(30_000); // the worker ticks every 30 seconds
    await dispatch();

    expect(push.sent).toEqual([
      {
        endpoint: ENDPOINT,
        message: expect.objectContaining({
          title: 'Petugas sudah ditugaskan',
          url: `/penjemputan/${s.pickupId}`,
        }),
      },
    ]);
    const [row] = await outbox('pickup_assigned');
    expect(row).toMatchObject({ state: 'sent', channel: 'push' });
    expect(
      (row?.sent_at?.getTime() ?? Infinity) - (row?.created_at.getTime() ?? 0),
    ).toBeLessThanOrEqual(60_000);
    // Nothing went by WhatsApp to someone with push.
    expect(t.sender.sent.filter((m) => m.template === 'pickup_assigned')).toEqual([]);
  });

  it('sends a WhatsApp message when the collector arrives and the depositor has no push', async () => {
    const s = await scene(t);
    await arrive(t, s);

    await dispatch();

    const sent = t.sender.sent.filter((m) => m.template === 'pickup_arrived');
    expect(sent).toEqual([
      expect.objectContaining({
        channel: 'whatsapp',
        to: '+6281200050001',
        text: expect.stringContaining(`http://app.test/penjemputan/${s.pickupId}`),
      }),
    ]);
    expect(await outbox('pickup_arrived')).toEqual([
      expect.objectContaining({ state: 'sent', channel: 'whatsapp' }),
    ]);
    // A push-only notice (on the way) is recorded as skipped, not sent anywhere.
    expect(await outbox('pickup_started')).toEqual([expect.objectContaining({ state: 'skipped' })]);
  });

  it('falls back to WhatsApp when the push subscription has gone, and retries a failing provider', async () => {
    const s = await scene(t);
    await s.depositor.post('/v1/push/subscriptions', { endpoint: ENDPOINT, keys: KEYS });
    push.gone.add(ENDPOINT);
    await arrive(t, s);

    await dispatch();

    expect(t.sender.sent.filter((m) => m.template === 'pickup_arrived')).toHaveLength(1);
    const { rows } = await q<{ revoked_at: Date | null }>(
      t.services.pool,
      'SELECT revoked_at FROM push_subscriptions WHERE endpoint = $1',
      [ENDPOINT],
    );
    expect(rows[0]?.revoked_at).not.toBeNull();

    // Both WhatsApp and SMS down: retried with backoff, failed after an hour.
    t.sender.down.add('whatsapp');
    t.sender.down.add('sms');
    const depositorId = await userIdOf(s.depositor);
    await credit(t, depositorId, s.bank.id, 20_000);
    const payout = await s.depositor.post('/v1/payouts', {
      bankSampahId: s.bank.id,
      amount: 10_000,
      method: 'cash',
      pin: '482916',
    });
    await s.operator.call('PUT', `/v1/ops/payouts/${payout.body.id}/slip`, SLIP, {
      'content-type': 'image/jpeg',
    });
    await s.operator.post(`/v1/ops/payouts/${payout.body.id}/paid`, { nameChecked: true });
    await dispatch();
    expect(await outbox('payout_paid')).toEqual([expect.objectContaining({ state: 'pending' })]);
    t.advance(HOUR);
    await dispatch();
    expect(await outbox('payout_paid')).toEqual([expect.objectContaining({ state: 'failed' })]);
  });

  it('computes every PRD 2.2 metric from the recorded events alone', async () => {
    const s = await scene(t); // booked Friday for Saturday 08:00–10:00
    const depositorId = await userIdOf(s.depositor);
    t.advance(22 * HOUR + 30 * 60_000); // Saturday 08:30 WIB, inside the window
    await weighed(t, s);
    const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
    await s.depositor.post(`/v1/pickups/${s.pickupId}/confirm`, { version: pickup.body.version });

    await credit(t, depositorId, s.bank.id, 10_000);
    const payout = await s.depositor.post('/v1/payouts', {
      bankSampahId: s.bank.id,
      amount: 10_000,
      method: 'cash',
      pin: '482916',
    });
    await s.operator.call('PUT', `/v1/ops/payouts/${payout.body.id}/slip`, SLIP, {
      'content-type': 'image/jpeg',
    });
    t.advance(HOUR);
    await s.operator.post(`/v1/ops/payouts/${payout.body.id}/paid`, { nameChecked: true });
    await s.depositor.post(`/v1/payouts/${payout.body.id}/received`);

    const handover = await s.phone.client.post('/v1/handovers/start');
    await s.operator.post(`/v1/ops/handovers/${handover.body.id}/receive`, {
      lines: handover.body.lines.map((l: { categoryId: string; expectedHg: number }) => ({
        categoryId: l.categoryId,
        receivedHg: l.expectedHg,
      })),
    });
    const admin = await adminClient(t);

    const res = await admin.get('/v1/admin/metrics?from=2026-11-20&to=2026-11-21');

    expect(res.status).toBe(200);
    const m = res.body.metrics;
    expect(m.completionRate).toMatchObject({ numerator: 1, denominator: 1, value: 1 });
    expect(m.arrivedWithinWindow).toMatchObject({ numerator: 1, denominator: 1 });
    expect(m.secondPickupWithin30Days).toMatchObject({ numerator: 0, denominator: 1, value: 0 });
    expect(m.paidWithin3Days).toMatchObject({ numerator: 1, denominator: 1 });
    expect(m.confirmedReceived).toMatchObject({ numerator: 1, denominator: 1 });
    expect(m.handoverVarianceWithin5Percent).toMatchObject({ numerator: 1, denominator: 1 });
    expect(m.disputedPickups).toMatchObject({ numerator: 0, denominator: 1, targetIs: 'at_most' });

    // ANL-1: no names, phone numbers or account details in any event.
    const { rows } = await q<{ name: string; properties: Record<string, unknown> }>(
      t.services.pool,
      'SELECT name, properties FROM analytics_events',
    );
    expect(rows.length).toBeGreaterThan(8);
    for (const row of rows) {
      expect(findPersonalKeys(row.properties), row.name).toEqual([]);
      expect(JSON.stringify(row.properties), row.name).not.toMatch(/\+62\d|Sari|Jl\./);
    }
  });
});
