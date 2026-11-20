/**
 * Which bank sampah serves a map pin (AREA-1, AREA-3, DESIGN 5.6): every active bank
 * sampah whose service area covers it, nearest hub first.
 */
import type { BankTimeZone } from '@setorsampah/shared';
import { q, type Db } from '../db/tx';
import { latLngSql, pointSql, type Point } from '../lib/geo';

export interface CoveringBank {
  id: string;
  name: string;
  tz: BankTimeZone;
  pickupFee: number;
  minWeightHg: number;
  hubAddress: string | null;
  distanceM: number;
}

export async function coveringBanks(db: Db, point: Point): Promise<CoveringBank[]> {
  const { rows } = await q<{
    id: string;
    name: string;
    tz: BankTimeZone;
    pickup_fee: number;
    min_weight_hg: number;
    hub_address: string | null;
    distance_m: number;
  }>(
    db,
    `SELECT b.id, b.name, b.tz, b.pickup_fee, b.min_weight_hg, b.hub_address,
            ST_Distance(b.hub, p.pin) AS distance_m
     FROM bank_sampah b, (SELECT ${pointSql(1)} AS pin) p
     WHERE b.status = 'active' AND ST_Covers(b.service_area, p.pin)
     ORDER BY distance_m, b.id`,
    [point.lng, point.lat],
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    tz: row.tz,
    pickupFee: row.pickup_fee,
    minWeightHg: row.min_weight_hg,
    hubAddress: row.hub_address,
    distanceM: Math.round(row.distance_m),
  }));
}

/** Whether one bank sampah's area covers a point. */
export async function bankCovers(db: Db, bankSampahId: string, point: Point): Promise<boolean> {
  const { rows } = await q(
    db,
    `SELECT 1 FROM bank_sampah
     WHERE id = $1 AND status = 'active' AND ST_Covers(service_area, ${pointSql(2)})`,
    [bankSampahId, point.lng, point.lat],
  );
  return rows.length > 0;
}

export interface Address {
  lat: number;
  lng: number;
  text: string;
  landmark: string | null;
}

/** A depositor's pickup address (AREA-2), or null when none has been set. */
export async function addressOf(db: Db, depositorId: string): Promise<Address | null> {
  const { rows } = await q<Address>(
    db,
    `SELECT ${latLngSql('pin')}, text, landmark FROM addresses WHERE depositor_id = $1`,
    [depositorId],
  );
  return rows[0] ?? null;
}
