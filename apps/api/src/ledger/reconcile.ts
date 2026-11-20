/**
 * Daily ledger check (PRD 9, DESIGN 5.4): every cached bucket must equal the sum of its
 * entries, and every account's reserved amount must equal its open payout requests.
 * Differences are reported, never corrected automatically.
 */
import { one, q, type Db } from '../db/tx';

export interface Discrepancy {
  accountId: string;
  kind: 'bucket_mismatch' | 'reserved_mismatch';
  cached: Record<string, number>;
  expected: Record<string, number>;
}

export async function reconcileLedger(
  db: Db,
): Promise<{ accountsChecked: number; discrepancies: Discrepancy[] }> {
  const buckets = await q<{
    id: string;
    available: number;
    reserved: number;
    owed: number;
    sum_available: number;
    sum_reserved: number;
    sum_owed: number;
  }>(
    db,
    `SELECT a.id, a.available, a.reserved, a.owed,
            COALESCE(e.sum_available, 0)::bigint AS sum_available,
            COALESCE(e.sum_reserved, 0)::bigint AS sum_reserved,
            COALESCE(e.sum_owed, 0)::bigint AS sum_owed
     FROM ledger_accounts a
     LEFT JOIN (
       SELECT account_id,
              SUM(amount) FILTER (WHERE bucket = 'available') AS sum_available,
              SUM(amount) FILTER (WHERE bucket = 'reserved') AS sum_reserved,
              SUM(amount) FILTER (WHERE bucket = 'owed') AS sum_owed
       FROM ledger_entries
       GROUP BY account_id
     ) e ON e.account_id = a.id
     WHERE a.available <> COALESCE(e.sum_available, 0)
        OR a.reserved <> COALESCE(e.sum_reserved, 0)
        OR a.owed <> COALESCE(e.sum_owed, 0)`,
  );

  const reserved = await q<{ id: string; reserved: number; open_total: number }>(
    db,
    `SELECT a.id, a.reserved, COALESCE(SUM(p.amount), 0)::bigint AS open_total
     FROM ledger_accounts a
     LEFT JOIN payout_requests p ON p.account_id = a.id AND p.status = 'requested'
     GROUP BY a.id, a.reserved
     HAVING a.reserved <> COALESCE(SUM(p.amount), 0)`,
  );

  const total = one(
    (await q<{ count: number }>(db, 'SELECT count(*)::bigint AS count FROM ledger_accounts')).rows,
  ).count;

  const discrepancies: Discrepancy[] = [
    ...buckets.rows.map((row): Discrepancy => ({
      accountId: row.id,
      kind: 'bucket_mismatch',
      cached: { available: row.available, reserved: row.reserved, owed: row.owed },
      expected: { available: row.sum_available, reserved: row.sum_reserved, owed: row.sum_owed },
    })),
    ...reserved.rows.map((row): Discrepancy => ({
      accountId: row.id,
      kind: 'reserved_mismatch',
      cached: { reserved: row.reserved },
      expected: { reserved: row.open_total },
    })),
  ];
  return { accountsChecked: total, discrepancies };
}
