/**
 * Fraud flags (ADM-6, DESIGN 8.4, D-13), scanned hourly. A flag is raised once per kind
 * and person while it is open; the admin dismisses or confirms it.
 */
import { q, type Db } from '../db/tx';
import type { Job } from '../jobs/scheduler';

const DAY = 24 * 60 * 60_000;
/** More than 2 rejected offline codes in 30 days (ADM-6). */
export const REJECTED_CODES_LIMIT = 2;
/** 3 or more Expired pickups in 30 days (D-13). */
export const EXPIRED_LIMIT = 3;
/** 2 or more weighings priced above the server in 30 days (DESIGN 8.4, 5.2). */
export const PRICE_MISMATCH_LIMIT = 2;

export type FraudKind =
  'shared_identity' | 'self_confirmation' | 'rejected_codes' | 'expired_pickups' | 'price_mismatch';

interface Candidate {
  subject_type: 'collector' | 'depositor';
  subject_id: string;
  bank_sampah_id: string | null;
  evidence: Record<string, unknown>;
}

async function raise(db: Db, kind: FraudKind, rows: Candidate[], now: Date): Promise<number> {
  let raised = 0;
  for (const row of rows) {
    const result = await q(
      db,
      `INSERT INTO fraud_flags (kind, subject_type, subject_id, bank_sampah_id, evidence, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (kind, subject_id) WHERE status = 'open' DO NOTHING`,
      [
        kind,
        row.subject_type,
        row.subject_id,
        row.bank_sampah_id,
        JSON.stringify(row.evidence),
        now,
      ],
    );
    raised += result.rowCount ?? 0;
  }
  return raised;
}

/** Every rule in DESIGN 8.4 against the data as it stands at `now`. */
export async function scanFraud(db: Db, now: Date): Promise<Record<FraudKind, number>> {
  const since = new Date(now.getTime() - 30 * DAY);

  // A collector who is also a depositor at the same bank sampah, by phone (the same
  // account) or by a device a depositor of that bank sampah has signed in on.
  const shared = await q<Candidate>(
    db,
    `SELECT 'collector' AS subject_type, m.user_id AS subject_id, m.bank_sampah_id,
            jsonb_build_object('via', 'phone') AS evidence
     FROM staff_memberships m JOIN users u ON u.id = m.user_id
     WHERE m.role = 'collector' AND m.active AND u.is_depositor
       AND (EXISTS (SELECT 1 FROM ledger_accounts a
                    WHERE a.depositor_id = u.id AND a.bank_sampah_id = m.bank_sampah_id)
            OR EXISTS (SELECT 1 FROM pickups p
                       WHERE p.depositor_id = u.id AND p.bank_sampah_id = m.bank_sampah_id))
     UNION ALL
     SELECT DISTINCT ON (m.user_id) 'collector', m.user_id, m.bank_sampah_id,
            jsonb_build_object('via', 'device', 'depositorId', d2.user_id)
     FROM staff_memberships m
     JOIN devices d1 ON d1.user_id = m.user_id
     JOIN devices d2 ON d2.id = d1.id AND d2.user_id <> m.user_id
     JOIN users u2 ON u2.id = d2.user_id AND u2.is_depositor
     WHERE m.role = 'collector' AND m.active
       AND EXISTS (SELECT 1 FROM pickups p WHERE p.depositor_id = u2.id AND p.bank_sampah_id = m.bank_sampah_id)`,
  );

  // A depositor who confirmed on a device the pickup's collector has also used.
  const selfConfirmed = await q<Candidate>(
    db,
    `SELECT DISTINCT ON (p.depositor_id) 'depositor' AS subject_type, p.depositor_id AS subject_id,
            p.bank_sampah_id, jsonb_build_object('pickupId', p.id, 'collectorId', p.collector_id) AS evidence
     FROM pickup_events e
     JOIN pickups p ON p.id = e.pickup_id
     WHERE e.to_status = 'completed' AND e.actor_role = 'depositor' AND e.device_id IS NOT NULL
       AND p.collector_id IS NOT NULL AND e.server_time > $1
       AND EXISTS (SELECT 1 FROM devices d WHERE d.id = e.device_id AND d.user_id = p.collector_id)
     ORDER BY p.depositor_id, e.server_time DESC`,
    [since],
  );

  // Offline codes rejected on sync for one collector (ADM-6).
  const rejected = await q<Candidate>(
    db,
    `SELECT 'collector' AS subject_type, c.entered_by AS subject_id, MIN(p.bank_sampah_id::text)::uuid AS bank_sampah_id,
            jsonb_build_object('count', COUNT(*)) AS evidence
     FROM code_attempts c JOIN pickups p ON p.id = c.pickup_id
     WHERE c.mode = 'offline' AND c.result = 'invalid' AND c.synced_at > $1
     GROUP BY c.entered_by HAVING COUNT(*) > $2`,
    [since, REJECTED_CODES_LIMIT],
  );

  // Waste collected but never credited (D-13).
  const expired = await q<Candidate>(
    db,
    `SELECT 'collector' AS subject_type, p.collector_id AS subject_id, MIN(p.bank_sampah_id::text)::uuid AS bank_sampah_id,
            jsonb_build_object('count', COUNT(*)) AS evidence
     FROM pickups p
     WHERE p.status = 'expired' AND p.collector_id IS NOT NULL AND p.updated_at > $1
     GROUP BY p.collector_id HAVING COUNT(*) >= $2`,
    [since, EXPIRED_LIMIT],
  );

  // Weighings whose phone prices were above the server's (DESIGN 5.2).
  const mismatch = await q<Candidate>(
    db,
    `SELECT 'collector' AS subject_type, p.collector_id AS subject_id, MIN(p.bank_sampah_id::text)::uuid AS bank_sampah_id,
            jsonb_build_object('count', COUNT(DISTINCT p.id)) AS evidence
     FROM pickups p JOIN pickup_items i ON i.pickup_id = p.id AND i.attempt = p.attempt
     WHERE p.collector_id IS NOT NULL AND p.submitted_at > $1
       AND i.device_price_per_kg IS NOT NULL AND i.device_price_per_kg > i.price_per_kg
     GROUP BY p.collector_id HAVING COUNT(DISTINCT p.id) >= $2`,
    [since, PRICE_MISMATCH_LIMIT],
  );

  return {
    shared_identity: await raise(db, 'shared_identity', shared.rows, now),
    self_confirmation: await raise(db, 'self_confirmation', selfConfirmed.rows, now),
    rejected_codes: await raise(db, 'rejected_codes', rejected.rows, now),
    expired_pickups: await raise(db, 'expired_pickups', expired.rows, now),
    price_mismatch: await raise(db, 'price_mismatch', mismatch.rows, now),
  };
}

export const fraudJob: Job = {
  name: 'fraud-flags',
  runKey: (now) => now.toISOString().slice(0, 13),
  async run({ pool, now }) {
    return scanFraud(pool, now);
  },
};
