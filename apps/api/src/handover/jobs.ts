/**
 * Missing handover (HAND-6): a collector who collected waste and has no handover by the
 * end of the next operating day appears on the operator's problem list. Runs hourly, so
 * each bank sampah's own midnight is caught whatever its time zone; the alert is raised
 * once per collector until a handover resolves it.
 */
import { addDays, localDate, type BankTimeZone } from '@setorsampah/shared';
import { q } from '../db/tx';
import type { Job } from '../jobs/scheduler';
import { notifyOperators } from '../notify/outbox';

export const handoverJob: Job = {
  name: 'handover-missing',
  runKey: (now) => now.toISOString().slice(0, 13),
  async run({ pool, now }) {
    const { rows: banks } = await q<{ id: string; tz: BankTimeZone }>(
      pool,
      `SELECT id, tz FROM bank_sampah`,
    );
    let alerted = 0;
    for (const bank of banks) {
      // Waste collected on day D must be handed over by the end of D + 1, so on D + 2
      // anything from D or earlier is late.
      const lateUpTo = addDays(localDate(now, bank.tz), -2);
      const result = await q<{ collector_id: string }>(
        pool,
        `INSERT INTO ops_alerts (bank_sampah_id, collector_id, kind, details, created_at)
         SELECT $1, p.collector_id, 'handover_missing',
                jsonb_build_object('pickups', COUNT(*), 'since', MIN(p.submitted_at)), $3
         FROM pickups p
         WHERE p.bank_sampah_id = $1 AND p.collector_id IS NOT NULL AND p.submitted_at IS NOT NULL
           AND p.status IN ('completed', 'awaiting_confirmation', 'expired', 'cancelled')
           AND NOT EXISTS (SELECT 1 FROM handover_pickups hp WHERE hp.pickup_id = p.id)
           AND (p.submitted_at AT TIME ZONE $4)::date <= $2::date
         GROUP BY p.collector_id
         ON CONFLICT (kind, collector_id) WHERE collector_id IS NOT NULL AND resolved_at IS NULL
         DO NOTHING
         RETURNING collector_id`,
        [bank.id, lateUpTo, now, bank.tz],
      );
      alerted += result.rowCount ?? 0;
      for (const row of result.rows) {
        await notifyOperators(
          pool,
          bank.id,
          'ops_alert',
          {
            kind: 'handover_missing',
            collectorId: row.collector_id,
          },
          now,
        );
      }
    }
    return { alerted };
  },
};
