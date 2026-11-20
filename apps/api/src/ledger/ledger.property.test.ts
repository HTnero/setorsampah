/**
 * Stage 1.6: random sequences of ledger operations, checked against a simple model after
 * every step. The invariants (DESIGN 5.4, PRD 9):
 * - each cached bucket equals the sum of its entries and matches the model
 * - no bucket is ever negative
 * - the reserved amount equals the open payout requests (checked by reconcileLedger)
 *
 * Runs are seeded, so a failure names the seed and step that reproduce it.
 */
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { appPool, closePools, resetDatabase } from '../../test/db';
import { createBank, createUser } from '../../test/fixtures';
import { one, q, withTransaction } from '../db/tx';
import {
  adjustBalance,
  creditPickup,
  LedgerError,
  markPayoutPaid,
  releasePayout,
  reservePayout,
  reversePayoutPaid,
} from './ledger';
import { reconcileLedger } from './reconcile';

beforeEach(resetDatabase);
afterAll(closePools);

const SEQUENCES = 30;
const STEPS = 25;

/** Small seeded random number generator (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Payout {
  id: string;
  amount: number;
}

interface Model {
  available: number;
  reserved: number;
  owed: number;
  open: Payout[];
  paid: Payout[];
}

function settleOwed(m: Model): void {
  const offset = Math.min(m.available, m.owed);
  m.available -= offset;
  m.owed -= offset;
}

type Step =
  | { op: 'credit'; gross: number; fee: number }
  | { op: 'reserve'; amount: number }
  | { op: 'release'; index: number }
  | { op: 'paid'; index: number }
  | { op: 'unpaid'; index: number }
  | { op: 'adjust'; amount: number };

function nextStep(random: () => number): Step {
  const int = (max: number) => Math.floor(random() * (max + 1));
  const pick = random();
  if (pick < 0.3) return { op: 'credit', gross: int(20000), fee: int(3000) };
  if (pick < 0.5) return { op: 'reserve', amount: 1 + int(15000) };
  if (pick < 0.6) return { op: 'release', index: int(5) };
  if (pick < 0.75) return { op: 'paid', index: int(5) };
  if (pick < 0.82) return { op: 'unpaid', index: int(5) };
  const amount = 1 + int(8000);
  return { op: 'adjust', amount: random() < 0.6 ? -amount : amount };
}

/** Applies a step to the model; returns the ledger error code it expects, if any. */
function applyToModel(m: Model, step: Step): string | null {
  switch (step.op) {
    case 'credit': {
      m.available += step.gross - Math.min(step.fee, step.gross);
      settleOwed(m);
      return null;
    }
    case 'reserve': {
      // One open request per depositor per bank sampah (PAY-12) is enforced by the
      // payout_requests table, not the ledger; the model only tries legal requests.
      if (m.open.length > 0) return 'SKIP';
      if (m.owed > 0) return 'OWED_OUTSTANDING';
      if (m.available < step.amount) return 'INSUFFICIENT_BALANCE';
      m.available -= step.amount;
      m.reserved += step.amount;
      m.open.push({ id: randomUUID(), amount: step.amount });
      return null;
    }
    case 'release':
    case 'paid': {
      const payout = m.open.splice(step.index % Math.max(m.open.length, 1), 1)[0];
      if (!payout) return 'SKIP';
      m.reserved -= payout.amount;
      if (step.op === 'release') m.available += payout.amount;
      else m.paid.push(payout);
      return null;
    }
    case 'unpaid': {
      if (m.open.length > 0) return 'SKIP';
      const payout = m.paid.splice(step.index % Math.max(m.paid.length, 1), 1)[0];
      if (!payout) return 'SKIP';
      m.reserved += payout.amount;
      m.open.push(payout);
      return null;
    }
    case 'adjust': {
      if (step.amount > 0) {
        m.available += step.amount;
        settleOwed(m);
      } else {
        const take = Math.min(m.available, -step.amount);
        m.available -= take;
        m.owed += -step.amount - take;
      }
      return null;
    }
  }
}

describe('ledger invariants under random operations', () => {
  it(`holds for ${SEQUENCES} random sequences of ${STEPS} steps`, async () => {
    for (let seed = 1; seed <= SEQUENCES; seed += 1) {
      await resetDatabase();
      await runSequence(seed);
    }
  }, 240_000);
});

