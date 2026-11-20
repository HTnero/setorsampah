/** Disputes (DISP-1 to DISP-5, D-4, D-7): windows, evidence, decisions and the ledger. */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../../test/app';
import { adminClient } from '../../test/booking';
import { scene, weighed } from '../../test/collection';
import { closePools, resetDatabase } from '../../test/db';
import { buckets, ledgerSums, request, SLIP, wallet, type Wallet } from '../../test/payouts';
import { q } from '../db/tx';
import { resolutionDue } from './routes';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

let t: TestApp;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp(); // Friday 20 November 2026, 10:00 WIB
});
afterEach(() => t.close());
afterAll(closePools);

async function paidCash(w: Wallet, amount: number): Promise<string> {
  const res = await request(w, amount);
  await w.operator.call('PUT', `/v1/ops/payouts/${res.body.id}/slip`, SLIP, {
    'content-type': 'image/jpeg',
  });
  const paid = await w.operator.post(`/v1/ops/payouts/${res.body.id}/paid`, { nameChecked: true });
  expect(paid.body.status).toBe('paid');
  return res.body.id as string;
}

async function payoutStatus(id: string) {
  const { rows } = await q<{ status: string; received_source: string | null }>(
    t.services.pool,
    'SELECT status, received_source FROM payout_requests WHERE id = $1',
    [id],
  );
  return rows[0];
}

