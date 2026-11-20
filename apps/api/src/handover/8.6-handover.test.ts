/** PRD 8.6: handover. One test per acceptance criterion. */
import { pino } from 'pino';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../../test/app';
import { book, windowAt } from '../../test/booking';
import { balanceOf, scene, TOMORROW, weighed, weighing, type Scene } from '../../test/collection';
import { closePools, resetDatabase } from '../../test/db';
import { q } from '../db/tx';
import { runDueJobs } from '../jobs/scheduler';
import { handoverJob } from './jobs';

const log = pino({ level: 'silent' });
const HOUR = 60 * 60_000;

let t: TestApp;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp(); // Friday 20 November 2026, 10:00 WIB
});
afterEach(() => t.close());
afterAll(closePools);

/** Weighs `hg` of cardboard on the scene's pickup and has the depositor confirm it. */
async function completeCardboard(s: Scene, hg: number): Promise<void> {
  await weighed(
    t,
    s,
    weighing(s, {
      items: [{ categoryId: s.bank.categories.kardus, actualHg: hg, pricePerKg: 1250 }],
    }),
  );
  const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
  const confirmed = await s.depositor.post(`/v1/pickups/${s.pickupId}/confirm`, {
    version: pickup.body.version,
  });
  expect(confirmed.body.status).toBe('completed');
}

/** Two completed pickups of 12,0 and 8,0 kg of cardboard by the same collector. */
async function twentyKilos(): Promise<Scene> {
  const s = await scene(t);
  await completeCardboard(s, 120);
  const second = await book(s.depositor, s.bank, await windowAt(t, s.bank.id, TOMORROW, '10:00'));
  expect(second.status).toBe(201);
  const s2 = { ...s, pickupId: second.body.id as string };
  await completeCardboard(s2, 80);
  return s;
}

describe('PRD 8.6', () => {
  it('shows −1,5 kg (−7,5%) for 18,5 kg received of 20,0 kg, requires a note, and reports it', async () => {
    const s = await twentyKilos();
    const summary = await s.phone.client.get('/v1/collector/summary');
    expect(summary.body).toMatchObject({
      completed: 2,
      handover: { status: 'due', pickupsToHandOver: 2 },
    });
    expect(summary.body.kgByCategory).toEqual([
      expect.objectContaining({ categoryId: s.bank.categories.kardus, hg: 200 }),
    ]);

    const started = await s.phone.client.post('/v1/handovers/start');
    expect(started.status).toBe(201);
    expect(started.body.lines).toEqual([
      expect.objectContaining({ categoryId: s.bank.categories.kardus, expectedHg: 200 }),
    ]);
    expect(started.body.pickups).toHaveLength(2);

    const lines = [{ categoryId: s.bank.categories.kardus, receivedHg: 185 }];
    const withoutNote = await s.operator.post(`/v1/ops/handovers/${started.body.id}/receive`, {
      lines,
    });
    expect(withoutNote.status).toBe(400);
    expect(withoutNote.body.error.code).toBe('VARIANCE_NOTE_REQUIRED');

    const received = await s.operator.post(`/v1/ops/handovers/${started.body.id}/receive`, {
      lines,
      note: 'Kardus basah, ditimbang ulang',
    });
    expect(received.status).toBe(200);
    expect(received.body).toMatchObject({ status: 'received', needsNote: true });
    expect(received.body.lines).toEqual([
      expect.objectContaining({
        expectedHg: 200,
        receivedHg: 185,
        varianceHg: -15,
        variancePercent: -7.5,
        noteRequired: true,
      }),
    ]);
    const report = await s.operator.get('/v1/ops/handovers/variance');
    expect(report.body.lines).toEqual([
      expect.objectContaining({
        handoverId: started.body.id,
        varianceHg: -15,
        variancePercent: -7.5,
        note: 'Kardus basah, ditimbang ulang',
      }),
    ]);
    // Everything carried has been handed over.
    const after = await s.phone.client.get('/v1/collector/summary');
    expect(after.body.handover).toMatchObject({ status: 'done', pickupsToHandOver: 0 });
  });

  it('never changes a depositor balance, whatever the variance', async () => {
    const s = await scene(t);
    await completeCardboard(s, 200);
    const before = await balanceOf(t, s);
    const entries = async () =>
      (await q(t.services.pool, 'SELECT COUNT(*)::int AS n FROM ledger_entries')).rows[0];
    const entriesBefore = await entries();

    const started = await s.phone.client.post('/v1/handovers/start');
    await s.operator.post(`/v1/ops/handovers/${started.body.id}/receive`, {
      lines: [{ categoryId: s.bank.categories.kardus, receivedHg: 120 }],
      note: 'Sebagian hilang di jalan',
    });

    expect(await balanceOf(t, s)).toBe(before);
    expect(before).toBe(23_000); // 20,0 kg × Rp 1.250 − Rp 2.000
    expect(await entries()).toEqual(entriesBefore);
  });

  it('alerts the operator when collected waste has no handover by the end of the next day', async () => {
    const s = await scene(t);
    await completeCardboard(s, 200); // Friday 20 November, 10:00 WIB
    const alerts = async () =>
      (await s.operator.get('/v1/ops/alerts')).body.alerts.filter(
        (a: { kind: string }) => a.kind === 'handover_missing',
      );

    t.advance(37 * HOUR); // Saturday 23:00 WIB: still the next day
    await runDueJobs(t.services.pool, [handoverJob], log, t.now());
    expect(await alerts()).toEqual([]);

    t.advance(2 * HOUR); // Sunday 01:00 WIB
    await runDueJobs(t.services.pool, [handoverJob], log, t.now());
    expect(await alerts()).toEqual([
      expect.objectContaining({ kind: 'handover_missing', collectorId: s.phone.userId }),
    ]);
    t.advance(HOUR);
    await runDueJobs(t.services.pool, [handoverJob], log, t.now());
    expect(await alerts()).toHaveLength(1);

    // Handing over resolves it.
    const started = await s.phone.client.post('/v1/handovers/start');
    await s.operator.post(`/v1/ops/handovers/${started.body.id}/receive`, {
      lines: [{ categoryId: s.bank.categories.kardus, receivedHg: 200 }],
    });
    expect(await alerts()).toEqual([]);
  });
});
