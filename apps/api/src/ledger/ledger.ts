/**
 * The ledger (DESIGN 5.4). Each depositor has one account per bank sampah with three
 * buckets: available (can be requested), reserved (held for an open payout request) and
 * owed (what the depositor owes after a dispute went against them).
 *
 * Every change is a set of append-only entries posted in one transaction, with the
 * account row locked, so two changes to the same account never interleave. The cached
 * bucket columns are updated in the same transaction and can never go below zero.
 *
 * All functions take a transaction client: call them inside withTransaction().
 */
import type { PoolClient } from 'pg';
import { chargedFee, type LedgerBucket, type LedgerEntryType } from '@setorsampah/shared';
import { one, q } from '../db/tx';
import { AppError } from '../lib/errors';
import { uuidv7 } from '../lib/uuid';

export interface LedgerAccount {
  id: string;
  depositorId: string;
  bankSampahId: string;
  available: number;
  reserved: number;
  owed: number;
  version: number;
}

export type LedgerErrorCode =
  | 'ACCOUNT_NOT_FOUND'
  | 'INSUFFICIENT_BALANCE'
  | 'OWED_OUTSTANDING'
  | 'INVALID_AMOUNT'
  | 'REASON_REQUIRED';

export class LedgerError extends AppError {
  readonly ledgerCode: LedgerErrorCode;

  constructor(code: LedgerErrorCode, details: Record<string, unknown> = {}) {
    const status = code === 'ACCOUNT_NOT_FOUND' ? 404 : code === 'INVALID_AMOUNT' ? 400 : 409;
    super(status, code, `ledger.${code.toLowerCase()}`, details);
    this.name = 'LedgerError';
    this.ledgerCode = code;
  }
}

export type ReferenceType = 'pickup' | 'payout' | 'dispute';

export interface PostResult {
  txnId: string;
  account: LedgerAccount;
  entries: number;
}

interface Line {
  type: LedgerEntryType;
  bucket: LedgerBucket;
  amount: number;
}

interface Meta {
  referenceType: ReferenceType;
  referenceId: string;
  reason?: string | null;
  createdBy?: string | null;
}

interface AccountRow {
  id: string;
  depositor_id: string;
  bank_sampah_id: string;
  available: number;
  reserved: number;
  owed: number;
  version: number;
}

const ACCOUNT_COLUMNS = 'id, depositor_id, bank_sampah_id, available, reserved, owed, version';

function toAccount(row: AccountRow): LedgerAccount {
  return {
    id: row.id,
    depositorId: row.depositor_id,
    bankSampahId: row.bank_sampah_id,
    available: row.available,
    reserved: row.reserved,
    owed: row.owed,
    version: row.version,
  };
}

function assertAmount(value: number, label: string, { allowZero = false } = {}): void {
  if (!Number.isSafeInteger(value) || value < 0 || (!allowZero && value === 0)) {
    throw new LedgerError('INVALID_AMOUNT', { [label]: value });
  }
}

/** The depositor's account at this bank sampah, created if missing, locked for this transaction. */
export async function ensureAccount(
  tx: PoolClient,
  depositorId: string,
  bankSampahId: string,
): Promise<LedgerAccount> {
  await q(
    tx,
    `INSERT INTO ledger_accounts (depositor_id, bank_sampah_id) VALUES ($1, $2)
     ON CONFLICT (depositor_id, bank_sampah_id) DO NOTHING`,
    [depositorId, bankSampahId],
  );
  const { rows } = await q<AccountRow>(
    tx,
    `SELECT ${ACCOUNT_COLUMNS} FROM ledger_accounts
     WHERE depositor_id = $1 AND bank_sampah_id = $2 FOR UPDATE`,
    [depositorId, bankSampahId],
  );
  return toAccount(one(rows, 'ledger account'));
}

/** An existing account, locked for this transaction. */
export async function lockAccount(tx: PoolClient, accountId: string): Promise<LedgerAccount> {
  const { rows } = await q<AccountRow>(
    tx,
    `SELECT ${ACCOUNT_COLUMNS} FROM ledger_accounts WHERE id = $1 FOR UPDATE`,
    [accountId],
  );
  const row = rows[0];
  if (!row) throw new LedgerError('ACCOUNT_NOT_FOUND', { accountId });
  return toAccount(row);
}

