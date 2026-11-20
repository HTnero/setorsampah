/**
 * Disputes (PRD 5.14, DESIGN 5.5): the depositor opens one on a completed pickup within
 * 48 hours, or on a paid payout through "Not received"; the operator answers within 2
 * days; a platform admin decides. An upheld pickup dispute posts a ledger adjustment
 * (D-4: anything beyond the balance is owed); an upheld payout dispute returns the
 * request to Requested so the bank sampah pays again (D-7).
 */
import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { one, q, withTransaction, type Db } from '../db/tx';
import { actorOf, parse, requireAuth, type AuthContext } from '../http/auth';
import type { Services } from '../http/services';
import { adjustBalance, ensureAccount, reversePayoutPaid } from '../ledger/ledger';
import { recordEvent } from '../lib/analytics';
import { writeAudit } from '../lib/audit';
import { AppError } from '../lib/errors';
import { authorize } from '../lib/policy';
import { uuidv7 } from '../lib/uuid';
import { enqueueNotification } from '../notify/outbox';

const idParams = z.object({ id: z.string().uuid() });
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** DISP-1: a completed pickup can be disputed for 48 hours. */
export const PICKUP_DISPUTE_HOURS = 48;
/** DISP-3: the operator answers within 2 days. */
export const OPERATOR_RESPONSE_DAYS = 2;
/** DISP-5: decided within 5 working days. */
export const RESOLUTION_WORKING_DAYS = 5;
const MAX_EVIDENCE_PHOTOS = 3;

export interface DisputeRow {
  id: string;
  subject_type: 'pickup' | 'payout';
  subject_id: string;
  bank_sampah_id: string;
  bank_name: string;
  opened_by: string;
  depositor_name: string;
  reason: string;
  evidence: Array<{ key: string; at: string }>;
  operator_response: string | null;
  operator_responded_at: Date | null;
  status: 'open' | 'decided';
  decision: 'upheld' | 'rejected' | null;
  decision_reason: string | null;
  adjustment_amount: number | null;
  decided_at: Date | null;
  created_at: Date;
}

const DISPUTE_SELECT = `SELECT d.id, d.subject_type, d.subject_id, d.bank_sampah_id, b.name AS bank_name,
         d.opened_by, u.name AS depositor_name, d.reason, d.evidence, d.operator_response,
         d.operator_responded_at, d.status, d.decision, d.decision_reason, d.adjustment_amount,
         d.decided_at, d.created_at
  FROM disputes d
  JOIN bank_sampah b ON b.id = d.bank_sampah_id
  JOIN users u ON u.id = d.opened_by`;

async function findDispute(db: Db, id: string, lock = false): Promise<DisputeRow | null> {
  const { rows } = await q<DisputeRow>(
    db,
    `${DISPUTE_SELECT} WHERE d.id = $1${lock ? ' FOR UPDATE OF d' : ''}`,
    [id],
  );
  return rows[0] ?? null;
}

/** The date 5 working days (Monday to Friday) after opening, as YYYY-MM-DD in WIB. */
export function resolutionDue(openedAt: Date): string {
  const wib = new Date(openedAt.getTime() + 7 * HOUR);
  let days = 0;
  while (days < RESOLUTION_WORKING_DAYS) {
    wib.setUTCDate(wib.getUTCDate() + 1);
    const weekday = wib.getUTCDay();
    if (weekday !== 0 && weekday !== 6) days += 1;
  }
  return wib.toISOString().slice(0, 10);
}

function disputeView(row: DisputeRow, now: Date) {
  return {
    id: row.id,
    subject: { type: row.subject_type, id: row.subject_id },
    bankSampah: { id: row.bank_sampah_id, name: row.bank_name },
    depositor: { id: row.opened_by, name: row.depositor_name },
    reason: row.reason,
    photos: row.evidence.length,
    operatorResponse: row.operator_response,
    operatorRespondedAt: row.operator_responded_at,
    responseDueAt: new Date(row.created_at.getTime() + OPERATOR_RESPONSE_DAYS * DAY),
    resolutionDue: resolutionDue(row.created_at),
    overdue:
      row.status === 'open' && now.toISOString().slice(0, 10) > resolutionDue(row.created_at),
    status: row.status,
    decision: row.decision,
    decisionReason: row.decision_reason,
    adjustmentAmount: row.adjustment_amount,
    decidedAt: row.decided_at,
    createdAt: row.created_at,
  };
}

