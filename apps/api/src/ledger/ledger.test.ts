/** Stage 1.5: ledger operations (DESIGN 5.4, PRD 8.4 and 8.5). */
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { appPool, closePools, resetDatabase } from '../../test/db';
import { createAccount, createBank, createUser } from '../../test/fixtures';
import { q, withTransaction } from '../db/tx';
import {
  adjustBalance,
  creditPickup,
  LedgerError,
  markPayoutPaid,
  releasePayout,
  reservePayout,
  reversePayoutPaid,
  type LedgerAccount,
} from './ledger';

beforeEach(resetDatabase);
afterAll(closePools);

function tx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return withTransaction(appPool(), fn);
}

async function balances(accountId: string) {
  const { rows } = await q<{ available: number; reserved: number; owed: number }>(
    appPool(),
    'SELECT available, reserved, owed FROM ledger_accounts WHERE id = $1',
    [accountId],
  );
  return rows[0];
}

async function entries(accountId: string) {
  const { rows } = await q<{ type: string; bucket: string; amount: number }>(
    appPool(),
    'SELECT type, bucket, amount FROM ledger_entries WHERE account_id = $1 ORDER BY id',
    [accountId],
  );
  return rows;
}

async function sumsMatch(account: LedgerAccount): Promise<void> {
  const { rows } = await q<{ bucket: string; total: number }>(
    appPool(),
    'SELECT bucket, SUM(amount)::bigint AS total FROM ledger_entries WHERE account_id = $1 GROUP BY bucket',
    [account.id],
  );
  const sum = (bucket: string) => rows.find((row) => row.bucket === bucket)?.total ?? 0;
  expect({ available: sum('available'), reserved: sum('reserved'), owed: sum('owed') }).toEqual({
    available: account.available,
    reserved: account.reserved,
    owed: account.owed,
  });
}

async function ledgerCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (err) {
    if (err instanceof LedgerError) return err.ledgerCode;
    throw err;
  }
}

async function fundedAccount(amount: number) {
  const bankSampahId = await createBank(appPool());
  const depositorId = await createUser(appPool());
  const credit = await tx((t) =>
    creditPickup(t, { depositorId, bankSampahId, pickupId: randomUUID(), gross: amount, fee: 0 }),
  );
  return { bankSampahId, depositorId, accountId: credit.account.id };
}

describe('creditPickup', () => {
  it('credits the PRD 8.4 example: gross Rp 9.125, fee Rp 2.000, net Rp 7.125', async () => {
    const bankSampahId = await createBank(appPool());
    const depositorId = await createUser(appPool());
    const result = await tx((t) =>
      creditPickup(t, {
        depositorId,
        bankSampahId,
        pickupId: randomUUID(),
        gross: 9125,
        fee: 2000,
      }),
    );
    expect(result.net).toBe(7125);
    expect(result.account.available).toBe(7125);
    expect(await entries(result.account.id)).toEqual([
      { type: 'pickup_credit', bucket: 'available', amount: 9125 },
      { type: 'pickup_fee', bucket: 'available', amount: -2000 },
    ]);
    await sumsMatch(result.account);
  });

  it('leaves the balance unchanged when the gross is below the fee (PRD 8.4)', async () => {
    const { accountId, depositorId, bankSampahId } = await fundedAccount(5000);
    const result = await tx((t) =>
      creditPickup(t, {
        depositorId,
        bankSampahId,
        pickupId: randomUUID(),
        gross: 1500,
        fee: 2000,
      }),
    );
    expect(result.net).toBe(0);
    expect(result.feeCharged).toBe(1500);
    expect(await balances(accountId)).toEqual({ available: 5000, reserved: 0, owed: 0 });
  });

  it('posts no fee line when the fee is Rp 0', async () => {
    const { accountId } = await fundedAccount(4000);
    expect(await entries(accountId)).toEqual([
      { type: 'pickup_credit', bucket: 'available', amount: 4000 },
    ]);
  });

  it('credits a pickup only once', async () => {
    const bankSampahId = await createBank(appPool());
    const depositorId = await createUser(appPool());
    const pickupId = randomUUID();
    const credit = () =>
      tx((t) => creditPickup(t, { depositorId, bankSampahId, pickupId, gross: 1000, fee: 0 }));
    await credit();
    await expect(credit()).rejects.toMatchObject({ code: '23505' });
  });

  it('keeps separate balances per bank sampah (BAL-1)', async () => {
    const depositorId = await createUser(appPool());
    const a = await createBank(appPool(), 'Bank A');
    const b = await createBank(appPool(), 'Bank B');
    const ra = await tx((t) =>
      creditPickup(t, {
        depositorId,
        bankSampahId: a,
        pickupId: randomUUID(),
        gross: 3000,
        fee: 0,
      }),
    );
    const rb = await tx((t) =>
      creditPickup(t, { depositorId, bankSampahId: b, pickupId: randomUUID(), gross: 500, fee: 0 }),
    );
    expect(ra.account.id).not.toBe(rb.account.id);
    expect(ra.account.available).toBe(3000);
    expect(rb.account.available).toBe(500);
  });
});

