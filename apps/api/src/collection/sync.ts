/**
 * The collector's action queue arriving at the server (DESIGN 6.1, COLL-2, COLL-4,
 * COLL-5, WEIGH-1 to WEIGH-8). Actions are applied in the phone's order, each in its own
 * transaction, and each answer is stored so a repeat gets the same answer.
 */
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { q, withTransaction, type Db } from '../db/tx';
import type { AuthContext } from '../http/auth';
import type { Services } from '../http/services';
import { AppError } from '../lib/errors';
import { pointSchema, type Point } from '../lib/geo';
import { enqueueNotification } from '../notify/outbox';
import {
  checkCode,
  effectiveTime,
  lateCode,
  lockPickup,
  submitWeighing,
  transition,
  wasteTaken,
  type CollectionPickup,
} from './core';
import { collectorView } from './views';

export const NOT_PRESENT_WAIT_MS = 10 * 60_000;
const DAY = 24 * 60 * 60_000;

const clientIds = z.array(z.string().uuid()).max(5).default([]);

export const syncAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), payload: z.object({}).default({}) }),
  z.object({ type: z.literal('arrived'), payload: z.object({}).default({}) }),
  z.object({
    type: z.literal('submit_weighing'),
    payload: z.object({
      items: z
        .array(
          z.object({
            categoryId: z.string().uuid(),
            actualHg: z.number().int().min(0).max(10_000),
            pricePerKg: z.number().int().min(0).optional(),
          }),
        )
        .min(1)
        .max(20),
      photoClientIds: clientIds,
    }),
  }),
  z.object({
    type: z.literal('enter_code'),
    payload: z.object({ code: z.string().regex(/^\d{4}$/), mode: z.enum(['online', 'offline']) }),
  }),
  z.object({
    type: z.literal('fail'),
    payload: z.object({
      reason: z.enum(['not_present', 'not_found', 'not_sorted', 'not_accepted', 'other']),
      note: z.string().trim().max(300).optional(),
      photoClientIds: clientIds,
    }),
  }),
]);

const envelope = z.object({
  actionId: z.string().uuid(),
  seq: z.number().int().min(0),
  pickupId: z.string().uuid(),
  baseVersion: z.number().int().min(1).optional(),
  clientTime: z.string().datetime({ offset: true }).optional(),
  location: pointSchema.nullable().optional(),
});

export const syncBody = z.object({
  actions: z.array(z.unknown()).min(1).max(50),
});

export type ActionStatus =
  | 'applied'
  | 'duplicate'
  | 'rejected'
  | 'code_valid'
  | 'code_invalid'
  | 'code_locked'
  | 'code_ignored';

export interface ActionResult {
  actionId: string;
  status: ActionStatus;
  reason?: 'reassigned' | 'cancelled' | 'closed' | 'invalid' | 'not_found';
  messageKey?: string;
  details?: Record<string, unknown>;
  /** The pickup as it is now, for the phone's cache. Null once it isn't the collector's. */
  pickup?: Awaited<ReturnType<typeof collectorView>> | null;
}

type Parsed = z.infer<typeof envelope> & z.infer<typeof syncAction>;

/** Parses one action; a malformed one is rejected on its own without stopping the rest. */
export function parseAction(raw: unknown): Parsed | ActionResult {
  const head = envelope.safeParse(raw);
  const body = syncAction.safeParse(raw);
  if (head.success && body.success) return { ...head.data, ...body.data };
  const actionId =
    typeof raw === 'object' &&
    raw !== null &&
    typeof (raw as { actionId?: unknown }).actionId === 'string'
      ? (raw as { actionId: string }).actionId
      : 'unknown';
  return { actionId, status: 'rejected', reason: 'invalid', messageKey: 'error.validation_failed' };
}

async function storeResult(
  db: Db,
  auth: AuthContext,
  action: Parsed,
  result: ActionResult,
  now: Date,
): Promise<void> {
  const stored: ActionResult = { ...result };
  delete stored.pickup;
  await q(
    db,
    `INSERT INTO sync_actions (action_id, collector_id, device_id, seq, pickup_id, type, client_time,
                               result, received_at)
     VALUES ($1, $2, $3, $4, (SELECT id FROM pickups WHERE id = $5), $6, $7, $8, $9)
     ON CONFLICT (action_id) DO NOTHING`,
    [
      action.actionId,
      auth.userId,
      auth.deviceId,
      action.seq,
      action.pickupId,
      action.type,
      action.clientTime ?? null,
      JSON.stringify(stored),
      now,
    ],
  );
}

