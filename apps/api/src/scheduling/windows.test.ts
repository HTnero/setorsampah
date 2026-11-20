/** Window generation from the weekly timetable (SLOT-1, SLOT-2) and the hourly job. */
import { pino } from 'pino';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../../test/app';
import { AREA_A, HUB_A, setupBank } from '../../test/booking';
import { closePools, resetDatabase } from '../../test/db';
import { q } from '../db/tx';
import { windowGenerationJob } from '../jobs';
import { runDueJobs } from '../jobs/scheduler';
import { bookingDates, generateWindows, windowState } from './windows';

let t: TestApp;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp(); // Friday 20 November 2026, 10:00 WIB
});
afterEach(() => t.close());
afterAll(closePools);

const HOUR = 60 * 60_000;

async function windowCount(bankSampahId: string): Promise<number> {
  const { rows } = await q<{ count: number }>(
    t.services.pool,
    'SELECT count(*)::int AS count FROM time_windows WHERE bank_sampah_id = $1',
    [bankSampahId],
  );
  return rows[0]?.count ?? 0;
}

describe('window generation', () => {
  it('creates the windows for today and the next 7 days, once', async () => {
    const bank = await setupBank(t); // 4 windows a day, every day
    expect(await windowCount(bank.id)).toBe(8 * 4);
    expect(await generateWindows(t.services.pool, t.now(), bank.id)).toBe(0);
  });

  it('adds the next day as days pass', async () => {
    const bank = await setupBank(t);
    t.advance(24 * HOUR);
    expect(await generateWindows(t.services.pool, t.now(), bank.id)).toBe(4);
  });

  it("places windows in the bank sampah's own time zone", async () => {
    const bank = await setupBank(t, { tz: 'Asia/Makassar', area: AREA_A, hub: HUB_A });
    const { rows } = await q<{ start_at: Date }>(
      t.services.pool,
      `SELECT start_at FROM time_windows WHERE bank_sampah_id = $1 AND date = '2026-11-21'
       ORDER BY start_at LIMIT 1`,
      [bank.id],
    );
    // 08:00 WITA is 00:00 UTC.
    expect(rows[0]?.start_at.toISOString()).toBe('2026-11-21T00:00:00.000Z');
  });

  it('runs hourly in the worker', async () => {
    const bank = await setupBank(t);
    await q(t.services.pool, 'DELETE FROM time_windows WHERE bank_sampah_id = $1', [bank.id]);
    const log = pino({ level: 'silent' });
    const [outcome] = await runDueJobs(t.services.pool, [windowGenerationJob], log, t.now());
    expect(outcome).toMatchObject({ status: 'ok', details: { created: 32 } });
    expect(await runDueJobs(t.services.pool, [windowGenerationJob], log, t.now())).toEqual([]);
  });
});

describe('window states for depositors (BOOK-3)', () => {
  const start = new Date('2026-11-21T01:00:00Z');
  const base = { start_at: start, capacity: 2, booked: 0, closed: false };

  it('is open, full, closed, or closed for booking within 2 hours of the start', () => {
    const early = new Date(start.getTime() - 3 * HOUR);
    expect(windowState(base, early)).toBe('open');
    expect(windowState({ ...base, booked: 2 }, early)).toBe('full');
    expect(windowState({ ...base, closed: true }, early)).toBe('closed');
    expect(windowState(base, new Date(start.getTime() - HOUR))).toBe('booking_closed');
  });

  it('lists 8 dates starting today in the given time zone', () => {
    // 23:30 WIB on the 20th is already the 21st in WIT.
    const late = new Date('2026-11-20T16:30:00Z');
    expect(bookingDates(late, 'Asia/Jakarta')[0]).toBe('2026-11-20');
    expect(bookingDates(late, 'Asia/Jayapura')).toHaveLength(8);
    expect(bookingDates(late, 'Asia/Jayapura')[0]).toBe('2026-11-21');
  });
});