describe('payouts', () => {
  it('reserves, releases and pays (PRD 8.5)', async () => {
    const { accountId } = await fundedAccount(50000);
    const payoutId = randomUUID();

    const reserved = await tx((t) => reservePayout(t, { accountId, payoutId, amount: 20000 }));
    expect(reserved.account).toMatchObject({ available: 30000, reserved: 20000 });

    const released = await tx((t) => releasePayout(t, { accountId, payoutId, amount: 20000 }));
    expect(released.account).toMatchObject({ available: 50000, reserved: 0 });

    const second = randomUUID();
    await tx((t) => reservePayout(t, { accountId, payoutId: second, amount: 10000 }));
    const paid = await tx((t) => markPayoutPaid(t, { accountId, payoutId: second, amount: 10000 }));
    expect(paid.account).toMatchObject({ available: 40000, reserved: 0, owed: 0 });
    await sumsMatch(paid.account);
  });

  it('refuses more than the available balance (PRD 8.5: Rp 60.000 of Rp 50.000)', async () => {
    const { accountId } = await fundedAccount(50000);
    expect(
      await ledgerCode(
        tx((t) => reservePayout(t, { accountId, payoutId: randomUUID(), amount: 60000 })),
      ),
    ).toBe('INSUFFICIENT_BALANCE');
    expect(await balances(accountId)).toEqual({ available: 50000, reserved: 0, owed: 0 });
  });

  it('holds the money again when an admin reverses a mistaken Paid (D-7)', async () => {
    const { accountId } = await fundedAccount(20000);
    const payoutId = randomUUID();
    await tx((t) => reservePayout(t, { accountId, payoutId, amount: 20000 }));
    await tx((t) => markPayoutPaid(t, { accountId, payoutId, amount: 20000 }));
    expect(
      await ledgerCode(tx((t) => reversePayoutPaid(t, { accountId, payoutId, amount: 20000 }))),
    ).toBe('REASON_REQUIRED');
    const reversed = await tx((t) =>
      reversePayoutPaid(t, { accountId, payoutId, amount: 20000, reason: 'Salah tandai' }),
    );
    expect(reversed.account).toMatchObject({ available: 0, reserved: 20000 });
  });

  it('gives each of several simultaneous requests a fair share, never more', async () => {
    const { accountId } = await fundedAccount(10000);
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        tx((t) => reservePayout(t, { accountId, payoutId: randomUUID(), amount: 1000 })),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
    expect(await balances(accountId)).toEqual({ available: 0, reserved: 10000, owed: 0 });
  });
});

describe('adjustments and what is owed (BAL-5, PRD 7.3, D-4)', () => {
  it('needs a reason', async () => {
    const { accountId } = await createAccount(appPool());
    expect(
      await ledgerCode(
        tx((t) =>
          adjustBalance(t, {
            accountId,
            amount: 1000,
            reason: '  ',
            referenceType: 'dispute',
            referenceId: randomUUID(),
            createdBy: null,
          }),
        ),
      ),
    ).toBe('REASON_REQUIRED');
  });

  it('takes the balance to zero and records the rest as owed, then blocks payouts', async () => {
    const { accountId, depositorId, bankSampahId } = await fundedAccount(3000);
    const adjusted = await tx((t) =>
      adjustBalance(t, {
        accountId,
        amount: -5000,
        reason: 'Sengketa dimenangkan bank sampah',
        referenceType: 'dispute',
        referenceId: randomUUID(),
        createdBy: null,
      }),
    );
    expect(adjusted.account).toMatchObject({ available: 0, owed: 2000 });

    expect(
      await ledgerCode(
        tx((t) => reservePayout(t, { accountId, payoutId: randomUUID(), amount: 1000 })),
      ),
    ).toBe('OWED_OUTSTANDING');

    // The next pickup pays down what is owed first.
    const credit = await tx((t) =>
      creditPickup(t, { depositorId, bankSampahId, pickupId: randomUUID(), gross: 3500, fee: 0 }),
    );
    expect(credit.owedOffset).toBe(2000);
    expect(credit.account).toMatchObject({ available: 1500, owed: 0 });
    await sumsMatch(credit.account);
  });
});
