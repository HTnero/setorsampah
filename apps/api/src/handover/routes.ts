/**
 * End-of-shift handover (PRD 4.6, 5.11; DESIGN 5.7): the collector's daily summary and
 * Serah terima, the operator's received weights, variance per category, notes above 5%
 * and the variance report. A handover never touches the ledger (HAND-5).
 */
import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { localDate, type BankTimeZone } from '@setorsampah/shared';
import { q, withTransaction, type Db } from '../db/tx';
import { actorOf, parse, requireAuth, type AuthContext } from '../http/auth';
import type { Services } from '../http/services';
import { recordEvent } from '../lib/analytics';
import { writeAudit } from '../lib/audit';
import { AppError } from '../lib/errors';
import { authorize } from '../lib/policy';
import { uuidv7 } from '../lib/uuid';

const idParams = z.object({ id: z.string().uuid() });
/** HAND-4: a category whose variance is more than 5% of what was expected. */
export const VARIANCE_NOTE_PERCENT = 5;

/** Pickups whose waste the collector is carrying and that no handover has taken yet. */
const CARRIED = `p.collector_id = $1 AND p.submitted_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM handover_pickups hp WHERE hp.pickup_id = p.id)`;
/** Weighed and kept: Completed, Awaiting confirmation or verification, or Expired (PRD 6.2). */
const KEPT = `p.status IN ('completed', 'awaiting_confirmation', 'expired')`;
/** Weighed, then cancelled: the waste went back to the depositor (OPS-5, WEIGH-9). */
const RETURNED = `p.status = 'cancelled'`;

interface CarriedPickup {
  id: string;
  status: string;
  returned: boolean;
}

async function carriedPickups(db: Db, collectorId: string): Promise<CarriedPickup[]> {
  const { rows } = await q<CarriedPickup>(
    db,
    `SELECT p.id, p.status, (${RETURNED}) AS returned FROM pickups p
     WHERE ${CARRIED} AND (${KEPT} OR ${RETURNED}) ORDER BY p.submitted_at`,
    [collectorId],
  );
  return rows;
}

/** Expected weight per category: the current weighing of each kept pickup (DESIGN 5.7). */
async function expectedByCategory(
  db: Db,
  collectorId: string,
): Promise<Array<{ category_id: string; name: string; expected_hg: number }>> {
  const { rows } = await q<{ category_id: string; name: string; expected_hg: number }>(
    db,
    `SELECT i.category_id, c.name, SUM(i.actual_hg)::int AS expected_hg
     FROM pickups p
     JOIN pickup_items i ON i.pickup_id = p.id AND i.attempt = p.attempt AND i.actual_hg IS NOT NULL
     JOIN waste_categories c ON c.id = i.category_id
     WHERE ${CARRIED} AND ${KEPT}
     GROUP BY i.category_id, c.name ORDER BY c.name`,
    [collectorId],
  );
  return rows;
}

/** −1.5 kg of 20.0 kg is −7.5. Null when nothing was expected. */
export function variancePercent(expectedHg: number, receivedHg: number): number | null {
  if (expectedHg === 0) return null;
  return Math.round(((receivedHg - expectedHg) / expectedHg) * 1000) / 10;
}

function needsNote(expectedHg: number, receivedHg: number): boolean {
  if (expectedHg === 0) return receivedHg > 0;
  return Math.abs(receivedHg - expectedHg) * 100 > VARIANCE_NOTE_PERCENT * expectedHg;
}

interface HandoverRow {
  id: string;
  collector_id: string;
  collector_name: string;
  operator_id: string | null;
  bank_sampah_id: string;
  note: string | null;
  needs_note: boolean;
  created_at: Date;
  completed_at: Date | null;
}

