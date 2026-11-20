/** PRD 8.3: assignment. One test per acceptance criterion. */
import { pino } from 'pino';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../../test/app';
import { collectorOf, outboxFor } from '../../test/booking';
import { assign, Phone, scene, statusOf, TOMORROW } from '../../test/collection';
import { closePools, resetDatabase } from '../../test/db';
import { runDueJobs } from '../jobs/scheduler';
import { assignmentJob } from './jobs';

let t: TestApp;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp(); // Friday 20 November 2026, 10:00 WIB
});
afterEach(() => t.close());
afterAll(closePools);

const ids = (res: { body: { pickups: Array<{ id: string }> } }) =>
  res.body.pickups.map((p) => p.id);

describe('PRD 8.3', () => {
  it("assigns from a phone: Assigned, in the collector's list, and the depositor sees the collector", async () => {
    const s = await scene(t);
    const list = await s.operator.get(`/v1/ops/pickups?date=${TOMORROW}&group=unassigned`);
    expect(ids(list)).toEqual([s.pickupId]); // ASSIGN-1

    const res = await assign(s);

    expect(res.body.results).toEqual([{ pickupId: s.pickupId, result: 'assigned' }]);
    expect(await statusOf(t, s.pickupId)).toBe('assigned');
    const state = await s.phone.client.get('/v1/collector/state');
    expect(ids(state)).toEqual([s.pickupId]);
    const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
    expect(pickup.body.collector).toEqual({ name: 'Petugas Uji', photoKey: 'test/photo.jpg' });
  });

  it("moves a reassigned pickup from A's list to B's and tells both", async () => {
    const s = await scene(t);
    const other = await collectorOf(t, s.bank.id, '081200079999');
    const b = new Phone(other.client, other.userId);
    await assign(s);

    const res = await assign(s, [s.pickupId], b.userId);

    expect(res.body.results[0].result).toBe('assigned');
    expect(ids(await s.phone.client.get('/v1/collector/state'))).toEqual([]);
    expect(ids(await b.client.get('/v1/collector/state'))).toEqual([s.pickupId]);
    expect((await outboxFor(t, s.phone.userId)).map((n) => n.template)).toContain(
      'pickup_reassigned_collector',
    );
    expect((await outboxFor(t, b.userId)).map((n) => n.template)).toContain(
      'pickup_assigned_collector',
    );
  });

  it('cancels a pickup still unassigned when its window ends and tells the depositor', async () => {
    const s = await scene(t);
    const log = pino({ level: 'silent' });
    t.advance(22 * 60 * 60_000); // Saturday 08:00, the window has started
    await runDueJobs(t.services.pool, [assignmentJob], log, t.now());
    expect(await statusOf(t, s.pickupId)).toBe('requested');

    t.advance(2 * 60 * 60_000 + 60_000); // just after 10:00, the window has ended
    await runDueJobs(t.services.pool, [assignmentJob], log, t.now());

    expect(await statusOf(t, s.pickupId)).toBe('cancelled');
    const depositorId = (await s.depositor.get('/v1/me')).body.id as string;
    const notice = (await outboxFor(t, depositorId)).find((n) => n.template === 'pickup_cancelled');
    expect(notice?.payload).toMatchObject({ reason: 'unassigned', rebook: true });
  });
});
