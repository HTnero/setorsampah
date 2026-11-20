/** Stage 1.4: idempotency keys, the audit log and analytics events. */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { appPool, closePools, resetDatabase } from '../../test/db';
import { one, q } from '../db/tx';
import { findPersonalKeys, recordEvent } from './analytics';
import { writeAudit } from './audit';
import { AppError } from './errors';
import { hashRequest, withIdempotency } from './idempotency';

beforeEach(resetDatabase);
afterAll(closePools);

describe('withIdempotency', () => {
  const request = (key: string, body: unknown = { amount: 10000 }) => ({
    scope: 'user-1',
    key,
    requestHash: hashRequest('POST', '/v1/payouts', body),
  });

  it('runs once and replays the stored response for a repeat (PRD 7.1 double tap)', async () => {
    let runs = 0;
    const run = async () => {
      runs += 1;
      return { statusCode: 201, body: { id: 'payout-1' } };
    };
    const first = await withIdempotency(appPool(), request('key-00000001'), run);
    const second = await withIdempotency(appPool(), request('key-00000001'), run);
    expect(runs).toBe(1);
    expect(first).toEqual({ statusCode: 201, body: { id: 'payout-1' }, replayed: false });
    expect(second).toEqual({ statusCode: 201, body: { id: 'payout-1' }, replayed: true });
  });

  it('refuses the same key for a different request', async () => {
    const run = async () => ({ statusCode: 201, body: {} });
    await withIdempotency(appPool(), request('key-00000002'), run);
    await expect(
      withIdempotency(appPool(), request('key-00000002', { amount: 99999 }), run),
    ).rejects.toMatchObject({ statusCode: 422, code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('lets the request be retried after it failed', async () => {
    await expect(
      withIdempotency(appPool(), request('key-00000003'), async () => {
        throw new AppError(409, 'WINDOW_FULL', 'booking.window_full');
      }),
    ).rejects.toMatchObject({ code: 'WINDOW_FULL' });
    const retry = await withIdempotency(appPool(), request('key-00000003'), async () => ({
      statusCode: 201,
      body: { ok: true },
    }));
    expect(retry.replayed).toBe(false);
  });

  it('treats the same body with keys in another order as the same request', () => {
    expect(hashRequest('POST', '/x', { a: 1, b: { c: 2, d: 3 } })).toBe(
      hashRequest('post', '/x', { b: { d: 3, c: 2 }, a: 1 }),
    );
  });

  it('refuses a malformed key', async () => {
    await expect(
      withIdempotency(appPool(), request('short'), async () => ({ statusCode: 200, body: {} })),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('writeAudit', () => {
  it('records who changed what, with the values before and after (ADM-5)', async () => {
    await writeAudit(appPool(), {
      actorId: null,
      actorRole: 'system',
      action: 'settings.pickup_fee',
      targetType: 'bank_sampah',
      targetId: 'bank-1',
      before: { pickupFee: 2000 },
      after: { pickupFee: 2500 },
    });
    const { rows } = await q<{ action: string; before: unknown; after: unknown }>(
      appPool(),
      'SELECT action, before, after FROM audit_log',
    );
    expect(one(rows)).toEqual({
      action: 'settings.pickup_fee',
      before: { pickupFee: 2000 },
      after: { pickupFee: 2500 },
    });
  });
});

describe('analytics events (ANL-1)', () => {
  it('records an event without personal data', async () => {
    await recordEvent(appPool(), {
      name: 'pickup.status_changed',
      actorRole: 'collector',
      properties: { from: 'arrived', to: 'awaiting_confirmation', weightHg: 38 },
    });
    const { rows } = await q<{ name: string; properties: unknown }>(
      appPool(),
      'SELECT name, properties FROM analytics_events',
    );
    expect(one(rows)).toEqual({
      name: 'pickup.status_changed',
      properties: { from: 'arrived', to: 'awaiting_confirmation', weightHg: 38 },
    });
  });

  it('refuses properties that may hold personal data, however deeply nested', async () => {
    expect(
      findPersonalKeys({
        phone: 'x',
        depositor: { holderName: 'y' },
        items: [{ accountNumber: 1 }],
      }),
    ).toEqual(['phone', 'depositor.holderName', 'items[0].accountNumber']);
    await expect(
      recordEvent(appPool(), { name: 'payout.requested', properties: { holder_name: 'Sari' } }),
    ).rejects.toThrow(/personal data/);
    // Words that merely contain "pin" or "name" are fine.
    expect(findPersonalKeys({ shipping: 1, renamed: true, mapping: 2 })).toEqual([]);
  });
});
