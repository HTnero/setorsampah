import { q, withTransaction } from '../db/tx';
import { anonymizeUser } from '../identity/users';
import { reconcileLedger } from '../ledger/reconcile';
import { dailyAt, type Job } from './scheduler';

/** Ledger reconciliation, daily from 00:30 WIB (PRD 9, DESIGN 5.8). */
export const reconcileLedgerJob: Job = {
  name: 'reconcile-ledger',
  runKey: dailyAt('00:30', 'Asia/Jakarta'),
  async run({ pool, log }) {
    const { accountsChecked, discrepancies } = await reconcileLedger(pool);
    if (discrepancies.length > 0) {
      await q(
        pool,
        `INSERT INTO system_alerts (kind, severity, details) VALUES ('ledger_mismatch', 'critical', $1)`,
        [JSON.stringify({ discrepancies })],
      );
      log.error({ discrepancies: discrepancies.length }, 'ledger reconciliation found differences');
    }
    return { accountsChecked, discrepancies: discrepancies.length };
  },
};

/**
 * Minors whose guardian hasn't consented within 7 days: their details are removed
 * (DESIGN 8.2). Daily from 01:00 WIB.
 */
export const GUARDIAN_CONSENT_DAYS = 7;
export const guardianConsentCleanupJob: Job = {
  name: 'guardian-consent-cleanup',
  runKey: dailyAt('01:00', 'Asia/Jakarta'),
  async run({ pool, now }) {
    const cutoff = new Date(now.getTime() - GUARDIAN_CONSENT_DAYS * 24 * 60 * 60_000);
    const { rows } = await q<{ id: string }>(
      pool,
      `SELECT id FROM users WHERE status = 'pending_guardian_consent' AND created_at < $1`,
      [cutoff],
    );
    for (const row of rows) {
      await withTransaction(pool, (tx) => anonymizeUser(tx, row.id, now));
    }
    return { removed: rows.length };
  },
};

/** Every job the worker runs. Phases 3 to 6 add the rest of DESIGN 5.8. */
export const ALL_JOBS: readonly Job[] = [reconcileLedgerJob, guardianConsentCleanupJob];