async function blockIfNotPresentThrice(tx: Db, pickup: CollectionPickup, now: Date): Promise<void> {
  const { rows } = await q<{ count: number }>(
    tx,
    `SELECT count(*)::int AS count FROM pickups
     WHERE depositor_id = $1 AND status = 'failed' AND failure_reason = 'not_present'
       AND updated_at > $2`,
    [pickup.depositor_id, new Date(now.getTime() - 30 * DAY)],
  );
  if ((rows[0]?.count ?? 0) < 3) return;
  const until = new Date(now.getTime() + 14 * DAY);
  await q(tx, 'UPDATE users SET booking_blocked_until = $2 WHERE id = $1', [
    pickup.depositor_id,
    until,
  ]);
  await enqueueNotification(tx, {
    recipientId: pickup.depositor_id,
    template: 'booking_blocked',
    payload: { until: until.toISOString() },
    now,
  });
}

async function apply(
  s: Services,
  tx: PoolClient,
  auth: AuthContext,
  action: Parsed,
  pickup: CollectionPickup,
  now: Date,
): Promise<ActionResult> {
  const clientTime = action.clientTime ? new Date(action.clientTime) : null;
  const location: Point | null = action.location ?? null;
  const actor = { id: auth.userId, role: 'collector' as const, deviceId: auth.deviceId };
  const base = { actor, now, clientTime, location, actionId: action.actionId };
  const invalid = (messageKey: string, details: Record<string, unknown> = {}): ActionResult => ({
    actionId: action.actionId,
    status: 'rejected',
    reason: 'invalid',
    messageKey,
    details: { status: pickup.status, ...details },
  });

  switch (action.type) {
    case 'start': {
      if (pickup.status !== 'assigned') return invalid('collect.wrong_status');
      await q(tx, 'UPDATE pickups SET started_at = $2 WHERE id = $1', [
        pickup.id,
        effectiveTime(clientTime, now).at,
      ]);
      await transition(tx, pickup, 'en_route', base);
      await enqueueNotification(tx, {
        recipientId: pickup.depositor_id,
        template: 'pickup_started',
        payload: { pickupId: pickup.id },
        now,
      });
      return { actionId: action.actionId, status: 'applied' };
    }
    case 'arrived': {
      if (pickup.status !== 'en_route') return invalid('collect.wrong_status');
      await q(tx, 'UPDATE pickups SET arrived_at = $2 WHERE id = $1', [
        pickup.id,
        effectiveTime(clientTime, now).at,
      ]);
      await transition(tx, pickup, 'arrived', base);
      await enqueueNotification(tx, {
        recipientId: pickup.depositor_id,
        template: 'pickup_arrived',
        payload: { pickupId: pickup.id },
        now,
      });
      return { actionId: action.actionId, status: 'applied' };
    }
    case 'submit_weighing': {
      if (pickup.status !== 'arrived') return invalid('collect.wrong_status');
      const result = await submitWeighing(tx, pickup, {
        items: action.payload.items,
        photoClientIds: action.payload.photoClientIds,
        clientTime,
        location,
        actor,
        actionId: action.actionId,
        now,
      });
      return { actionId: action.actionId, status: 'applied', details: result };
    }
    case 'enter_code': {
      if (pickup.status !== 'awaiting_confirmation') return invalid('collect.wrong_status');
      const { result, attemptsLeft } = await checkCode(tx, s.encryptor, pickup, {
        code: action.payload.code,
        mode: action.payload.mode,
        enteredAt: effectiveTime(clientTime, now).at,
        collectorId: auth.userId,
        deviceId: auth.deviceId,
        actionId: action.actionId,
        now,
      });
      return {
        actionId: action.actionId,
        status: `code_${result}`,
        details: { attemptsLeft },
      };
    }
    case 'fail': {
      if (!['assigned', 'en_route', 'arrived'].includes(pickup.status)) {
        return invalid('collect.wrong_status');
      }
      const { reason, note, photoClientIds } = action.payload;
      if (reason === 'other' && !note) return invalid('collect.note_required');
      if ((reason === 'not_present' || reason === 'not_found') && photoClientIds.length === 0) {
        return invalid('collect.failure_photo_required');
      }
      if (reason === 'not_present') {
        const at = effectiveTime(clientTime, now).at;
        if (
          pickup.status !== 'arrived' ||
          !pickup.arrived_at ||
          at.getTime() - pickup.arrived_at.getTime() < NOT_PRESENT_WAIT_MS
        ) {
          return invalid('collect.wait_before_not_present', {
            arrivedAt: pickup.arrived_at?.toISOString() ?? null,
          });
        }
      }
      for (const clientId of photoClientIds) {
        await q(
          tx,
          `INSERT INTO pickup_photos (pickup_id, kind, object_key, client_id, created_at)
           VALUES ($1, 'failure', $2, $3, $4) ON CONFLICT (pickup_id, client_id) DO NOTHING`,
          [pickup.id, `pickups/${pickup.id}/${clientId}.jpg`, clientId, now],
        );
      }
      await q(tx, 'UPDATE pickups SET failure_reason = $2, failure_note = $3 WHERE id = $1', [
        pickup.id,
        reason,
        note ?? null,
      ]);
      await transition(tx, pickup, 'failed', { ...base, details: { reason } });
      await enqueueNotification(tx, {
        recipientId: pickup.depositor_id,
        template: 'pickup_failed',
        payload: { pickupId: pickup.id, reason },
        now,
      });
      if (reason === 'not_present') await blockIfNotPresentThrice(tx, pickup, now);
      return { actionId: action.actionId, status: 'applied' };
    }
  }
}

