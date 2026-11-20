/**
 * Balances and payouts (PRD 4.7, 4.8, 8.5; DESIGN 5.4, 5.5): the depositor's balances
 * and history, payout account, requests with the PIN, Received or Not received; the
 * operator's queue with the in-person and transfer checks; admin reversal (D-7) and a
 * cash request on behalf of a suspended depositor (D-8).
 */
import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { isMinor, localDate, maskPhone } from '@setorsampah/shared';
import { q, withTransaction, type Db } from '../db/tx';
import { openDispute } from '../disputes/routes';
import { actorOf, parse, requireAuth, type AuthContext } from '../http/auth';
import type { Services } from '../http/services';
import { verifyUserPin } from '../identity/pin';
import {
  ensureAccount,
  markPayoutPaid,
  releasePayout,
  reservePayout,
  reversePayoutPaid,
} from '../ledger/ledger';
import { recordEvent } from '../lib/analytics';
import { writeAudit } from '../lib/audit';
import { AppError } from '../lib/errors';
import { authorize } from '../lib/policy';
import { uuidv7 } from '../lib/uuid';
import { enqueueNotification } from '../notify/outbox';

const idParams = z.object({ id: z.string().uuid() });

export interface PayoutRow {
  id: string;
  account_id: string;
  amount: number;
  method: 'cash' | 'ewallet' | 'bank';
  account_snapshot_ciphertext: string | null;
  status: 'requested' | 'paid' | 'received' | 'cancelled';
  paid_at: Date | null;
  transfer_date: string | null;
  transfer_reference: string | null;
  slip_photo_key: string | null;
  received_at: Date | null;
  received_source: string | null;
  cancel_reason: string | null;
  created_at: Date;
  depositor_id: string;
  bank_sampah_id: string;
  bank_name: string;
  depositor_name: string;
  depositor_phone: string | null;
  disputed: boolean;
}

const PAYOUT_SELECT = `SELECT r.id, r.account_id, r.amount, r.method, r.account_snapshot_ciphertext, r.status,
         r.paid_at, r.transfer_date::text AS transfer_date, r.transfer_reference, r.slip_photo_key,
         r.received_at, r.received_source, r.cancel_reason, r.created_at,
         a.depositor_id, a.bank_sampah_id, b.name AS bank_name, u.name AS depositor_name,
         u.phone AS depositor_phone,
         EXISTS (SELECT 1 FROM disputes d WHERE d.subject_type = 'payout' AND d.subject_id = r.id
                 AND d.status = 'open') AS disputed
  FROM payout_requests r
  JOIN ledger_accounts a ON a.id = r.account_id
  JOIN bank_sampah b ON b.id = a.bank_sampah_id
  JOIN users u ON u.id = a.depositor_id`;

export async function findPayout(db: Db, id: string, lock = false): Promise<PayoutRow | null> {
  const { rows } = await q<PayoutRow>(
    db,
    `${PAYOUT_SELECT} WHERE r.id = $1${lock ? ' FOR UPDATE OF r' : ''}`,
    [id],
  );
  return rows[0] ?? null;
}

interface Snapshot {
  type: 'ewallet' | 'bank';
  providerOrBank: string;
  accountNumber: string;
  holderName: string;
}

function last4(accountNumber: string): string {
  return accountNumber.slice(-4);
}

/** A payout as the depositor sees it, or the operator in a list: account number masked. */
function payoutView(row: PayoutRow, snapshot: Snapshot | null, full = false) {
  return {
    id: row.id,
    bankSampah: { id: row.bank_sampah_id, name: row.bank_name },
    amount: row.amount,
    method: row.method,
    status: row.status,
    disputed: row.disputed,
    account: snapshot
      ? {
          type: snapshot.type,
          providerOrBank: snapshot.providerOrBank,
          holderName: snapshot.holderName,
          accountMasked: `•••• ${last4(snapshot.accountNumber)}`,
          ...(full ? { accountNumber: snapshot.accountNumber } : {}),
        }
      : null,
    paidAt: row.paid_at,
    transferDate: row.transfer_date,
    transferReference: row.transfer_reference,
    hasSlip: row.slip_photo_key !== null,
    receivedAt: row.received_at,
    receivedSource: row.received_source,
    cancelReason: row.cancel_reason,
    createdAt: row.created_at,
  };
}

