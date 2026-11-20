/**
 * Hourly payout checks (DESIGN 5.8): Paid for 7 days with no answer becomes Received
 * (PAY-10, D-10), and requests not marked paid alert the operator after 3 days and the
 * platform admin after 7 (PAY-11).
 */
import { q, withTransaction } from '../db/tx';
import type { Job } from '../jobs/scheduler';
import { recordEvent } from '../lib/analytics';
import { notifyOperators } from '../notify/outbox';

const DAY = 24 * 60 * 60_000;
export const AUTO_RECEIVED_DAYS = 7;
export const OPERATOR_ALERT_DAYS = 3;
export const ADMIN_ALERT_DAYS = 7;

export const payoutJob: Job = {
  name: 'payout-checks',
  runKey: (now) => now.toISOString().slice(0, 13),
  async run({ pool, now }) {
    // PAY-10: no answer 7 days after Paid, and no open dispute.
    const received = await withTransaction(pool, async (tx) => {
      const { rows } = await q<{ id: string; bank_sampah_id: string }>(
        tx,
        `UPDATE payout_requests r SET status = 'received', received_at = $1, received_source = 'auto',
           updated_at = $1
         FROM ledger_accounts a
         WHERE a.id = r.account_id AND r.status = 'paid' AND r.paid_at <= $2
           AND NOT EXISTS (SELECT 1 FROM disputes d WHERE d.subject_type = 'payout'
                           AND d.subject_id = r.id AND d.status = 'open')
         RETURNING r.id, a.bank_sampah_id`,
        [now, new Date(now.getTime() - AUTO_RECEIVED_DAYS * DAY)],
      );
      for (const row of rows) {
        await recordEvent(tx, {
          name: 'payout.received',
          bankSampahId: row.bank_sampah_id,
          actorRole: 'system',
          at: now,
          properties: { payoutId: row.id, source: 'auto' },
        });
      }
      return rows.length;
    });

    // PAY-11: the operator after 3 days, once per request.
    const operatorAlerts = await withTransaction(pool, async (tx) => {
      const { rows } = await q<{ bank_sampah_id: string; payout_id: string }>(
        tx,
        `INSERT INTO ops_alerts (bank_sampah_id, payout_id, kind, details, created_at)
         SELECT a.bank_sampah_id, r.id, 'payout_overdue', jsonb_build_object('amount', r.amount), $1
         FROM payout_requests r JOIN ledger_accounts a ON a.id = r.account_id
         WHERE r.status = 'requested' AND r.created_at <= $2
         ON CONFLICT (kind, payout_id) WHERE payout_id IS NOT NULL DO NOTHING
         RETURNING bank_sampah_id, payout_id`,
        [now, new Date(now.getTime() - OPERATOR_ALERT_DAYS * DAY)],
      );
      // NOTIF-4: operators hear of overdue requests.
      for (const row of rows) {
        await notifyOperators(
          tx,
          row.bank_sampah_id,
          'ops_alert',
          {
            kind: 'payout_overdue',
            payoutId: row.payout_id,
          },
          now,
        );
      }
      return rows.length;
    });

    // PAY-11: the platform admin after 7 days, once per request.
    const adminAlerts = await withTransaction(pool, async (tx) => {
      const { rows } = await q<{ id: string; bank_sampah_id: string; amount: number }>(
        tx,
        `UPDATE payout_requests r SET admin_alerted_at = $1
         FROM ledger_accounts a
         WHERE a.id = r.account_id AND r.status = 'requested' AND r.created_at <= $2
           AND r.admin_alerted_at IS NULL
         RETURNING r.id, a.bank_sampah_id, r.amount`,
        [now, new Date(now.getTime() - ADMIN_ALERT_DAYS * DAY)],
      );
      for (const row of rows) {
        await q(
          tx,
          `INSERT INTO system_alerts (kind, severity, details, created_at)
           VALUES ('payout_overdue', 'warning', $1, $2)`,
          [
            JSON.stringify({
              payoutId: row.id,
              bankSampahId: row.bank_sampah_id,
              amount: row.amount,
            }),
            now,
          ],
        );
      }
      return rows.length;
    });

    return { received, operatorAlerts, adminAlerts };
  },
};
