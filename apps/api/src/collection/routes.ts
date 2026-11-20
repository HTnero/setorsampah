/**
 * Phase 4 endpoints (PRD 4.4 to 4.6, 8.3, 8.4): the operator's pickup list, assignment
 * and cancellation; the collector's list, sync and photos; the depositor's confirmation
 * and rejection; and the operator's problem list.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { localDate, type BankTimeZone } from '@setorsampah/shared';
import { cancelPickup } from '../booking/pickups';
import { one, q, withTransaction } from '../db/tx';
import { actorOf, parse, requireAuth } from '../http/auth';
import type { Services } from '../http/services';
import { AppError } from '../lib/errors';
import { authorize } from '../lib/policy';
import { enqueueNotification } from '../notify/outbox';
import { bookingDates } from '../scheduling/windows';
import {
  completePickup,
  lockPickup,
  raiseAlert,
  rejectWeighing,
  transition,
  wasteTaken,
} from './core';
import { parseAction, processAction, syncBody, type ActionResult } from './sync';
import { collectorCatalog, collectorList } from './views';

const idParams = z.object({ id: z.string().uuid() });
const clientParams = z.object({ clientId: z.string().uuid() });
const MAX_PHOTO_BYTES = 1_500_000;
const PHOTO_TYPES = ['image/jpeg', 'image/webp'];

export const STATUS_GROUPS = {
  unassigned: ['requested'],
  assigned: ['assigned'],
  under_way: ['en_route', 'arrived'],
  awaiting: ['awaiting_confirmation'],
  closed: ['completed', 'cancelled', 'failed', 'expired'],
} as const;
type StatusGroup = keyof typeof STATUS_GROUPS;

export function collectionRoutes(app: FastifyInstance, s: Services): void {
  app.addContentTypeParser(
    PHOTO_TYPES,
    { parseAs: 'buffer', bodyLimit: MAX_PHOTO_BYTES },
    (_request, body, done) => done(null, body),
  );

  // --- Operator: pickup list, assignment, cancellation (ASSIGN-1, ASSIGN-2, OPS-2, OPS-5)

  app.get('/v1/ops/pickups', async (request) => {
    const auth = requireAuth(request, 'operator');
    authorize(actorOf(auth), 'pickup.assign', { bankSampahId: auth.bankSampahId });
    const bankSampahId = auth.bankSampahId as string;
    const query = parse(
      z.object({
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        group: z.enum(Object.keys(STATUS_GROUPS) as [StatusGroup, ...StatusGroup[]]).optional(),
        collectorId: z.string().uuid().optional(),
        windowId: z.string().uuid().optional(),
      }),
      request.query,
    );
    const now = s.clock();
    const { tz } = one(
      (
        await q<{ tz: BankTimeZone }>(s.pool, 'SELECT tz FROM bank_sampah WHERE id = $1', [
          bankSampahId,
        ])
      ).rows,
    );
    const date = query.date ?? localDate(now, tz);
    const { rows } = await q<{
      id: string;
      status: string;
      window_id: string;
      start_at: Date;
      end_at: Date;
      address_text: string;
      depositor_name: string;
      collector_id: string | null;
      collector_name: string | null;
      estimated_hg: number | null;
      problems: string[];
    }>(
      s.pool,
      `SELECT p.id, p.status, p.window_id, w.start_at, w.end_at,
              p.address_snapshot->>'text' AS address_text, d.name AS depositor_name,
              p.collector_id, c.name AS collector_name,
              (SELECT sum(estimated_hg)::int FROM pickup_items i
               WHERE i.pickup_id = p.id AND i.attempt = 1) AS estimated_hg,
              COALESCE((SELECT array_agg(a.kind ORDER BY a.created_at) FROM ops_alerts a
                        WHERE a.pickup_id = p.id AND a.resolved_at IS NULL), '{}') AS problems
       FROM pickups p
       JOIN time_windows w ON w.id = p.window_id
       JOIN users d ON d.id = p.depositor_id
       LEFT JOIN users c ON c.id = p.collector_id
       WHERE p.bank_sampah_id = $1 AND w.date = $2::date
         AND ($3::uuid IS NULL OR p.collector_id = $3)
         AND ($4::uuid IS NULL OR p.window_id = $4)
       ORDER BY w.start_at, p.created_at`,
      [bankSampahId, date, query.collectorId ?? null, query.windowId ?? null],
    );
    const groupOf = (status: string): StatusGroup =>
      (Object.entries(STATUS_GROUPS).find(([, statuses]) =>
        (statuses as readonly string[]).includes(status),
      )?.[0] ?? 'closed') as StatusGroup;
    const counts = Object.fromEntries(
      Object.keys(STATUS_GROUPS).map((group) => [group, 0]),
    ) as Record<StatusGroup, number>;
    let problems = 0;
    for (const row of rows) {
      counts[groupOf(row.status)] += 1;
      if (row.problems.length > 0) problems += 1;
    }
    return {
      date,
      dates: bookingDates(now, tz),
      counts: { ...counts, problems },
      pickups: rows
        .filter((row) => !query.group || groupOf(row.status) === query.group)
        .map((row) => ({
          id: row.id,
          status: row.status,
          window: { id: row.window_id, startAt: row.start_at, endAt: row.end_at },
          late:
            row.end_at.getTime() < now.getTime() &&
            ['assigned', 'en_route', 'arrived'].includes(row.status),
          addressText: row.address_text,
          depositorFirstName: row.depositor_name.trim().split(/\s+/)[0] ?? row.depositor_name,
          collector: row.collector_id ? { id: row.collector_id, name: row.collector_name } : null,
          estimatedHg: row.estimated_hg,
          problems: row.problems,
        })),
    };
  });

  app.post('/v1/ops/pickups/assign', async (request) => {
    const auth = requireAuth(request, 'operator');
    const body = parse(
      z.object({
        pickupIds: z.array(z.string().uuid()).min(1).max(50),
        collectorId: z.string().uuid(),
      }),
      request.body,
    );
    authorize(actorOf(auth), 'pickup.assign', { bankSampahId: auth.bankSampahId });
    const now = s.clock();
    const collector = (
      await q<{ name: string }>(
        s.pool,
        `SELECT u.name FROM staff_memberships m JOIN users u ON u.id = m.user_id
         WHERE m.user_id = $1 AND m.bank_sampah_id = $2 AND m.role = 'collector' AND m.active
           AND u.status = 'active'`,
        [body.collectorId, auth.bankSampahId],
      )
    ).rows[0];
    if (!collector) throw new AppError(400, 'COLLECTOR_INVALID', 'ops.collector_invalid');

    const results: Array<{
      pickupId: string;
      result: 'assigned' | 'unchanged' | 'not_assignable';
    }> = [];
    for (const pickupId of [...new Set(body.pickupIds)].sort()) {
      results.push(
        await withTransaction(s.pool, async (tx) => {
          const pickup = await lockPickup(tx, pickupId);
          if (!pickup) throw new AppError(404, 'PICKUP_NOT_FOUND', 'error.not_found');
          authorize(actorOf(auth), 'pickup.assign', { bankSampahId: pickup.bank_sampah_id });
          if (pickup.status !== 'requested' && pickup.status !== 'assigned') {
            return { pickupId, result: 'not_assignable' as const };
          }
          if (pickup.collector_id === body.collectorId)
            return { pickupId, result: 'unchanged' as const };
          const previous = pickup.collector_id;
          await q(tx, 'UPDATE pickups SET collector_id = $2 WHERE id = $1', [
            pickupId,
            body.collectorId,
          ]);
          await transition(tx, pickup, 'assigned', {
            actor: { id: auth.userId, role: 'operator', deviceId: auth.deviceId },
            now,
            details: { collectorId: body.collectorId, previousCollectorId: previous },
          });
          await q(
            tx,
            `UPDATE ops_alerts SET resolved_at = $2
             WHERE pickup_id = $1 AND kind IN ('unassigned_soon', 'never_started') AND resolved_at IS NULL`,
            [pickupId, now],
          );
          await enqueueNotification(tx, {
            recipientId: body.collectorId,
            template: 'pickup_assigned_collector',
            payload: { pickupId },
            now,
          });
          if (previous) {
            await enqueueNotification(tx, {
              recipientId: previous,
              template: 'pickup_reassigned_collector',
              payload: { pickupId },
              now,
            });
          }
          await enqueueNotification(tx, {
            recipientId: pickup.depositor_id,
            template: 'pickup_assigned',
            payload: { pickupId, collectorName: collector.name },
            now,
          });
          return { pickupId, result: 'assigned' as const };
        }),
      );
    }
    return { results };
  });

  // Any status before Completed, with a reason. If the waste was taken, the collector is
  // told to return it and the operator's list shows it (OPS-5). Operators can't confirm.
  app.post('/v1/ops/pickups/:id/cancel', async (request) => {
    const auth = requireAuth(request, 'operator');
    const { id } = parse(idParams, request.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(200) }), request.body);
    return withTransaction(s.pool, async (tx) => {
      const now = s.clock();
      const pickup = await lockPickup(tx, id);
      if (!pickup) throw new AppError(404, 'PICKUP_NOT_FOUND', 'error.not_found');
      authorize(actorOf(auth), 'pickup.cancel', { bankSampahId: pickup.bank_sampah_id });
      if (['completed', 'cancelled', 'failed', 'expired'].includes(pickup.status)) {
        throw new AppError(409, 'PICKUP_CLOSED', 'ops.pickup_closed');
      }
      await cancelPickup(tx, pickup, {
        actorId: auth.userId,
        actorRole: 'operator',
        reason,
        now,
        deviceId: auth.deviceId,
        notifyDepositor: true,
      });
      const returnWaste = wasteTaken(pickup);
      if (returnWaste) await raiseAlert(tx, pickup, 'return_waste', now, { reason });
      return { id, status: 'cancelled', returnWaste };
    });
  });

  app.get('/v1/ops/alerts', async (request) => {
    const auth = requireAuth(request, 'operator');
    authorize(actorOf(auth), 'pickup.assign', { bankSampahId: auth.bankSampahId });
    const { rows } = await q<{
      id: string;
      kind: string;
      pickup_id: string | null;
      payout_id: string | null;
      collector_id: string | null;
      details: Record<string, unknown>;
      created_at: Date;
    }>(
      s.pool,
      `SELECT id, kind, pickup_id, payout_id, collector_id, details, created_at FROM ops_alerts
       WHERE bank_sampah_id = $1 AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 100`,
      [auth.bankSampahId],
    );
    return {
      alerts: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        pickupId: row.pickup_id,
        payoutId: row.payout_id,
        collectorId: row.collector_id,
        details: row.details,
        createdAt: row.created_at,
      })),
    };
  });

  app.post('/v1/ops/alerts/:id/resolve', async (request) => {
    const auth = requireAuth(request, 'operator');
    const { id } = parse(idParams, request.params);
    const updated = await q(
      s.pool,
      'UPDATE ops_alerts SET resolved_at = $3 WHERE id = $1 AND bank_sampah_id = $2 AND resolved_at IS NULL',
      [id, auth.bankSampahId, s.clock()],
    );
    if (updated.rowCount === 0) throw new AppError(404, 'ALERT_NOT_FOUND', 'error.not_found');
    return { id, resolved: true };
  });

  // --- Collector (COLL-1 to COLL-6) -------------------------------------------------

  /** Everything the phone caches for offline work (DESIGN 6.1). */
  app.get('/v1/collector/state', async (request) => {
    const auth = requireAuth(request, 'collector');
    const now = s.clock();
    return {
      serverTime: now,
      pickups: await collectorList(s.pool, auth.userId),
      catalog: auth.bankSampahId ? await collectorCatalog(s.pool, auth.bankSampahId, now) : [],
    };
  });

  app.post('/v1/sync', async (request) => {
    const auth = requireAuth(request, 'collector');
    const { actions } = parse(syncBody, request.body);
    const parsed = actions.map(parseAction);
    const ordered = [...parsed].sort(
      (a, b) => ('seq' in a ? a.seq : -1) - ('seq' in b ? b.seq : -1),
    );
    const results: ActionResult[] = [];
    for (const action of ordered) {
      results.push('seq' in action ? await processAction(s, auth, action) : action);
    }
    return { serverTime: s.clock(), results };
  });

  // --- Photos (DESIGN 6.1: compressed on the phone, then uploaded) ----------------------

  async function photoFor(clientId: string) {
    const { rows } = await q<{
      id: string;
      object_key: string;
      kind: string;
      upload_state: string;
      depositor_id: string;
      collector_id: string | null;
      bank_sampah_id: string;
    }>(
      s.pool,
      `SELECT f.id, f.object_key, f.kind, f.upload_state, p.depositor_id, p.collector_id, p.bank_sampah_id
       FROM pickup_photos f JOIN pickups p ON p.id = f.pickup_id
       WHERE f.client_id = $1`,
      [clientId],
    );
    return rows[0] ?? null;
  }

  app.put('/v1/photos/:clientId', async (request) => {
    const auth = requireAuth(request, 'collector', 'depositor');
    const { clientId } = parse(clientParams, request.params);
    const contentType = String(request.headers['content-type'] ?? '').split(';')[0] ?? '';
    const body: unknown = request.body;
    if (!PHOTO_TYPES.includes(contentType) || !Buffer.isBuffer(body)) {
      throw new AppError(415, 'PHOTO_TYPE', 'collect.photo_type');
    }
    const photo = await photoFor(clientId);
    // The photo row appears when the action that uses it reaches the server.
    if (!photo) throw new AppError(404, 'PHOTO_UNKNOWN', 'collect.photo_unknown');
    const allowed =
      photo.kind === 'booking'
        ? auth.mode === 'depositor' && photo.depositor_id === auth.userId
        : auth.mode === 'collector' && photo.collector_id === auth.userId;
    if (!allowed) throw new AppError(403, 'FORBIDDEN', 'error.forbidden');
    if (photo.upload_state !== 'stored') {
      await s.photos.put(photo.object_key, body, contentType);
      await q(s.pool, `UPDATE pickup_photos SET upload_state = 'stored' WHERE id = $1`, [photo.id]);
    }
    return { clientId, stored: true };
  });

  app.get('/v1/photos/:clientId', async (request, reply) => {
    const auth = requireAuth(request);
    const { clientId } = parse(clientParams, request.params);
    const photo = await photoFor(clientId);
    if (!photo || photo.upload_state !== 'stored') {
      throw new AppError(404, 'PHOTO_NOT_FOUND', 'error.not_found');
    }
    const allowed =
      (auth.mode === 'depositor' && photo.depositor_id === auth.userId) ||
      (auth.mode === 'collector' && photo.collector_id === auth.userId) ||
      (auth.mode === 'operator' && photo.bank_sampah_id === auth.bankSampahId) ||
      auth.mode === 'admin';
    if (!allowed) throw new AppError(403, 'FORBIDDEN', 'error.forbidden');
    const object = await s.photos.get(photo.object_key);
    if (!object) throw new AppError(404, 'PHOTO_NOT_FOUND', 'error.not_found');
    reply
      .header('content-type', object.contentType)
      .header('cache-control', 'private, max-age=86400');
    return reply.send(object.body);
  });

  // --- Depositor: confirm or reject the weighing (WEIGH-5, WEIGH-9) ---------------------

  app.post('/v1/pickups/:id/confirm', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const { id } = parse(idParams, request.params);
    const { version } = parse(z.object({ version: z.number().int().min(1) }), request.body);
    return withTransaction(s.pool, async (tx) => {
      const pickup = await lockPickup(tx, id);
      if (!pickup || pickup.depositor_id !== auth.userId) {
        throw new AppError(404, 'PICKUP_NOT_FOUND', 'error.not_found');
      }
      authorize(actorOf(auth), 'pickup.confirm', { ownerId: pickup.depositor_id });
      // The figures the depositor saw must be the current ones (DESIGN 5.1).
      if (pickup.version !== version) {
        throw new AppError(409, 'FIGURES_CHANGED', 'confirm.figures_changed', {
          version: pickup.version,
        });
      }
      const { net } = await completePickup(tx, pickup, {
        actor: { id: auth.userId, role: 'depositor', deviceId: auth.deviceId },
        how: 'depositor',
        now: s.clock(),
      });
      return { id, status: 'completed', net };
    });
  });

  app.post('/v1/pickups/:id/reject', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const { id } = parse(idParams, request.params);
    const body = parse(
      z.object({
        reason: z.enum(['weight_wrong', 'category_wrong', 'price_wrong', 'other']),
        note: z.string().trim().max(300).optional(),
      }),
      request.body,
    );
    return withTransaction(s.pool, async (tx) => {
      const pickup = await lockPickup(tx, id);
      if (!pickup || pickup.depositor_id !== auth.userId) {
        throw new AppError(404, 'PICKUP_NOT_FOUND', 'error.not_found');
      }
      if (body.reason === 'other' && !body.note) {
        throw new AppError(400, 'NOTE_REQUIRED', 'confirm.note_required');
      }
      const outcome = await rejectWeighing(tx, pickup, {
        actor: { id: auth.userId, role: 'depositor', deviceId: auth.deviceId },
        reason: body.reason,
        note: body.note ?? null,
        now: s.clock(),
      });
      return { id, outcome, status: outcome === 'reweigh' ? 'arrived' : 'cancelled' };
    });
  });
}
