/** PRD 8.7: operator and admin. One test per acceptance criterion the API can check. */
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../../test/app';
import {
  adminClient,
  AREA_B,
  HUB_B,
  operatorOf,
  outboxFor,
  setupBank,
  userIdOf,
} from '../../test/booking';
import { scene, weighed, weighing } from '../../test/collection';
import { closePools, resetDatabase } from '../../test/db';
import { credit, request, SLIP, wallet } from '../../test/payouts';
import { q } from '../db/tx';
import { runDueJobs } from '../jobs/scheduler';
import { fraudJob } from './fraud';

const log = pino({ level: 'silent' });
const HOUR = 60 * 60_000;

let t: TestApp;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp(); // Friday 20 November 2026, 10:00 WIB
});
afterEach(() => t.close());
afterAll(closePools);

async function confirmed(s: Awaited<ReturnType<typeof scene>>) {
  await weighed(t, s);
  const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
  const res = await s.depositor.post(`/v1/pickups/${s.pickupId}/confirm`, {
    version: pickup.body.version,
  });
  expect(res.body.status).toBe('completed');
}

describe('PRD 8.7', () => {
  it("denies an operator of bank sampah A access to bank sampah B's data", async () => {
    // Bank sampah A with a completed pickup, a payout, a handover and a dispute.
    const s = await scene(t);
    await confirmed(s);
    const depositorId = await userIdOf(s.depositor);
    await credit(t, depositorId, s.bank.id, 20_000);
    const payout = await s.depositor.post('/v1/payouts', {
      bankSampahId: s.bank.id,
      amount: 10_000,
      method: 'cash',
      pin: '482916',
    });
    expect(payout.status).toBe(201);
    const handover = await s.phone.client.post('/v1/handovers/start');
    expect(handover.status).toBe(201);
    const dispute = await s.depositor.post(`/v1/pickups/${s.pickupId}/disputes`, {
      reason: 'Berat kardus kurang',
    });
    expect(dispute.status).toBe(201);
    const alertsA = await s.operator.get('/v1/ops/alerts');
    expect(alertsA.status).toBe(200);

    const bankB = await setupBank(t, { name: 'Bank Sampah B', area: AREA_B, hub: HUB_B });
    const operatorB = await operatorOf(t, bankB.id, '081200099001');

    const denied = [
      await operatorB.get(`/v1/ops/payouts/${payout.body.id}`),
      await operatorB.post(`/v1/ops/payouts/${payout.body.id}/paid`, { nameChecked: true }),
      await operatorB.call('PUT', `/v1/ops/payouts/${payout.body.id}/slip`, SLIP, {
        'content-type': 'image/jpeg',
      }),
      await operatorB.post(`/v1/ops/payouts/${payout.body.id}/cancel`, {
        reason: 'bukan milik kami',
      }),
      await operatorB.get(`/v1/ops/handovers/${handover.body.id}`),
      await operatorB.post(`/v1/ops/handovers/${handover.body.id}/receive`, { lines: [] }),
      await operatorB.get(`/v1/disputes/${dispute.body.id}`),
      await operatorB.post(`/v1/ops/disputes/${dispute.body.id}/respond`, {
        response: 'Bukan bank sampah kami',
      }),
      await operatorB.post(`/v1/ops/pickups/${s.pickupId}/cancel`, { reason: 'uji' }),
    ];
    for (const res of denied) expect([403, 404]).toContain(res.status);
    expect(denied.filter((res) => res.status === 403).length).toBeGreaterThan(5);

    // Lists show only bank sampah B's own records.
    expect((await operatorB.get('/v1/ops/payouts')).body.payouts).toEqual([]);
    expect((await operatorB.get('/v1/ops/handovers')).body.handovers).toEqual([]);
    expect((await operatorB.get('/v1/ops/disputes')).body.disputes).toEqual([]);
    expect((await operatorB.get('/v1/ops/alerts')).body.alerts).toEqual([]);
    const pickupsB = await operatorB.get('/v1/ops/pickups?date=2026-11-21');
    expect(JSON.stringify(pickupsB.body)).not.toContain(s.pickupId);
  });

  it('applies a price scheduled for tomorrow 08:00 to a weighing tomorrow at 09:00', async () => {
    const s = await scene(t); // booked for tomorrow 08:00
    const scheduled = await s.operator.post('/v1/ops/prices', {
      categoryId: s.bank.categories.pet,
      pricePerKg: 3500,
      effectiveFrom: '2026-11-21T08:00:00+07:00',
    });
    expect(scheduled.status).toBe(201);

    t.advance(23 * HOUR); // Saturday 21 November, 09:00 WIB
    const result = await weighed(
      t,
      s,
      weighing(s, {
        items: [
          { categoryId: s.bank.categories.pet, actualHg: 25, pricePerKg: 3500 },
          { categoryId: s.bank.categories.kardus, actualHg: 13, pricePerKg: 1250 },
        ],
      }),
    );

    // 2,5 kg × Rp 3.500 + 1,3 kg × Rp 1.250 = 8.750 + 1.625
    expect(result.details).toEqual({ gross: 10_375, net: 8_375, priceCheck: 'match' });
    const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
    const pet = pickup.body.items.find(
      (i: { categoryId: string }) => i.categoryId === s.bank.categories.pet,
    );
    expect(pet).toMatchObject({ pricePerKg: 3500, subtotal: 8750 });
  });

  it('requires a reason and reference for an adjustment, posts it, and audits the admin, time and amount', async () => {
    const w = await wallet(t, 10_000);
    const admin = await adminClient(t);
    const payout = await request(w, 10_000);
    const base = { depositorId: w.depositorId, bankSampahId: w.bank.id, amount: 2_500 };

    const noReason = await admin.post('/v1/admin/adjustments', {
      ...base,
      reference: { type: 'payout', id: payout.body.id },
    });
    expect(noReason.status).toBe(400);
    const noReference = await admin.post('/v1/admin/adjustments', {
      ...base,
      reason: 'Koreksi timbangan',
    });
    expect(noReference.status).toBe(400);
    const wrongReference = await admin.post('/v1/admin/adjustments', {
      ...base,
      reason: 'Koreksi timbangan',
      reference: { type: 'pickup', id: randomUUID() },
    });
    expect(wrongReference.body.error.code).toBe('REFERENCE_NOT_FOUND');

    const posted = await admin.post('/v1/admin/adjustments', {
      ...base,
      reason: 'Koreksi timbangan',
      reference: { type: 'payout', id: payout.body.id },
    });

    expect(posted.status).toBe(201);
    expect(posted.body).toMatchObject({ available: 2_500, owed: 0 });
    const { rows: entries } = await q<{ amount: number; reason: string; reference_id: string }>(
      t.services.pool,
      `SELECT amount, reason, reference_id FROM ledger_entries WHERE type = 'adjustment'`,
    );
    expect(entries).toEqual([
      { amount: 2_500, reason: 'Koreksi timbangan', reference_id: payout.body.id },
    ]);
    const audit = await admin.get(`/v1/admin/audit?action=balance.adjust`);
    expect(audit.body.entries).toHaveLength(1);
    expect(audit.body.entries[0]).toMatchObject({
      actor: { role: 'admin' },
      action: 'balance.adjust',
      after: { amount: 2_500, reason: 'Koreksi timbangan' },
    });
    expect(audit.body.entries[0].actor.id).toBeTruthy();
    expect(new Date(audit.body.entries[0].at).getTime()).toBeGreaterThan(0);
  });

  it("flags a collector whose phone number is also a depositor's at the same bank sampah", async () => {
    const w = await wallet(t, 5_000); // the depositor has a balance with this bank sampah
    await q(
      t.services.pool,
      `INSERT INTO staff_memberships (user_id, bank_sampah_id, role) VALUES ($1, $2, 'collector')`,
      [w.depositorId, w.bank.id],
    );
    const admin = await adminClient(t);

    await runDueJobs(t.services.pool, [fraudJob], log, t.now());

    const flags = await admin.get('/v1/admin/fraud-flags');
    expect(flags.body.flags).toEqual([
      expect.objectContaining({
        kind: 'shared_identity',
        subject: expect.objectContaining({ type: 'collector', id: w.depositorId }),
        evidence: { via: 'phone' },
      }),
    ]);
    // Raised once while open.
    t.advance(HOUR);
    await runDueJobs(t.services.pool, [fraudJob], log, t.now());
    expect((await admin.get('/v1/admin/fraud-flags')).body.flags).toHaveLength(1);
  });

  it('tells both sides the decision and reason when a dispute is upheld', async () => {
    const s = await scene(t);
    await confirmed(s);
    const depositorId = await userIdOf(s.depositor);
    const operatorId = await userIdOf(s.operator);
    const opened = await s.depositor.post(`/v1/pickups/${s.pickupId}/disputes`, {
      reason: 'Kardus saya 1,8 kg, bukan 1,3 kg',
    });
    expect(opened.status).toBe(201);
    expect((await outboxFor(t, operatorId)).map((n) => n.template)).toContain('dispute_opened');
    const answered = await s.operator.post(`/v1/ops/disputes/${opened.body.id}/respond`, {
      response: 'Timbangan petugas sudah dikalibrasi minggu lalu',
    });
    expect(answered.status).toBe(200);
    const admin = await adminClient(t);

    const decided = await admin.post(`/v1/admin/disputes/${opened.body.id}/decide`, {
      decision: 'upheld',
      reason: 'Foto timbangan menunjukkan 1,8 kg',
      adjustment: 625,
    });

    expect(decided.body).toEqual({
      id: opened.body.id,
      status: 'decided',
      decision: 'upheld',
      adjustment: 625,
    });
    for (const userId of [depositorId, operatorId]) {
      const sent = (await outboxFor(t, userId)).filter((n) => n.template === 'dispute_decided');
      expect(sent).toEqual([
        expect.objectContaining({
          payload: expect.objectContaining({
            decision: 'upheld',
            reason: 'Foto timbangan menunjukkan 1,8 kg',
          }),
        }),
      ]);
    }
    const { rows } = await q<{ available: number }>(
      t.services.pool,
      'SELECT available FROM ledger_accounts WHERE depositor_id = $1',
      [depositorId],
    );
    expect(rows[0]?.available).toBe(7_125 + 625);
  });
});
