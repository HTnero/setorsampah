/**
 * Operator settings for their own bank sampah (OPS-4): fee, minimum weight, payout
 * methods, accepted categories, prices (PRICE-2, PRICE-3, PRICE-6, PRICE-7), the weekly
 * timetable, window capacity and closures (SLOT-1 to SLOT-4). Available on the phone and
 * the web admin, as both use the operator session.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { addDays, localDate, type BankTimeZone } from '@setorsampah/shared';
import { cancelPickup, findPickup } from '../booking/pickups';
import { one, q, withTransaction, type Db } from '../db/tx';
import { actorOf, parse, requireAuth, type AuthContext } from '../http/auth';
import type { Services } from '../http/services';
import { writeAudit } from '../lib/audit';
import { AppError } from '../lib/errors';
import { authorize } from '../lib/policy';
import { enqueueNotification } from '../notify/outbox';
import {
  bookingDates,
  generateWindows,
  WINDOW_COLUMNS,
  type WindowRow,
} from '../scheduling/windows';

/** A drop of more than this share of the booking-time price triggers a notice (PRICE-6). */
export const PRICE_DROP_NOTICE = 0.1;
/** SLOT-1: windows are 2 hours long. */
const WINDOW_MINUTES = 120;
const MINUTE = 60_000;

const timeField = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const idParams = z.object({ id: z.string().uuid() });

const settingsBody = z
  .object({
    pickupFee: z.number().int().min(0).max(1_000_000),
    minWeightHg: z.number().int().min(1).max(10_000),
    payoutMethods: z
      .array(z.enum(['cash', 'ewallet', 'bank']))
      .min(1)
      .max(3),
    payoutNote: z.string().trim().max(300).nullable(),
  })
  .partial();

const templatesBody = z.object({
  templates: z
    .array(
      z.object({
        weekday: z.number().int().min(1).max(7),
        startTime: timeField,
        endTime: timeField,
        capacity: z.number().int().min(1).max(200),
      }),
    )
    .max(7 * 12),
});

function minutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** The operator's bank sampah, or 403 for anyone else (DESIGN 7.1, PRD 8.7). */
function operatorBank(auth: AuthContext): string {
  authorize(actorOf(auth), 'settings.manage', { bankSampahId: auth.bankSampahId });
  return auth.bankSampahId as string;
}

async function bankRow(db: Db, bankSampahId: string) {
  return one(
    (
      await q<{
        id: string;
        name: string;
        tz: BankTimeZone;
        pickup_fee: number;
        min_weight_hg: number;
        min_payout: number;
        payout_methods: string[];
        payout_note: string | null;
        hub_address: string | null;
      }>(
        db,
        `SELECT id, name, tz, pickup_fee, min_weight_hg, min_payout, payout_methods, payout_note,
                hub_address
         FROM bank_sampah WHERE id = $1`,
        [bankSampahId],
      )
    ).rows,
  );
}