async function notifyOperators(
  db: Db,
  bankSampahId: string,
  payoutId: string,
  now: Date,
): Promise<void> {
  const { rows } = await q<{ user_id: string }>(
    db,
    `SELECT user_id FROM staff_memberships WHERE bank_sampah_id = $1 AND role = 'operator' AND active`,
    [bankSampahId],
  );
  for (const row of rows) {
    await enqueueNotification(db, {
      recipientId: row.user_id,
      template: 'payout_requested',
      payload: { payoutId },
      now,
    });
  }
}

/** Creates a request and reserves the amount (PAY-3 to PAY-5, PAY-12 to PAY-14). */
async function createPayout(
  s: Services,
  tx: PoolClient,
  input: {
    depositorId: string;
    bankSampahId: string;
    amount: number;
    method: 'cash' | 'ewallet' | 'bank';
    requestedBy: string;
    requestedByRole: 'depositor' | 'admin';
    now: Date;
  },
) {
  const { rows } = await q<{
    min_payout: number;
    payout_methods: string[];
    date_of_birth: string | null;
  }>(
    tx,
    `SELECT b.min_payout, b.payout_methods, u.date_of_birth
     FROM bank_sampah b, users u WHERE b.id = $1 AND u.id = $2`,
    [input.bankSampahId, input.depositorId],
  );
  const bank = rows[0];
  if (!bank) throw new AppError(404, 'BANK_SAMPAH_NOT_FOUND', 'error.not_found');
  const today = localDate(input.now, 'Asia/Jakarta');
  const minor = bank.date_of_birth ? isMinor(bank.date_of_birth, today) : false;
  if (!bank.payout_methods.includes(input.method)) {
    throw new AppError(400, 'METHOD_NOT_OFFERED', 'payout.method_not_offered');
  }
  if (minor && input.method !== 'cash') {
    throw new AppError(400, 'CASH_ONLY_FOR_MINORS', 'payout.cash_only_minor');
  }
  const account = await ensureAccount(tx, input.depositorId, input.bankSampahId);
  if (account.owed > 0) {
    throw new AppError(409, 'OWED_OUTSTANDING', 'ledger.owed_outstanding', { owed: account.owed });
  }
  if (input.amount < bank.min_payout) {
    throw new AppError(400, 'BELOW_MINIMUM_PAYOUT', 'payout.below_minimum', {
      minPayout: bank.min_payout,
    });
  }
  if (input.amount > account.available) {
    throw new AppError(400, 'INSUFFICIENT_BALANCE', 'ledger.insufficient_balance', {
      available: account.available,
    });
  }
  const open = await q(
    tx,
    `SELECT 1 FROM payout_requests WHERE account_id = $1 AND status = 'requested'`,
    [account.id],
  );
  if (open.rows.length > 0) throw new AppError(409, 'PAYOUT_OPEN', 'payout.open_exists');

  let snapshot: string | null = null;
  if (input.method !== 'cash') {
    const saved = (
      await q<{
        type: string;
        provider_or_bank: string;
        account_number_ciphertext: string;
        holder_name: string;
      }>(
        tx,
        'SELECT type, provider_or_bank, account_number_ciphertext, holder_name FROM payout_accounts WHERE depositor_id = $1',
        [input.depositorId],
      )
    ).rows[0];
    if (!saved || saved.type !== input.method) {
      throw new AppError(400, 'PAYOUT_ACCOUNT_REQUIRED', 'payout.account_required');
    }
    snapshot = s.encryptor.encrypt(
      JSON.stringify({
        type: saved.type,
        providerOrBank: saved.provider_or_bank,
        accountNumber: s.encryptor.decrypt(saved.account_number_ciphertext),
        holderName: saved.holder_name,
      } satisfies Snapshot),
    );
  }
  const id = uuidv7(input.now.getTime());
  await q(
    tx,
    `INSERT INTO payout_requests (id, account_id, amount, method, account_snapshot_ciphertext, requested_by,
                                  created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
    [id, account.id, input.amount, input.method, snapshot, input.requestedBy, input.now],
  );
  await reservePayout(tx, {
    accountId: account.id,
    payoutId: id,
    amount: input.amount,
    createdBy: input.requestedBy,
  });
  await notifyOperators(tx, input.bankSampahId, id, input.now);
  await recordEvent(tx, {
    name: 'payout.requested',
    bankSampahId: input.bankSampahId,
    actorRole: input.requestedByRole,
    at: input.now,
    properties: { payoutId: id, method: input.method, amount: input.amount },
  });
  return id;
}

function snapshotOf(s: Services, row: PayoutRow): Snapshot | null {
  return row.account_snapshot_ciphertext
    ? (JSON.parse(s.encryptor.decrypt(row.account_snapshot_ciphertext)) as Snapshot)
    : null;
}

export function payoutRoutes(app: FastifyInstance, s: Services): void {
  // --- Depositor: balances and history (BAL-1 to BAL-6) ---------------------------

  app.get('/v1/balances', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const { rows } = await q<{
      id: string;
      bank_sampah_id: string;
      bank_name: string;
      available: number;
      reserved: number;
      owed: number;
      min_payout: number;
      payout_methods: string[];
      payout_note: string | null;
      date_of_birth: string | null;
    }>(
      s.pool,
      `SELECT a.id, a.bank_sampah_id, b.name AS bank_name, a.available, a.reserved, a.owed, b.min_payout,
              b.payout_methods, b.payout_note, u.date_of_birth
       FROM ledger_accounts a JOIN bank_sampah b ON b.id = a.bank_sampah_id JOIN users u ON u.id = a.depositor_id
       WHERE a.depositor_id = $1 ORDER BY b.name`,
      [auth.userId],
    );
    const today = localDate(s.clock(), 'Asia/Jakarta');
    const { rows: open } = await q<PayoutRow>(
      s.pool,
      `${PAYOUT_SELECT} WHERE a.depositor_id = $1 AND (r.status IN ('requested', 'paid'))
       ORDER BY r.created_at DESC`,
      [auth.userId],
    );
    return {
      balances: rows.map((row) => {
        const minor = row.date_of_birth ? isMinor(row.date_of_birth, today) : false;
        return {
          bankSampah: { id: row.bank_sampah_id, name: row.bank_name },
          available: row.available,
          reserved: row.reserved,
          owed: row.owed,
          minPayout: row.min_payout,
          // Depositors under 18 are paid in cash only (PAY-14).
          payoutMethods: minor
            ? row.payout_methods.filter((m) => m === 'cash')
            : row.payout_methods,
          payoutNote: row.payout_note,
          payouts: open
            .filter((p) => p.bank_sampah_id === row.bank_sampah_id)
            .map((p) => payoutView(p, snapshotOf(s, p))),
        };
      }),
    };
  });

  app.get('/v1/balances/:id/entries', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const { id } = parse(idParams, request.params);
    const query = parse(
      z.object({ before: z.coerce.number().int().positive().optional() }),
      request.query,
    );
    const account = (
      await q<{ id: string }>(
        s.pool,
        'SELECT id FROM ledger_accounts WHERE depositor_id = $1 AND bank_sampah_id = $2',
        [auth.userId, id],
      )
    ).rows[0];
    if (!account) return { entries: [], nextBefore: null };
    const { rows } = await q<{
      id: number;
      type: string;
      bucket: string;
      amount: number;
      bucket_balance_after: number;
      reference_type: string;
      reference_id: string;
      reason: string | null;
      created_at: Date;
    }>(
      s.pool,
      `SELECT id, type, bucket, amount, bucket_balance_after, reference_type, reference_id, reason, created_at
       FROM ledger_entries WHERE account_id = $1 AND ($2::bigint IS NULL OR id < $2)
       ORDER BY id DESC LIMIT 51`,
      [account.id, query.before ?? null],
    );
    const page = rows.slice(0, 50);
    return {
      entries: page.map((row) => ({
        id: row.id,
        type: row.type,
        bucket: row.bucket,
        amount: row.amount,
        balanceAfter: row.bucket_balance_after,
        reference: { type: row.reference_type, id: row.reference_id },
        reason: row.reason,
        createdAt: row.created_at,
      })),
      nextBefore: rows.length > 50 ? (page[page.length - 1]?.id ?? null) : null,
    };
  });

  // --- Depositor: payout account (PAY-2) -----------------------------------------

  app.get('/v1/payout-account', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const row = (
      await q<{
        type: string;
        provider_or_bank: string;
        account_last4: string;
        holder_name: string;
      }>(
        s.pool,
        'SELECT type, provider_or_bank, account_last4, holder_name FROM payout_accounts WHERE depositor_id = $1',
        [auth.userId],
      )
    ).rows[0];
    return {
      account: row
        ? {
            type: row.type,
            providerOrBank: row.provider_or_bank,
            accountMasked: `•••• ${row.account_last4}`,
            holderName: row.holder_name,
          }
        : null,
    };
  });

  app.put('/v1/payout-account', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const body = parse(
      z.object({
        type: z.enum(['ewallet', 'bank']),
        providerOrBank: z.string().trim().min(2).max(60),
        accountNumber: z.string().regex(/^[0-9]{5,30}$/),
        holderName: z.string().trim().min(2).max(120),
      }),
      request.body,
    );
    await q(
      s.pool,
      `INSERT INTO payout_accounts (depositor_id, type, provider_or_bank, account_number_ciphertext, account_last4,
                                    holder_name, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (depositor_id) DO UPDATE SET type = EXCLUDED.type, provider_or_bank = EXCLUDED.provider_or_bank,
         account_number_ciphertext = EXCLUDED.account_number_ciphertext, account_last4 = EXCLUDED.account_last4,
         holder_name = EXCLUDED.holder_name, updated_at = EXCLUDED.updated_at`,
      [
        auth.userId,
        body.type,
        body.providerOrBank,
        s.encryptor.encrypt(body.accountNumber),
        last4(body.accountNumber),
        body.holderName,
        s.clock(),
      ],
    );
    return {
      account: {
        type: body.type,
        providerOrBank: body.providerOrBank,
        accountMasked: `•••• ${last4(body.accountNumber)}`,
        holderName: body.holderName,
      },
    };
  });

  // --- Depositor: requests (PAY-3 to PAY-7, PAY-10) ---------------------------------

  app.post('/v1/payouts', async (request, reply) => {
    const auth = requireAuth(request, 'depositor');
    const body = parse(
      z.object({
        bankSampahId: z.string().uuid(),
        amount: z.number().int().positive().max(100_000_000),
        method: z.enum(['cash', 'ewallet', 'bank']),
        pin: z.string(),
      }),
      request.body,
    );
    authorize(actorOf(auth), 'payout.request', { ownerId: auth.userId });
    await verifyUserPin(s, auth.userId, body.pin);
    const id = await withTransaction(s.pool, (tx) =>
      createPayout(s, tx, {
        depositorId: auth.userId,
        bankSampahId: body.bankSampahId,
        amount: body.amount,
        method: body.method,
        requestedBy: auth.userId,
        requestedByRole: 'depositor',
        now: s.clock(),
      }),
    ).catch((err: unknown) => {
      // Two requests at once: the unique index keeps only one open (PAY-4).
      if ((err as { code?: string }).code === '23505') {
        throw new AppError(409, 'PAYOUT_OPEN', 'payout.open_exists');
      }
      throw err;
    });
    const row = await findPayout(s.pool, id);
    reply.code(201);
    return row ? payoutView(row, snapshotOf(s, row)) : { id };
  });

  async function ownPayout(tx: Db, depositorId: string, id: string): Promise<PayoutRow> {
    const row = await findPayout(tx, id, true);
    if (!row || row.depositor_id !== depositorId) {
      throw new AppError(404, 'PAYOUT_NOT_FOUND', 'error.not_found');
    }
    return row;
  }

  app.post('/v1/payouts/:id/cancel', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const { id } = parse(idParams, request.params);
    return withTransaction(s.pool, async (tx) => {
      const row = await ownPayout(tx, auth.userId, id);
      if (row.status !== 'requested') throw new AppError(409, 'PAYOUT_NOT_OPEN', 'payout.not_open');
      await cancel(tx, row, { by: auth.userId, role: 'depositor', reason: 'depositor' });
      return { id, status: 'cancelled' };
    });
  });

  async function cancel(
    tx: PoolClient,
    row: PayoutRow,
    input: { by: string; role: 'depositor' | 'operator' | 'admin'; reason: string },
  ): Promise<void> {
    const now = s.clock();
    await releasePayout(tx, {
      accountId: row.account_id,
      payoutId: row.id,
      amount: row.amount,
      createdBy: input.by,
      reason: input.reason,
    });
    await q(
      tx,
      `UPDATE payout_requests SET status = 'cancelled', cancelled_at = $2, cancel_reason = $3, cancelled_by_role = $4,
         updated_at = $2 WHERE id = $1`,
      [row.id, now, input.reason, input.role],
    );
    await q(
      tx,
      `UPDATE ops_alerts SET resolved_at = $2 WHERE payout_id = $1 AND resolved_at IS NULL`,
      [row.id, now],
    );
    if (input.role !== 'depositor') {
      await enqueueNotification(tx, {
        recipientId: row.depositor_id,
        template: 'payout_cancelled',
        payload: { payoutId: row.id, reason: input.reason },
        now,
      });
    }
  }

  app.post('/v1/payouts/:id/received', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const { id } = parse(idParams, request.params);
    return withTransaction(s.pool, async (tx) => {
      const row = await ownPayout(tx, auth.userId, id);
      authorize(actorOf(auth), 'payout.confirm_received', { ownerId: row.depositor_id });
      if (row.status !== 'paid') throw new AppError(409, 'PAYOUT_NOT_PAID', 'payout.not_paid');
      await q(
        tx,
        `UPDATE payout_requests SET status = 'received', received_at = $2, received_source = 'depositor',
           updated_at = $2 WHERE id = $1`,
        [id, s.clock()],
      );
      await recordEvent(tx, {
        name: 'payout.received',
        bankSampahId: row.bank_sampah_id,
        actorRole: 'depositor',
        at: s.clock(),
        properties: { payoutId: id, source: 'depositor' },
      });
      return { id, status: 'received' };
    });
  });

  // "Not received" opens a dispute; the money stays paid out until it's decided (PAY-10).
  app.post('/v1/payouts/:id/not-received', async (request, reply) => {
    const auth = requireAuth(request, 'depositor');
    const { id } = parse(idParams, request.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(500) }), request.body);
    const result = await withTransaction(s.pool, async (tx) => {
      const row = await ownPayout(tx, auth.userId, id);
      if (row.status !== 'paid') throw new AppError(409, 'PAYOUT_NOT_PAID', 'payout.not_paid');
      if (row.disputed) throw new AppError(409, 'DISPUTE_OPEN', 'payout.dispute_open');
      const now = s.clock();
      const disputeId = await openDispute(tx, {
        subjectType: 'payout',
        subjectId: id,
        bankSampahId: row.bank_sampah_id,
        depositorId: auth.userId,
        reason,
        now,
      });
      await q(
        tx,
        `INSERT INTO ops_alerts (bank_sampah_id, payout_id, kind, details, created_at)
         VALUES ($1, $2, 'payout_not_received', $3, $4)
         ON CONFLICT (kind, payout_id) WHERE payout_id IS NOT NULL DO NOTHING`,
        [row.bank_sampah_id, id, JSON.stringify({ disputeId }), now],
      );
      return { id, status: 'paid', disputed: true, disputeId };
    });
    reply.code(201);
    return result;
  });

  app.get('/v1/payouts', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const { rows } = await q<PayoutRow>(
      s.pool,
      `${PAYOUT_SELECT} WHERE a.depositor_id = $1 ORDER BY r.created_at DESC LIMIT 50`,
      [auth.userId],
    );
    return { payouts: rows.map((row) => payoutView(row, snapshotOf(s, row))) };
  });

  // --- Operator: the payout queue (PAY-8, PAY-9, PAY-11) ----------------------------

  app.get('/v1/ops/payouts', async (request) => {
    const auth = requireAuth(request, 'operator');
    authorize(actorOf(auth), 'payout.view', { bankSampahId: auth.bankSampahId });
    const query = parse(
      z.object({ status: z.enum(['requested', 'paid', 'received', 'cancelled']).optional() }),
      request.query,
    );
    const { rows } = await q<PayoutRow>(
      s.pool,
      `${PAYOUT_SELECT} WHERE a.bank_sampah_id = $1 AND r.status = $2 ORDER BY r.created_at LIMIT 100`,
      [auth.bankSampahId, query.status ?? 'requested'],
    );
    const now = s.clock().getTime();
    return {
      payouts: rows.map((row) => ({
        ...payoutView(row, snapshotOf(s, row)),
        depositorName: row.depositor_name,
        depositorPhoneMasked: row.depositor_phone ? maskPhone(row.depositor_phone) : null,
        ageDays: Math.floor((now - row.created_at.getTime()) / 86_400_000),
      })),
    };
  });

  async function operatorPayout(tx: Db, auth: AuthContext, id: string, lock = false) {
    const row = await findPayout(tx, id, lock);
    if (!row) throw new AppError(404, 'PAYOUT_NOT_FOUND', 'error.not_found');
    authorize(actorOf(auth), 'payout.view', { bankSampahId: row.bank_sampah_id });
    return row;
  }

  // The full account number only on the detail of a request to this bank sampah (DESIGN 7.3).
  app.get('/v1/ops/payouts/:id', async (request) => {
    const auth = requireAuth(request, 'operator');
    const { id } = parse(idParams, request.params);
    const row = await operatorPayout(s.pool, auth, id);
    return { ...payoutView(row, snapshotOf(s, row), true), depositorName: row.depositor_name };
  });

  app.put('/v1/ops/payouts/:id/slip', async (request) => {
    const auth = requireAuth(request, 'operator');
    const { id } = parse(idParams, request.params);
    const body: unknown = request.body;
    const type = String(request.headers['content-type'] ?? '').split(';')[0] ?? '';
    if (!['image/jpeg', 'image/webp'].includes(type) || !Buffer.isBuffer(body)) {
      throw new AppError(415, 'PHOTO_TYPE', 'collect.photo_type');
    }
    const row = await operatorPayout(s.pool, auth, id);
    authorize(actorOf(auth), 'payout.mark', { bankSampahId: row.bank_sampah_id });
    if (row.status !== 'requested') throw new AppError(409, 'PAYOUT_NOT_OPEN', 'payout.not_open');
    const key = `payouts/${id}/slip.jpg`;
    await s.photos.put(key, body, type);
    await q(s.pool, 'UPDATE payout_requests SET slip_photo_key = $2 WHERE id = $1', [id, key]);
    return { id, slip: true };
  });

  app.post('/v1/ops/payouts/:id/paid', async (request) => {
    const auth = requireAuth(request, 'operator');
    const { id } = parse(idParams, request.params);
    const body = parse(
      z.object({
        nameChecked: z.boolean().optional(),
        transferDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        transferReference: z.string().trim().min(3).max(100).optional(),
        nameMatches: z.boolean().optional(),
      }),
      request.body,
    );
    return withTransaction(s.pool, async (tx) => {
      const now = s.clock();
      const row = await operatorPayout(tx, auth, id, true);
      authorize(actorOf(auth), 'payout.mark', { bankSampahId: row.bank_sampah_id });
      if (row.status !== 'requested') throw new AppError(409, 'PAYOUT_NOT_OPEN', 'payout.not_open');
      if (row.method === 'cash') {
        // PAY-8: the name checked in person, and a photo of the signed slip.
        if (body.nameChecked !== true)
          throw new AppError(400, 'NAME_CHECK_REQUIRED', 'payout.name_check_required');
        if (!row.slip_photo_key)
          throw new AppError(400, 'SLIP_PHOTO_REQUIRED', 'payout.slip_required');
      } else {
        // PAY-9: date, reference, and the recipient name matching the holder.
        if (!body.transferReference || !body.transferDate) {
          throw new AppError(400, 'TRANSFER_REFERENCE_REQUIRED', 'payout.reference_required');
        }
        if (body.nameMatches !== true)
          throw new AppError(400, 'NAME_MATCH_REQUIRED', 'payout.name_match_required');
      }
      await markPayoutPaid(tx, {
        accountId: row.account_id,
        payoutId: id,
        amount: row.amount,
        createdBy: auth.userId,
      });
      await q(
        tx,
        `UPDATE payout_requests SET status = 'paid', paid_by = $2, paid_at = $3, transfer_date = $4,
           transfer_reference = $5, updated_at = $3 WHERE id = $1`,
        [id, auth.userId, now, body.transferDate ?? null, body.transferReference ?? null],
      );
      await q(
        tx,
        `UPDATE ops_alerts SET resolved_at = $2 WHERE payout_id = $1 AND kind = 'payout_overdue' AND resolved_at IS NULL`,
        [id, now],
      );
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'operator',
        action: 'payout.paid',
        targetType: 'payout',
        targetId: id,
        before: { status: 'requested' },
        after: {
          status: 'paid',
          method: row.method,
          transferReference: body.transferReference ?? null,
        },
      });
      await enqueueNotification(tx, {
        recipientId: row.depositor_id,
        template: 'payout_paid',
        payload: { payoutId: id, amount: row.amount, method: row.method },
        now,
      });
      // The guardian of a depositor under 18 is told too (PAY-14).
      const guardian = (
        await q<{ phone: string }>(
          tx,
          `SELECT g.phone FROM guardians g JOIN users u ON u.id = g.depositor_id
           WHERE g.depositor_id = $1 AND g.consent_status = 'given' AND u.date_of_birth > ($2::date - interval '18 years')`,
          [row.depositor_id, localDate(now, 'Asia/Jakarta')],
        )
      ).rows[0];
      if (guardian) {
        await q(
          tx,
          `INSERT INTO notifications_outbox (recipient_id, template, payload, channel, next_attempt_at, created_at)
           VALUES (NULL, 'payout_paid_guardian', $1, 'whatsapp', $2, $2)`,
          [JSON.stringify({ phone: guardian.phone, payoutId: id, amount: row.amount }), now],
        );
      }
      await recordEvent(tx, {
        name: 'payout.paid',
        bankSampahId: row.bank_sampah_id,
        actorRole: 'operator',
        at: now,
        properties: { payoutId: id, method: row.method, amount: row.amount },
      });
      return { id, status: 'paid' };
    });
  });

  app.post('/v1/ops/payouts/:id/cancel', async (request) => {
    const auth = requireAuth(request, 'operator');
    const { id } = parse(idParams, request.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(200) }), request.body);
    return withTransaction(s.pool, async (tx) => {
      const row = await operatorPayout(tx, auth, id, true);
      authorize(actorOf(auth), 'payout.mark', { bankSampahId: row.bank_sampah_id });
      if (row.status !== 'requested') throw new AppError(409, 'PAYOUT_NOT_OPEN', 'payout.not_open');
      await cancel(tx, row, { by: auth.userId, role: 'operator', reason });
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'operator',
        action: 'payout.cancel',
        targetType: 'payout',
        targetId: id,
        before: { status: 'requested' },
        after: { status: 'cancelled', reason },
      });
      return { id, status: 'cancelled' };
    });
  });

  // --- Admin: reversal (D-7) and a cash request on behalf (D-8) ----------------------

  app.post('/v1/admin/payouts/:id/reverse', async (request) => {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), 'payout.reverse_paid');
    const { id } = parse(idParams, request.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), request.body);
    return withTransaction(s.pool, async (tx) => {
      const row = await findPayout(tx, id, true);
      if (!row) throw new AppError(404, 'PAYOUT_NOT_FOUND', 'error.not_found');
      if (row.status !== 'paid') throw new AppError(409, 'PAYOUT_NOT_PAID', 'payout.not_paid');
      const newer = await q(
        tx,
        `SELECT 1 FROM payout_requests WHERE account_id = $1 AND status = 'requested'`,
        [row.account_id],
      );
      if (newer.rows.length > 0) throw new AppError(409, 'PAYOUT_OPEN', 'payout.open_exists');
      const now = s.clock();
      await reversePayoutPaid(tx, {
        accountId: row.account_id,
        payoutId: id,
        amount: row.amount,
        createdBy: auth.userId,
        reason,
      });
      await q(
        tx,
        `UPDATE payout_requests SET status = 'requested', paid_by = NULL, paid_at = NULL, transfer_date = NULL,
           transfer_reference = NULL, slip_photo_key = NULL, updated_at = $2 WHERE id = $1`,
        [id, now],
      );
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'admin',
        action: 'payout.reverse_paid',
        targetType: 'payout',
        targetId: id,
        before: { status: 'paid', paidAt: row.paid_at },
        after: { status: 'requested', reason },
      });
      return { id, status: 'requested' };
    });
  });

  app.post('/v1/admin/payouts/on-behalf', async (request, reply) => {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), 'payout.create_on_behalf');
    const body = parse(
      z.object({
        depositorId: z.string().uuid(),
        bankSampahId: z.string().uuid(),
        amount: z.number().int().positive(),
        reason: z.string().trim().min(3).max(300),
      }),
      request.body,
    );
    const id = await withTransaction(s.pool, async (tx) => {
      const user = (
        await q<{ status: string }>(tx, 'SELECT status FROM users WHERE id = $1', [
          body.depositorId,
        ])
      ).rows[0];
      if (!user) throw new AppError(404, 'ACCOUNT_NOT_FOUND', 'auth.account_not_found');
      if (user.status !== 'suspended')
        throw new AppError(409, 'NOT_SUSPENDED', 'payout.on_behalf_suspended_only');
      const payoutId = await createPayout(s, tx, {
        depositorId: body.depositorId,
        bankSampahId: body.bankSampahId,
        amount: body.amount,
        method: 'cash',
        requestedBy: auth.userId,
        requestedByRole: 'admin',
        now: s.clock(),
      });
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'admin',
        action: 'payout.create_on_behalf',
        targetType: 'payout',
        targetId: payoutId,
        after: { depositorId: body.depositorId, amount: body.amount, reason: body.reason },
      });
      return payoutId;
    });
    reply.code(201);
    return { id, status: 'requested' };
  });
}