async function runSequence(seed: number): Promise<void> {
  const random = rng(seed);
  const bankSampahId = await createBank(appPool());
  const depositorId = await createUser(appPool());
  const operatorId = await createUser(appPool(), 'Operator Uji');
  // Start with one credit so the account exists.
  const first = await withTransaction(appPool(), (tx) =>
    creditPickup(tx, { depositorId, bankSampahId, pickupId: randomUUID(), gross: 10000, fee: 0 }),
  );
  const accountId = first.account.id;
  const model: Model = { available: 10000, reserved: 0, owed: 0, open: [], paid: [] };

  for (let i = 0; i < STEPS; i += 1) {
    const step = nextStep(random);
    const before = structuredClone(model);
    const expected = applyToModel(model, step);
    if (expected === 'SKIP') continue;
    const where = `seed ${seed}, step ${i} (${JSON.stringify(step)})`;

    let actual: string | null = null;
    try {
      await withTransaction(appPool(), (tx) =>
        perform(tx, step, { before, model, accountId, depositorId, bankSampahId, operatorId }),
      );
    } catch (err) {
      if (!(err instanceof LedgerError)) throw new Error(`${where}: ${(err as Error).message}`);
      actual = err.ledgerCode;
    }
    if (expected !== null) Object.assign(model, before); // the step was refused
    expect(actual, where).toBe(expected);

    const { rows } = await q<{ available: number; reserved: number; owed: number }>(
      appPool(),
      'SELECT available, reserved, owed FROM ledger_accounts WHERE id = $1',
      [accountId],
    );
    expect(one(rows), where).toEqual({
      available: model.available,
      reserved: model.reserved,
      owed: model.owed,
    });
  }

  const report = await reconcileLedger(appPool());
  expect(report.discrepancies, `seed ${seed}: reconciliation`).toEqual([]);
}

interface StepContext {
  before: Model;
  model: Model;
  accountId: string;
  depositorId: string;
  bankSampahId: string;
  operatorId: string;
}

/** Performs the step on the real ledger, mirroring payout requests as the app will. */
async function perform(tx: PoolClient, step: Step, ctx: StepContext): Promise<void> {
  const { accountId, depositorId, bankSampahId, operatorId } = ctx;
  switch (step.op) {
    case 'credit':
      await creditPickup(tx, {
        depositorId,
        bankSampahId,
        pickupId: randomUUID(),
        gross: step.gross,
        fee: step.fee,
      });
      return;
    case 'reserve': {
      // The model already recorded the new request when it accepted the step.
      const payout = ctx.model.open.at(-1);
      const id =
        ctx.model.open.length > ctx.before.open.length && payout ? payout.id : randomUUID();
      await q(
        tx,
        `INSERT INTO payout_requests (id, account_id, amount, method, requested_by)
         VALUES ($1, $2, $3, 'cash', $4)`,
        [id, accountId, step.amount, depositorId],
      );
      await reservePayout(tx, { accountId, payoutId: id, amount: step.amount });
      return;
    }
    case 'release': {
      const payout = removed(ctx.before.open, ctx.model.open);
      await q(
        tx,
        `UPDATE payout_requests SET status = 'cancelled', cancelled_at = now() WHERE id = $1`,
        [payout.id],
      );
      await releasePayout(tx, { accountId, payoutId: payout.id, amount: payout.amount });
      return;
    }
    case 'paid': {
      const payout = removed(ctx.before.open, ctx.model.open);
      await q(
        tx,
        `UPDATE payout_requests SET status = 'paid', paid_at = now(), paid_by = $2,
           slip_photo_key = 'test/slip.jpg' WHERE id = $1`,
        [payout.id, operatorId],
      );
      await markPayoutPaid(tx, { accountId, payoutId: payout.id, amount: payout.amount });
      return;
    }
    case 'unpaid': {
      const payout = removed(ctx.before.paid, ctx.model.paid);
      await q(tx, `UPDATE payout_requests SET status = 'requested' WHERE id = $1`, [payout.id]);
      await reversePayoutPaid(tx, {
        accountId,
        payoutId: payout.id,
        amount: payout.amount,
        reason: 'Salah tandai (uji)',
      });
      return;
    }
    case 'adjust':
      await adjustBalance(tx, {
        accountId,
        amount: step.amount,
        reason: 'Penyesuaian uji',
        referenceType: 'dispute',
        referenceId: randomUUID(),
        createdBy: null,
      });
      return;
  }
}

/** The payout that was in `before` but is no longer in `after`. */
function removed(before: Payout[], after: Payout[]): Payout {
  const gone = before.find((p) => !after.some((a) => a.id === p.id));
  if (!gone) throw new Error('model and test are out of step');
  return gone;
}
