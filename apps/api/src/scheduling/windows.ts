import { q, type Db } from '../db/tx';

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
