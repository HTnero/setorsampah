/** Admin payout tools: reversing a mistaken Paid (D-7) and a cash request on behalf (D-8). */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../../test/app';
import { adminClient } from '../../test/booking';
import { closePools, resetDatabase } from '../../test/db';
import { buckets, ledgerSums, request, SLIP, wallet } from '../../test/payouts';
import { q } from '../db/tx';

let t: TestApp;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp();
});
afterEach(() => t.close());
afterAll(closePools);

describe('admin payout tools', () => {
  it('reverses a mistaken Paid back to Requested, holds the money again, and audits it', async () => {
    const w = await wallet(t, 50_000);
    const res = await request(w, 20_000);
    await w.operator.call('PUT', `/v1/ops/payouts/${res.body.id}/slip`, SLIP, {
      'content-type': 'image/jpeg',
    });
    await w.operator.post(`/v1/ops/payouts/${res.body.id}/paid`, { nameChecked: true });
    expect(await buckets(t, w)).toEqual({ available: 30_000, reserved: 0, owed: 0 });
    const admin = await adminClient(t);

    const noReason = await admin.post(`/v1/admin/payouts/${res.body.id}/reverse`, { reason: '' });
    expect(noReason.status).toBe(400);
    const reversed = await admin.post(`/v1/admin/payouts/${res.body.id}/reverse`, {
      reason: 'Ditandai dibayar untuk orang yang salah',
    });

    expect(reversed.body).toEqual({ id: res.body.id, status: 'requested' });
    expect(await buckets(t, w)).toEqual({ available: 30_000, reserved: 20_000, owed: 0 });
    expect(await ledgerSums(t, w)).toEqual(await buckets(t, w));
    const { rows } = await q<{ action: string }>(
      t.services.pool,
      `SELECT action FROM audit_log WHERE target_id = $1 ORDER BY id`,
      [res.body.id],
    );
    expect(rows.map((r) => r.action)).toEqual(['payout.paid', 'payout.reverse_paid']);
    // The operator can't reverse it.
    const byOperator = await w.operator.post(`/v1/admin/payouts/${res.body.id}/reverse`, {
      reason: 'salah',
    });
    expect(byOperator.status).toBe(403);
  });

  it('creates a cash request on behalf of a suspended depositor only', async () => {
    const w = await wallet(t, 50_000);
    const admin = await adminClient(t);
    const body = {
      depositorId: w.depositorId,
      bankSampahId: w.bank.id,
      amount: 50_000,
      reason: 'Dicek langsung oleh operator di hub',
    };

    const active = await admin.post('/v1/admin/payouts/on-behalf', body);
    expect(active.status).toBe(409);
    expect(active.body.error.code).toBe('NOT_SUSPENDED');

    await q(t.services.pool, `UPDATE users SET status = 'suspended' WHERE id = $1`, [
      w.depositorId,
    ]);
    const created = await admin.post('/v1/admin/payouts/on-behalf', body);

    expect(created.status).toBe(201);
    expect(await buckets(t, w)).toEqual({ available: 0, reserved: 50_000, owed: 0 });
    const { rows } = await q<{ method: string }>(
      t.services.pool,
      'SELECT method FROM payout_requests WHERE id = $1',
      [created.body.id],
    );
    expect(rows).toEqual([{ method: 'cash' }]);
  });
});
