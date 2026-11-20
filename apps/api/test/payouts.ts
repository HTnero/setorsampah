/** Balances and payout requests for the phase 5 tests. */
import { randomUUID } from 'node:crypto';
import { creditPickup } from '../src/ledger/ledger';
import { q, withTransaction } from '../src/db/tx';
import { registerDepositor, type Client, type TestApp } from './app';
import { operatorOf, setupBank, userIdOf, type TestBank } from './booking';

export const PIN = '482916';

export interface Wallet {
  bank: TestBank;
  depositor: Client;
  depositorId: string;
  operator: Client;
  operatorId: string;
}

/**
 * A bank sampah offering cash, e-wallet and bank transfer, a depositor and an operator.
 * `balance` is credited as a pickup worth that much plus the Rp 2.000 fee.
 */
export async function wallet(t: TestApp, balance = 50_000, suffix = '1'): Promise<Wallet> {
  const bank = await setupBank(t);
  await q(
    t.services.pool,
    `UPDATE bank_sampah SET payout_methods = ARRAY['cash', 'ewallet', 'bank'],
       payout_note = 'Transfer dipotong biaya admin Rp 2.500' WHERE id = $1`,
    [bank.id],
  );
  const depositor = await registerDepositor(t, `08120008${suffix.padStart(4, '0')}`, { pin: PIN });
  const depositorId = await userIdOf(depositor);
  const operator = await operatorOf(t, bank.id, `08120009${suffix.padStart(4, '0')}`);
  const operatorId = await userIdOf(operator);
  if (balance > 0) await credit(t, depositorId, bank.id, balance);
  return { bank, depositor, depositorId, operator, operatorId };
}

/** Credits a net amount as if a pickup had completed. */
export async function credit(
  t: TestApp,
  depositorId: string,
  bankSampahId: string,
  net: number,
): Promise<void> {
  await withTransaction(t.services.pool, (tx) =>
    creditPickup(tx, {
      depositorId,
      bankSampahId,
      pickupId: randomUUID(),
      gross: net + 2000,
      fee: 2000,
    }),
  );
}

export async function request(
  w: Wallet,
  amount: number,
  method: 'cash' | 'ewallet' | 'bank' = 'cash',
  pin = PIN,
) {
  return w.depositor.post('/v1/payouts', { bankSampahId: w.bank.id, amount, method, pin });
}

/** The depositor's buckets with this bank sampah, straight from the account row. */
export async function buckets(
  t: TestApp,
  w: Wallet,
): Promise<{ available: number; reserved: number; owed: number }> {
  const { rows } = await q<{ available: number; reserved: number; owed: number }>(
    t.services.pool,
    `SELECT available, reserved, owed FROM ledger_accounts WHERE depositor_id = $1 AND bank_sampah_id = $2`,
    [w.depositorId, w.bank.id],
  );
  return rows[0] ?? { available: 0, reserved: 0, owed: 0 };
}

/** Each bucket as the sum of its ledger entries. */
export async function ledgerSums(
  t: TestApp,
  w: Wallet,
): Promise<{ available: number; reserved: number; owed: number }> {
  const { rows } = await q<{ bucket: string; total: number }>(
    t.services.pool,
    `SELECT e.bucket, SUM(e.amount)::bigint AS total FROM ledger_entries e
     JOIN ledger_accounts a ON a.id = e.account_id
     WHERE a.depositor_id = $1 AND a.bank_sampah_id = $2 GROUP BY e.bucket`,
    [w.depositorId, w.bank.id],
  );
  const sum = (bucket: string) => rows.find((row) => row.bucket === bucket)?.total ?? 0;
  return { available: sum('available'), reserved: sum('reserved'), owed: sum('owed') };
}

/** A tiny JPEG-looking body for slip uploads. */
export const SLIP = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
