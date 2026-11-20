/**
 * The pickup's life after booking (DESIGN 5.1 to 5.3): status changes, weighing with the
 * server's prices, completion with the ledger credit, codes and rejection. Every
 * function runs inside the caller's transaction, with the pickup row locked.
 */
import type { PoolClient } from 'pg';
import { netCredit, subtotal, type PickupStatus } from '@setorsampah/shared';
import { cancelPickup, type PickupRow } from '../booking/pickups';
import { q, type Db } from '../db/tx';
import { safeEqual } from '../identity/secrets';
import { creditPickup } from '../ledger/ledger';
import { recordEvent } from '../lib/analytics';
import type { Encryptor } from '../lib/crypto';
import { AppError } from '../lib/errors';
import type { Point } from '../lib/geo';
import { enqueueNotification, notifyOperators } from '../notify/outbox';

export const MAX_CODE_ATTEMPTS = 3;
const HOUR = 60 * 60_000;

export interface CollectionPickup extends PickupRow {
  code_attempts: number;
  code_locked: boolean;
  flags: string[];
  submitted_at: Date | null;
  started_at: Date | null;
  arrived_at: Date | null;
}

const COLUMNS = `id, depositor_id, bank_sampah_id, window_id, collector_id, status, attempt,
  version, address_snapshot, note, fee_snapshot, estimate_gross, gross, net, code_ciphertext,
  cancel_reason, cancelled_by_role, created_at, code_attempts, code_locked, flags,
  submitted_at, started_at, arrived_at`;

export async function lockPickup(db: Db, id: string): Promise<CollectionPickup | null> {
  const { rows } = await q<CollectionPickup>(
    db,
    `SELECT ${COLUMNS} FROM pickups WHERE id = $1 FOR UPDATE`,
    [id],
  );
  return rows[0] ?? null;
}

export type ActorRole = 'depositor' | 'collector' | 'operator' | 'admin' | 'system';

export interface Actor {
  id: string | null;
  role: ActorRole;
  deviceId?: string | null;
}

/**
 * Device time for an action, when believable: not in the future (a minute's grace) and
 * not more than 48 hours old. Otherwise the server's time (D-14).
 */
export function effectiveTime(
  clientTime: Date | null,
  now: Date,
): { at: Date; source: 'device' | 'server' } {
  if (
    clientTime &&
    clientTime.getTime() <= now.getTime() + 60_000 &&
    clientTime.getTime() >= now.getTime() - 48 * HOUR
  ) {
    return { at: new Date(Math.min(clientTime.getTime(), now.getTime())), source: 'device' };
  }
  return { at: now, source: 'server' };
}

