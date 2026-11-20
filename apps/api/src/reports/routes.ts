/**
 * Operator reports with CSV export (OPS-6): pickups by status, kg and rupiah by category,
 * collector performance, handover variance, outstanding depositor balances, payouts by
 * method, and pickups cancelled after weighing (OPS-5). Dates are whole days in the bank
 * sampah's time zone. Admins pass `bankSampahId`.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { q, type Db } from '../db/tx';
import { actorOf, parse, requireAuth } from '../http/auth';
import type { Services } from '../http/services';
import { AppError } from '../lib/errors';
import { authorize } from '../lib/policy';

export const REPORTS = [
  'pickups_by_status',
  'by_category',
  'collectors',
  'variance',
  'balances',
  'payouts_by_method',
  'cancelled_after_weighing',
] as const;
export type ReportName = (typeof REPORTS)[number];

type Cell = string | number | null;
export interface Table {
  columns: string[];
  rows: Cell[][];
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const rangeQuery = z.object({ from: date, to: date, bankSampahId: z.string().uuid().optional() });

/** Range [from, to + 1 day) in the bank sampah's time zone, as SQL parameters. */
const RANGE = `($2::date::timestamp AT TIME ZONE b.tz)`;
const RANGE_END = `(($3::date + 1)::timestamp AT TIME ZONE b.tz)`;

const kg = (hg: number | null): number => Math.round(hg ?? 0) / 10;