/** Lines that use the available balance to pay down what is owed (DESIGN D-4). */
function owedOffset(availableAfter: number, owed: number): Line[] {
  const amount = Math.min(availableAfter, owed);
  if (amount <= 0) return [];
  return [
    { type: 'owed_offset', bucket: 'available', amount: -amount },
    { type: 'owed_offset', bucket: 'owed', amount: -amount },
  ];
}

async function post(
  tx: PoolClient,
  account: LedgerAccount,
  lines: Line[],
  meta: Meta,
): Promise<PostResult> {
  const txnId = uuidv7();
  const balances: Record<LedgerBucket, number> = {
    available: account.available,
    reserved: account.reserved,
    owed: account.owed,
  };
  const effective = lines.filter((line) => line.amount !== 0);

  for (const line of effective) {
    if (!Number.isSafeInteger(line.amount)) {
      throw new LedgerError('INVALID_AMOUNT', { amount: line.amount });
    }
    balances[line.bucket] += line.amount;
    if (balances[line.bucket] < 0) {
      throw new LedgerError('INSUFFICIENT_BALANCE', {
        bucket: line.bucket,
        balance: balances[line.bucket] - line.amount,
        amount: -line.amount,
      });
    }
    await q(
      tx,
      `INSERT INTO ledger_entries
         (account_id, txn_id, type, bucket, amount, bucket_balance_after,
          reference_type, reference_id, reason, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        account.id,
        txnId,
        line.type,
        line.bucket,
        line.amount,
        balances[line.bucket],
        meta.referenceType,
        meta.referenceId,
        meta.reason ?? null,
        meta.createdBy ?? null,
      ],
    );
  }

  if (effective.length === 0) return { txnId, account, entries: 0 };

  const { rows } = await q<AccountRow>(
    tx,
    `UPDATE ledger_accounts
     SET available = $2, reserved = $3, owed = $4, version = version + 1, updated_at = now()
     WHERE id = $1
     RETURNING ${ACCOUNT_COLUMNS}`,
    [account.id, balances.available, balances.reserved, balances.owed],
  );
  return { txnId, account: toAccount(one(rows, 'ledger account')), entries: effective.length };
}

// --- Operations ---------------------------------------------------------------

export interface PickupCredit {
  depositorId: string;
  bankSampahId: string;
  pickupId: string;
  gross: number;
  fee: number;
  createdBy?: string | null;
}

/**
 * Credits a completed pickup (WEIGH-11): the gross value, then the pickup fee capped at
 * the gross (D-3), so a pickup never lowers a balance (PRICE-8). Anything owed is paid
 * down from the result (D-4).
 */
export async function creditPickup(
  tx: PoolClient,
  credit: PickupCredit,
): Promise<PostResult & { net: number; feeCharged: number; owedOffset: number }> {
  assertAmount(credit.gross, 'gross', { allowZero: true });
  assertAmount(credit.fee, 'fee', { allowZero: true });
  const account = await ensureAccount(tx, credit.depositorId, credit.bankSampahId);
  const feeCharged = chargedFee(credit.gross, credit.fee);
  const net = credit.gross - feeCharged;
  const offset = owedOffset(account.available + net, account.owed);
  const result = await post(
    tx,
    account,
    [
      { type: 'pickup_credit', bucket: 'available', amount: credit.gross },
      { type: 'pickup_fee', bucket: 'available', amount: -feeCharged },
      ...offset,
    ],
    { referenceType: 'pickup', referenceId: credit.pickupId, createdBy: credit.createdBy },
  );
  return { ...result, net, feeCharged, owedOffset: offset[0] ? -offset[0].amount : 0 };
}

export interface PayoutMovement {
  accountId: string;
  payoutId: string;
  amount: number;
  createdBy?: string | null;
  reason?: string | null;
}

/** Holds money for a new payout request (PAY-5). Refused while anything is owed (PAY-13). */
export async function reservePayout(tx: PoolClient, m: PayoutMovement): Promise<PostResult> {
  assertAmount(m.amount, 'amount');
  const account = await lockAccount(tx, m.accountId);
  if (account.owed > 0) throw new LedgerError('OWED_OUTSTANDING', { owed: account.owed });
  if (account.available < m.amount) {
    throw new LedgerError('INSUFFICIENT_BALANCE', {
      bucket: 'available',
      balance: account.available,
      amount: m.amount,
    });
  }
  return post(
    tx,
    account,
    [
      { type: 'payout_reserve', bucket: 'available', amount: -m.amount },
      { type: 'payout_reserve', bucket: 'reserved', amount: m.amount },
    ],
    { referenceType: 'payout', referenceId: m.payoutId, createdBy: m.createdBy },
  );
}

/** Returns a cancelled request's money to the available balance (PAY-6). */
export async function releasePayout(tx: PoolClient, m: PayoutMovement): Promise<PostResult> {
  assertAmount(m.amount, 'amount');
  const account = await lockAccount(tx, m.accountId);
  return post(
    tx,
    account,
    [
      { type: 'payout_release', bucket: 'reserved', amount: -m.amount },
      { type: 'payout_release', bucket: 'available', amount: m.amount },
    ],
    { referenceType: 'payout', referenceId: m.payoutId, createdBy: m.createdBy, reason: m.reason },
  );
}

/** The bank sampah has paid the request outside the app (D-5). */
export async function markPayoutPaid(tx: PoolClient, m: PayoutMovement): Promise<PostResult> {
  assertAmount(m.amount, 'amount');
  const account = await lockAccount(tx, m.accountId);
  return post(tx, account, [{ type: 'payout_paid', bucket: 'reserved', amount: -m.amount }], {
    referenceType: 'payout',
    referenceId: m.payoutId,
    createdBy: m.createdBy,
  });
}

/** An admin reverses a Paid marked by mistake; the money is held again (D-7). */
export async function reversePayoutPaid(tx: PoolClient, m: PayoutMovement): Promise<PostResult> {
  assertAmount(m.amount, 'amount');
  if (!m.reason?.trim()) throw new LedgerError('REASON_REQUIRED');
  const account = await lockAccount(tx, m.accountId);
  return post(tx, account, [{ type: 'payout_unpaid', bucket: 'reserved', amount: m.amount }], {
    referenceType: 'payout',
    referenceId: m.payoutId,
    createdBy: m.createdBy,
    reason: m.reason,
  });
}

export interface Adjustment {
  accountId: string;
  /** Positive adds to the depositor's balance; negative takes from it. */
  amount: number;
  reason: string;
  referenceType: ReferenceType;
  referenceId: string;
  createdBy: string | null;
}

/**
 * An admin adjustment with a reason and a reference (BAL-5). Taking more than is
 * available brings the balance to zero and records the rest as owed (PRD 7.3, D-4).
 */
export async function adjustBalance(tx: PoolClient, a: Adjustment): Promise<PostResult> {
  if (!Number.isSafeInteger(a.amount) || a.amount === 0) {
    throw new LedgerError('INVALID_AMOUNT', { amount: a.amount });
  }
  if (!a.reason.trim()) throw new LedgerError('REASON_REQUIRED');
  const account = await lockAccount(tx, a.accountId);
  const meta: Meta = {
    referenceType: a.referenceType,
    referenceId: a.referenceId,
    reason: a.reason,
    createdBy: a.createdBy,
  };

  if (a.amount > 0) {
    return post(
      tx,
      account,
      [
        { type: 'adjustment', bucket: 'available', amount: a.amount },
        ...owedOffset(account.available + a.amount, account.owed),
      ],
      meta,
    );
  }

  const take = Math.min(account.available, -a.amount);
  const remainder = -a.amount - take;
  return post(
    tx,
    account,
    [
      { type: 'adjustment', bucket: 'available', amount: -take },
      { type: 'adjustment', bucket: 'owed', amount: remainder },
    ],
    meta,
  );
}
