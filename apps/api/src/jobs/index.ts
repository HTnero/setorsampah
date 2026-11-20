import { q } from '../db/tx';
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

/** Every job the worker runs. Phases 3 to 6 add the rest of DESIGN 5.8. */
export const ALL_JOBS: readonly Job[] = [reconcileLedgerJob];