async function findHandover(db: Db, id: string, lock = false): Promise<HandoverRow | null> {
  const { rows } = await q<HandoverRow>(
    db,
    `SELECT h.id, h.collector_id, u.name AS collector_name, h.operator_id, h.bank_sampah_id, h.note,
            h.needs_note, h.created_at, h.completed_at
     FROM handovers h JOIN users u ON u.id = h.collector_id WHERE h.id = $1${lock ? ' FOR UPDATE OF h' : ''}`,
    [id],
  );
  return rows[0] ?? null;
}

async function handoverView(db: Db, row: HandoverRow) {
  const lines = await q<{
    category_id: string;
    name: string;
    expected_hg: number;
    received_hg: number | null;
    variance_hg: number | null;
  }>(
    db,
    `SELECT l.category_id, c.name, l.expected_hg, l.received_hg, l.variance_hg
     FROM handover_lines l JOIN waste_categories c ON c.id = l.category_id
     WHERE l.handover_id = $1 ORDER BY c.name`,
    [row.id],
  );
  const pickups = await q<{
    pickup_id: string;
    returned: boolean;
    status: string;
    address: string | null;
  }>(
    db,
    `SELECT hp.pickup_id, hp.returned, p.status, p.address_snapshot->>'text' AS address
     FROM handover_pickups hp JOIN pickups p ON p.id = hp.pickup_id
     WHERE hp.handover_id = $1 ORDER BY p.submitted_at`,
    [row.id],
  );
  return {
    id: row.id,
    collector: { id: row.collector_id, name: row.collector_name },
    status: row.completed_at ? 'received' : 'open',
    note: row.note,
    needsNote: row.needs_note,
    createdAt: row.created_at,
    completedAt: row.completed_at,
    lines: lines.rows.map((l) => ({
      categoryId: l.category_id,
      name: l.name,
      expectedHg: l.expected_hg,
      receivedHg: l.received_hg,
      varianceHg: l.variance_hg,
      variancePercent:
        l.received_hg === null ? null : variancePercent(l.expected_hg, l.received_hg),
      noteRequired: l.received_hg === null ? false : needsNote(l.expected_hg, l.received_hg),
    })),
    pickups: pickups.rows.map((p) => ({
      id: p.pickup_id,
      status: p.status,
      returned: p.returned,
      address: p.address,
    })),
  };
}

async function collectorBank(
  db: Db,
  collectorId: string,
): Promise<{ id: string; tz: BankTimeZone }> {
  const { rows } = await q<{ id: string; tz: BankTimeZone }>(
    db,
    `SELECT b.id, b.tz FROM staff_memberships m JOIN bank_sampah b ON b.id = m.bank_sampah_id
     WHERE m.user_id = $1 AND m.role = 'collector' AND m.active`,
    [collectorId],
  );
  const bank = rows[0];
  if (!bank) throw new AppError(403, 'NOT_A_COLLECTOR', 'error.forbidden');
  return bank;
}

async function openHandover(db: Db, collectorId: string): Promise<HandoverRow | null> {
  const { rows } = await q<{ id: string }>(
    db,
    'SELECT id FROM handovers WHERE collector_id = $1 AND completed_at IS NULL',
    [collectorId],
  );
  return rows[0] ? findHandover(db, rows[0].id) : null;
}

/** Creates the open handover for a collector, or returns the one already open (HAND-1). */
async function startHandover(tx: PoolClient, collectorId: string, now: Date): Promise<string> {
  const existing = await openHandover(tx, collectorId);
  if (existing) return existing.id;
  const bank = await collectorBank(tx, collectorId);
  const pickups = await carriedPickups(tx, collectorId);
  if (pickups.length === 0) throw new AppError(409, 'NOTHING_TO_HAND_OVER', 'handover.nothing');
  const expected = await expectedByCategory(tx, collectorId);
  const id = uuidv7(now.getTime());
  await q(
    tx,
    `INSERT INTO handovers (id, collector_id, bank_sampah_id, created_at) VALUES ($1, $2, $3, $4)`,
    [id, collectorId, bank.id, now],
  );
  for (const line of expected) {
    await q(
      tx,
      'INSERT INTO handover_lines (handover_id, category_id, expected_hg) VALUES ($1, $2, $3)',
      [id, line.category_id, line.expected_hg],
    );
  }
  for (const pickup of pickups) {
    await q(
      tx,
      'INSERT INTO handover_pickups (handover_id, pickup_id, returned) VALUES ($1, $2, $3)',
      [id, pickup.id, pickup.returned],
    );
  }
  return id;
}

