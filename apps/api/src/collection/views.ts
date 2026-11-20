/**
 * What collectors and operators receive about pickups (DESIGN 7.3). Every field is
 * listed by hand, so the pickup code and its ciphertext can never be included (PRD 8.2).
 */
import type { PickupStatus } from '@setorsampah/shared';
import type { AddressSnapshot } from '../booking/pickups';
import { q, type Db } from '../db/tx';
import { MAX_CODE_ATTEMPTS } from './core';

interface Row {
  id: string;
  status: PickupStatus;
  version: number;
  attempt: number;
  bank_sampah_id: string;
  start_at: Date;
  end_at: Date;
  address_snapshot: AddressSnapshot;
  note: string | null;
  fee_snapshot: number;
  gross: number | null;
  net: number | null;
  arrived_at: Date | null;
  code_attempts: number;
  code_locked: boolean;
  collector_id: string | null;
  depositor_name: string;
  depositor_phone: string | null;
}

const SELECT = `SELECT p.id, p.status, p.version, p.attempt, p.bank_sampah_id, w.start_at, w.end_at,
         p.address_snapshot, p.note, p.fee_snapshot, p.gross, p.net, p.arrived_at,
         p.code_attempts, p.code_locked, p.collector_id,
         u.name AS depositor_name, u.phone AS depositor_phone
  FROM pickups p
  JOIN time_windows w ON w.id = p.window_id
  JOIN users u ON u.id = p.depositor_id`;

async function itemsFor(db: Db, ids: string[]) {
  const { rows } = await q<{
    pickup_id: string;
    category_id: string;
    name: string;
    estimated_hg: number | null;
    actual_hg: number | null;
    price_per_kg: number | null;
    subtotal: number | null;
  }>(
    db,
    `SELECT i.pickup_id, i.category_id, c.name, i.estimated_hg, i.actual_hg, i.price_per_kg, i.subtotal
     FROM pickup_items i
     JOIN pickups p ON p.id = i.pickup_id AND i.attempt = p.attempt
     JOIN waste_categories c ON c.id = i.category_id
     WHERE i.pickup_id = ANY($1)
     ORDER BY c.name`,
    [ids],
  );
  return rows;
}

async function photosFor(db: Db, ids: string[]) {
  const { rows } = await q<{ pickup_id: string; client_id: string; kind: string }>(
    db,
    `SELECT pickup_id, client_id, kind FROM pickup_photos
     WHERE pickup_id = ANY($1) AND kind = 'booking' AND upload_state = 'stored'`,
    [ids],
  );
  return rows;
}

function build(
  row: Row,
  items: Awaited<ReturnType<typeof itemsFor>>,
  photos: Awaited<ReturnType<typeof photosFor>>,
) {
  return {
    id: row.id,
    status: row.status,
    version: row.version,
    attempt: row.attempt,
    window: { startAt: row.start_at, endAt: row.end_at },
    address: {
      text: row.address_snapshot.text,
      landmark: row.address_snapshot.landmark,
      lat: row.address_snapshot.lat,
      lng: row.address_snapshot.lng,
    },
    items: items
      .filter((item) => item.pickup_id === row.id)
      .map((item) => ({
        categoryId: item.category_id,
        name: item.name,
        estimatedHg: item.estimated_hg,
        actualHg: item.actual_hg,
        pricePerKg: item.price_per_kg,
        subtotal: item.subtotal,
      })),
    note: row.note,
    fee: row.fee_snapshot,
    gross: row.gross,
    net: row.net,
    arrivedAt: row.arrived_at,
    codeLocked: row.code_locked,
    codeAttemptsLeft: Math.max(0, MAX_CODE_ATTEMPTS - row.code_attempts),
    bookingPhotos: photos.filter((p) => p.pickup_id === row.id).map((p) => p.client_id),
    depositorFirstName: row.depositor_name.trim().split(/\s+/)[0] ?? row.depositor_name,
    depositorPhone: row.depositor_phone,
  };
}

export type CollectorPickup = ReturnType<typeof build>;

/** One pickup for its collector, or null when it's no longer theirs or no longer open. */
export async function collectorView(db: Db, pickupId: string): Promise<CollectorPickup | null> {
  const { rows } = await q<Row>(db, `${SELECT} WHERE p.id = $1`, [pickupId]);
  const row = rows[0];
  if (!row) return null;
  return build(row, await itemsFor(db, [row.id]), await photosFor(db, [row.id]));
}

/**
 * The collector's open pickups (COLL-1): everything assigned to them that isn't closed,
 * by window. Pickups still under way after their window stay on the list (PRD 7.2,
 * "running late").
 */
export async function collectorList(db: Db, collectorId: string): Promise<CollectorPickup[]> {
  const { rows } = await q<Row>(
    db,
    `${SELECT}
     WHERE p.collector_id = $1
       AND p.status IN ('assigned', 'en_route', 'arrived', 'awaiting_confirmation')
     ORDER BY w.start_at, p.id`,
    [collectorId],
  );
  const ids = rows.map((row) => row.id);
  const items = await itemsFor(db, ids);
  const photos = await photosFor(db, ids);
  return rows.map((row) => build(row, items, photos));
}

/**
 * The price list the collector's phone keeps for offline weighing, including prices
 * scheduled for later (DESIGN 5.2, 6.1).
 */
export async function collectorCatalog(db: Db, bankSampahId: string, now: Date) {
  const { rows } = await q<{
    id: string;
    name: string;
    price_per_kg: number;
    effective_from: Date;
  }>(
    db,
    `SELECT c.id, c.name, p.price_per_kg, p.effective_from
     FROM bank_categories bc
     JOIN waste_categories c ON c.id = bc.category_id AND c.active
     JOIN prices p ON p.bank_sampah_id = bc.bank_sampah_id AND p.category_id = c.id
     WHERE bc.bank_sampah_id = $1 AND bc.accepted
       AND p.effective_from >= COALESCE(
         (SELECT max(effective_from) FROM prices
          WHERE bank_sampah_id = $1 AND category_id = c.id AND effective_from <= $2),
         '-infinity')
     ORDER BY c.name, p.effective_from`,
    [bankSampahId, now],
  );
  const categories = new Map<
    string,
    { id: string; name: string; prices: Array<{ pricePerKg: number; effectiveFrom: Date }> }
  >();
  for (const row of rows) {
    const entry = categories.get(row.id) ?? { id: row.id, name: row.name, prices: [] };
    entry.prices.push({ pricePerKg: row.price_per_kg, effectiveFrom: row.effective_from });
    categories.set(row.id, entry);
  }
  return [...categories.values()];
}
