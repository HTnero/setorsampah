/**
 * Platform admin oversight (PRD 5.13): search and view any user, pickup, ledger and
 * payout (ADM-2); balance adjustments with a reason and reference (BAL-5); overdue
 * payouts and what each bank sampah owes (ADM-3); the audit log (ADM-5); fraud flags
 * (ADM-6). Suspension lives with identity (AUTH-12).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { maskPhone } from '@setorsampah/shared';
import { q, withTransaction } from '../db/tx';
import { actorOf, parse, requireAuth } from '../http/auth';
import type { Services } from '../http/services';
import { adjustBalance, ensureAccount } from '../ledger/ledger';
import { writeAudit } from '../lib/audit';
import { AppError } from '../lib/errors';
import { authorize } from '../lib/policy';

const idParams = z.object({ id: z.string().uuid() });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = 24 * 60 * 60_000;

export function oversightRoutes(app: FastifyInstance, s: Services): void {
  // --- Search (ADM-2) ---------------------------------------------------------------

  app.get('/v1/admin/search', async (request) => {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), 'audit.view');
    const { q: text } = parse(z.object({ q: z.string().trim().min(2).max(100) }), request.query);
    const digits = text.replace(/\D/g, '');
    // 0812…, 62812… and +62812… all find +62812….
    const phone = digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
    const users = await q<{
      id: string;
      name: string;
      phone: string | null;
      email: string | null;
      status: string;
      is_depositor: boolean;
      staff_role: string | null;
    }>(
      s.pool,
      `SELECT u.id, u.name, u.phone, u.email, u.status, u.is_depositor,
              (SELECT m.role FROM staff_memberships m WHERE m.user_id = u.id AND m.active LIMIT 1) AS staff_role
       FROM users u
       WHERE u.status <> 'deleted'
         AND (u.name ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%'
              OR ($2 <> '' AND length($2) >= 4 AND u.phone LIKE '%' || $2 || '%')
              OR u.id::text = lower($1))
       ORDER BY u.name LIMIT 20`,
      [text, phone],
    );
    const exactId = UUID.test(text) ? text.toLowerCase() : null;
    const pickups = exactId
      ? await q<{ id: string; status: string; bank_name: string; created_at: Date }>(
          s.pool,
          `SELECT p.id, p.status, b.name AS bank_name, p.created_at FROM pickups p
           JOIN bank_sampah b ON b.id = p.bank_sampah_id WHERE p.id = $1`,
          [exactId],
        )
      : { rows: [] };
    const payouts = exactId
      ? await q<{ id: string; status: string; amount: number; depositor_id: string }>(
          s.pool,
          `SELECT r.id, r.status, r.amount, a.depositor_id FROM payout_requests r
           JOIN ledger_accounts a ON a.id = r.account_id WHERE r.id = $1`,
          [exactId],
        )
      : { rows: [] };
    return {
      users: users.rows.map((u) => ({
        id: u.id,
        name: u.name,
        phoneMasked: u.phone ? maskPhone(u.phone) : null,
        email: u.email,
        status: u.status,
        roles: [...(u.is_depositor ? ['depositor'] : []), ...(u.staff_role ? [u.staff_role] : [])],
      })),
      pickups: pickups.rows.map((p) => ({
        id: p.id,
        status: p.status,
        bankSampahName: p.bank_name,
        createdAt: p.created_at,
      })),
      payouts: payouts.rows.map((p) => ({
        id: p.id,
        status: p.status,
        amount: p.amount,
        depositorId: p.depositor_id,
      })),
    };
  });

  app.get('/v1/admin/users/:id', async (request) => {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), 'audit.view');
    const { id } = parse(idParams, request.params);
    const user = (
      await q<{
        id: string;
        name: string;
        phone: string | null;
        email: string | null;
        status: string;
        is_depositor: boolean;
        date_of_birth: string | null;
        created_at: Date;
      }>(
        s.pool,
        `SELECT id, name, phone, email, status, is_depositor, date_of_birth, created_at FROM users WHERE id = $1`,
        [id],
      )
    ).rows[0];
    if (!user) throw new AppError(404, 'ACCOUNT_NOT_FOUND', 'auth.account_not_found');
    const staff = await q<{
      role: string;
      bank_name: string;
      bank_sampah_id: string;
      active: boolean;
    }>(
      s.pool,
      `SELECT m.role, b.name AS bank_name, m.bank_sampah_id, m.active FROM staff_memberships m
       JOIN bank_sampah b ON b.id = m.bank_sampah_id WHERE m.user_id = $1 ORDER BY m.created_at`,
      [id],
    );
    const balances = await q<{
      id: string;
      bank_sampah_id: string;
      bank_name: string;
      available: number;
      reserved: number;
      owed: number;
    }>(
      s.pool,
      `SELECT a.id, a.bank_sampah_id, b.name AS bank_name, a.available, a.reserved, a.owed
       FROM ledger_accounts a JOIN bank_sampah b ON b.id = a.bank_sampah_id WHERE a.depositor_id = $1
       ORDER BY b.name`,
      [id],
    );
    const entries = await q<{
      id: number;
      bank_sampah_id: string;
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
      `SELECT e.id, a.bank_sampah_id, e.type, e.bucket, e.amount, e.bucket_balance_after, e.reference_type,
              e.reference_id, e.reason, e.created_at
       FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.account_id
       WHERE a.depositor_id = $1 ORDER BY e.id DESC LIMIT 50`,
      [id],
    );
    const pickups = await q<{
      id: string;
      status: string;
      bank_name: string;
      net: number | null;
      created_at: Date;
    }>(
      s.pool,
      `SELECT p.id, p.status, b.name AS bank_name, p.net, p.created_at FROM pickups p
       JOIN bank_sampah b ON b.id = p.bank_sampah_id
       WHERE p.depositor_id = $1 OR p.collector_id = $1 ORDER BY p.created_at DESC LIMIT 20`,
      [id],
    );
    const payouts = await q<{
      id: string;
      status: string;
      amount: number;
      method: string;
      created_at: Date;
    }>(
      s.pool,
      `SELECT r.id, r.status, r.amount, r.method, r.created_at FROM payout_requests r
       JOIN ledger_accounts a ON a.id = r.account_id WHERE a.depositor_id = $1
       ORDER BY r.created_at DESC LIMIT 20`,
      [id],
    );
    const flags = await q<{ id: string; kind: string; status: string; created_at: Date }>(
      s.pool,
      `SELECT id, kind, status, created_at FROM fraud_flags WHERE subject_id = $1 ORDER BY created_at DESC`,
      [id],
    );
    return {
      user: {
        id: user.id,
        name: user.name,
        phoneMasked: user.phone ? maskPhone(user.phone) : null,
        email: user.email,
        status: user.status,
        isDepositor: user.is_depositor,
        dateOfBirth: user.date_of_birth,
        createdAt: user.created_at,
      },
      staff: staff.rows.map((m) => ({
        role: m.role,
        bankSampah: { id: m.bank_sampah_id, name: m.bank_name },
        active: m.active,
      })),
      balances: balances.rows.map((b) => ({
        accountId: b.id,
        bankSampah: { id: b.bank_sampah_id, name: b.bank_name },
        available: b.available,
        reserved: b.reserved,
        owed: b.owed,
      })),
      entries: entries.rows.map((e) => ({
        id: e.id,
        bankSampahId: e.bank_sampah_id,
        type: e.type,
        bucket: e.bucket,
        amount: e.amount,
        balanceAfter: e.bucket_balance_after,
        reference: { type: e.reference_type, id: e.reference_id },
        reason: e.reason,
        createdAt: e.created_at,
      })),
      pickups: pickups.rows.map((p) => ({
        id: p.id,
        status: p.status,
        bankSampahName: p.bank_name,
        net: p.net,
        createdAt: p.created_at,
      })),
      payouts: payouts.rows.map((p) => ({
        id: p.id,
        status: p.status,
        amount: p.amount,
        method: p.method,
        createdAt: p.created_at,
      })),
      flags: flags.rows.map((f) => ({
        id: f.id,
        kind: f.kind,
        status: f.status,
        createdAt: f.created_at,
      })),
    };
  });

  // --- Balance adjustment (BAL-5, PRD 8.7) -------------------------------------------

  app.post('/v1/admin/adjustments', async (request, reply) => {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), 'balance.adjust');
    const body = parse(
      z.object({
        depositorId: z.string().uuid(),
        bankSampahId: z.string().uuid(),
        amount: z
          .number()
          .int()
          .min(-100_000_000)
          .max(100_000_000)
          .refine((n) => n !== 0),
        reason: z.string().trim().min(5).max(500),
        reference: z.object({
          type: z.enum(['pickup', 'payout', 'dispute']),
          id: z.string().uuid(),
        }),
      }),
      request.body,
    );
    const result = await withTransaction(s.pool, async (tx) => {
      // The reference must belong to this depositor and bank sampah.
      const ref = body.reference;
      const sql = {
        pickup: `SELECT 1 FROM pickups WHERE id = $1 AND depositor_id = $2 AND bank_sampah_id = $3`,
        payout: `SELECT 1 FROM payout_requests r JOIN ledger_accounts a ON a.id = r.account_id
                 WHERE r.id = $1 AND a.depositor_id = $2 AND a.bank_sampah_id = $3`,
        dispute: `SELECT 1 FROM disputes WHERE id = $1 AND opened_by = $2 AND bank_sampah_id = $3`,
      }[ref.type];
      const found = await q(tx, sql, [ref.id, body.depositorId, body.bankSampahId]);
      if (found.rows.length === 0) {
        throw new AppError(400, 'REFERENCE_NOT_FOUND', 'admin.reference_not_found');
      }
      const account = await ensureAccount(tx, body.depositorId, body.bankSampahId);
      const before = { available: account.available, owed: account.owed };
      const posted = await adjustBalance(tx, {
        accountId: account.id,
        amount: body.amount,
        reason: body.reason,
        referenceType: ref.type,
        referenceId: ref.id,
        createdBy: auth.userId,
      });
      const after = (
        await q<{ available: number; owed: number }>(
          tx,
          'SELECT available, owed FROM ledger_accounts WHERE id = $1',
          [account.id],
        )
      ).rows[0];
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'admin',
        action: 'balance.adjust',
        targetType: 'ledger_account',
        targetId: account.id,
        before,
        after: { ...after, amount: body.amount, reason: body.reason, reference: ref },
      });
      return { accountId: account.id, txnId: posted.txnId, ...after };
    });
    reply.code(201);
    return result;
  });

  // --- Payout oversight (ADM-3) --------------------------------------------------------

  app.get('/v1/admin/payouts/oversight', async (request) => {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), 'audit.view');
    const now = s.clock();
    const overdue = await q<{
      id: string;
      amount: number;
      method: string;
      created_at: Date;
      bank_name: string;
      depositor_name: string;
    }>(
      s.pool,
      `SELECT r.id, r.amount, r.method, r.created_at, b.name AS bank_name, u.name AS depositor_name
       FROM payout_requests r JOIN ledger_accounts a ON a.id = r.account_id
       JOIN bank_sampah b ON b.id = a.bank_sampah_id JOIN users u ON u.id = a.depositor_id
       WHERE r.status = 'requested' AND r.created_at <= $1 ORDER BY r.created_at LIMIT 200`,
      [new Date(now.getTime() - 3 * DAY)],
    );
    const banks = await q<{
      id: string;
      name: string;
      status: string;
      available: number;
      reserved: number;
      owed: number;
      depositors: number;
    }>(
      s.pool,
      `SELECT b.id, b.name, b.status, COALESCE(SUM(a.available), 0)::bigint AS available,
              COALESCE(SUM(a.reserved), 0)::bigint AS reserved, COALESCE(SUM(a.owed), 0)::bigint AS owed,
              COUNT(a.id) FILTER (WHERE a.available + a.reserved > 0)::int AS depositors
       FROM bank_sampah b LEFT JOIN ledger_accounts a ON a.bank_sampah_id = b.id
       GROUP BY b.id ORDER BY b.name`,
    );
    return {
      overdue: overdue.rows.map((r) => ({
        id: r.id,
        amount: r.amount,
        method: r.method,
        createdAt: r.created_at,
        ageDays: Math.floor((now.getTime() - r.created_at.getTime()) / DAY),
        bankSampahName: r.bank_name,
        depositorName: r.depositor_name,
      })),
      banks: banks.rows.map((b) => ({
        id: b.id,
        name: b.name,
        status: b.status,
        // What the bank sampah owes its depositors: available plus what is held for requests.
        outstanding: b.available + b.reserved,
        reserved: b.reserved,
        owedToBank: b.owed,
        depositors: b.depositors,
      })),
    };
  });

  // --- Audit log (ADM-5) ---------------------------------------------------------------

  app.get('/v1/admin/audit', async (request) => {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), 'audit.view');
    const query = parse(
      z.object({
        targetId: z.string().max(100).optional(),
        actorId: z.string().uuid().optional(),
        action: z.string().max(60).optional(),
        before: z.coerce.number().int().positive().optional(),
      }),
      request.query,
    );
    const { rows } = await q<{
      id: number;
      actor_id: string | null;
      actor_name: string | null;
      actor_role: string;
      action: string;
      target_type: string;
      target_id: string;
      before: unknown;
      after: unknown;
      at: Date;
    }>(
      s.pool,
      `SELECT l.id, l.actor_id, u.name AS actor_name, l.actor_role, l.action, l.target_type, l.target_id,
              l.before, l.after, l.at
       FROM audit_log l LEFT JOIN users u ON u.id = l.actor_id
       WHERE ($1::text IS NULL OR l.target_id = $1)
         AND ($2::uuid IS NULL OR l.actor_id = $2)
         AND ($3::text IS NULL OR l.action LIKE $3 || '%')
         AND ($4::bigint IS NULL OR l.id < $4)
       ORDER BY l.id DESC LIMIT 51`,
      [query.targetId ?? null, query.actorId ?? null, query.action ?? null, query.before ?? null],
    );
    const page = rows.slice(0, 50);
    return {
      entries: page.map((r) => ({
        id: r.id,
        actor: { id: r.actor_id, name: r.actor_name, role: r.actor_role },
        action: r.action,
        target: { type: r.target_type, id: r.target_id },
        before: r.before,
        after: r.after,
        at: r.at,
      })),
      nextBefore: rows.length > 50 ? (page[page.length - 1]?.id ?? null) : null,
    };
  });

  // --- Fraud flags (ADM-6) ---------------------------------------------------------------

  app.get('/v1/admin/fraud-flags', async (request) => {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), 'audit.view');
    const query = parse(
      z.object({ status: z.enum(['open', 'dismissed', 'confirmed']).default('open') }),
      request.query,
    );
    const { rows } = await q<{
      id: string;
      kind: string;
      subject_type: string;
      subject_id: string;
      subject_name: string;
      bank_name: string | null;
      evidence: Record<string, unknown>;
      status: string;
      created_at: Date;
    }>(
      s.pool,
      `SELECT f.id, f.kind, f.subject_type, f.subject_id, u.name AS subject_name, b.name AS bank_name,
              f.evidence, f.status, f.created_at
       FROM fraud_flags f JOIN users u ON u.id = f.subject_id
       LEFT JOIN bank_sampah b ON b.id = f.bank_sampah_id
       WHERE f.status = $1 ORDER BY f.created_at DESC LIMIT 100`,
      [query.status],
    );
    return {
      flags: rows.map((f) => ({
        id: f.id,
        kind: f.kind,
        subject: { type: f.subject_type, id: f.subject_id, name: f.subject_name },
        bankSampahName: f.bank_name,
        evidence: f.evidence,
        status: f.status,
        createdAt: f.created_at,
      })),
    };
  });

  app.post('/v1/admin/fraud-flags/:id/review', async (request) => {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), 'audit.view');
    const { id } = parse(idParams, request.params);
    const body = parse(
      z.object({
        status: z.enum(['dismissed', 'confirmed']),
        note: z.string().trim().max(500).optional(),
      }),
      request.body,
    );
    return withTransaction(s.pool, async (tx) => {
      const now = s.clock();
      const updated = await q(
        tx,
        `UPDATE fraud_flags SET status = $2, reviewed_by = $3, reviewed_at = $4
         WHERE id = $1 AND status = 'open'`,
        [id, body.status, auth.userId, now],
      );
      if ((updated.rowCount ?? 0) === 0)
        throw new AppError(404, 'FLAG_NOT_FOUND', 'error.not_found');
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'admin',
        action: 'fraud_flag.review',
        targetType: 'fraud_flag',
        targetId: id,
        before: { status: 'open' },
        after: { status: body.status, note: body.note ?? null },
      });
      return { id, status: body.status };
    });
  });
}
