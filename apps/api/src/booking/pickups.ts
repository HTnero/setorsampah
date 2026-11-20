/**
 * Pickup records shared by the depositor, operator and collector endpoints: loading,
 * cancelling (BOOK-5, SLOT-3) and what each role may see (DESIGN 7.3).
 */
import { OPEN_PICKUP_STATUSES, type PickupStatus } from '@setorsampah/shared';
import { q, type Db } from '../db/tx';
import type { Encryptor } from '../lib/crypto';
import { recordEvent } from '../lib/analytics';
import { enqueueNotification } from '../notify/outbox';
import { releaseWindowSlot } from '../scheduling/windows';

/** Statuses in which the depositor may still cancel: before the collector taps Start. */
export const DEPOSITOR_CANCELLABLE: readonly PickupStatus[] = ['requested', 'assigned'];

/** At most 2 open pickups per depositor (BOOK-4). */
export const MAX_OPEN_PICKUPS = 2;

export const OPEN_STATUSES: readonly PickupStatus[] = OPEN_PICKUP_STATUSES;

export interface AddressSnapshot {
  text: string;
  landmark: string | null;
  lat: number;
  lng: number;
}

export interface PickupRow {
  id: string;
  depositor_id: string;
  bank_sampah_id: string;
  window_id: string;
  collector_id: string | null;
  status: PickupStatus;
  attempt: number;
  version: number;
  address_snapshot: AddressSnapshot;
  note: string | null;
  fee_snapshot: number;
  estimate_gross: number | null;
  gross: number | null;
  net: number | null;
  code_ciphertext: string;
  cancel_reason: string | null;
  cancelled_by_role: string | null;
  created_at: Date;
}

const PICKUP_COLUMNS = `id, depositor_id, bank_sampah_id, window_id, collector_id, status, attempt,
  version, address_snapshot, note, fee_snapshot, estimate_gross, gross, net, code_ciphertext,
  cancel_reason, cancelled_by_role, created_at`;

export async function findPickup(
  db: Db,
  id: string,
  options: { lock?: boolean } = {},
): Promise<PickupRow | null> {
  const { rows } = await q<PickupRow>(
    db,
    `SELECT ${PICKUP_COLUMNS} FROM pickups WHERE id = $1${options.lock ? ' FOR UPDATE' : ''}`,
    [id],
  );
  return rows[0] ?? null;
}

export type CancelRole = 'depositor' | 'operator' | 'admin' | 'system';

/**
 * Cancels a pickup: status, a place back in its window, the event and analytics rows,
 * and notices for the depositor and the assigned collector. Call inside a transaction,
 * with the pickup row locked.
 */
export async function cancelPickup(
  tx: Db,
  pickup: PickupRow,
  input: {
    actorId: string | null;
    actorRole: CancelRole;
    reason: string;
    now: Date;
    deviceId?: string | null;
    notifyDepositor: boolean;
    windowStartAt?: Date;
  },
): Promise<void> {
  await q(
    tx,
    `UPDATE pickups SET status = 'cancelled', cancel_reason = $2, cancelled_by_role = $3,
       version = version + 1, updated_at = $4
     WHERE id = $1`,
    [pickup.id, input.reason, input.actorRole, input.now],
  );
  await releaseWindowSlot(tx, pickup.window_id);
  await q(
    tx,
    `INSERT INTO pickup_events (pickup_id, from_status, to_status, actor_id, actor_role, device_id,
                                server_time, details)
     VALUES ($1, $2, 'cancelled', $3, $4, $5, $6, $7)`,
    [
      pickup.id,
      pickup.status,
      input.actorId,
      input.actorRole,
      input.deviceId ?? null,
      input.now,
      JSON.stringify({ reason: input.reason }),
    ],
  );
  await recordEvent(tx, {
    name: 'pickup.cancelled',
    bankSampahId: pickup.bank_sampah_id,
    actorRole: input.actorRole,
    at: input.now,
    properties: { pickupId: pickup.id, fromStatus: pickup.status, reason: input.reason },
  });
  const payload = {
    pickupId: pickup.id,
    reason: input.reason,
    windowStartAt: input.windowStartAt?.toISOString() ?? null,
  };
  if (input.notifyDepositor) {
    await enqueueNotification(tx, {
      recipientId: pickup.depositor_id,
      template: 'pickup_cancelled',
      payload: { ...payload, rebook: true },
      now: input.now,
    });
  }
  if (pickup.collector_id) {
    await enqueueNotification(tx, {
      recipientId: pickup.collector_id,
      template: 'pickup_cancelled_collector',
      payload,
      now: input.now,
    });
  }
}