async function settingsView(db: Db, bankSampahId: string, now: Date) {
  const bank = await bankRow(db, bankSampahId);
  const { rows: categories } = await q<{
    id: string;
    code: string;
    name: string;
    icon: string | null;
    accepted: boolean;
  }>(
    db,
    `SELECT c.id, c.code, c.name, c.icon, COALESCE(bc.accepted, false) AS accepted
     FROM waste_categories c
     LEFT JOIN bank_categories bc ON bc.category_id = c.id AND bc.bank_sampah_id = $1
     WHERE c.active ORDER BY c.name`,
    [bankSampahId],
  );
  const { rows: prices } = await q<{
    category_id: string;
    price_per_kg: number;
    effective_from: Date;
  }>(
    db,
    `SELECT category_id, price_per_kg, effective_from FROM prices
     WHERE bank_sampah_id = $1 ORDER BY effective_from`,
    [bankSampahId],
  );
  const { rows: templates } = await q<{
    weekday: number;
    start_time: string;
    end_time: string;
    capacity: number;
  }>(
    db,
    `SELECT weekday, to_char(start_time, 'HH24:MI') AS start_time,
            to_char(end_time, 'HH24:MI') AS end_time, capacity
     FROM slot_templates WHERE bank_sampah_id = $1 ORDER BY weekday, start_time`,
    [bankSampahId],
  );
  return {
    bankSampah: {
      id: bank.id,
      name: bank.name,
      tz: bank.tz,
      pickupFee: bank.pickup_fee,
      minWeightHg: bank.min_weight_hg,
      minPayout: bank.min_payout,
      payoutMethods: bank.payout_methods,
      payoutNote: bank.payout_note,
      hubAddress: bank.hub_address,
    },
    categories: categories.map((category) => {
      const own = prices.filter((p) => p.category_id === category.id);
      const current = own.filter((p) => p.effective_from.getTime() <= now.getTime()).pop();
      return {
        id: category.id,
        code: category.code,
        name: category.name,
        icon: category.icon,
        accepted: category.accepted,
        currentPrice: current?.price_per_kg ?? null,
        scheduled: own
          .filter((p) => p.effective_from.getTime() > now.getTime())
          .map((p) => ({ pricePerKg: p.price_per_kg, effectiveFrom: p.effective_from })),
      };
    }),
    templates: templates.map((row) => ({
      weekday: row.weekday,
      startTime: row.start_time,
      endTime: row.end_time,
      capacity: row.capacity,
    })),
  };
}

/**
 * PRICE-6: depositors with an open booking for the category are told when the new price
 * is more than 10% below the price in effect when they booked. Only bookings whose
 * window ends after the new price takes effect are affected, since the price applies at
 * weighing (PRICE-4).
 */
async function noticePriceDrop(
  tx: Db,
  input: {
    bankSampahId: string;
    categoryId: string;
    pricePerKg: number;
    effectiveFrom: Date;
    /** The new price row, left out when finding the price at booking time. */
    priceId: string;
    now: Date;
  },
): Promise<number> {
  const { rows } = await q<{ id: string; depositor_id: string; booked_price: number }>(
    tx,
    `SELECT p.id, p.depositor_id, bp.price_per_kg AS booked_price
     FROM pickups p
     JOIN time_windows w ON w.id = p.window_id
     JOIN pickup_items i ON i.pickup_id = p.id AND i.attempt = p.attempt AND i.category_id = $2
     JOIN LATERAL (
       SELECT price_per_kg FROM prices
       WHERE bank_sampah_id = p.bank_sampah_id AND category_id = $2 AND effective_from <= p.created_at
         AND id <> $4
       ORDER BY effective_from DESC LIMIT 1
     ) bp ON true
     WHERE p.bank_sampah_id = $1
       AND p.status IN ('requested', 'assigned', 'en_route', 'arrived')
       AND w.end_at > $3`,
    [input.bankSampahId, input.categoryId, input.effectiveFrom, input.priceId],
  );
  let notified = 0;
  for (const row of rows) {
    if (input.pricePerKg >= row.booked_price * (1 - PRICE_DROP_NOTICE)) continue;
    await enqueueNotification(tx, {
      recipientId: row.depositor_id,
      template: 'price_drop',
      payload: {
        pickupId: row.id,
        categoryId: input.categoryId,
        oldPricePerKg: row.booked_price,
        newPricePerKg: input.pricePerKg,
        effectiveFrom: input.effectiveFrom.toISOString(),
      },
      now: input.now,
    });
    notified += 1;
  }
  return notified;
}