/** Moves a pickup to a new status, with its event and analytics rows (DESIGN 5.1). */
export async function transition(
  tx: Db,
  pickup: CollectionPickup,
  to: PickupStatus,
  input: {
    actor: Actor;
    now: Date;
    clientTime?: Date | null;
    location?: Point | null;
    actionId?: string | null;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  await q(
    tx,
    'UPDATE pickups SET status = $2, version = version + 1, updated_at = $3 WHERE id = $1',
    [pickup.id, to, input.now],
  );
  await q(
    tx,
    `INSERT INTO pickup_events (pickup_id, from_status, to_status, actor_id, actor_role, device_id,
                                client_time, server_time, location, action_id, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
             CASE WHEN $9::float8 IS NULL THEN NULL
                  ELSE ST_SetSRID(ST_MakePoint($9, $10), 4326)::geography END,
             $11, $12)`,
    [
      pickup.id,
      pickup.status,
      to,
      input.actor.id,
      input.actor.role,
      input.actor.deviceId ?? null,
      input.clientTime ?? null,
      input.now,
      input.location?.lng ?? null,
      input.location?.lat ?? null,
      input.actionId ?? null,
      JSON.stringify(input.details ?? {}),
    ],
  );
  // ANL-1, DESIGN 11: enough to compute every metric, and nothing personal.
  const properties: Record<string, unknown> = {
    pickupId: pickup.id,
    depositorId: pickup.depositor_id,
    fromStatus: pickup.status,
    attempt: pickup.attempt,
  };
  if (to === 'arrived' && pickup.status === 'en_route') {
    const window = (
      await q<{ start_at: Date; end_at: Date }>(
        tx,
        'SELECT start_at, end_at FROM time_windows WHERE id = $1',
        [pickup.window_id],
      )
    ).rows[0];
    properties.arrivedAt = effectiveTime(input.clientTime ?? null, input.now).at.toISOString();
    properties.windowStartAt = window?.start_at.toISOString() ?? null;
    properties.windowEndAt = window?.end_at.toISOString() ?? null;
  }
  await recordEvent(tx, {
    name: `pickup.${to}`,
    bankSampahId: pickup.bank_sampah_id,
    actorRole: input.actor.role,
    at: input.now,
    properties,
  });
}

export type AlertKind =
  | 'unassigned_soon'
  | 'never_started'
  | 'running_late'
  | 'code_rejected'
  | 'late_code'
  | 'return_waste'
  | 'price_mismatch';

/** An item for the operator's problem list, raised once per pickup and kind. */
export async function raiseAlert(
  tx: Db,
  pickup: Pick<PickupRow, 'id' | 'bank_sampah_id'>,
  kind: AlertKind,
  now: Date,
  details: Record<string, unknown> = {},
): Promise<boolean> {
  const result = await q(
    tx,
    `INSERT INTO ops_alerts (bank_sampah_id, pickup_id, kind, details, created_at)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT (kind, pickup_id) DO NOTHING`,
    [pickup.bank_sampah_id, pickup.id, kind, JSON.stringify(details), now],
  );
  const raised = (result.rowCount ?? 0) > 0;
  // NOTIF-4: operators hear of unassigned and stalled pickups and failed codes.
  if (raised && NOTIFIED_ALERTS.has(kind)) {
    await notifyOperators(
      tx,
      pickup.bank_sampah_id,
      'ops_alert',
      { kind, pickupId: pickup.id },
      now,
    );
  }
  return raised;
}

const NOTIFIED_ALERTS: ReadonlySet<AlertKind> = new Set<AlertKind>([
  'unassigned_soon',
  'never_started',
  'code_rejected',
]);

// --- Weighing (WEIGH-1 to WEIGH-4, PRICE-4, PRICE-9, D-14) ---------------------------

export interface WeighingItem {
  categoryId: string;
  actualHg: number;
  /** The price the collector's phone used, if it sent one. */
  pricePerKg?: number;
}

export type PriceCheck = 'match' | 'server_higher' | 'server_lower';

export async function submitWeighing(
  tx: Db,
  pickup: CollectionPickup,
  input: {
    items: WeighingItem[];
    photoClientIds: string[];
    clientTime: Date | null;
    location: Point | null;
    actor: Actor;
    actionId: string | null;
    now: Date;
  },
): Promise<{ gross: number; net: number; priceCheck: PriceCheck }> {
  const weighed = input.items.filter((item) => item.actualHg > 0);
  if (weighed.length === 0) throw new AppError(400, 'WEIGHING_EMPTY', 'collect.weighing_empty');
  if (input.photoClientIds.length === 0) {
    throw new AppError(400, 'SCALE_PHOTO_REQUIRED', 'collect.scale_photo_required');
  }
  if (new Set(weighed.map((item) => item.categoryId)).size !== weighed.length) {
    throw new AppError(400, 'CATEGORY_TWICE', 'error.validation_failed');
  }
  const { at, source } = effectiveTime(input.clientTime, input.now);

  // Prices in effect when the weighing was submitted (PRICE-4, D-14).
  const { rows: prices } = await q<{ category_id: string; price_per_kg: number }>(
    tx,
    `SELECT c.id AS category_id, p.price_per_kg
     FROM bank_categories bc
     JOIN waste_categories c ON c.id = bc.category_id AND c.active
     JOIN LATERAL (
       SELECT price_per_kg FROM prices
       WHERE bank_sampah_id = bc.bank_sampah_id AND category_id = c.id AND effective_from <= $2
       ORDER BY effective_from DESC LIMIT 1
     ) p ON true
     WHERE bc.bank_sampah_id = $1 AND bc.accepted AND c.id = ANY($3)`,
    [pickup.bank_sampah_id, at, weighed.map((item) => item.categoryId)],
  );
  const priceOf = new Map(prices.map((row) => [row.category_id, row.price_per_kg]));
  for (const item of weighed) {
    if (!priceOf.has(item.categoryId)) {
      throw new AppError(400, 'CATEGORY_NOT_ACCEPTED', 'collect.category_not_accepted', {
        categoryId: item.categoryId,
      });
    }
  }

  let gross = 0;
  let deviceGross = 0;
  let deviceComplete = true;
  for (const item of weighed) {
    const price = priceOf.get(item.categoryId) as number;
    const amount = subtotal(item.actualHg, price);
    gross += amount;
    if (item.pricePerKg === undefined) deviceComplete = false;
    else deviceGross += subtotal(item.actualHg, item.pricePerKg);
    await q(
      tx,
      `INSERT INTO pickup_items (pickup_id, attempt, category_id, actual_hg, price_per_kg, subtotal,
                                 device_price_per_kg)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (pickup_id, attempt, category_id) DO UPDATE SET
         actual_hg = EXCLUDED.actual_hg, price_per_kg = EXCLUDED.price_per_kg,
         subtotal = EXCLUDED.subtotal, device_price_per_kg = EXCLUDED.device_price_per_kg`,
      [
        pickup.id,
        pickup.attempt,
        item.categoryId,
        item.actualHg,
        price,
        amount,
        item.pricePerKg ?? null,
      ],
    );
  }
  // Booked categories the collector took off on site keep their estimate and no weight.
  await q(
    tx,
    `UPDATE pickup_items SET actual_hg = NULL, price_per_kg = NULL, subtotal = NULL
     WHERE pickup_id = $1 AND attempt = $2 AND NOT (category_id = ANY($3))`,
    [pickup.id, pickup.attempt, weighed.map((item) => item.categoryId)],
  );

  const priceCheck: PriceCheck = !deviceComplete
    ? 'match'
    : gross < deviceGross
      ? 'server_lower'
      : gross > deviceGross
        ? 'server_higher'
        : 'match';
  const net = netCredit(gross, pickup.fee_snapshot);

  for (const clientId of input.photoClientIds) {
    await q(
      tx,
      `INSERT INTO pickup_photos (pickup_id, kind, object_key, client_id, created_at)
       VALUES ($1, 'scale', $2, $3, $4) ON CONFLICT (pickup_id, client_id) DO NOTHING`,
      [pickup.id, `pickups/${pickup.id}/${clientId}.jpg`, clientId, input.now],
    );
  }
  await q(
    tx,
    `UPDATE pickups SET gross = $2, net = $3, submitted_at = $4, submitted_at_source = $5,
       reminders_sent = 0,
       flags = CASE WHEN $6 THEN array_append(array_remove(flags, 'price_mismatch'), 'price_mismatch')
                    ELSE array_remove(flags, 'price_mismatch') END
     WHERE id = $1`,
    [pickup.id, gross, net, at, source, priceCheck === 'server_lower'],
  );
  await transition(tx, pickup, 'awaiting_confirmation', {
    actor: input.actor,
    now: input.now,
    clientTime: input.clientTime,
    location: input.location,
    actionId: input.actionId,
    details: { gross, net, priceCheck, submittedAtSource: source },
  });
  if (priceCheck === 'server_lower') {
    await raiseAlert(tx, pickup, 'price_mismatch', input.now, { gross, deviceGross });
  }
  await enqueueNotification(tx, {
    recipientId: pickup.depositor_id,
    template: 'pickup_awaiting_confirmation',
    payload: { pickupId: pickup.id, gross, net, netZero: net === 0 },
    now: input.now,
  });
  return { gross, net, priceCheck };
}

// --- Completion (WEIGH-5, WEIGH-11) ---------------------------------------------------

/**
 * Completes a pickup and credits the depositor. The only two callers are the depositor's
 * own confirmation and a valid code checked by the server (WEIGH-5).
 */
export async function completePickup(
  tx: PoolClient,
  pickup: CollectionPickup,
  input: { actor: Actor; how: 'depositor' | 'code'; now: Date; actionId?: string | null },
): Promise<{ net: number }> {
  if (pickup.status !== 'awaiting_confirmation' || pickup.gross === null) {
    throw new AppError(409, 'NOT_AWAITING_CONFIRMATION', 'confirm.not_awaiting');
  }
  const credit = await creditPickup(tx, {
    depositorId: pickup.depositor_id,
    bankSampahId: pickup.bank_sampah_id,
    pickupId: pickup.id,
    gross: pickup.gross,
    fee: pickup.fee_snapshot,
    createdBy: input.actor.id,
  });
  await q(tx, 'UPDATE pickups SET net = $2, completed_at = $3 WHERE id = $1', [
    pickup.id,
    credit.net,
    input.now,
  ]);
  await transition(tx, pickup, 'completed', {
    actor: input.actor,
    now: input.now,
    actionId: input.actionId,
    details: { how: input.how, net: credit.net },
  });
  await enqueueNotification(tx, {
    recipientId: pickup.depositor_id,
    template: 'pickup_completed',
    payload: { pickupId: pickup.id, net: credit.net },
    now: input.now,
  });
  return { net: credit.net };
}

// --- Pickup codes (WEIGH-6 to WEIGH-8, D-9, D-12) -------------------------------------

export type CodeResult = 'valid' | 'invalid' | 'locked' | 'ignored';

async function recordAttempt(
  tx: Db,
  pickup: CollectionPickup,
  input: {
    collectorId: string;
    mode: 'online' | 'offline';
    enteredAt: Date;
    now: Date;
    actionId: string | null;
  },
  result: CodeResult,
): Promise<void> {
  await q(
    tx,
    `INSERT INTO code_attempts (pickup_id, entered_by, mode, entered_at, synced_at, result, action_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [pickup.id, input.collectorId, input.mode, input.enteredAt, input.now, result, input.actionId],
  );
}

async function askDepositorToConfirm(tx: Db, pickup: CollectionPickup, now: Date): Promise<void> {
  await enqueueNotification(tx, {
    recipientId: pickup.depositor_id,
    template: 'pickup_confirm_needed',
    payload: { pickupId: pickup.id },
    now,
  });
}

/**
 * Checks a code the collector entered. 3 wrong codes in total, online and offline
 * together, lock code entry. A wrong offline code is a problem for the operator, and the
 * depositor is asked to confirm instead (WEIGH-8).
 */
export async function checkCode(
  tx: PoolClient,
  encryptor: Encryptor,
  pickup: CollectionPickup,
  input: {
    code: string;
    mode: 'online' | 'offline';
    enteredAt: Date;
    collectorId: string;
    deviceId: string | null;
    actionId: string | null;
    now: Date;
  },
): Promise<{ result: CodeResult; attemptsLeft: number }> {
  const left = () => Math.max(0, MAX_CODE_ATTEMPTS - pickup.code_attempts);
  if (pickup.code_locked) {
    await recordAttempt(tx, pickup, input, 'locked');
    return { result: 'locked', attemptsLeft: 0 };
  }
  // The depositor agreed to the phone's figures; if the server's give them less, a code
  // can't stand for their agreement (DESIGN 5.2).
  if (pickup.flags.includes('price_mismatch')) {
    await recordAttempt(tx, pickup, input, 'ignored');
    await askDepositorToConfirm(tx, pickup, input.now);
    return { result: 'ignored', attemptsLeft: left() };
  }
  if (safeEqual(encryptor.decrypt(pickup.code_ciphertext), input.code)) {
    await recordAttempt(tx, pickup, input, 'valid');
    await completePickup(tx, pickup, {
      actor: { id: input.collectorId, role: 'collector', deviceId: input.deviceId },
      how: 'code',
      now: input.now,
      actionId: input.actionId,
    });
    return { result: 'valid', attemptsLeft: left() };
  }

  const attempts = pickup.code_attempts + 1;
  const locked = attempts >= MAX_CODE_ATTEMPTS;
  await q(tx, 'UPDATE pickups SET code_attempts = $2, code_locked = $3 WHERE id = $1', [
    pickup.id,
    attempts,
    locked,
  ]);
  await recordAttempt(tx, pickup, input, 'invalid');
  if (input.mode === 'offline') {
    await raiseAlert(tx, pickup, 'code_rejected', input.now, { collectorId: input.collectorId });
  }
  if (input.mode === 'offline' || locked) await askDepositorToConfirm(tx, pickup, input.now);
  return {
    result: locked ? 'locked' : 'invalid',
    attemptsLeft: Math.max(0, MAX_CODE_ATTEMPTS - attempts),
  };
}

/** A code that reaches the server after the pickup was cancelled (D-12). */
export async function lateCode(
  tx: Db,
  pickup: CollectionPickup,
  input: {
    collectorId: string;
    mode: 'online' | 'offline';
    enteredAt: Date;
    now: Date;
    actionId: string | null;
  },
): Promise<void> {
  await recordAttempt(tx, pickup, input, 'ignored');
  await raiseAlert(tx, pickup, 'late_code', input.now, {
    enteredAt: input.enteredAt.toISOString(),
    collectorId: input.collectorId,
  });
}

// --- Rejection by the depositor (WEIGH-9, D-6) -----------------------------------------

export async function rejectWeighing(
  tx: Db,
  pickup: CollectionPickup,
  input: { actor: Actor; reason: string; note: string | null; now: Date },
): Promise<'reweigh' | 'cancelled'> {
  if (pickup.status !== 'awaiting_confirmation') {
    throw new AppError(409, 'NOT_AWAITING_CONFIRMATION', 'confirm.not_awaiting');
  }
  if (pickup.attempt === 1) {
    await q(
      tx,
      `UPDATE pickups SET attempt = 2, gross = NULL, net = NULL, submitted_at = NULL,
         submitted_at_source = NULL, reminders_sent = 0, flags = array_remove(flags, 'price_mismatch')
       WHERE id = $1`,
      [pickup.id],
    );
    await transition(tx, pickup, 'arrived', {
      actor: input.actor,
      now: input.now,
      details: { rejected: true, reason: input.reason, note: input.note },
    });
    if (pickup.collector_id) {
      await enqueueNotification(tx, {
        recipientId: pickup.collector_id,
        template: 'pickup_rejected_collector',
        payload: { pickupId: pickup.id, reason: input.reason, reweigh: true },
        now: input.now,
      });
    }
    return 'reweigh';
  }
  await cancelPickup(tx, pickup, {
    actorId: input.actor.id,
    actorRole: 'depositor',
    reason: 'rejected_twice',
    now: input.now,
    deviceId: input.actor.deviceId,
    notifyDepositor: false,
  });
  await raiseAlert(tx, pickup, 'return_waste', input.now, { reason: 'rejected_twice' });
  return 'cancelled';
}

/** Whether the collector took the waste: a weighing was submitted (WEIGH-4, OPS-5). */
export function wasteTaken(pickup: Pick<CollectionPickup, 'submitted_at' | 'status'>): boolean {
  return pickup.submitted_at !== null || pickup.status === 'awaiting_confirmation';
}