async function table(
  db: Db,
  name: ReportName,
  bankSampahId: string,
  from: string,
  to: string,
): Promise<Table> {
  const params = [bankSampahId, from, to];
  switch (name) {
    case 'pickups_by_status': {
      const { rows } = await q<{ status: string; count: number }>(
        db,
        `SELECT p.status, COUNT(*)::int AS count
         FROM pickups p JOIN bank_sampah b ON b.id = p.bank_sampah_id
         JOIN time_windows w ON w.id = p.window_id
         WHERE p.bank_sampah_id = $1 AND w.start_at >= ${RANGE} AND w.start_at < ${RANGE_END}
         GROUP BY p.status ORDER BY count DESC`,
        params,
      );
      return { columns: ['status', 'pickups'], rows: rows.map((r) => [r.status, r.count]) };
    }
    case 'by_category': {
      const { rows } = await q<{ name: string; hg: number; rupiah: number; pickups: number }>(
        db,
        `SELECT c.name, SUM(i.actual_hg)::bigint AS hg, SUM(i.subtotal)::bigint AS rupiah,
                COUNT(DISTINCT p.id)::int AS pickups
         FROM pickups p JOIN bank_sampah b ON b.id = p.bank_sampah_id
         JOIN pickup_items i ON i.pickup_id = p.id AND i.attempt = p.attempt AND i.actual_hg IS NOT NULL
         JOIN waste_categories c ON c.id = i.category_id
         WHERE p.bank_sampah_id = $1 AND p.status = 'completed'
           AND p.completed_at >= ${RANGE} AND p.completed_at < ${RANGE_END}
         GROUP BY c.name ORDER BY c.name`,
        params,
      );
      return {
        columns: ['category', 'kg', 'rupiah', 'pickups'],
        rows: rows.map((r) => [r.name, kg(r.hg), r.rupiah, r.pickups]),
      };
    }
    case 'collectors': {
      const { rows } = await q<{
        name: string;
        assigned: number;
        completed: number;
        failed: number;
        expired: number;
        arrived: number;
        on_time: number;
        expected_hg: number | null;
        variance_hg: number | null;
      }>(
        db,
        `SELECT u.name,
                COUNT(p.id)::int AS assigned,
                COUNT(p.id) FILTER (WHERE p.status = 'completed')::int AS completed,
                COUNT(p.id) FILTER (WHERE p.status = 'failed')::int AS failed,
                COUNT(p.id) FILTER (WHERE p.status = 'expired')::int AS expired,
                COUNT(p.id) FILTER (WHERE p.arrived_at IS NOT NULL)::int AS arrived,
                COUNT(p.id) FILTER (WHERE p.arrived_at BETWEEN p.start_at AND p.end_at)::int AS on_time,
                (SELECT SUM(l.expected_hg) FROM handovers h JOIN handover_lines l ON l.handover_id = h.id
                 WHERE h.collector_id = u.id AND h.completed_at >= ${RANGE} AND h.completed_at < ${RANGE_END})::bigint AS expected_hg,
                (SELECT SUM(l.variance_hg) FROM handovers h JOIN handover_lines l ON l.handover_id = h.id
                 WHERE h.collector_id = u.id AND h.completed_at >= ${RANGE} AND h.completed_at < ${RANGE_END})::bigint AS variance_hg
         FROM staff_memberships m JOIN users u ON u.id = m.user_id
         JOIN bank_sampah b ON b.id = m.bank_sampah_id
         LEFT JOIN (
           SELECT p.id, p.collector_id, p.status, p.arrived_at, w.start_at, w.end_at
           FROM pickups p JOIN time_windows w ON w.id = p.window_id
           JOIN bank_sampah wb ON wb.id = p.bank_sampah_id
           WHERE p.bank_sampah_id = $1
             AND w.start_at >= ($2::date::timestamp AT TIME ZONE wb.tz)
             AND w.start_at < (($3::date + 1)::timestamp AT TIME ZONE wb.tz)
         ) p ON p.collector_id = u.id
         WHERE m.bank_sampah_id = $1 AND m.role = 'collector'
         GROUP BY u.id, u.name, b.tz ORDER BY u.name`,
        params,
      );
      return {
        columns: [
          'collector',
          'assigned',
          'completed',
          'failed',
          'expired',
          'arrived_on_time_percent',
          'handover_expected_kg',
          'handover_variance_kg',
        ],
        rows: rows.map((r) => [
          r.name,
          r.assigned,
          r.completed,
          r.failed,
          r.expired,
          r.arrived === 0 ? null : Math.round((r.on_time / r.arrived) * 1000) / 10,
          kg(r.expected_hg),
          kg(r.variance_hg),
        ]),
      };
    }
    case 'variance': {
      const { rows } = await q<{
        completed_at: string;
        collector: string;
        category: string;
        expected_hg: number;
        received_hg: number;
        variance_hg: number;
        note: string | null;
      }>(
        db,
        `SELECT to_char(h.completed_at AT TIME ZONE b.tz, 'YYYY-MM-DD HH24:MI') AS completed_at,
                u.name AS collector, c.name AS category, l.expected_hg, l.received_hg, l.variance_hg, h.note
         FROM handovers h JOIN bank_sampah b ON b.id = h.bank_sampah_id
         JOIN users u ON u.id = h.collector_id
         JOIN handover_lines l ON l.handover_id = h.id
         JOIN waste_categories c ON c.id = l.category_id
         WHERE h.bank_sampah_id = $1 AND h.completed_at >= ${RANGE} AND h.completed_at < ${RANGE_END}
         ORDER BY h.completed_at, u.name, c.name`,
        params,
      );
      return {
        columns: [
          'received_at',
          'collector',
          'category',
          'expected_kg',
          'received_kg',
          'variance_kg',
          'variance_percent',
          'note',
        ],
        rows: rows.map((r) => [
          r.completed_at,
          r.collector,
          r.category,
          kg(r.expected_hg),
          kg(r.received_hg),
          kg(r.variance_hg),
          r.expected_hg === 0 ? null : Math.round((r.variance_hg / r.expected_hg) * 1000) / 10,
          r.note,
        ]),
      };
    }
    case 'balances': {
      // What the bank sampah owes each depositor today, whatever the dates.
      const { rows } = await q<{ name: string; available: number; reserved: number; owed: number }>(
        db,
        `SELECT u.name, a.available, a.reserved, a.owed FROM ledger_accounts a
         JOIN users u ON u.id = a.depositor_id
         WHERE a.bank_sampah_id = $1 AND (a.available > 0 OR a.reserved > 0 OR a.owed > 0)
         ORDER BY a.available + a.reserved DESC`,
        [bankSampahId],
      );
      return {
        columns: ['depositor', 'available', 'requested', 'owed_to_bank'],
        rows: rows.map((r) => [r.name, r.available, r.reserved, r.owed]),
      };
    }
    case 'payouts_by_method': {
      const { rows } = await q<{ method: string; status: string; count: number; amount: number }>(
        db,
        `SELECT r.method, r.status, COUNT(*)::int AS count, SUM(r.amount)::bigint AS amount
         FROM payout_requests r JOIN ledger_accounts a ON a.id = r.account_id
         JOIN bank_sampah b ON b.id = a.bank_sampah_id
         WHERE a.bank_sampah_id = $1 AND r.created_at >= ${RANGE} AND r.created_at < ${RANGE_END}
         GROUP BY r.method, r.status ORDER BY r.method, r.status`,
        params,
      );
      return {
        columns: ['method', 'status', 'requests', 'rupiah'],
        rows: rows.map((r) => [r.method, r.status, r.count, r.amount]),
      };
    }
    case 'cancelled_after_weighing': {
      const { rows } = await q<{
        cancelled_at: string;
        collector: string | null;
        cancelled_by: string | null;
        reason: string | null;
        returned: boolean;
      }>(
        db,
        `SELECT to_char(p.updated_at AT TIME ZONE b.tz, 'YYYY-MM-DD HH24:MI') AS cancelled_at,
                c.name AS collector, p.cancelled_by_role AS cancelled_by, p.cancel_reason AS reason,
                EXISTS (SELECT 1 FROM handover_pickups hp WHERE hp.pickup_id = p.id AND hp.returned) AS returned
         FROM pickups p JOIN bank_sampah b ON b.id = p.bank_sampah_id
         LEFT JOIN users c ON c.id = p.collector_id
         WHERE p.bank_sampah_id = $1 AND p.status = 'cancelled' AND p.submitted_at IS NOT NULL
           AND p.updated_at >= ${RANGE} AND p.updated_at < ${RANGE_END}
         ORDER BY p.updated_at`,
        params,
      );
      return {
        columns: ['cancelled_at', 'collector', 'cancelled_by', 'reason', 'listed_at_handover'],
        rows: rows.map((r) => [
          r.cancelled_at,
          r.collector,
          r.cancelled_by,
          r.reason,
          r.returned ? 'yes' : 'no',
        ]),
      };
    }
  }
}

