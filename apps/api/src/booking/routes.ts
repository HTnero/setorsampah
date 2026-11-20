/**
 * Address, coverage, prices, windows and booking for depositors (PRD 4.2, 8.2; AREA-1 to
 * AREA-5, PRICE-5, BOOK-1 to BOOK-8), and the collector's list of assigned pickups.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { grossTotal } from '@setorsampah/shared';
import { offeredCategories } from '../catalog/prices';
import { one, q, withTransaction, type Db } from '../db/tx';
import { parse, requireAuth } from '../http/auth';
import type { Services } from '../http/services';
import { randomDigits } from '../identity/secrets';
import { recordEvent } from '../lib/analytics';
import { AppError } from '../lib/errors';
import { latField, lngField, pointSchema, pointSql, type Point } from '../lib/geo';
import { hashRequest, withIdempotency } from '../lib/idempotency';
import { uuidv7 } from '../lib/uuid';
import {
  bookingDates,
  claimWindowSlot,
  WINDOW_COLUMNS,
  windowState,
  type WindowRow,
} from '../scheduling/windows';
import {
  cancelPickup,
  collectorPickupView,
  DEPOSITOR_CANCELLABLE,
  depositorPickupView,
  findPickup,
  MAX_OPEN_PICKUPS,
  OPEN_STATUSES,
  type AddressSnapshot,
} from './pickups';
import { addressOf, bankCovers, coveringBanks, type CoveringBank } from './routing';

const PAGE_SIZE = 20;
const MAX_ITEM_HG = 5000; // 500 kg: anything above is a typing mistake

const addressBody = z.object({
  lat: latField,
  lng: lngField,
  text: z.string().trim().min(1).max(300),
  landmark: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((value) => (value ? value : null)),
});

const pointQuery = z.object({
  lat: z.coerce.number().pipe(latField),
  lng: z.coerce.number().pipe(lngField),
});
const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const bookingBody = z.object({
  windowId: z.string().uuid(),
  items: z
    .array(
      z.object({
        categoryId: z.string().uuid(),
        estimatedHg: z.number().int().min(1).max(MAX_ITEM_HG),
      }),
    )
    .min(1)
    .max(20),
  note: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((value) => (value ? value : null)),
  /** Up to 3 photos of the waste (BOOK-1), uploaded after the booking is made. */
  photoClientIds: z.array(z.string().uuid()).max(3).default([]),
});

const idParams = z.object({ id: z.string().uuid() });

function coverageOf(banks: CoveringBank[]) {
  return {
    covered: banks.length > 0,
    banks: banks.map((bank) => ({ id: bank.id, name: bank.name, distanceM: bank.distanceM })),
  };
}

const outsideArea = () => new AppError(400, 'OUTSIDE_AREA', 'booking.outside_area');

async function windowsFor(db: Db, bankSampahId: string, date: string): Promise<WindowRow[]> {
  const { rows } = await q<WindowRow>(
    db,
    `SELECT ${WINDOW_COLUMNS} FROM time_windows
     WHERE bank_sampah_id = $1 AND date = $2::date ORDER BY start_at`,
    [bankSampahId, date],
  );
  return rows;
}

