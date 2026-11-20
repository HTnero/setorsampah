/** PRD 8.5: balance and payouts. One test per acceptance criterion. */
import { pino } from 'pino';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../../test/app';
import { outboxFor } from '../../test/booking';
import { closePools, resetDatabase } from '../../test/db';
import {
  buckets,
  credit,
  ledgerSums,
  request,
  SLIP,
  wallet,
  type Wallet,
} from '../../test/payouts';
import { q } from '../db/tx';
import { runDueJobs } from '../jobs/scheduler';
import { payoutJob } from './jobs';

const log = pino({ level: 'silent' });
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

let t: TestApp;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp(); // Friday 20 November 2026, 10:00 WIB
});
afterEach(() => t.close());
afterAll(closePools);

async function payCash(w: Wallet, id: string) {
  const slip = await w.operator.call('PUT', `/v1/ops/payouts/${id}/slip`, SLIP, {
    'content-type': 'image/jpeg',
  });
  expect(slip.status).toBe(200);
  return w.operator.post(`/v1/ops/payouts/${id}/paid`, { nameChecked: true });
}

async function statusOfPayout(
  id: string,
): Promise<{ status: string; received_source: string | null }> {
  const { rows } = await q<{ status: string; received_source: string | null }>(
    t.services.pool,
    'SELECT status, received_source FROM payout_requests WHERE id = $1',
    [id],
  );
  return rows[0] ?? { status: 'missing', received_source: null };
}