/** RFC 4180 CSV with a byte-order mark, so spreadsheet apps read it as UTF-8. */
export function toCsv(t: Table): string {
  const cell = (value: Cell): string => {
    if (value === null) return '';
    const text = String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return `\uFEFF${[t.columns, ...t.rows].map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}

function bankFor(request: FastifyRequest, bankSampahId: string | undefined): string {
  const auth = requireAuth(request, 'operator', 'admin');
  const bank = auth.mode === 'admin' ? bankSampahId : auth.bankSampahId;
  if (!bank) throw new AppError(400, 'BANK_SAMPAH_REQUIRED', 'report.bank_required');
  authorize(actorOf(auth), 'pickup.assign', { bankSampahId: bank });
  return bank;
}

export function reportRoutes(app: FastifyInstance, s: Services): void {
  app.get('/v1/reports', async (request) => {
    const query = parse(rangeQuery, request.query);
    if (query.from > query.to) throw new AppError(400, 'RANGE_INVALID', 'report.range_invalid');
    const bank = bankFor(request, query.bankSampahId);
    const tables: Partial<Record<ReportName, Table>> = {};
    for (const name of REPORTS)
      tables[name] = await table(s.pool, name, bank, query.from, query.to);
    return { from: query.from, to: query.to, bankSampahId: bank, tables };
  });

  app.get('/v1/reports/:name/csv', async (request, reply) => {
    const { name } = parse(z.object({ name: z.enum(REPORTS) }), request.params);
    const query = parse(rangeQuery, request.query);
    if (query.from > query.to) throw new AppError(400, 'RANGE_INVALID', 'report.range_invalid');
    const bank = bankFor(request, query.bankSampahId);
    const csv = toCsv(await table(s.pool, name, bank, query.from, query.to));
    reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header(
        'content-disposition',
        `attachment; filename="${name}_${query.from}_${query.to}.csv"`,
      );
    return reply.send(csv);
  });
}
