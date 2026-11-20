/**
 * Scheduled checks on pickups (DESIGN 5.8): assignment problems every 5 minutes
 * (ASSIGN-3, ASSIGN-4, PRD 7.2) and confirmation reminders and expiry hourly (WEIGH-10).
 */
import { cancelPickup } from '../booking/pickups';
import { q, withTransaction } from '../db/tx';
import type { Job } from '../jobs/scheduler';
import { enqueueNotification } from '../notify/outbox';
import { lockPickup, raiseAlert, transition } from './core';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "2026-11-20T10:05": one run per 5 minutes. */
function every5Minutes(now: Date): string {
  const iso = now.toISOString();
  const minute = Math.floor(now.getUTCMinutes() / 5) * 5;
  return `${iso.slice(0, 14)}${String(minute).padStart(2, '0')}`;
}

async function pickupsWhere(
  pool: Parameters<Job['run']>[0]['pool'],
  sql: string,
  params: unknown[],
): Promise<string[]> {
  const { rows } = await q<{ id: string }>(pool, sql, params);
  return rows.map((row) => row.id);
}

export const assignmentJob: Job = {
  name: 'pickup-assignment-checks',
  runKey: every5Minutes,
  async run({ pool, now }) {
    let alerted = 0;
    let cancelled = 0;
    let neverStarted = 0;
    let late = 0;

    // ASSIGN-3: still unassigned 2 hours before the window starts.
    for (const id of await pickupsWhere(
      pool,
      `SELECT p.id FROM pickups p JOIN time_windows w ON w.id = p.window_id
       WHERE p.status = 'requested' AND w.start_at <= $1 AND w.end_at > $2`,
      [new Date(now.getTime() + 2 * HOUR), now],
    )) {
      await withTransaction(pool, async (tx) => {
        const pickup = await lockPickup(tx, id);
        if (
          pickup?.status === 'requested' &&
          (await raiseAlert(tx, pickup, 'unassigned_soon', now))
        ) {
          alerted += 1;
        }
      });
    }

    // ASSIGN-4: still unassigned when the window ends: cancelled, depositor invited to rebook.
    for (const id of await pickupsWhere(
      pool,
      `SELECT p.id FROM pickups p JOIN time_windows w ON w.id = p.window_id
       WHERE p.status = 'requested' AND w.end_at <= $1`,
      [now],
    )) {
      await withTransaction(pool, async (tx) => {
        const pickup = await lockPickup(tx, id);
        if (pickup?.status !== 'requested') return;
        await cancelPickup(tx, pickup, {
          actorId: null,
          actorRole: 'system',
          reason: 'unassigned',
          now,
          notifyDepositor: true,
        });
        cancelled += 1;
      });
    }

    // PRD 7.2: assigned but never started by the end of the window; and running late.
    for (const [status, kind] of [
      ['assigned', 'never_started'],
      ['en_route', 'running_late'],
      ['arrived', 'running_late'],
    ] as const) {
      for (const id of await pickupsWhere(
        pool,
        `SELECT p.id FROM pickups p JOIN time_windows w ON w.id = p.window_id
         WHERE p.status = $1 AND w.end_at <= $2`,
        [status, now],
      )) {
        await withTransaction(pool, async (tx) => {
          const pickup = await lockPickup(tx, id);
          if (pickup?.status !== status) return;
          if (await raiseAlert(tx, pickup, kind, now, { collectorId: pickup.collector_id })) {
            if (kind === 'never_started') neverStarted += 1;
            else late += 1;
          }
        });
      }
    }
    return { alerted, cancelled, neverStarted, late };
  },
};

export const CONFIRM_REMINDERS = [1 * DAY, 6 * DAY] as const;
export const EXPIRE_AFTER = 7 * DAY;

export const confirmationJob: Job = {
  name: 'pickup-confirmation-checks',
  runKey: (now) => now.toISOString().slice(0, 13),
  async run({ pool, now }) {
    let reminded = 0;
    let expired = 0;
    const ids = await pickupsWhere(
      pool,
      `SELECT id FROM pickups WHERE status = 'awaiting_confirmation' AND submitted_at <= $1`,
      [new Date(now.getTime() - CONFIRM_REMINDERS[0])],
    );
    for (const id of ids) {
      await withTransaction(pool, async (tx) => {
        const pickup = await lockPickup(tx, id);
        if (pickup?.status !== 'awaiting_confirmation' || !pickup.submitted_at) return;
        const waited = now.getTime() - pickup.submitted_at.getTime();
        if (waited >= EXPIRE_AFTER) {
          await transition(tx, pickup, 'expired', {
            actor: { id: null, role: 'system' },
            now,
            details: { waitedHours: Math.floor(waited / HOUR) },
          });
          await enqueueNotification(tx, {
            recipientId: pickup.depositor_id,
            template: 'pickup_expired',
            payload: { pickupId: pickup.id },
            now,
          });
          expired += 1;
          return;
        }
        const { rows } = await q<{ reminders_sent: number }>(
          tx,
          'SELECT reminders_sent FROM pickups WHERE id = $1',
          [pickup.id],
        );
        const sent = rows[0]?.reminders_sent ?? 0;
        const due = CONFIRM_REMINDERS.filter((after) => waited >= after).length;
        if (due > sent) {
          await q(tx, 'UPDATE pickups SET reminders_sent = $2 WHERE id = $1', [pickup.id, due]);
          await enqueueNotification(tx, {
            recipientId: pickup.depositor_id,
            template: 'confirmation_reminder',
            payload: { pickupId: pickup.id, reminder: due },
            now,
          });
          reminded += 1;
        }
      });
    }
    return { reminded, expired };
  },
};