export function handoverRoutes(app: FastifyInstance, s: Services): void {
  // --- Collector: daily summary and Serah terima (COLL-7, HAND-1, D-15) -------------

  app.get('/v1/collector/summary', async (request) => {
    const auth = requireAuth(request, 'collector');
    const bank = await collectorBank(s.pool, auth.userId);
    const today = localDate(s.clock(), bank.tz);
    const { rows: done } = await q<{ status: string; count: number }>(
      s.pool,
      `SELECT p.status, COUNT(*)::int AS count FROM pickups p
       WHERE p.collector_id = $1 AND p.submitted_at IS NOT NULL
         AND (p.submitted_at AT TIME ZONE $3)::date = $2::date
       GROUP BY p.status`,
      [auth.userId, today, bank.tz],
    );
    const { rows: byCategory } = await q<{ category_id: string; name: string; hg: number }>(
      s.pool,
      `SELECT i.category_id, c.name, SUM(i.actual_hg)::int AS hg
       FROM pickups p
       JOIN pickup_items i ON i.pickup_id = p.id AND i.attempt = p.attempt AND i.actual_hg IS NOT NULL
       JOIN waste_categories c ON c.id = i.category_id
       WHERE p.collector_id = $1 AND p.status IN ('completed', 'awaiting_confirmation', 'expired')
         AND (p.submitted_at AT TIME ZONE $3)::date = $2::date
       GROUP BY i.category_id, c.name ORDER BY c.name`,
      [auth.userId, today, bank.tz],
    );
    const carried = await carriedPickups(s.pool, auth.userId);
    const open = await openHandover(s.pool, auth.userId);
    const last = (
      await q<{ completed_at: Date }>(
        s.pool,
        `SELECT completed_at FROM handovers WHERE collector_id = $1 AND completed_at IS NOT NULL
         ORDER BY completed_at DESC LIMIT 1`,
        [auth.userId],
      )
    ).rows[0];
    const count = (status: string) => done.find((d) => d.status === status)?.count ?? 0;
    return {
      date: today,
      completed: count('completed'),
      // Codes waiting on this phone are counted by the phone itself (DESIGN 6.1, D-17).
      awaitingConfirmation: count('awaiting_confirmation'),
      kgByCategory: byCategory.map((row) => ({
        categoryId: row.category_id,
        name: row.name,
        hg: row.hg,
      })),
      handover: {
        status: open ? 'open' : carried.length > 0 ? 'due' : 'done',
        pickupsToHandOver: carried.length,
        openId: open?.id ?? null,
        lastCompletedAt: last?.completed_at ?? null,
      },
    };
  });

  app.post('/v1/handovers/start', async (request, reply) => {
    const auth = requireAuth(request, 'collector');
    const id = await withTransaction(s.pool, (tx) =>
      startHandover(tx, auth.userId, s.clock()),
    ).catch((err: unknown) => {
      // Two taps at once: one open handover per collector.
      if ((err as { code?: string }).code === '23505') {
        throw new AppError(409, 'HANDOVER_OPEN', 'handover.open_exists');
      }
      throw err;
    });
    const row = await findHandover(s.pool, id);
    reply.code(201);
    return row ? handoverView(s.pool, row) : { id };
  });

  app.get('/v1/collector/handover', async (request) => {
    const auth = requireAuth(request, 'collector');
    const open = await openHandover(s.pool, auth.userId);
    return { handover: open ? await handoverView(s.pool, open) : null };
  });

  // --- Operator: receive, variance, report (HAND-2 to HAND-5) ----------------------

  app.get('/v1/ops/handovers', async (request) => {
    const auth = requireAuth(request, 'operator');
    authorize(actorOf(auth), 'handover.record', { bankSampahId: auth.bankSampahId });
    const { rows } = await q<{ id: string }>(
      s.pool,
      `SELECT id FROM handovers WHERE bank_sampah_id = $1
       AND (completed_at IS NULL OR completed_at > $2) ORDER BY completed_at NULLS FIRST, created_at DESC LIMIT 50`,
      [auth.bankSampahId, new Date(s.clock().getTime() - 3 * 24 * 60 * 60_000)],
    );
    const handovers = [];
    for (const { id } of rows) {
      const row = await findHandover(s.pool, id);
      if (row) handovers.push(await handoverView(s.pool, row));
    }
    return { handovers };
  });

  async function operatorHandover(db: Db, auth: AuthContext, id: string, lock = false) {
    const row = await findHandover(db, id, lock);
    if (!row) throw new AppError(404, 'HANDOVER_NOT_FOUND', 'error.not_found');
    authorize(actorOf(auth), 'handover.record', { bankSampahId: row.bank_sampah_id });
    return row;
  }

  app.get('/v1/ops/handovers/variance', async (request) => {
    const auth = requireAuth(request, 'operator');
    authorize(actorOf(auth), 'handover.record', { bankSampahId: auth.bankSampahId });
    const query = parse(
      z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }),
      request.query,
    );
    const { rows } = await q<{
      handover_id: string;
      completed_at: Date;
      collector_name: string;
      note: string | null;
      category_id: string;
      name: string;
      expected_hg: number;
      received_hg: number;
      variance_hg: number;
    }>(
      s.pool,
      `SELECT h.id AS handover_id, h.completed_at, u.name AS collector_name, h.note,
              l.category_id, c.name, l.expected_hg, l.received_hg, l.variance_hg
       FROM handovers h
       JOIN users u ON u.id = h.collector_id
       JOIN handover_lines l ON l.handover_id = h.id
       JOIN waste_categories c ON c.id = l.category_id
       WHERE h.bank_sampah_id = $1 AND h.completed_at IS NOT NULL AND h.completed_at > $2
       ORDER BY h.completed_at DESC, c.name`,
      [auth.bankSampahId, new Date(s.clock().getTime() - query.days * 24 * 60 * 60_000)],
    );
    return {
      lines: rows
        .filter((row) => needsNote(row.expected_hg, row.received_hg))
        .map((row) => ({
          handoverId: row.handover_id,
          completedAt: row.completed_at,
          collectorName: row.collector_name,
          note: row.note,
          categoryId: row.category_id,
          name: row.name,
          expectedHg: row.expected_hg,
          receivedHg: row.received_hg,
          varianceHg: row.variance_hg,
          variancePercent: variancePercent(row.expected_hg, row.received_hg),
        })),
    };
  });

  app.get('/v1/ops/handovers/:id', async (request) => {
    const auth = requireAuth(request, 'operator');
    const { id } = parse(idParams, request.params);
    return handoverView(s.pool, await operatorHandover(s.pool, auth, id));
  });

  app.post('/v1/ops/handovers/:id/receive', async (request) => {
    const auth = requireAuth(request, 'operator');
    const { id } = parse(idParams, request.params);
    const body = parse(
      z.object({
        lines: z
          .array(
            z.object({
              categoryId: z.string().uuid(),
              receivedHg: z.number().int().min(0).max(100_000),
            }),
          )
          .max(50),
        note: z.string().trim().max(500).optional(),
      }),
      request.body,
    );
    const now = s.clock();
    await withTransaction(s.pool, async (tx) => {
      const row = await operatorHandover(tx, auth, id, true);
      if (row.completed_at) throw new AppError(409, 'HANDOVER_DONE', 'handover.done');
      const expected = new Map(
        (
          await q<{ category_id: string; expected_hg: number }>(
            tx,
            'SELECT category_id, expected_hg FROM handover_lines WHERE handover_id = $1',
            [id],
          )
        ).rows.map((l) => [l.category_id, l.expected_hg]),
      );
      const received = new Map(body.lines.map((l) => [l.categoryId, l.receivedHg]));
      for (const categoryId of expected.keys()) {
        if (!received.has(categoryId)) {
          throw new AppError(400, 'RECEIVED_WEIGHT_MISSING', 'handover.received_missing', {
            categoryId,
          });
        }
      }
      // A category that wasn't expected but arrived at the hub gets its own line.
      for (const [categoryId, hg] of received) {
        if (!expected.has(categoryId)) {
          if (hg === 0) continue;
          const known = await q(tx, 'SELECT 1 FROM waste_categories WHERE id = $1', [categoryId]);
          if (known.rows.length === 0)
            throw new AppError(400, 'CATEGORY_NOT_FOUND', 'error.not_found');
          expected.set(categoryId, 0);
          await q(
            tx,
            'INSERT INTO handover_lines (handover_id, category_id, expected_hg) VALUES ($1, $2, 0)',
            [id, categoryId],
          );
        }
      }
      const flagged = [...expected].filter(([categoryId, hg]) =>
        needsNote(hg, received.get(categoryId) ?? 0),
      );
      const note = body.note?.trim() || null;
      // HAND-4: more than 5% in any category needs a note.
      if (flagged.length > 0 && !note) {
        throw new AppError(400, 'VARIANCE_NOTE_REQUIRED', 'handover.note_required', {
          categories: flagged.map(([categoryId]) => categoryId),
        });
      }
      for (const [categoryId] of expected) {
        await q(
          tx,
          'UPDATE handover_lines SET received_hg = $3 WHERE handover_id = $1 AND category_id = $2',
          [id, categoryId, received.get(categoryId) ?? 0],
        );
      }
      await q(
        tx,
        `UPDATE handovers SET operator_id = $2, note = $3, needs_note = $4, completed_at = $5 WHERE id = $1`,
        [id, auth.userId, note, flagged.length > 0, now],
      );
      // HAND-6: the collector has handed over, so their missing-handover alert is done.
      await q(
        tx,
        `UPDATE ops_alerts SET resolved_at = $2
         WHERE collector_id = $1 AND kind = 'handover_missing' AND resolved_at IS NULL`,
        [row.collector_id, now],
      );
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'operator',
        action: 'handover.receive',
        targetType: 'handover',
        targetId: id,
        after: { lines: Object.fromEntries(received), note, flagged: flagged.length },
      });
      // DESIGN 11: variance per collector per day = sum of |variance| ÷ sum of expected.
      const tz = (
        await q<{ tz: BankTimeZone }>(tx, 'SELECT tz FROM bank_sampah WHERE id = $1', [
          row.bank_sampah_id,
        ])
      ).rows[0]?.tz;
      await recordEvent(tx, {
        name: 'handover.recorded',
        bankSampahId: row.bank_sampah_id,
        actorRole: 'operator',
        at: now,
        properties: {
          handoverId: id,
          collectorId: row.collector_id,
          date: localDate(now, tz ?? 'Asia/Jakarta'),
          categories: expected.size,
          expectedHg: [...expected.values()].reduce((a, b) => a + b, 0),
          receivedHg: [...received.values()].reduce((a, b) => a + b, 0),
          absVarianceHg: [...expected].reduce(
            (sum: number, [categoryId, hg]) =>
              sum + Math.abs(Number(received.get(categoryId) ?? 0) - hg),
            0,
          ),
          flagged: flagged.length,
        },
      });
    });
    const row = await findHandover(s.pool, id);
    return row ? handoverView(s.pool, row) : { id };
  });
}