describe('PRD 8.5', () => {
  it('shows each balance equal to the sum of its ledger entries after any sequence', async () => {
    const w = await wallet(t, 30_000);
    const first = await request(w, 12_000);
    await w.depositor.post(`/v1/payouts/${first.body.id}/cancel`);
    await credit(t, w.depositorId, w.bank.id, 7_125);
    const second = await request(w, 20_000);
    expect((await payCash(w, second.body.id)).status).toBe(200);
    const third = await request(w, 10_000);
    expect(third.status).toBe(201);

    const sums = await ledgerSums(t, w);
    expect(await buckets(t, w)).toEqual(sums);
    expect(sums).toEqual({ available: 7_125, reserved: 10_000, owed: 0 });
    const shown = await w.depositor.get('/v1/balances');
    expect(shown.body.balances).toHaveLength(1);
    expect(shown.body.balances[0]).toMatchObject({
      available: sums.available,
      reserved: sums.reserved,
      owed: 0,
    });
    const history = await w.depositor.get(`/v1/balances/${w.bank.id}/entries`);
    const latestAvailable = history.body.entries.find(
      (e: { bucket: string }) => e.bucket === 'available',
    );
    expect(latestAvailable.balanceAfter).toBe(7_125);
  });

  it('refuses a request for Rp 60.000 against a balance of Rp 50.000', async () => {
    const w = await wallet(t, 50_000);

    const res = await request(w, 60_000);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INSUFFICIENT_BALANCE');
    expect(await buckets(t, w)).toEqual({ available: 50_000, reserved: 0, owed: 0 });
    const { rows } = await q(t.services.pool, 'SELECT 1 FROM payout_requests');
    expect(rows).toHaveLength(0);
  });

  it('reserves a request confirmed with the PIN, lowers the available balance, and notifies the operator', async () => {
    const w = await wallet(t, 50_000);
    const wrongPin = await request(w, 20_000, 'cash', '000000');
    expect(wrongPin.status).toBe(401);
    expect(await buckets(t, w)).toEqual({ available: 50_000, reserved: 0, owed: 0 });

    const res = await request(w, 20_000);

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'requested', amount: 20_000, method: 'cash' });
    expect(await buckets(t, w)).toEqual({ available: 30_000, reserved: 20_000, owed: 0 });
    expect((await outboxFor(t, w.operatorId)).map((n) => n.template)).toContain('payout_requested');
    const queue = await w.operator.get('/v1/ops/payouts');
    expect(queue.body.payouts.map((p: { id: string }) => p.id)).toEqual([res.body.id]);
    // One open request at a time (PAY-12).
    const again = await request(w, 10_000);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('PAYOUT_OPEN');
  });

  it('releases the full amount when the depositor cancels a Requested payout', async () => {
    const w = await wallet(t, 50_000);
    const res = await request(w, 25_000);

    const cancelled = await w.depositor.post(`/v1/payouts/${res.body.id}/cancel`);

    expect(cancelled.body).toEqual({ id: res.body.id, status: 'cancelled' });
    expect(await buckets(t, w)).toEqual({ available: 50_000, reserved: 0, owed: 0 });
    expect(await ledgerSums(t, w)).toEqual({ available: 50_000, reserved: 0, owed: 0 });
  });

  it('refuses to mark a cash payout paid without a slip photo', async () => {
    const w = await wallet(t, 50_000);
    const res = await request(w, 20_000);

    const refused = await w.operator.post(`/v1/ops/payouts/${res.body.id}/paid`, {
      nameChecked: true,
    });

    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('SLIP_PHOTO_REQUIRED');
    expect((await statusOfPayout(res.body.id)).status).toBe('requested');
    // Without the in-person name check it is refused too, even with a slip.
    await w.operator.call('PUT', `/v1/ops/payouts/${res.body.id}/slip`, SLIP, {
      'content-type': 'image/jpeg',
    });
    const unchecked = await w.operator.post(`/v1/ops/payouts/${res.body.id}/paid`, {});
    expect(unchecked.body.error.code).toBe('NAME_CHECK_REQUIRED');
    const paid = await w.operator.post(`/v1/ops/payouts/${res.body.id}/paid`, {
      nameChecked: true,
    });
    expect(paid.body).toEqual({ id: res.body.id, status: 'paid' });
    expect(await buckets(t, w)).toEqual({ available: 30_000, reserved: 0, owed: 0 });
  });

  it('refuses to mark a transfer payout paid without a transfer reference', async () => {
    const w = await wallet(t, 50_000);
    const account = await w.depositor.put('/v1/payout-account', {
      type: 'ewallet',
      providerOrBank: 'GoPay',
      accountNumber: '081200081234',
      holderName: 'Sari Penyetor',
    });
    expect(account.body.account.accountMasked).toBe('•••• 1234');
    const res = await request(w, 20_000, 'ewallet');
    expect(res.status).toBe(201);
    expect(res.body.account).toMatchObject({ accountMasked: '•••• 1234' });
    expect(res.body.account.accountNumber).toBeUndefined();

    const refused = await w.operator.post(`/v1/ops/payouts/${res.body.id}/paid`, {
      transferDate: '2026-11-20',
      nameMatches: true,
    });

    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('TRANSFER_REFERENCE_REQUIRED');
    const detail = await w.operator.get(`/v1/ops/payouts/${res.body.id}`);
    expect(detail.body.account.accountNumber).toBe('081200081234');
    const paid = await w.operator.post(`/v1/ops/payouts/${res.body.id}/paid`, {
      transferDate: '2026-11-20',
      transferReference: 'GP-20261120-0042',
      nameMatches: true,
    });
    expect(paid.body.status).toBe('paid');
  });

  it('opens a dispute on Not received and keeps the amount debited', async () => {
    const w = await wallet(t, 50_000);
    const res = await request(w, 20_000);
    await payCash(w, res.body.id);

    const notReceived = await w.depositor.post(`/v1/payouts/${res.body.id}/not-received`, {
      reason: 'Uang belum saya terima',
    });

    expect(notReceived.status).toBe(201);
    expect(notReceived.body).toMatchObject({ status: 'paid', disputed: true });
    const { rows } = await q<{ status: string; subject_type: string }>(
      t.services.pool,
      'SELECT status, subject_type FROM disputes WHERE subject_id = $1',
      [res.body.id],
    );
    expect(rows).toEqual([{ status: 'open', subject_type: 'payout' }]);
    expect(await buckets(t, w)).toEqual({ available: 30_000, reserved: 0, owed: 0 });
    const alerts = await w.operator.get('/v1/ops/alerts');
    expect(alerts.body.alerts).toEqual([
      expect.objectContaining({ kind: 'payout_not_received', payoutId: res.body.id }),
    ]);
    // An open dispute stops the 7-day automatic Received.
    t.advance(8 * DAY);
    await runDueJobs(t.services.pool, [payoutJob], log, t.now());
    expect((await statusOfPayout(res.body.id)).status).toBe('paid');
  });

  it('becomes Received 7 days after Paid with no response', async () => {
    const w = await wallet(t, 50_000);
    const res = await request(w, 20_000);
    await payCash(w, res.body.id);

    t.advance(7 * DAY - HOUR);
    await runDueJobs(t.services.pool, [payoutJob], log, t.now());
    expect((await statusOfPayout(res.body.id)).status).toBe('paid');

    t.advance(HOUR);
    await runDueJobs(t.services.pool, [payoutJob], log, t.now());
    expect(await statusOfPayout(res.body.id)).toEqual({
      status: 'received',
      received_source: 'auto',
    });
  });

  it('alerts the operator after 3 days unpaid and the platform admin after 7', async () => {
    const w = await wallet(t, 50_000);
    const res = await request(w, 20_000);
    const adminAlerts = async () =>
      (await q(t.services.pool, `SELECT details FROM system_alerts WHERE kind = 'payout_overdue'`))
        .rows;

    t.advance(3 * DAY - HOUR);
    await runDueJobs(t.services.pool, [payoutJob], log, t.now());
    expect((await w.operator.get('/v1/ops/alerts')).body.alerts).toEqual([]);

    t.advance(HOUR);
    await runDueJobs(t.services.pool, [payoutJob], log, t.now());
    expect((await w.operator.get('/v1/ops/alerts')).body.alerts).toEqual([
      expect.objectContaining({ kind: 'payout_overdue', payoutId: res.body.id }),
    ]);
    expect(await adminAlerts()).toHaveLength(0);

    t.advance(4 * DAY);
    await runDueJobs(t.services.pool, [payoutJob], log, t.now());
    t.advance(HOUR);
    await runDueJobs(t.services.pool, [payoutJob], log, t.now());
    expect(await adminAlerts()).toEqual([
      { details: expect.objectContaining({ payoutId: res.body.id, amount: 20_000 }) },
    ]);
    expect((await w.operator.get('/v1/ops/alerts')).body.alerts).toHaveLength(1);
  });

  it('offers only cash to a depositor under 18', async () => {
    const w = await wallet(t, 50_000);
    await q(t.services.pool, `UPDATE users SET date_of_birth = '2011-03-15' WHERE id = $1`, [
      w.depositorId,
    ]);
    await q(
      t.services.pool,
      `INSERT INTO guardians (depositor_id, name, phone, consent_status, consent_at)
       VALUES ($1, 'Ibu Wali', '+6281200099999', 'given', now())`,
      [w.depositorId],
    );

    const shown = await w.depositor.get('/v1/balances');

    expect(shown.body.balances[0].payoutMethods).toEqual(['cash']);
    await w.depositor.put('/v1/payout-account', {
      type: 'bank',
      providerOrBank: 'BRI',
      accountNumber: '0123456789',
      holderName: 'Adik Pelajar',
    });
    const transfer = await request(w, 20_000, 'bank');
    expect(transfer.status).toBe(400);
    expect(transfer.body.error.code).toBe('CASH_ONLY_FOR_MINORS');
    // The guardian hears by WhatsApp when the cash is paid (PAY-14).
    const cash = await request(w, 20_000);
    await payCash(w, cash.body.id);
    const { rows } = await q<{ payload: Record<string, unknown>; channel: string }>(
      t.services.pool,
      `SELECT payload, channel FROM notifications_outbox WHERE template = 'payout_paid_guardian'`,
    );
    expect(rows).toEqual([
      { channel: 'whatsapp', payload: expect.objectContaining({ phone: '+6281200099999' }) },
    ]);
  });
});