export function bookingRoutes(app: FastifyInstance, s: Services): void {
  // --- Address and coverage (AREA-1, AREA-2, AREA-4, AREA-5) -------------------------

  app.get('/v1/me/address', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const address = await addressOf(s.pool, auth.userId);
    const banks = address ? await coveringBanks(s.pool, address) : [];
    return { address, coverage: coverageOf(banks) };
  });

  // Open bookings keep their own copy of the address (AREA-4).
  app.put('/v1/me/address', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const body = parse(addressBody, request.body);
    await q(
      s.pool,
      `INSERT INTO addresses (depositor_id, pin, text, landmark, updated_at)
       VALUES ($1, ${pointSql(2)}, $4, $5, $6)
       ON CONFLICT (depositor_id) DO UPDATE SET pin = EXCLUDED.pin, text = EXCLUDED.text,
         landmark = EXCLUDED.landmark, updated_at = EXCLUDED.updated_at`,
      [auth.userId, body.lng, body.lat, body.text, body.landmark, s.clock()],
    );
    const address = await addressOf(s.pool, auth.userId);
    const banks = address ? await coveringBanks(s.pool, address) : [];
    return { address, coverage: coverageOf(banks) };
  });

  app.get('/v1/coverage', async (request) => {
    requireAuth(request);
    const point: Point = parse(pointQuery, request.query);
    return coverageOf(await coveringBanks(s.pool, point));
  });

  app.post('/v1/interest', async (request, reply) => {
    const auth = requireAuth(request, 'depositor');
    const body = parse(
      pointSchema.extend({ kelurahan: z.string().trim().max(100).optional() }),
      request.body,
    );
    await q(
      s.pool,
      `INSERT INTO interest_registrations (phone, pin, kelurahan, created_at)
       SELECT phone, ${pointSql(2)}, $4, $5 FROM users WHERE id = $1`,
      [auth.userId, body.lng, body.lat, body.kelurahan ?? null, s.clock()],
    );
    reply.code(201);
    return { registered: true };
  });

  // --- Prices and windows (PRICE-5, BOOK-3, AREA-3) ----------------------------------

  app.get('/v1/prices', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const address = await addressOf(s.pool, auth.userId);
    if (!address) return { covered: false, banks: [] };
    const now = s.clock();
    const banks = await coveringBanks(s.pool, address);
    return {
      covered: banks.length > 0,
      banks: await Promise.all(
        banks.map(async (bank) => ({
          id: bank.id,
          name: bank.name,
          pickupFee: bank.pickupFee,
          minWeightHg: bank.minWeightHg,
          categories: await offeredCategories(s.pool, bank.id, now),
        })),
      ),
    };
  });

  /**
   * The windows for a date from the nearest covering bank sampah that has an open one;
   * if none has, the nearest bank sampah's windows, all unavailable (AREA-3).
   */
  app.get('/v1/windows', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const query = parse(z.object({ date: dateField.optional() }), request.query);
    const address = await addressOf(s.pool, auth.userId);
    if (!address) throw new AppError(400, 'ADDRESS_REQUIRED', 'booking.address_required');
    const banks = await coveringBanks(s.pool, address);
    const nearest = banks[0];
    if (!nearest) throw outsideArea();
    const now = s.clock();
    const dates = bookingDates(now, nearest.tz);
    const date = query.date ?? dates[0] ?? '';

    let chosen = nearest;
    let windows = await windowsFor(s.pool, nearest.id, date);
    if (!windows.some((w) => windowState(w, now) === 'open')) {
      for (const bank of banks.slice(1)) {
        const candidate = await windowsFor(s.pool, bank.id, date);
        if (candidate.some((w) => windowState(w, now) === 'open')) {
          chosen = bank;
          windows = candidate;
          break;
        }
      }
    }
    return {
      date,
      dates,
      bankSampah: {
        id: chosen.id,
        name: chosen.name,
        pickupFee: chosen.pickupFee,
        minWeightHg: chosen.minWeightHg,
      },
      fromNextNearest: chosen.id !== nearest.id,
      windows: windows.map((w) => ({
        id: w.id,
        startAt: w.start_at,
        endAt: w.end_at,
        state: windowState(w, now),
      })),
    };
  });

  // --- Booking (BOOK-1 to BOOK-6, PRICE-7) -------------------------------------------

  app.post('/v1/pickups', async (request, reply) => {
    const auth = requireAuth(request, 'depositor');
    const body = parse(bookingBody, request.body);
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string') {
      throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'error.request_failed');
    }

    const result = await withIdempotency(
      s.pool,
      {
        scope: `pickup.book:${auth.userId}`,
        key,
        requestHash: hashRequest('POST', '/v1/pickups', body),
      },
      async () => {
        const view = await withTransaction(s.pool, async (tx) => {
          const now = s.clock();
          // The row lock makes the open-pickup count safe against a second booking at
          // the same moment (DESIGN 4.3, BOOK-4).
          const user = one(
            (
              await q<{ status: string; booking_blocked_until: Date | null }>(
                tx,
                'SELECT status, booking_blocked_until FROM users WHERE id = $1 FOR UPDATE',
                [auth.userId],
              )
            ).rows,
          );
          if (user.status === 'pending_guardian_consent') {
            throw new AppError(403, 'GUARDIAN_CONSENT_PENDING', 'booking.guardian_pending');
          }
          // Three "not present" failures in 30 days block booking for 14 days (PRD 7.2).
          if (user.booking_blocked_until && user.booking_blocked_until.getTime() > now.getTime()) {
            throw new AppError(403, 'BOOKING_BLOCKED', 'booking.blocked', {
              until: user.booking_blocked_until.toISOString(),
            });
          }

          const address = await addressOf(tx, auth.userId);
          if (!address) throw new AppError(400, 'ADDRESS_REQUIRED', 'booking.address_required');

          const window = (
            await q<WindowRow>(tx, `SELECT ${WINDOW_COLUMNS} FROM time_windows WHERE id = $1`, [
              body.windowId,
            ])
          ).rows[0];
          if (!window) throw new AppError(404, 'WINDOW_NOT_FOUND', 'booking.window_not_found');
          if (!(await bankCovers(tx, window.bank_sampah_id, address))) throw outsideArea();

          const state = windowState(window, now);
          if (state === 'closed') throw new AppError(409, 'WINDOW_CLOSED', 'booking.window_closed');
          if (state === 'booking_closed') {
            throw new AppError(409, 'WINDOW_BOOKING_CLOSED', 'booking.window_too_late');
          }
          if (state === 'full') throw new AppError(409, 'WINDOW_FULL', 'booking.window_full');

          const bank = one(
            (
              await q<{ pickup_fee: number; min_weight_hg: number }>(
                tx,
                'SELECT pickup_fee, min_weight_hg FROM bank_sampah WHERE id = $1',
                [window.bank_sampah_id],
              )
            ).rows,
          );
          const offered = new Map(
            (await offeredCategories(tx, window.bank_sampah_id, now)).map((c) => [c.id, c]),
          );
          const seen = new Set<string>();
          const priced = body.items.map((item) => {
            const category = offered.get(item.categoryId);
            if (!category || seen.has(item.categoryId)) {
              throw new AppError(400, 'CATEGORY_NOT_ACCEPTED', 'booking.category_not_accepted', {
                categoryId: item.categoryId,
              });
            }
            seen.add(item.categoryId);
            return { ...item, pricePerKg: category.pricePerKg };
          });
          const totalHg = priced.reduce((sum, item) => sum + item.estimatedHg, 0);
          if (totalHg < bank.min_weight_hg) {
            throw new AppError(400, 'BELOW_MINIMUM_WEIGHT', 'booking.below_minimum', {
              minWeightHg: bank.min_weight_hg,
              totalHg,
            });
          }

          const open = one(
            (
              await q<{ count: number }>(
                tx,
                `SELECT count(*)::int AS count FROM pickups
                 WHERE depositor_id = $1 AND status = ANY($2)`,
                [auth.userId, OPEN_STATUSES],
              )
            ).rows,
          );
          if (open.count >= MAX_OPEN_PICKUPS) {
            throw new AppError(409, 'TOO_MANY_OPEN_PICKUPS', 'booking.too_many_open', {
              max: MAX_OPEN_PICKUPS,
            });
          }
          if (!(await claimWindowSlot(tx, window.id))) {
            throw new AppError(409, 'WINDOW_FULL', 'booking.window_full');
          }

          const id = uuidv7(now.getTime());
          const snapshot: AddressSnapshot = {
            text: address.text,
            landmark: address.landmark,
            lat: address.lat,
            lng: address.lng,
          };
          await q(
            tx,
            `INSERT INTO pickups (id, depositor_id, bank_sampah_id, window_id, status,
                                  address_snapshot, note, fee_snapshot, estimate_gross,
                                  code_ciphertext, created_at, updated_at)
             VALUES ($1, $2, $3, $4, 'requested', $5, $6, $7, $8, $9, $10, $10)`,
            [
              id,
              auth.userId,
              window.bank_sampah_id,
              window.id,
              JSON.stringify(snapshot),
              body.note,
              bank.pickup_fee,
              grossTotal(
                priced.map((i) => ({ weightHg: i.estimatedHg, pricePerKg: i.pricePerKg })),
              ),
              s.encryptor.encrypt(randomDigits(4)),
              now,
            ],
          );
          for (const item of priced) {
            await q(
              tx,
              `INSERT INTO pickup_items (pickup_id, attempt, category_id, estimated_hg)
               VALUES ($1, 1, $2, $3)`,
              [id, item.categoryId, item.estimatedHg],
            );
          }
          for (const clientId of new Set(body.photoClientIds)) {
            await q(
              tx,
              `INSERT INTO pickup_photos (pickup_id, kind, object_key, client_id, created_at)
               VALUES ($1, 'booking', $2, $3, $4)`,
              [id, `pickups/${id}/${clientId}.jpg`, clientId, now],
            );
          }
          await q(
            tx,
            `INSERT INTO pickup_events (pickup_id, from_status, to_status, actor_id, actor_role,
                                        device_id, server_time)
             VALUES ($1, NULL, 'requested', $2, 'depositor', $3, $4)`,
            [id, auth.userId, auth.deviceId, now],
          );
          await recordEvent(tx, {
            name: 'pickup.requested',
            bankSampahId: window.bank_sampah_id,
            actorRole: 'depositor',
            at: now,
            properties: {
              pickupId: id,
              depositorId: auth.userId,
              estimatedHg: totalHg,
              categories: priced.length,
            },
          });
          const pickup = await findPickup(tx, id);
          if (!pickup) throw new Error('booking just created is missing');
          return depositorPickupView(tx, s.encryptor, pickup);
        });
        return { statusCode: 201, body: view };
      },
    );
    reply.code(result.statusCode);
    return result.body;
  });

  // --- History, detail and cancel (BOOK-5, BOOK-8) -----------------------------------

  app.get('/v1/pickups', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const query = parse(z.object({ before: z.string().datetime().optional() }), request.query);
    const { rows } = await q<{
      id: string;
      status: string;
      bank_name: string;
      start_at: Date;
      end_at: Date;
      fee_snapshot: number;
      estimate_gross: number | null;
      gross: number | null;
      net: number | null;
      created_at: Date;
    }>(
      s.pool,
      `SELECT p.id, p.status, b.name AS bank_name, w.start_at, w.end_at, p.fee_snapshot,
              p.estimate_gross, p.gross, p.net, p.created_at
       FROM pickups p
       JOIN time_windows w ON w.id = p.window_id
       JOIN bank_sampah b ON b.id = p.bank_sampah_id
       WHERE p.depositor_id = $1 AND ($2::timestamptz IS NULL OR p.created_at < $2)
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT $3`,
      [auth.userId, query.before ?? null, PAGE_SIZE + 1],
    );
    const page = rows.slice(0, PAGE_SIZE);
    const last = page[page.length - 1];
    return {
      pickups: page.map((row) => ({
        id: row.id,
        status: row.status,
        bankSampahName: row.bank_name,
        window: { startAt: row.start_at, endAt: row.end_at },
        fee: row.fee_snapshot,
        estimateGross: row.estimate_gross,
        gross: row.gross,
        net: row.net,
        createdAt: row.created_at,
      })),
      nextBefore: rows.length > PAGE_SIZE && last ? last.created_at.toISOString() : null,
    };
  });

  app.get('/v1/pickups/:id', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const { id } = parse(idParams, request.params);
    const pickup = await findPickup(s.pool, id);
    if (!pickup || pickup.depositor_id !== auth.userId) {
      throw new AppError(404, 'PICKUP_NOT_FOUND', 'error.not_found');
    }
    return depositorPickupView(s.pool, s.encryptor, pickup);
  });

  app.post('/v1/pickups/:id/cancel', async (request) => {
    const auth = requireAuth(request, 'depositor');
    const { id } = parse(idParams, request.params);
    return withTransaction(s.pool, async (tx) => {
      const pickup = await findPickup(tx, id, { lock: true });
      if (!pickup || pickup.depositor_id !== auth.userId) {
        throw new AppError(404, 'PICKUP_NOT_FOUND', 'error.not_found');
      }
      if (!DEPOSITOR_CANCELLABLE.includes(pickup.status)) {
        throw new AppError(409, 'PICKUP_NOT_CANCELLABLE', 'booking.cannot_cancel', {
          status: pickup.status,
        });
      }
      await cancelPickup(tx, pickup, {
        actorId: auth.userId,
        actorRole: 'depositor',
        reason: 'depositor',
        deviceId: auth.deviceId,
        now: s.clock(),
        notifyDepositor: false,
      });
      const updated = await findPickup(tx, id);
      if (!updated) throw new Error('cancelled pickup is missing');
      return depositorPickupView(tx, s.encryptor, updated);
    });
  });

  // --- Collector: assigned pickups (DESIGN 7.3; the rest of the collector app is phase 4)

  app.get('/v1/collector/pickups', async (request) => {
    const auth = requireAuth(request, 'collector');
    const { rows } = await q<{
      id: string;
      status: (typeof OPEN_STATUSES)[number];
      version: number;
      start_at: Date;
      end_at: Date;
      address_snapshot: AddressSnapshot;
      note: string | null;
      depositor_name: string;
      depositor_phone: string | null;
    }>(
      s.pool,
      `SELECT p.id, p.status, p.version, w.start_at, w.end_at, p.address_snapshot, p.note,
              u.name AS depositor_name, u.phone AS depositor_phone
       FROM pickups p
       JOIN time_windows w ON w.id = p.window_id
       JOIN users u ON u.id = p.depositor_id
       WHERE p.collector_id = $1 AND p.status = ANY($2)
       ORDER BY w.start_at, p.id`,
      [auth.userId, OPEN_STATUSES],
    );
    const { rows: items } = await q<{
      pickup_id: string;
      category_id: string;
      name: string;
      estimated_hg: number | null;
    }>(
      s.pool,
      `SELECT i.pickup_id, i.category_id, c.name, i.estimated_hg
       FROM pickup_items i
       JOIN pickups p ON p.id = i.pickup_id AND i.attempt = p.attempt
       JOIN waste_categories c ON c.id = i.category_id
       WHERE i.pickup_id = ANY($1)
       ORDER BY c.name`,
      [rows.map((row) => row.id)],
    );
    return {
      pickups: rows.map((row) =>
        collectorPickupView({
          ...row,
          items: items
            .filter((item) => item.pickup_id === row.id)
            .map((item) => ({
              categoryId: item.category_id,
              name: item.name,
              estimatedHg: item.estimated_hg,
            })),
        }),
      ),
    };
  });
}
