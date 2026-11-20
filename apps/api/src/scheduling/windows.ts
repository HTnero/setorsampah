import { addDays, isoWeekday, localDate, zonedToUtc, type BankTimeZone } from '@setorsampah/shared';
import { q, type Db } from '../db/tx';

/** Today plus 7 days can be booked (SLOT-2, DESIGN 10.5: a row of 8 day chips). */
export const BOOKING_DAYS = 8;

/** Windows close for booking 2 hours before they start (BOOK-3). */
export const BOOKING_CUTOFF_MS = 2 * 60 * 60_000;

/**
 * Takes one place in a time window, or returns false when it is full or closed. The
 * check and the increment are one statement, so two people booking the last place at the
 * same moment can't both get it (DESIGN 4.3, PRD 7.1 "window just filled").
 */
export async function claimWindowSlot(db: Db, windowId: string): Promise<boolean> {
  const result = await q(
    db,
    `UPDATE time_windows SET booked = booked + 1
     WHERE id = $1 AND booked < capacity AND NOT closed
     RETURNING id`,
    [windowId],
  );
  return result.rowCount === 1;
}

/** Gives a place back when a booking is cancelled. */
export async function releaseWindowSlot(db: Db, windowId: string): Promise<void> {
  await q(db, 'UPDATE time_windows SET booked = booked - 1 WHERE id = $1 AND booked > 0', [
    windowId,
  ]);
}

export interface WindowRow {
  id: string;
  bank_sampah_id: string;
  date: string;
  start_at: Date;
  end_at: Date;
  capacity: number;
  booked: number;
  closed: boolean;
}

export const WINDOW_COLUMNS =
  'id, bank_sampah_id, date, start_at, end_at, capacity, booked, closed';

export type WindowState = 'open' | 'full' | 'closed' | 'booking_closed';

/** What a depositor sees for a window (BOOK-3). */
export function windowState(
  window: Pick<WindowRow, 'start_at' | 'capacity' | 'booked' | 'closed'>,
  now: Date,
): WindowState {
  if (window.closed) return 'closed';
  if (window.start_at.getTime() - now.getTime() < BOOKING_CUTOFF_MS) return 'booking_closed';
  if (window.booked >= window.capacity) return 'full';
  return 'open';
}

/** The dates a depositor can book, in the bank sampah's time zone. */
export function bookingDates(now: Date, tz: BankTimeZone): string[] {
  const today = localDate(now, tz);
  return Array.from({ length: BOOKING_DAYS }, (_, i) => addDays(today, i));
}

/**
 * Creates the windows for today and the next 7 days from each bank sampah's weekly
 * template (SLOT-1, SLOT-2). Windows that already exist are left as they are, so
 * running it again changes nothing; a date closed in advance gets closed windows.
 * Returns how many windows were created.
 */
export async function generateWindows(db: Db, now: Date, bankSampahId?: string): Promise<number> {
  const { rows: banks } = await q<{ id: string; tz: BankTimeZone }>(
    db,
    `SELECT id, tz FROM bank_sampah WHERE status = 'active' AND ($1::uuid IS NULL OR id = $1)`,
    [bankSampahId ?? null],
  );
  let created = 0;
  for (const bank of banks) {
    const dates = bookingDates(now, bank.tz);
    const { rows: templates } = await q<{
      weekday: number;
      start_time: string;
      end_time: string;
      capacity: number;
    }>(
      db,
      `SELECT weekday, to_char(start_time, 'HH24:MI') AS start_time,
              to_char(end_time, 'HH24:MI') AS end_time, capacity
       FROM slot_templates WHERE bank_sampah_id = $1`,
      [bank.id],
    );
    const { rows: closedDates } = await q<{ date: string }>(
      db,
      `SELECT date::text AS date FROM closures
       WHERE bank_sampah_id = $1 AND window_id IS NULL AND date >= $2::date AND date <= $3::date`,
      [bank.id, dates[0], dates[dates.length - 1]],
    );
    const closed = new Set(closedDates.map((row) => row.date));

    for (const date of dates) {
      const weekday = isoWeekday(date);
      for (const template of templates) {
        if (template.weekday !== weekday) continue;
        const result = await q(
          db,
          `INSERT INTO time_windows (bank_sampah_id, date, start_at, end_at, capacity, closed)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (bank_sampah_id, start_at) DO NOTHING`,
          [
            bank.id,
            date,
            zonedToUtc(date, template.start_time, bank.tz),
            zonedToUtc(date, template.end_time, bank.tz),
            template.capacity,
            closed.has(date),
          ],
        );
        created += result.rowCount ?? 0;
      }
    }
  }
  return created;
}
