/** Stage 1.6: the daily ledger check and the job that runs it (PRD 9, DESIGN 5.8). */
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { appPool, closePools, ownerPool, resetDatabase } from '../../test/db';
import { createBank, createUser } from '../../test/fixtures';
import { one, q, withTransaction } from '../db/tx';
import { reconcileLedgerJob } from '../jobs';
import { runDueJobs } from '../jobs/scheduler';
import { creditPickup, reservePayout } from './ledger';
import { reconcileLedger } from './reconcile';

beforeEach(resetDatabase);
afterAll(closePools);

const silent = pino({ level: 'silent' });
const AFTER_0030_WIB = new Date('2026-11-20T03:00:00Z'); // 10:00 WIB

async function creditedAccount(gross = 10000): Promise<string> {
  const bankSampahId = await createBank(appPool());
  const depositorId = await createUser(appPool());
  const result = await withTransaction(appPool(), (tx) =>
    creditPickup(tx, { depositorId, bankSampahId, pickupId: randomUUID(), gross, fee: 0 }),
  );
  return result.account.id;
}

describe('reconcileLedger', () => {
  it('finds nothing wrong in a ledger built through the ledger functions', async () => {
    await creditedAccount();
    await creditedAccount(2500);
    expect(await reconcileLedger(appPool())).toEqual({ accountsChecked: 2, discrepancies: [] });
  });

  it('reports a cached balance that differs from its entries', async () => {
    const accountId = await creditedAccount();
    await q(ownerPool(), 'UPDATE ledger_accounts SET available = available + 1 WHERE id = $1', [
      accountId,
    ]);
    const { discrepancies } = await reconcileLedger(appPool());
    expect(discrepancies).toEqual([
      {
        accountId,
        kind: 'bucket_mismatch',
        cached: { available: 10001, reserved: 0, owed: 0 },
        expected: { available: 10000, reserved: 0, owed: 0 },
      },
    ]);
  });

  it('reports reserved money with no open payout request behind it', async () => {
    const accountId = await creditedAccount();
    await withTransaction(appPool(), (tx) =>
      reservePayout(tx, { accountId, payoutId: randomUUID(), amount: 4000 }),
    );
    const { discrepancies } = await reconcileLedger(appPool());
    expect(discrepancies).toEqual([
      {
        accountId,
        kind: 'reserved_mismatch',
        cached: { reserved: 4000 },
        expected: { reserved: 0 },
      },
    ]);
  });
});

describe('reconcile-ledger job', () => {
  it('raises a critical alert when it finds a difference', async () => {
    const accountId = await creditedAccount();
    await q(ownerPool(), 'UPDATE ledger_accounts SET available = 0 WHERE id = $1', [accountId]);

    const outcomes = await runDueJobs(appPool(), [reconcileLedgerJob], silent, AFTER_0030_WIB);
    expect(outcomes).toEqual([
      {
        job: 'reconcile-ledger',
        runKey: '2026-11-20',
        status: 'ok',
        details: { accountsChecked: 1, discrepancies: 1 },
      },
    ]);
    const { rows } = await q<{ kind: string; severity: string }>(
      appPool(),
      'SELECT kind, severity FROM system_alerts',
    );
    expect(rows).toEqual([{ kind: 'ledger_mismatch', severity: 'critical' }]);
  });

  it('runs once a day, from 00:30 WIB', async () => {
    const before = new Date('2026-11-19T17:20:00Z'); // 00:20 WIB on the 20th
    expect(await runDueJobs(appPool(), [reconcileLedgerJob], silent, before)).toEqual([]);

    expect(await runDueJobs(appPool(), [reconcileLedgerJob], silent, AFTER_0030_WIB)).toHaveLength(
      1,
    );
    expect(await runDueJobs(appPool(), [reconcileLedgerJob], silent, AFTER_0030_WIB)).toEqual([]);

    const nextDay = new Date('2026-11-21T03:00:00Z');
    const [outcome] = await runDueJobs(appPool(), [reconcileLedgerJob], silent, nextDay);
    expect(outcome?.runKey).toBe('2026-11-21');
  });
});

describe('runDueJobs', () => {
  it('retries a failed run up to 3 times, then stops', async () => {
    let calls = 0;
    const flaky = {
      name: 'flaky-test-job',
      runKey: () => 'k1',
      run: async () => {
        calls += 1;
        throw new Error('boom');
      },
    };
    for (let i = 0; i < 5; i += 1) await runDueJobs(appPool(), [flaky], silent);
    expect(calls).toBe(3);
    const { rows } = await q<{ status: string; attempts: number }>(
      appPool(),
      `SELECT status, attempts FROM job_runs WHERE job = 'flaky-test-job'`,
    );
    expect(one(rows)).toEqual({ status: 'failed', attempts: 3 });
  });
});