/** Applies one action and returns its result; never throws for a bad action. */
export async function processAction(
  s: Services,
  auth: AuthContext,
  action: Parsed,
): Promise<ActionResult> {
  const previous = await q<{ result: ActionResult }>(
    s.pool,
    'SELECT result FROM sync_actions WHERE action_id = $1',
    [action.actionId],
  );
  const stored = previous.rows[0];
  if (stored) return { ...stored.result, actionId: action.actionId, status: 'duplicate' };

  const now = s.clock();
  try {
    return await withTransaction(s.pool, async (tx) => {
      const pickup = await lockPickup(tx, action.pickupId);
      let result: ActionResult;
      if (!pickup) {
        result = { actionId: action.actionId, status: 'rejected', reason: 'not_found' };
      } else if (pickup.collector_id !== auth.userId) {
        // Reassigned while the phone was offline (PRD 7.2).
        result = { actionId: action.actionId, status: 'rejected', reason: 'reassigned' };
      } else if (pickup.status === 'cancelled') {
        if (action.type === 'enter_code') {
          await lateCode(tx, pickup, {
            collectorId: auth.userId,
            mode: action.payload.mode,
            enteredAt: effectiveTime(action.clientTime ? new Date(action.clientTime) : null, now)
              .at,
            now,
            actionId: action.actionId,
          });
        }
        result = {
          actionId: action.actionId,
          status: 'rejected',
          reason: 'cancelled',
          details: { returnWaste: wasteTaken(pickup) },
        };
      } else if (['completed', 'failed', 'expired'].includes(pickup.status)) {
        result = {
          actionId: action.actionId,
          status: 'rejected',
          reason: 'closed',
          details: { status: pickup.status },
        };
      } else {
        result = await apply(s, tx, auth, action, pickup, now);
      }
      await storeResult(tx, auth, action, result, now);
      const mine = pickup && pickup.collector_id === auth.userId;
      return { ...result, pickup: mine ? await collectorView(tx, action.pickupId) : null };
    });
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      return { actionId: action.actionId, status: 'duplicate' };
    }
    if (!(err instanceof AppError)) throw err;
    const result: ActionResult = {
      actionId: action.actionId,
      status: 'rejected',
      reason: 'invalid',
      messageKey: err.messageKey,
      details: err.details,
    };
    await storeResult(s.pool, auth, action, result, now);
    return { ...result, pickup: await collectorView(s.pool, action.pickupId) };
  }
}