export function settingsRoutes(app: FastifyInstance, s: Services): void {
  app.get('/v1/ops/settings', async (request) => {
    const auth = requireAuth(request, 'operator');
    return settingsView(s.pool, operatorBank(auth), s.clock());
  });

  app.put('/v1/ops/settings', async (request) => {
    const auth = requireAuth(request, 'operator');
    const bankSampahId = operatorBank(auth);
    const body = parse(settingsBody, request.body);
    return withTransaction(s.pool, async (tx) => {
      const before = await bankRow(tx, bankSampahId);
      await q(
        tx,
        `UPDATE bank_sampah SET
           pickup_fee = COALESCE($2, pickup_fee),
           min_weight_hg = COALESCE($3, min_weight_hg),
           payout_methods = COALESCE($4, payout_methods),
           payout_note = CASE WHEN $5 THEN $6 ELSE payout_note END,
           updated_at = $7
         WHERE id = $1`,
        [
          bankSampahId,
          body.pickupFee ?? null,
          body.minWeightHg ?? null,
          body.payoutMethods ? [...new Set(body.payoutMethods)] : null,
          body.payoutNote !== undefined,
          body.payoutNote || null,
          s.clock(),
        ],
      );
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'operator',
        action: 'settings.update',
        targetType: 'bank_sampah',
        targetId: bankSampahId,
        before: {
          pickupFee: before.pickup_fee,
          minWeightHg: before.min_weight_hg,
          payoutMethods: before.payout_methods,
          payoutNote: before.payout_note,
        },
        after: body,
      });
      return settingsView(tx, bankSampahId, s.clock());
    });
  });

  // Accept or stop accepting a category (PRICE-2). Depositors with an open booking for
  // it are told, because the collector won't take it any more.
  app.put('/v1/ops/categories/:id', async (request) => {
    const auth = requireAuth(request, 'operator');
    const bankSampahId = operatorBank(auth);
    const { id } = parse(idParams, request.params);
    const { accepted } = parse(z.object({ accepted: z.boolean() }), request.body);
    return withTransaction(s.pool, async (tx) => {
      const now = s.clock();
      const category = (
        await q<{ id: string }>(tx, 'SELECT id FROM waste_categories WHERE id = $1 AND active', [
          id,
        ])
      ).rows[0];
      if (!category) throw new AppError(404, 'CATEGORY_NOT_FOUND', 'error.not_found');
      const previous = (
        await q<{ accepted: boolean }>(
          tx,
          'SELECT accepted FROM bank_categories WHERE bank_sampah_id = $1 AND category_id = $2',
          [bankSampahId, id],
        )
      ).rows[0];
      await q(
        tx,
        `INSERT INTO bank_categories (bank_sampah_id, category_id, accepted) VALUES ($1, $2, $3)
         ON CONFLICT (bank_sampah_id, category_id) DO UPDATE SET accepted = EXCLUDED.accepted`,
        [bankSampahId, id, accepted],
      );
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'operator',
        action: 'category.accept',
        targetType: 'waste_category',
        targetId: id,
        before: { bankSampahId, accepted: previous?.accepted ?? false },
        after: { bankSampahId, accepted },
      });
      if (!accepted && previous?.accepted) {
        const { rows } = await q<{ id: string; depositor_id: string }>(
          tx,
          `SELECT DISTINCT p.id, p.depositor_id FROM pickups p
           JOIN pickup_items i ON i.pickup_id = p.id AND i.attempt = p.attempt
           WHERE p.bank_sampah_id = $1 AND i.category_id = $2
             AND p.status IN ('requested', 'assigned', 'en_route', 'arrived')`,
          [bankSampahId, id],
        );
        for (const row of rows) {
          await enqueueNotification(tx, {
            recipientId: row.depositor_id,
            template: 'category_disabled',
            payload: { pickupId: row.id, categoryId: id },
            now,
          });
        }
      }
      return settingsView(tx, bankSampahId, now);
    });
  });

  // A new price from a chosen time, never earlier than now (PRICE-3). Rows are never
  // changed, so the history stays complete.
  app.post('/v1/ops/prices', async (request, reply) => {
    const auth = requireAuth(request, 'operator');
    const bankSampahId = operatorBank(auth);
    const body = parse(
      z.object({
        categoryId: z.string().uuid(),
        pricePerKg: z.number().int().min(0).max(10_000_000),
        effectiveFrom: z.string().datetime({ offset: true }).optional(),
      }),
      request.body,
    );
    const now = s.clock();
    const effectiveFrom = body.effectiveFrom ? new Date(body.effectiveFrom) : now;
    if (effectiveFrom.getTime() < now.getTime() - MINUTE) {
      throw new AppError(400, 'PRICE_RETROACTIVE', 'settings.price_retroactive');
    }
    const result = await withTransaction(s.pool, async (tx) => {
      const category = (
        await q<{ min_price: number | null; max_price: number | null }>(
          tx,
          'SELECT min_price, max_price FROM waste_categories WHERE id = $1 AND active',
          [body.categoryId],
        )
      ).rows[0];
      if (!category) throw new AppError(404, 'CATEGORY_NOT_FOUND', 'error.not_found');
      if (
        (category.min_price !== null && body.pricePerKg < category.min_price) ||
        (category.max_price !== null && body.pricePerKg > category.max_price)
      ) {
        throw new AppError(400, 'PRICE_OUT_OF_RANGE', 'settings.price_out_of_range', {
          min: category.min_price,
          max: category.max_price,
        });
      }
      const inserted = await q<{ id: string }>(
        tx,
        `INSERT INTO prices (bank_sampah_id, category_id, price_per_kg, effective_from, created_by,
                             created_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (bank_sampah_id, category_id, effective_from) DO NOTHING
         RETURNING id`,
        [bankSampahId, body.categoryId, body.pricePerKg, effectiveFrom, auth.userId, now],
      );
      const priceId = inserted.rows[0]?.id;
      if (!priceId) {
        throw new AppError(409, 'PRICE_EXISTS', 'settings.price_exists');
      }
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'operator',
        action: 'price.create',
        targetType: 'waste_category',
        targetId: body.categoryId,
        after: { bankSampahId, pricePerKg: body.pricePerKg, effectiveFrom },
      });
      const notified = await noticePriceDrop(tx, {
        bankSampahId,
        categoryId: body.categoryId,
        pricePerKg: body.pricePerKg,
        effectiveFrom,
        priceId,
        now,
      });
      return { notified, settings: await settingsView(tx, bankSampahId, now) };
    });
    reply.code(201);
    return {
      price: { categoryId: body.categoryId, pricePerKg: body.pricePerKg, effectiveFrom },
      depositorsNotified: result.notified,
      settings: result.settings,
    };
  });

  app.get('/v1/ops/prices/:id', async (request) => {
    const auth = requireAuth(request, 'operator');
    const bankSampahId = operatorBank(auth);
    const { id } = parse(idParams, request.params);
    const { rows } = await q<{ price_per_kg: number; effective_from: Date; created_at: Date }>(
      s.pool,
      `SELECT price_per_kg, effective_from, created_at FROM prices
       WHERE bank_sampah_id = $1 AND category_id = $2 ORDER BY effective_from DESC`,
      [bankSampahId, id],
    );
    return {
      history: rows.map((row) => ({
        pricePerKg: row.price_per_kg,
        effectiveFrom: row.effective_from,
        createdAt: row.created_at,
      })),
    };
  });

  // The weekly timetable (SLOT-1). Saving it replaces the template and creates any
  // windows that don't exist yet; windows already created keep their capacity and
  // bookings, and can be changed one by one.
  app.put('/v1/ops/templates', async (request) => {
    const auth = requireAuth(request, 'operator');
    const bankSampahId = operatorBank(auth);
    const { templates } = parse(templatesBody, request.body);
    for (const template of templates) {
      if (minutes(template.endTime) - minutes(template.startTime) !== WINDOW_MINUTES) {
        throw new AppError(400, 'WINDOW_LENGTH', 'settings.window_length', template);
      }
    }
    for (const a of templates) {
      for (const b of templates) {
        if (a === b || a.weekday !== b.weekday) continue;
        if (
          minutes(a.startTime) < minutes(b.endTime) &&
          minutes(b.startTime) < minutes(a.endTime)
        ) {
          throw new AppError(400, 'WINDOWS_OVERLAP', 'settings.windows_overlap', {
            weekday: a.weekday,
          });
        }
      }
    }
    return withTransaction(s.pool, async (tx) => {
      const now = s.clock();
      const before = (await settingsView(tx, bankSampahId, now)).templates;
      await q(tx, 'DELETE FROM slot_templates WHERE bank_sampah_id = $1', [bankSampahId]);
      for (const template of templates) {
        await q(
          tx,
          `INSERT INTO slot_templates (bank_sampah_id, weekday, start_time, end_time, capacity)
           VALUES ($1, $2, $3, $4, $5)`,
          [bankSampahId, template.weekday, template.startTime, template.endTime, template.capacity],
        );
      }
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'operator',
        action: 'timetable.update',
        targetType: 'bank_sampah',
        targetId: bankSampahId,
        before,
        after: templates,
      });
      const created = await generateWindows(tx, now, bankSampahId);
      return { windowsCreated: created, settings: await settingsView(tx, bankSampahId, now) };
    });
  });

  // Windows for one date with their bookings, for the operator (SLOT-3, SLOT-4).
  app.get('/v1/ops/windows', async (request) => {
    const auth = requireAuth(request, 'operator');
    const bankSampahId = operatorBank(auth);
    const bank = await bankRow(s.pool, bankSampahId);
    const now = s.clock();
    const dates = bookingDates(now, bank.tz);
    const query = parse(z.object({ date: dateField.optional() }), request.query);
    const date = query.date ?? dates[0] ?? localDate(now, bank.tz);
    const { rows } = await q<WindowRow>(
      s.pool,
      `SELECT ${WINDOW_COLUMNS} FROM time_windows
       WHERE bank_sampah_id = $1 AND date = $2::date ORDER BY start_at`,
      [bankSampahId, date],
    );
    const closure = await q<{ reason: string | null }>(
      s.pool,
      `SELECT reason FROM closures WHERE bank_sampah_id = $1 AND date = $2::date AND window_id IS NULL`,
      [bankSampahId, date],
    );
    return {
      date,
      dates,
      dayClosed: closure.rows.length > 0,
      dayClosedReason: closure.rows[0]?.reason ?? null,
      windows: rows.map((w) => ({
        id: w.id,
        startAt: w.start_at,
        endAt: w.end_at,
        capacity: w.capacity,
        booked: w.booked,
        closed: w.closed,
      })),
    };
  });

  // Capacity of one window (SLOT-4). Lowering it below the bookings already made keeps
  // them; it only stops new ones.
  app.put('/v1/ops/windows/:id', async (request) => {
    const auth = requireAuth(request, 'operator');
    const { id } = parse(idParams, request.params);
    const { capacity } = parse(
      z.object({ capacity: z.number().int().min(0).max(200) }),
      request.body,
    );
    return withTransaction(s.pool, async (tx) => {
      const window = (
        await q<WindowRow>(
          tx,
          `SELECT ${WINDOW_COLUMNS} FROM time_windows WHERE id = $1 FOR UPDATE`,
          [id],
        )
      ).rows[0];
      if (!window) throw new AppError(404, 'WINDOW_NOT_FOUND', 'error.not_found');
      authorize(actorOf(auth), 'settings.manage', { bankSampahId: window.bank_sampah_id });
      await q(tx, 'UPDATE time_windows SET capacity = $2 WHERE id = $1', [id, capacity]);
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'operator',
        action: 'window.capacity',
        targetType: 'time_window',
        targetId: id,
        before: { capacity: window.capacity },
        after: { capacity },
      });
      return { id, capacity, booked: window.booked, closed: window.closed };
    });
  });

  // Close a date or one window (SLOT-3). Bookings that haven't started are cancelled and
  // their depositors told, with an invitation to rebook. Pickups already under way are
  // left for the operator to handle.
  app.post('/v1/ops/closures', async (request, reply) => {
    const auth = requireAuth(request, 'operator');
    const bankSampahId = operatorBank(auth);
    const body = parse(
      z.object({
        date: dateField,
        windowId: z.string().uuid().optional(),
        reason: z.string().trim().min(3).max(200),
      }),
      request.body,
    );
    const result = await withTransaction(s.pool, async (tx) => {
      const now = s.clock();
      const bank = await bankRow(tx, bankSampahId);
      if (
        body.date < localDate(now, bank.tz) ||
        body.date > addDays(localDate(now, bank.tz), 365)
      ) {
        throw new AppError(400, 'CLOSURE_DATE_INVALID', 'settings.closure_date_invalid');
      }
      let windows: WindowRow[];
      if (body.windowId) {
        windows = (
          await q<WindowRow>(
            tx,
            `SELECT ${WINDOW_COLUMNS} FROM time_windows WHERE id = $1 AND date = $2::date FOR UPDATE`,
            [body.windowId, body.date],
          )
        ).rows;
        const window = windows[0];
        if (!window) throw new AppError(404, 'WINDOW_NOT_FOUND', 'error.not_found');
        authorize(actorOf(auth), 'settings.manage', { bankSampahId: window.bank_sampah_id });
      } else {
        windows = (
          await q<WindowRow>(
            tx,
            `SELECT ${WINDOW_COLUMNS} FROM time_windows
             WHERE bank_sampah_id = $1 AND date = $2::date FOR UPDATE`,
            [bankSampahId, body.date],
          )
        ).rows;
      }
      const existing = await q(
        tx,
        body.windowId
          ? 'SELECT 1 FROM closures WHERE window_id = $1'
          : 'SELECT 1 FROM closures WHERE bank_sampah_id = $1 AND date = $2::date AND window_id IS NULL',
        body.windowId ? [body.windowId] : [bankSampahId, body.date],
      );
      if (existing.rows.length > 0)
        throw new AppError(409, 'CLOSURE_EXISTS', 'settings.closure_exists');

      const closureId = one(
        (
          await q<{ id: string }>(
            tx,
            `INSERT INTO closures (bank_sampah_id, date, window_id, reason, created_by, created_at)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [bankSampahId, body.date, body.windowId ?? null, body.reason, auth.userId, now],
          )
        ).rows,
      ).id;
      const windowIds = windows.map((w) => w.id);
      await q(tx, 'UPDATE time_windows SET closed = true WHERE id = ANY($1)', [windowIds]);

      const { rows: affected } = await q<{ id: string; status: string; window_id: string }>(
        tx,
        `SELECT id, status, window_id FROM pickups
         WHERE window_id = ANY($1) AND status IN ('requested', 'assigned', 'en_route', 'arrived',
                                                 'awaiting_confirmation')
         ORDER BY id FOR UPDATE`,
        [windowIds],
      );
      let cancelled = 0;
      let underWay = 0;
      for (const row of affected) {
        if (row.status !== 'requested' && row.status !== 'assigned') {
          underWay += 1;
          continue;
        }
        const pickup = await findPickup(tx, row.id);
        if (!pickup) continue;
        await cancelPickup(tx, pickup, {
          actorId: auth.userId,
          actorRole: 'operator',
          reason: 'closure',
          now,
          deviceId: auth.deviceId,
          notifyDepositor: true,
          windowStartAt: windows.find((w) => w.id === row.window_id)?.start_at,
        });
        cancelled += 1;
      }
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'operator',
        action: 'closure.create',
        targetType: 'bank_sampah',
        targetId: bankSampahId,
        after: {
          closureId,
          date: body.date,
          windowId: body.windowId ?? null,
          reason: body.reason,
          cancelled,
        },
      });
      return {
        closureId,
        closedWindows: windowIds.length,
        cancelledPickups: cancelled,
        pickupsUnderWay: underWay,
      };
    });
    reply.code(201);
    return result;
  });
}