interface ItemRow {
  category_id: string;
  name: string;
  estimated_hg: number | null;
  actual_hg: number | null;
  price_per_kg: number | null;
  subtotal: number | null;
}

async function itemsOf(db: Db, pickupId: string, attempt: number): Promise<ItemRow[]> {
  const { rows } = await q<ItemRow>(
    db,
    `SELECT i.category_id, c.name, i.estimated_hg, i.actual_hg, i.price_per_kg, i.subtotal
     FROM pickup_items i JOIN waste_categories c ON c.id = i.category_id
     WHERE i.pickup_id = $1 AND i.attempt = $2
     ORDER BY c.name`,
    [pickupId, attempt],
  );
  return rows;
}

interface Context {
  bank_name: string;
  tz: string;
  start_at: Date;
  end_at: Date;
  collector_name: string | null;
  collector_photo_key: string | null;
}

async function contextOf(db: Db, pickup: PickupRow): Promise<Context> {
  const { rows } = await q<Context>(
    db,
    `SELECT b.name AS bank_name, b.tz, w.start_at, w.end_at,
            u.name AS collector_name, u.photo_key AS collector_photo_key
     FROM pickups p
     JOIN bank_sampah b ON b.id = p.bank_sampah_id
     JOIN time_windows w ON w.id = p.window_id
     LEFT JOIN users u ON u.id = p.collector_id
     WHERE p.id = $1`,
    [pickup.id],
  );
  const row = rows[0];
  if (!row) throw new Error(`pickup ${pickup.id} has no window or bank sampah`);
  return row;
}

/**
 * The depositor's own view of a booking (BOOK-6, BOOK-7, BOOK-8). Only this view carries
 * the pickup code, decrypted, and only for the depositor's own session.
 */
export async function depositorPickupView(db: Db, encryptor: Encryptor, pickup: PickupRow) {
  const context = await contextOf(db, pickup);
  const items = await itemsOf(db, pickup.id, pickup.attempt);
  const open = OPEN_STATUSES.includes(pickup.status);
  return {
    id: pickup.id,
    status: pickup.status,
    version: pickup.version,
    bankSampah: { id: pickup.bank_sampah_id, name: context.bank_name, tz: context.tz },
    window: { id: pickup.window_id, startAt: context.start_at, endAt: context.end_at },
    address: { text: pickup.address_snapshot.text, landmark: pickup.address_snapshot.landmark },
    items: items.map((item) => ({
      categoryId: item.category_id,
      name: item.name,
      estimatedHg: item.estimated_hg,
      actualHg: item.actual_hg,
      pricePerKg: item.price_per_kg,
      subtotal: item.subtotal,
    })),
    note: pickup.note,
    fee: pickup.fee_snapshot,
    estimateGross: pickup.estimate_gross,
    gross: pickup.gross,
    net: pickup.net,
    attempt: pickup.attempt,
    // The code is shown only while it can still be used (BOOK-6).
    code: open ? encryptor.decrypt(pickup.code_ciphertext) : null,
    collector:
      pickup.collector_id && context.collector_name
        ? { name: context.collector_name, photoKey: context.collector_photo_key }
        : null,
    canCancel: DEPOSITOR_CANCELLABLE.includes(pickup.status),
    cancelReason: pickup.cancel_reason,
    cancelledByRole: pickup.cancelled_by_role,
    createdAt: pickup.created_at,
  };
}

export type DepositorPickupView = Awaited<ReturnType<typeof depositorPickupView>>;

/**
 * What a collector's phone receives about an assigned pickup (DESIGN 7.3). Built field
 * by field, so the code and its ciphertext can never slip in (PRD 8.2).
 */
export function collectorPickupView(row: {
  id: string;
  status: PickupStatus;
  version: number;
  start_at: Date;
  end_at: Date;
  address_snapshot: AddressSnapshot;
  note: string | null;
  depositor_name: string;
  depositor_phone: string | null;
  items: Array<{ categoryId: string; name: string; estimatedHg: number | null }>;
}) {
  return {
    id: row.id,
    status: row.status,
    version: row.version,
    window: { startAt: row.start_at, endAt: row.end_at },
    address: {
      text: row.address_snapshot.text,
      landmark: row.address_snapshot.landmark,
      lat: row.address_snapshot.lat,
      lng: row.address_snapshot.lng,
    },
    items: row.items,
    note: row.note,
    depositorFirstName: row.depositor_name.trim().split(/\s+/)[0] ?? row.depositor_name,
    depositorPhone: row.depositor_phone,
  };
}