/** Everything about the subject: timestamps, locations, items, photos and codes (DISP-2). */
async function subjectDetail(db: Db, row: DisputeRow) {
  if (row.subject_type === 'pickup') {
    const pickup = (
      await q<{
        id: string;
        status: string;
        gross: number | null;
        net: number | null;
        fee_snapshot: number;
        attempt: number;
        collector_name: string | null;
        submitted_at: Date | null;
        completed_at: Date | null;
        address: string | null;
      }>(
        db,
        `SELECT p.id, p.status, p.gross, p.net, p.fee_snapshot, p.attempt, c.name AS collector_name,
                p.submitted_at, p.completed_at, p.address_snapshot->>'text' AS address
         FROM pickups p LEFT JOIN users c ON c.id = p.collector_id WHERE p.id = $1`,
        [row.subject_id],
      )
    ).rows[0];
    const items = await q<{
      attempt: number;
      name: string;
      estimated_hg: number | null;
      actual_hg: number | null;
      price_per_kg: number | null;
      subtotal: number | null;
    }>(
      db,
      `SELECT i.attempt, c.name, i.estimated_hg, i.actual_hg, i.price_per_kg, i.subtotal
       FROM pickup_items i JOIN waste_categories c ON c.id = i.category_id
       WHERE i.pickup_id = $1 ORDER BY i.attempt, c.name`,
      [row.subject_id],
    );
    const events = await q<{
      from_status: string | null;
      to_status: string;
      actor_role: string;
      client_time: Date | null;
      server_time: Date;
      lat: number | null;
      lng: number | null;
    }>(
      db,
      `SELECT from_status, to_status, actor_role, client_time, server_time,
              ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
       FROM pickup_events WHERE pickup_id = $1 ORDER BY id`,
      [row.subject_id],
    );
    const photos = await q<{ client_id: string; kind: string; upload_state: string }>(
      db,
      `SELECT client_id, kind, upload_state FROM pickup_photos WHERE pickup_id = $1 ORDER BY created_at`,
      [row.subject_id],
    );
    const codes = await q<{ mode: string; entered_at: Date; synced_at: Date; result: string }>(
      db,
      `SELECT mode, entered_at, synced_at, result FROM code_attempts WHERE pickup_id = $1 ORDER BY synced_at`,
      [row.subject_id],
    );
    return {
      pickup: pickup
        ? {
            id: pickup.id,
            status: pickup.status,
            gross: pickup.gross,
            fee: pickup.fee_snapshot,
            net: pickup.net,
            attempt: pickup.attempt,
            collectorName: pickup.collector_name,
            submittedAt: pickup.submitted_at,
            completedAt: pickup.completed_at,
            address: pickup.address,
          }
        : null,
      items: items.rows.map((i) => ({
        attempt: i.attempt,
        name: i.name,
        estimatedHg: i.estimated_hg,
        actualHg: i.actual_hg,
        pricePerKg: i.price_per_kg,
        subtotal: i.subtotal,
      })),
      timeline: events.rows.map((e) => ({
        from: e.from_status,
        to: e.to_status,
        actorRole: e.actor_role,
        deviceTime: e.client_time,
        serverTime: e.server_time,
        location: e.lat === null || e.lng === null ? null : { lat: e.lat, lng: e.lng },
      })),
      pickupPhotos: photos.rows.map((p) => ({
        clientId: p.client_id,
        kind: p.kind,
        stored: p.upload_state === 'stored',
      })),
      codes: codes.rows.map((c) => ({
        mode: c.mode,
        enteredAt: c.entered_at,
        checkedAt: c.synced_at,
        result: c.result,
      })),
    };
  }
  const payout = (
    await q<{
      id: string;
      amount: number;
      method: string;
      status: string;
      created_at: Date;
      paid_at: Date | null;
      transfer_date: string | null;
      transfer_reference: string | null;
      slip_photo_key: string | null;
      paid_by_name: string | null;
    }>(
      db,
      `SELECT r.id, r.amount, r.method, r.status, r.created_at, r.paid_at, r.transfer_date::text AS transfer_date,
              r.transfer_reference, r.slip_photo_key, o.name AS paid_by_name
       FROM payout_requests r LEFT JOIN users o ON o.id = r.paid_by WHERE r.id = $1`,
      [row.subject_id],
    )
  ).rows[0];
  return {
    payout: payout
      ? {
          id: payout.id,
          amount: payout.amount,
          method: payout.method,
          status: payout.status,
          requestedAt: payout.created_at,
          paidAt: payout.paid_at,
          paidBy: payout.paid_by_name,
          transferDate: payout.transfer_date,
          transferReference: payout.transfer_reference,
          hasSlip: payout.slip_photo_key !== null,
        }
      : null,
  };
}

