/**
 * The success metrics of PRD 2.2, computed from `analytics_events` alone (ANL-1,
 * DESIGN 11). Each metric counts events in [from, to); a ratio is null when there is
 * nothing to divide by.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q, type Db } from '../db/tx';
import { actorOf, parse, requireAuth } from '../http/auth';
import type { Services } from '../http/services';
import { authorize } from '../lib/policy';

export interface Ratio {
  numerator: number;
  denominator: number;
  value: number | null;
  /** The PRD 2.2 target: a minimum, or for disputes a maximum. */
  target: number;
  targetIs: 'at_least' | 'at_most';
}

const ratio = (
  numerator: number,
  denominator: number,
  target: number,
  targetIs: Ratio['targetIs'] = 'at_least',
): Ratio => ({
  numerator,
  denominator,
  value: denominator === 0 ? null : Math.round((numerator / denominator) * 1000) / 1000,
  target,
  targetIs,
});

export interface Metrics {
  completionRate: Ratio;
  arrivedWithinWindow: Ratio;
  secondPickupWithin30Days: Ratio;
  paidWithin3Days: Ratio;
  confirmedReceived: Ratio;
  /** Collector-days whose handover variance was within 5%. */
  handoverVarianceWithin5Percent: Ratio;
  disputedPickups: Ratio;
}

export async function computeMetrics(
  db: Db,
  range: { from: Date; to: Date; bankSampahId?: string | null },
): Promise<Metrics> {
  const params = [range.from, range.to, range.bankSampahId ?? null];
  const inRange = `e.at >= $1 AND e.at < $2 AND ($3::uuid IS NULL OR e.bank_sampah_id = $3)`;
  const count = async (sql: string): Promise<{ n: number; d: number }> =>
    one((await q<{ n: number; d: number }>(db, sql, params)).rows);

  // Completed ÷ booked, for pickups booked in the range.
  const completion = await count(
    `SELECT COUNT(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM analytics_events c WHERE c.name = 'pickup.completed'
                AND c.properties->>'pickupId' = e.properties->>'pickupId'))::int AS n,
            COUNT(*)::int AS d
     FROM analytics_events e WHERE e.name = 'pickup.requested' AND ${inRange}`,
  );

  // Arrived tapped inside the booked window, of all arrivals.
  const arrived = await count(
    `SELECT COUNT(*) FILTER (WHERE (e.properties->>'arrivedAt')::timestamptz
              BETWEEN (e.properties->>'windowStartAt')::timestamptz
                  AND (e.properties->>'windowEndAt')::timestamptz)::int AS n,
            COUNT(*)::int AS d
     FROM analytics_events e
     WHERE e.name = 'pickup.arrived' AND e.properties->>'fromStatus' = 'en_route'
       AND e.properties ? 'windowStartAt' AND ${inRange}`,
  );

  // Depositors whose first completed pickup is in the range, and of them those with a
  // second within 30 days of the first.
  const second = await count(
    `WITH done AS (
       SELECT e.properties->>'depositorId' AS depositor, e.at,
              ROW_NUMBER() OVER (PARTITION BY e.properties->>'depositorId' ORDER BY e.at) AS n
       FROM analytics_events e
       WHERE e.name = 'pickup.completed' AND e.properties ? 'depositorId'
         AND ($3::uuid IS NULL OR e.bank_sampah_id = $3)
     ), firsts AS (SELECT depositor, at FROM done WHERE n = 1 AND at >= $1 AND at < $2)
     SELECT COUNT(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM done s WHERE s.depositor = f.depositor AND s.n = 2
                AND s.at <= f.at + interval '30 days'))::int AS n,
            COUNT(*)::int AS d
     FROM firsts f`,
  );

  // Paid within 72 hours of the request, of payouts paid in the range.
  const paid = await count(
    `SELECT COUNT(*) FILTER (WHERE e.at <= r.at + interval '72 hours')::int AS n, COUNT(*)::int AS d
     FROM analytics_events e
     JOIN analytics_events r ON r.name = 'payout.requested'
       AND r.properties->>'payoutId' = e.properties->>'payoutId'
     WHERE e.name = 'payout.paid' AND ${inRange}`,
  );

  // Received by the depositor's own tap (D-10), of payouts paid in the range.
  const received = await count(
    `SELECT COUNT(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM analytics_events x WHERE x.name = 'payout.received'
                AND x.properties->>'source' = 'depositor'
                AND x.properties->>'payoutId' = e.properties->>'payoutId'))::int AS n,
            COUNT(*)::int AS d
     FROM analytics_events e WHERE e.name = 'payout.paid' AND ${inRange}`,
  );

  // Per collector per day: sum of |variance| ÷ sum of expected, within 5%.
  const variance = await count(
    `WITH days AS (
       SELECT e.properties->>'collectorId' AS collector, e.properties->>'date' AS day,
              SUM((e.properties->>'absVarianceHg')::numeric) AS off,
              SUM((e.properties->>'expectedHg')::numeric) AS expected
       FROM analytics_events e WHERE e.name = 'handover.recorded' AND ${inRange}
       GROUP BY 1, 2
     )
     SELECT COUNT(*) FILTER (WHERE expected > 0 AND off * 100 <= expected * 5)::int AS n,
            COUNT(*) FILTER (WHERE expected > 0)::int AS d
     FROM days`,
  );

  // Disputes opened on pickups ÷ pickups completed, both in the range.
  const disputed = await count(
    `SELECT COUNT(*) FILTER (WHERE e.name = 'dispute.opened' AND e.properties->>'subject' = 'pickup')::int AS n,
            COUNT(*) FILTER (WHERE e.name = 'pickup.completed')::int AS d
     FROM analytics_events e WHERE e.name IN ('dispute.opened', 'pickup.completed') AND ${inRange}`,
  );

  return {
    completionRate: ratio(completion.n, completion.d, 0.85),
    arrivedWithinWindow: ratio(arrived.n, arrived.d, 0.9),
    secondPickupWithin30Days: ratio(second.n, second.d, 0.4),
    paidWithin3Days: ratio(paid.n, paid.d, 0.9),
    confirmedReceived: ratio(received.n, received.d, 0.98),
    handoverVarianceWithin5Percent: ratio(variance.n, variance.d, 1),
    disputedPickups: ratio(disputed.n, disputed.d, 0.02, 'at_most'),
  };
}

export function metricsRoutes(app: FastifyInstance, s: Services): void {
  app.get('/v1/admin/metrics', async (request) => {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), 'audit.view');
    const query = parse(
      z.object({
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        bankSampahId: z.string().uuid().optional(),
      }),
      request.query,
    );
    // Whole days in WIB, the end date included.
    const from = new Date(`${query.from}T00:00:00+07:00`);
    const to = new Date(new Date(`${query.to}T00:00:00+07:00`).getTime() + 24 * 60 * 60_000);
    return {
      from: query.from,
      to: query.to,
      metrics: await computeMetrics(s.pool, { from, to, bankSampahId: query.bankSampahId }),
    };
  });
}
