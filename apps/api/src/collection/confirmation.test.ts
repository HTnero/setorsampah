/**
 * Confirmation beyond PRD 8.4: rejecting and reweighing (WEIGH-9, D-6), figures that
 * changed, the price check (DESIGN 5.2), reminders and expiry (WEIGH-10), and the
 * operator's problem list (ASSIGN-3, PRD 7.2).
 */
import { pino } from 'pino';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../../test/app';
import { outboxFor } from '../../test/booking';
import {
  alertsOf,
  assign,
  balanceOf,
  codeOf,
  scene,
  statusOf,
  weighed,
  weighing,
} from '../../test/collection';
import { closePools, resetDatabase } from '../../test/db';
import { runDueJobs } from '../jobs/scheduler';
import { assignmentJob, confirmationJob } from './jobs';

let t: TestApp;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp(); // Friday 20 November 2026, 10:00 WIB
});
afterEach(() => t.close());
afterAll(closePools);

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const log = pino({ level: 'silent' });

describe('rejecting the weighing (WEIGH-9, D-6)', () => {
  it('lets the collector reweigh once, and cancels with no credit on the second rejection', async () => {
    const s = await scene(t);
    await weighed(t, s);

    const first = await s.depositor.post(`/v1/pickups/${s.pickupId}/reject`, {
      reason: 'weight_wrong',
    });
    expect(first.body).toMatchObject({ outcome: 'reweigh', status: 'arrived' });
    const again = await s.phone.send(t, 'submit_weighing', s.pickupId, weighing(s));
    expect(again.status).toBe('applied');
    const view = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
    expect(view.body.attempt).toBe(2);

    const second = await s.depositor.post(`/v1/pickups/${s.pickupId}/reject`, {
      reason: 'other',
      note: 'Timbangan tidak sesuai',
    });
    expect(second.body).toMatchObject({ outcome: 'cancelled', status: 'cancelled' });
    expect(await balanceOf(t, s)).toBe(0);
    expect(await alertsOf(t, s.pickupId)).toEqual(['return_waste']);
  });

  it('refuses a confirmation of figures that have changed since the depositor saw them', async () => {
    const s = await scene(t);
    await weighed(t, s);
    const seen = (await s.depositor.get(`/v1/pickups/${s.pickupId}`)).body.version as number;
    await s.depositor.post(`/v1/pickups/${s.pickupId}/reject`, { reason: 'weight_wrong' });
    await s.phone.send(t, 'submit_weighing', s.pickupId, weighing(s));

    const res = await s.depositor.post(`/v1/pickups/${s.pickupId}/confirm`, { version: seen });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('FIGURES_CHANGED');
  });
});

describe('the price check (DESIGN 5.2)', () => {
  it("doesn't let a code complete when the server's figures give the depositor less", async () => {
    const s = await scene(t);
    const items = [{ categoryId: s.bank.categories.pet, actualHg: 25, pricePerKg: 3500 }];
    const result = await weighed(t, s, weighing(s, { items }));
    expect(result.details).toMatchObject({ gross: 7500, priceCheck: 'server_lower' });

    const code = await s.phone.send(t, 'enter_code', s.pickupId, {
      code: await codeOf(s),
      mode: 'online',
    });

    expect(code.status).toBe('code_ignored');
    expect(await statusOf(t, s.pickupId)).toBe('awaiting_confirmation');
    expect(await alertsOf(t, s.pickupId)).toEqual(['price_mismatch']);
  });

  it("lets a code complete when the server's figures give the depositor more", async () => {
    const s = await scene(t);
    const items = [{ categoryId: s.bank.categories.pet, actualHg: 25, pricePerKg: 2500 }];
    const result = await weighed(t, s, weighing(s, { items }));
    expect(result.details).toMatchObject({ gross: 7500, priceCheck: 'server_higher' });
    const code = await s.phone.send(t, 'enter_code', s.pickupId, {
      code: await codeOf(s),
      mode: 'online',
    });
    expect(code.status).toBe('code_valid');
  });
});

describe('reminders and expiry (WEIGH-10)', () => {
  it('reminds after 24 hours and 6 days, and expires with no credit after 7 days', async () => {
    const s = await scene(t);
    await weighed(t, s);
    const depositorId = (await s.depositor.get('/v1/me')).body.id as string;
    const reminders = async () =>
      (await outboxFor(t, depositorId)).filter((n) => n.template === 'confirmation_reminder')
        .length;

    t.advance(DAY + HOUR);
    await runDueJobs(t.services.pool, [confirmationJob], log, t.now());
    expect(await reminders()).toBe(1);

    t.advance(5 * DAY);
    await runDueJobs(t.services.pool, [confirmationJob], log, t.now());
    expect(await reminders()).toBe(2);

    t.advance(DAY);
    await runDueJobs(t.services.pool, [confirmationJob], log, t.now());
    expect(await statusOf(t, s.pickupId)).toBe('expired');
    expect(await balanceOf(t, s)).toBe(0);
    const confirm = await s.depositor.post(`/v1/pickups/${s.pickupId}/confirm`, { version: 99 });
    expect(confirm.status).toBe(409);
  });
});

describe("the operator's problem list (ASSIGN-3, PRD 7.2)", () => {
  it('raises "unassigned" 2 hours before the window and "never started" at its end', async () => {
    const s = await scene(t);
    t.advance(20 * HOUR); // Saturday 06:00, two hours before 08:00
    await runDueJobs(t.services.pool, [assignmentJob], log, t.now());
    expect(await alertsOf(t, s.pickupId)).toEqual(['unassigned_soon']);

    await assign(s);
    t.advance(4 * HOUR + 10 * 60_000); // after 10:00, never started
    await runDueJobs(t.services.pool, [assignmentJob], log, t.now());
    expect(await alertsOf(t, s.pickupId)).toEqual(['unassigned_soon', 'never_started']);
    const list = await s.operator.get('/v1/ops/pickups?date=2026-11-21');
    expect(list.body.pickups[0]).toMatchObject({ late: true, problems: ['never_started'] });
    expect(list.body.counts).toMatchObject({ assigned: 1, problems: 1 });
  });
});

describe("what the collector's phone receives (PRD 8.2, DESIGN 7.3)", () => {
  it('never includes the pickup code in the cached state or sync answers', async () => {
    const s = await scene(t);
    await weighed(t, s);
    const code = await codeOf(s);
    const state = await s.phone.client.get('/v1/collector/state');
    const keys: string[] = [];
    const values: unknown[] = [];
    const walk = (value: unknown): void => {
      if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
          keys.push(key);
          walk(child);
        }
      } else values.push(value);
    };
    walk(state.body);
    expect(
      keys.filter((key) => /code/i.test(key) && key !== 'codeLocked' && key !== 'codeAttemptsLeft'),
    ).toEqual([]);
    expect(values).not.toContain(code);
    expect(state.body.catalog.map((c: { name: string }) => c.name)).toEqual([
      'Botol PET',
      'Kardus',
    ]);
  });
});