async function notifyOperators(
  db: Db,
  bankSampahId: string,
  template: 'dispute_opened' | 'dispute_decided',
  payload: Record<string, unknown>,
  now: Date,
): Promise<void> {
  const { rows } = await q<{ user_id: string }>(
    db,
    `SELECT user_id FROM staff_memberships WHERE bank_sampah_id = $1 AND role = 'operator' AND active`,
    [bankSampahId],
  );
  for (const row of rows) {
    await enqueueNotification(db, { recipientId: row.user_id, template, payload, now });
  }
}

/** Opens a dispute and tells the operators (DISP-1 to DISP-3). Used for "Not received" too. */
export async function openDispute(
  tx: PoolClient,
  input: {
    subjectType: 'pickup' | 'payout';
    subjectId: string;
    bankSampahId: string;
    depositorId: string;
    reason: string;
    now: Date;
  },
): Promise<string> {
  const id = uuidv7(input.now.getTime());
  await q(
    tx,
    `INSERT INTO disputes (id, subject_type, subject_id, bank_sampah_id, opened_by, reason, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      input.subjectType,
      input.subjectId,
      input.bankSampahId,
      input.depositorId,
      input.reason,
      input.now,
    ],
  );
  await notifyOperators(
    tx,
    input.bankSampahId,
    'dispute_opened',
    { disputeId: id, subject: input.subjectType },
    input.now,
  );
  await recordEvent(tx, {
    name: 'dispute.opened',
    bankSampahId: input.bankSampahId,
    actorRole: 'depositor',
    at: input.now,
    properties: { disputeId: id, subject: input.subjectType, subjectId: input.subjectId },
  });
  return id;
}

function uniqueOpen(err: unknown): never {
  if ((err as { code?: string }).code === '23505') {
    throw new AppError(409, 'DISPUTE_OPEN', 'dispute.already_open');
  }
  throw err;
}

export function disputeRoutes(app: FastifyInstance, s: Services): void {
  // --- Depositor (DISP-1, DISP-2) ---------------------------------------------------

  app.post('/v1/pickups/:id/disputes', async (request, reply) => {
    const auth = requireAuth(request, 'depositor');
    const { id } = parse(idParams, request.params);
    const { reason } = parse(
      z.object({ reason: z.string().trim().min(5).max(1000) }),
      request.body,
    );
    const disputeId = await withTransaction(s.pool, async (tx) => {
      const now = s.clock();
      const pickup = (
        await q<{
          depositor_id: string;
          bank_sampah_id: string;
          status: string;
          completed_at: Date | null;
        }>(
          tx,
          'SELECT depositor_id, bank_sampah_id, status, completed_at FROM pickups WHERE id = $1 FOR UPDATE',
          [id],
        )
      ).rows[0];
      if (!pickup || pickup.depositor_id !== auth.userId) {
        throw new AppError(404, 'PICKUP_NOT_FOUND', 'error.not_found');
      }
      authorize(actorOf(auth), 'dispute.open', { ownerId: pickup.depositor_id });
      if (pickup.status !== 'completed' || !pickup.completed_at) {
        throw new AppError(409, 'PICKUP_NOT_COMPLETED', 'dispute.pickup_not_completed');
      }
      if (now.getTime() - pickup.completed_at.getTime() > PICKUP_DISPUTE_HOURS * HOUR) {
        throw new AppError(409, 'DISPUTE_WINDOW_CLOSED', 'dispute.window_closed');
      }
      return openDispute(tx, {
        subjectType: 'pickup',
        subjectId: id,
        bankSampahId: pickup.bank_sampah_id,
        depositorId: auth.userId,
        reason,
        now,
      });
    }).catch(uniqueOpen);
    reply.code(201);
    return { id: disputeId, status: 'open' };
  });

  app.get('/v1/disputes', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const now = s.clock();
    const { rows } = await q<DisputeRow>(
      s.pool,
      `${DISPUTE_SELECT} WHERE d.opened_by = $1 ORDER BY d.created_at DESC LIMIT 50`,
      [auth.userId],
    );
    return { disputes: rows.map((row) => disputeView(row, now)) };
  });

  /** Who may see a dispute: its depositor, an operator of its bank sampah, or an admin. */
  async function visibleDispute(auth: AuthContext, id: string, db: Db = s.pool, lock = false) {
    const row = await findDispute(db, id, lock);
    if (!row) throw new AppError(404, 'DISPUTE_NOT_FOUND', 'error.not_found');
    const allowed =
      (auth.mode === 'depositor' && row.opened_by === auth.userId) ||
      (auth.mode === 'operator' && row.bank_sampah_id === auth.bankSampahId) ||
      auth.mode === 'admin';
    if (!allowed) throw new AppError(403, 'FORBIDDEN', 'error.forbidden');
    return row;
  }

  app.put('/v1/disputes/:id/photos', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const { id } = parse(idParams, request.params);
    const body: unknown = request.body;
    const type = String(request.headers['content-type'] ?? '').split(';')[0] ?? '';
    if (!['image/jpeg', 'image/webp'].includes(type) || !Buffer.isBuffer(body)) {
      throw new AppError(415, 'PHOTO_TYPE', 'collect.photo_type');
    }
    return withTransaction(s.pool, async (tx) => {
      const row = await visibleDispute(auth, id, tx, true);
      if (row.status !== 'open') throw new AppError(409, 'DISPUTE_DECIDED', 'dispute.decided');
      if (row.evidence.length >= MAX_EVIDENCE_PHOTOS) {
        throw new AppError(409, 'TOO_MANY_PHOTOS', 'dispute.too_many_photos');
      }
      const key = `disputes/${id}/${row.evidence.length + 1}.jpg`;
      await s.photos.put(key, body, type);
      await q(tx, `UPDATE disputes SET evidence = evidence || $2::jsonb WHERE id = $1`, [
        id,
        JSON.stringify([{ key, at: s.clock().toISOString() }]),
      ]);
      return { id, photos: row.evidence.length + 1 };
    });
  });

  app.get('/v1/disputes/:id/photos/:n', async (request, reply) => {
    const auth = requireAuth(request);
    const params = parse(
      z.object({
        id: z.string().uuid(),
        n: z.coerce.number().int().min(1).max(MAX_EVIDENCE_PHOTOS),
      }),
      request.params,
    );
    const row = await visibleDispute(auth, params.id);
    const entry = row.evidence[params.n - 1];
    const object = entry ? await s.photos.get(entry.key) : null;
    if (!object) throw new AppError(404, 'PHOTO_NOT_FOUND', 'error.not_found');
    reply
      .header('content-type', object.contentType)
      .header('cache-control', 'private, max-age=86400');
    return reply.send(object.body);
  });

  // A payout's signed slip, for the operator who handled it and for admins (DISP-2).
  app.get('/v1/payouts/:id/slip', async (request, reply) => {
    const auth = requireAuth(request, 'operator', 'admin');
    const { id } = parse(idParams, request.params);
    const payout = (
      await q<{ slip_photo_key: string | null; bank_sampah_id: string }>(
        s.pool,
        `SELECT r.slip_photo_key, a.bank_sampah_id FROM payout_requests r
         JOIN ledger_accounts a ON a.id = r.account_id WHERE r.id = $1`,
        [id],
      )
    ).rows[0];
    if (!payout) throw new AppError(404, 'PAYOUT_NOT_FOUND', 'error.not_found');
    authorize(actorOf(auth), 'payout.view', { bankSampahId: payout.bank_sampah_id });
    const object = payout.slip_photo_key ? await s.photos.get(payout.slip_photo_key) : null;
    if (!object) throw new AppError(404, 'PHOTO_NOT_FOUND', 'error.not_found');
    reply
      .header('content-type', object.contentType)
      .header('cache-control', 'private, max-age=86400');
    return reply.send(object.body);
  });

  // --- Operator: the bank sampah's disputes and its answer (DISP-3) ----------------

  app.get('/v1/ops/disputes', async (request) => {
    const auth = requireAuth(request, 'operator');
    authorize(actorOf(auth), 'dispute.respond', { bankSampahId: auth.bankSampahId });
    const now = s.clock();
    const { rows } = await q<DisputeRow>(
      s.pool,
      `${DISPUTE_SELECT} WHERE d.bank_sampah_id = $1
       ORDER BY d.status = 'open' DESC, d.created_at DESC LIMIT 100`,
      [auth.bankSampahId],
    );
    return { disputes: rows.map((row) => disputeView(row, now)) };
  });

  app.get('/v1/disputes/:id', async (request) => {
    const auth = requireAuth(request);
    const { id } = parse(idParams, request.params);
    const row = await visibleDispute(auth, id);
    return { ...disputeView(row, s.clock()), ...(await subjectDetail(s.pool, row)) };
  });

  app.post('/v1/ops/disputes/:id/respond', async (request) => {
    const auth = requireAuth(request, 'operator');
    const { id } = parse(idParams, request.params);
    const { response } = parse(
      z.object({ response: z.string().trim().min(5).max(1000) }),
      request.body,
    );
    return withTransaction(s.pool, async (tx) => {
      const now = s.clock();
      const row = await visibleDispute(auth, id, tx, true);
      authorize(actorOf(auth), 'dispute.respond', { bankSampahId: row.bank_sampah_id });
      if (row.status !== 'open') throw new AppError(409, 'DISPUTE_DECIDED', 'dispute.decided');
      if (now.getTime() - row.created_at.getTime() > OPERATOR_RESPONSE_DAYS * DAY) {
        throw new AppError(409, 'RESPONSE_WINDOW_CLOSED', 'dispute.response_closed');
      }
      await q(
        tx,
        `UPDATE disputes SET operator_response = $2, operator_responded_at = $3, operator_responded_by = $4
         WHERE id = $1`,
        [id, response, now, auth.userId],
      );
      return { id, responded: true };
    });
  });

  // --- Admin: the queue and the decision (ADM-4, DISP-4, DISP-5) -------------------

  app.get('/v1/admin/disputes', async (request) => {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), 'dispute.decide');
    const query = parse(
      z.object({ status: z.enum(['open', 'decided']).default('open') }),
      request.query,
    );
    const now = s.clock();
    const { rows } = await q<DisputeRow>(
      s.pool,
      `${DISPUTE_SELECT} WHERE d.status = $1 ORDER BY d.created_at ${query.status === 'open' ? 'ASC' : 'DESC'} LIMIT 100`,
      [query.status],
    );
    return { disputes: rows.map((row) => disputeView(row, now)) };
  });

  app.post('/v1/admin/disputes/:id/decide', async (request) => {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), 'dispute.decide');
    const { id } = parse(idParams, request.params);
    const body = parse(
      z.object({
        decision: z.enum(['upheld', 'rejected']),
        reason: z.string().trim().min(5).max(1000),
        /** Pickups only: positive credits the depositor, negative takes from them (D-4). */
        adjustment: z.number().int().min(-100_000_000).max(100_000_000).optional(),
      }),
      request.body,
    );
    return withTransaction(s.pool, async (tx) => {
      const now = s.clock();
      const row = await findDispute(tx, id, true);
      if (!row) throw new AppError(404, 'DISPUTE_NOT_FOUND', 'error.not_found');
      if (row.status !== 'open') throw new AppError(409, 'DISPUTE_DECIDED', 'dispute.decided');
      let adjustment: number | null = null;

      if (row.subject_type === 'pickup') {
        if (body.decision === 'upheld' && body.adjustment !== undefined && body.adjustment !== 0) {
          const amount: number = body.adjustment;
          adjustment = amount;
          const account = await ensureAccount(tx, row.opened_by, row.bank_sampah_id);
          await adjustBalance(tx, {
            accountId: account.id,
            amount,
            reason: body.reason,
            referenceType: 'dispute',
            referenceId: id,
            createdBy: auth.userId,
          });
        } else if (body.decision === 'rejected' && body.adjustment) {
          throw new AppError(400, 'ADJUSTMENT_NOT_ALLOWED', 'dispute.adjustment_upheld_only');
        }
      } else {
        if (body.adjustment)
          throw new AppError(400, 'ADJUSTMENT_NOT_ALLOWED', 'dispute.adjustment_pickup_only');
        const payout = one(
          (
            await q<{ account_id: string; amount: number; status: string }>(
              tx,
              'SELECT account_id, amount, status FROM payout_requests WHERE id = $1 FOR UPDATE',
              [row.subject_id],
            )
          ).rows,
        );
        if (payout.status === 'paid') {
          if (body.decision === 'upheld') {
            // The bank sampah pays again: the request goes back to Requested (D-7).
            const newer = await q(
              tx,
              `SELECT 1 FROM payout_requests WHERE account_id = $1 AND status = 'requested'`,
              [payout.account_id],
            );
            if (newer.rows.length > 0) throw new AppError(409, 'PAYOUT_OPEN', 'payout.open_exists');
            await reversePayoutPaid(tx, {
              accountId: payout.account_id,
              payoutId: row.subject_id,
              amount: payout.amount,
              createdBy: auth.userId,
              reason: body.reason,
            });
            await q(
              tx,
              `UPDATE payout_requests SET status = 'requested', paid_by = NULL, paid_at = NULL,
                 transfer_date = NULL, transfer_reference = NULL, slip_photo_key = NULL,
                 updated_at = $2 WHERE id = $1`,
              [row.subject_id, now],
            );
          } else {
            await q(
              tx,
              `UPDATE payout_requests SET status = 'received', received_at = $2, received_source = 'dispute',
                 updated_at = $2 WHERE id = $1`,
              [row.subject_id, now],
            );
          }
        }
      }

      await q(
        tx,
        `UPDATE disputes SET status = 'decided', decision = $2, decision_reason = $3, decided_by = $4,
           decided_at = $5, adjustment_amount = $6 WHERE id = $1`,
        [id, body.decision, body.reason, auth.userId, now, adjustment],
      );
      await q(
        tx,
        `UPDATE ops_alerts SET resolved_at = $2 WHERE payout_id = $1 AND kind = 'payout_not_received'
           AND resolved_at IS NULL`,
        [row.subject_id, now],
      );
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'admin',
        action: 'dispute.decide',
        targetType: 'dispute',
        targetId: id,
        before: { status: 'open' },
        after: { decision: body.decision, reason: body.reason, adjustment },
      });
      // DISP-4: both sides hear the decision and the reason.
      const payload = {
        disputeId: id,
        subject: row.subject_type,
        decision: body.decision,
        reason: body.reason,
        adjustment,
      };
      await enqueueNotification(tx, {
        recipientId: row.opened_by,
        template: 'dispute_decided',
        payload,
        now,
      });
      await notifyOperators(tx, row.bank_sampah_id, 'dispute_decided', payload, now);
      await recordEvent(tx, {
        name: 'dispute.decided',
        bankSampahId: row.bank_sampah_id,
        actorRole: 'admin',
        at: now,
        properties: { disputeId: id, subject: row.subject_type, decision: body.decision },
      });
      return { id, status: 'decided', decision: body.decision, adjustment };
    });
  });
}