describe('disputes', () => {
  it('can be opened on a completed pickup for 48 hours, once at a time, with photos', async () => {
    const s = await scene(t);
    const early = await s.depositor.post(`/v1/pickups/${s.pickupId}/disputes`, {
      reason: 'Belum selesai',
    });
    expect(early.body.error.code).toBe('PICKUP_NOT_COMPLETED');
    await weighed(t, s);
    const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
    await s.depositor.post(`/v1/pickups/${s.pickupId}/confirm`, { version: pickup.body.version });

    t.advance(48 * HOUR + 60_000);
    const late = await s.depositor.post(`/v1/pickups/${s.pickupId}/disputes`, {
      reason: 'Terlambat melapor',
    });
    expect(late.body.error.code).toBe('DISPUTE_WINDOW_CLOSED');
  });

  it('keeps evidence photos and shows the pickup timeline to the operator and admin', async () => {
    const s = await scene(t);
    await weighed(t, s);
    const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
    await s.depositor.post(`/v1/pickups/${s.pickupId}/confirm`, { version: pickup.body.version });
    const opened = await s.depositor.post(`/v1/pickups/${s.pickupId}/disputes`, {
      reason: 'Botol saya lebih banyak',
    });
    const again = await s.depositor.post(`/v1/pickups/${s.pickupId}/disputes`, {
      reason: 'Laporan kedua',
    });
    expect(again.body.error.code).toBe('DISPUTE_OPEN');

    const photo = await s.depositor.call('PUT', `/v1/disputes/${opened.body.id}/photos`, SLIP, {
      'content-type': 'image/jpeg',
    });
    expect(photo.body).toEqual({ id: opened.body.id, photos: 1 });

    const seen = await s.operator.get(`/v1/disputes/${opened.body.id}`);
    expect(seen.body).toMatchObject({
      status: 'open',
      photos: 1,
      subject: { type: 'pickup', id: s.pickupId },
      pickup: { status: 'completed', net: 7125 },
    });
    expect(seen.body.timeline.map((e: { to: string }) => e.to)).toEqual([
      'requested',
      'assigned',
      'en_route',
      'arrived',
      'awaiting_confirmation',
      'completed',
    ]);
    expect(seen.body.items.length).toBeGreaterThan(0);
    const image = await s.operator.get(`/v1/disputes/${opened.body.id}/photos/1`);
    expect(image.status).toBe(200);
    expect(seen.body.resolutionDue).toBe('2026-11-27'); // 5 working days from Friday

    // The operator's answer window is 2 days.
    t.advance(2 * DAY + 60_000);
    const late = await s.operator.post(`/v1/ops/disputes/${opened.body.id}/respond`, {
      response: 'Sudah lewat waktunya',
    });
    expect(late.body.error.code).toBe('RESPONSE_WINDOW_CLOSED');
  });

  it('takes an upheld amount past the balance into owed, which blocks payouts (D-4)', async () => {
    const s = await scene(t);
    await weighed(t, s);
    const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
    await s.depositor.post(`/v1/pickups/${s.pickupId}/confirm`, { version: pickup.body.version });
    const opened = await s.depositor.post(`/v1/pickups/${s.pickupId}/disputes`, {
      reason: 'Periksa lagi',
    });
    const admin = await adminClient(t);

    const decided = await admin.post(`/v1/admin/disputes/${opened.body.id}/decide`, {
      decision: 'upheld',
      reason: 'Petugas mencatat berat terlalu tinggi',
      adjustment: -10_000,
    });

    expect(decided.body.adjustment).toBe(-10_000);
    const { rows } = await q<{ available: number; owed: number }>(
      t.services.pool,
      `SELECT a.available, a.owed FROM ledger_accounts a JOIN pickups p ON p.depositor_id = a.depositor_id
       WHERE p.id = $1`,
      [s.pickupId],
    );
    expect(rows[0]).toEqual({ available: 0, owed: 2_875 });
    const again = await admin.post(`/v1/admin/disputes/${opened.body.id}/decide`, {
      decision: 'rejected',
      reason: 'Sudah diputuskan',
    });
    expect(again.body.error.code).toBe('DISPUTE_DECIDED');
  });

  it('returns an upheld "not received" payout to Requested so the bank sampah pays again', async () => {
    const w = await wallet(t, 50_000);
    const id = await paidCash(w, 20_000);
    const opened = await w.depositor.post(`/v1/payouts/${id}/not-received`, {
      reason: 'Uang tidak pernah diberikan',
    });
    const admin = await adminClient(t);
    const queue = await admin.get('/v1/admin/disputes');
    expect(queue.body.disputes.map((d: { id: string }) => d.id)).toEqual([opened.body.disputeId]);

    const decided = await admin.post(`/v1/admin/disputes/${opened.body.disputeId}/decide`, {
      decision: 'upheld',
      reason: 'Slip tidak ditandatangani penyetor',
    });

    expect(decided.body.decision).toBe('upheld');
    expect((await payoutStatus(id))?.status).toBe('requested');
    expect(await buckets(t, w)).toEqual({ available: 30_000, reserved: 20_000, owed: 0 });
    expect(await ledgerSums(t, w)).toEqual(await buckets(t, w));
    expect((await w.operator.get('/v1/ops/alerts')).body.alerts).toEqual([]);
  });

  it('closes a rejected "not received" payout as received by dispute, not by the depositor', async () => {
    const w = await wallet(t, 50_000);
    const id = await paidCash(w, 20_000);
    const opened = await w.depositor.post(`/v1/payouts/${id}/not-received`, {
      reason: 'Belum diterima',
    });
    const admin = await adminClient(t);

    await admin.post(`/v1/admin/disputes/${opened.body.disputeId}/decide`, {
      decision: 'rejected',
      reason: 'Slip bertanda tangan penyetor',
    });

    expect(await payoutStatus(id)).toEqual({ status: 'received', received_source: 'dispute' });
    expect(await buckets(t, w)).toEqual({ available: 30_000, reserved: 0, owed: 0 });
  });

  it('counts 5 working days for the resolution target', () => {
    expect(resolutionDue(new Date('2026-11-20T03:00:00Z'))).toBe('2026-11-27'); // Fri → Fri
    expect(resolutionDue(new Date('2026-11-23T03:00:00Z'))).toBe('2026-11-30'); // Mon → Mon
    expect(resolutionDue(new Date('2026-11-21T03:00:00Z'))).toBe('2026-11-27'); // Sat → Fri
  });
});
