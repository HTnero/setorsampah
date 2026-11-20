/**
 * Platform admin: bank sampah with their service areas and operators (ADM-1, AREA-1),
 * and the global waste catalogue (PRICE-1).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { BANK_TIME_ZONES, normalizePhone } from '@setorsampah/shared';
import { one, q, withTransaction, type Db } from '../db/tx';
import { actorOf, parse, requireAuth } from '../http/auth';
import type { Services } from '../http/services';
import { findUserByEmail, findUserByPhone } from '../identity/users';
import { hashSecret } from '../identity/secrets';
import { writeAudit } from '../lib/audit';
import { AppError } from '../lib/errors';
import { latLngSql, pointSchema, pointSql, polygonSchema, polygonSql } from '../lib/geo';
import { authorize } from '../lib/policy';
import { uuidv7 } from '../lib/uuid';
import { generateWindows } from '../scheduling/windows';

const idParams = z.object({ id: z.string().uuid() });
const nameField = z.string().trim().min(1).max(120);
/** Staff web passwords are at least 12 characters (DESIGN 8.1). */
const passwordField = z.string().min(12).max(200);

const bankBody = z.object({
  name: nameField,
  tz: z.enum(BANK_TIME_ZONES),
  hub: pointSchema,
  hubAddress: z.string().trim().max(300).nullable().optional(),
  serviceArea: polygonSchema,
});

const categoryBody = z.object({
  code: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
  name: nameField,
  icon: z.string().trim().max(40).nullable().optional(),
  guidance: z.string().trim().max(500).nullable().optional(),
  minPrice: z.number().int().min(0).nullable().optional(),
  maxPrice: z.number().int().min(0).nullable().optional(),
});

interface BankRow {
  id: string;
  name: string;
  tz: string;
  status: string;
  hub_address: string | null;
  lat: number;
  lng: number;
  service_area: string;
  pickup_fee: number;
  min_weight_hg: number;
}

async function findBank(db: Db, id: string): Promise<BankRow | null> {
  const { rows } = await q<BankRow>(
    db,
    `SELECT id, name, tz, status, hub_address, ${latLngSql('hub')},
            ST_AsGeoJSON(service_area::geometry) AS service_area, pickup_fee, min_weight_hg
     FROM bank_sampah WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

function bankView(row: BankRow) {
  return {
    id: row.id,
    name: row.name,
    tz: row.tz,
    status: row.status,
    hub: { lat: row.lat, lng: row.lng },
    hubAddress: row.hub_address,
    serviceArea: JSON.parse(row.service_area) as unknown,
    pickupFee: row.pickup_fee,
    minWeightHg: row.min_weight_hg,
  };
}

/** Refuses self-crossing or otherwise invalid polygons before they reach the table. */
async function checkArea(db: Db, area: z.infer<typeof polygonSchema>): Promise<string> {
  const text = JSON.stringify(area);
  const { rows } = await q<{ valid: boolean; area_m2: number }>(
    db,
    `SELECT ST_IsValid(ST_GeomFromGeoJSON($1)) AS valid,
            ST_Area(${polygonSql(1)}) AS area_m2`,
    [text],
  );
  const row = rows[0];
  if (!row?.valid || !(row.area_m2 > 0)) {
    throw new AppError(400, 'AREA_INVALID', 'admin.area_invalid');
  }
  return text;
}

export function adminCatalogRoutes(app: FastifyInstance, s: Services): void {
  function admin(
    request: Parameters<typeof requireAuth>[0],
    action: 'bank_sampah.manage' | 'catalog.manage',
  ) {
    const auth = requireAuth(request, 'admin');
    authorize(actorOf(auth), action);
    return auth;
  }

  // --- Bank sampah (ADM-1, AREA-1) ---------------------------------------------------

  app.get('/v1/admin/bank-sampah', async (request) => {
    admin(request, 'bank_sampah.manage');
    const { rows } = await q<{ id: string }>(s.pool, 'SELECT id FROM bank_sampah ORDER BY name');
    const banks = await Promise.all(rows.map((row) => findBank(s.pool, row.id)));
    return { bankSampah: banks.filter((b): b is BankRow => b !== null).map(bankView) };
  });

  app.post('/v1/admin/bank-sampah', async (request, reply) => {
    const auth = admin(request, 'bank_sampah.manage');
    const body = parse(bankBody, request.body);
    const area = await checkArea(s.pool, body.serviceArea);
    const view = await withTransaction(s.pool, async (tx) => {
      const now = s.clock();
      const id = uuidv7(now.getTime());
      await q(
        tx,
        `INSERT INTO bank_sampah (id, name, tz, hub, hub_address, service_area, created_at, updated_at)
         VALUES ($1, $2, $3, ${pointSql(4)}, $6, ${polygonSql(7)}, $8, $8)`,
        [id, body.name, body.tz, body.hub.lng, body.hub.lat, body.hubAddress ?? null, area, now],
      );
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'admin',
        action: 'bank_sampah.create',
        targetType: 'bank_sampah',
        targetId: id,
        after: { name: body.name, tz: body.tz, hub: body.hub },
      });
      const bank = await findBank(tx, id);
      if (!bank) throw new Error('bank sampah just created is missing');
      return bankView(bank);
    });
    reply.code(201);
    return view;
  });

  app.get('/v1/admin/bank-sampah/:id', async (request) => {
    admin(request, 'bank_sampah.manage');
    const { id } = parse(idParams, request.params);
    const bank = await findBank(s.pool, id);
    if (!bank) throw new AppError(404, 'BANK_SAMPAH_NOT_FOUND', 'error.not_found');
    const { rows: staff } = await q<{
      id: string;
      name: string;
      email: string | null;
      role: string;
      active: boolean;
    }>(
      s.pool,
      `SELECT u.id, u.name, u.email, m.role, m.active
       FROM staff_memberships m JOIN users u ON u.id = m.user_id
       WHERE m.bank_sampah_id = $1 ORDER BY m.role DESC, u.name`,
      [id],
    );
    return { ...bankView(bank), staff };
  });

  app.put('/v1/admin/bank-sampah/:id', async (request) => {
    const auth = admin(request, 'bank_sampah.manage');
    const { id } = parse(idParams, request.params);
    const body = parse(bankBody.partial(), request.body);
    const area = body.serviceArea ? await checkArea(s.pool, body.serviceArea) : null;
    return withTransaction(s.pool, async (tx) => {
      const before = await findBank(tx, id);
      if (!before) throw new AppError(404, 'BANK_SAMPAH_NOT_FOUND', 'error.not_found');
      await q(
        tx,
        `UPDATE bank_sampah SET
           name = COALESCE($2, name),
           tz = COALESCE($3, tz),
           hub = CASE WHEN $4::float8 IS NULL THEN hub ELSE ${pointSql(4)} END,
           hub_address = CASE WHEN $6 THEN $7 ELSE hub_address END,
           service_area = CASE WHEN $8::text IS NULL THEN service_area ELSE ${polygonSql(8)} END,
           updated_at = $9
         WHERE id = $1`,
        [
          id,
          body.name ?? null,
          body.tz ?? null,
          body.hub?.lng ?? null,
          body.hub?.lat ?? null,
          body.hubAddress !== undefined,
          body.hubAddress ?? null,
          area,
          s.clock(),
        ],
      );
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'admin',
        action: 'bank_sampah.update',
        targetType: 'bank_sampah',
        targetId: id,
        before: bankView(before),
        after: body,
      });
      const after = await findBank(tx, id);
      if (!after) throw new Error('bank sampah is missing');
      return bankView(after);
    });
  });

  // Suspended bank sampah drop out of coverage at once (AREA-3); their open bookings
  // stay for the operator and admin to handle.
  for (const [path, status] of [
    ['suspend', 'suspended'],
    ['reactivate', 'active'],
  ] as const) {
    app.post(`/v1/admin/bank-sampah/:id/${path}`, async (request) => {
      const auth = admin(request, 'bank_sampah.manage');
      const { id } = parse(idParams, request.params);
      const { reason } = parse(
        z.object({ reason: z.string().trim().min(3).max(300) }),
        request.body,
      );
      return withTransaction(s.pool, async (tx) => {
        const now = s.clock();
        const before = await findBank(tx, id);
        if (!before) throw new AppError(404, 'BANK_SAMPAH_NOT_FOUND', 'error.not_found');
        await q(tx, 'UPDATE bank_sampah SET status = $2, updated_at = $3 WHERE id = $1', [
          id,
          status,
          now,
        ]);
        await writeAudit(tx, {
          actorId: auth.userId,
          actorRole: 'admin',
          action: `bank_sampah.${path}`,
          targetType: 'bank_sampah',
          targetId: id,
          before: { status: before.status },
          after: { status, reason },
        });
        if (status === 'active') await generateWindows(tx, now, id);
        return { id, status };
      });
    });
  }

  // Operators: web sign-in by email and password; a phone number lets them use the PWA
  // too, with a PIN set at their first sign-in (D-11).
  app.post('/v1/admin/bank-sampah/:id/operators', async (request, reply) => {
    const auth = admin(request, 'bank_sampah.manage');
    const { id } = parse(idParams, request.params);
    const body = parse(
      z.object({
        name: nameField,
        email: z.string().trim().toLowerCase().email().max(200),
        password: passwordField,
        phone: z.string().optional(),
      }),
      request.body,
    );
    const phone = body.phone ? normalizePhone(body.phone) : null;
    if (body.phone && !phone) throw new AppError(400, 'PHONE_INVALID', 'error.validation_failed');
    const passwordHash = await hashSecret(body.password, s.settings.pinPepper);
    const result = await withTransaction(s.pool, async (tx) => {
      const now = s.clock();
      const bank = await findBank(tx, id);
      if (!bank) throw new AppError(404, 'BANK_SAMPAH_NOT_FOUND', 'error.not_found');
      if (await findUserByEmail(tx, body.email)) {
        throw new AppError(409, 'EMAIL_TAKEN', 'admin.email_taken');
      }
      if (phone && (await findUserByPhone(tx, phone))) {
        throw new AppError(409, 'PHONE_TAKEN', 'auth.phone_taken');
      }
      const userId = uuidv7(now.getTime());
      await q(
        tx,
        `INSERT INTO users (id, name, email, phone, password_hash, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $6)`,
        [userId, body.name, body.email, phone, passwordHash, now],
      );
      await q(
        tx,
        `INSERT INTO staff_memberships (user_id, bank_sampah_id, role, created_at)
         VALUES ($1, $2, 'operator', $3)`,
        [userId, id, now],
      );
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'admin',
        action: 'operator.create',
        targetType: 'user',
        targetId: userId,
        after: { bankSampahId: id, role: 'operator' },
      });
      return { id: userId, name: body.name, email: body.email };
    });
    reply.code(201);
    return result;
  });

  // --- Waste catalogue (PRICE-1) -----------------------------------------------------

  app.get('/v1/admin/categories', async (request) => {
    admin(request, 'catalog.manage');
    const { rows } = await q<{
      id: string;
      code: string;
      name: string;
      icon: string | null;
      guidance: string | null;
      active: boolean;
      min_price: number | null;
      max_price: number | null;
    }>(
      s.pool,
      `SELECT id, code, name, icon, guidance, active, min_price, max_price
       FROM waste_categories ORDER BY name`,
    );
    return {
      categories: rows.map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        icon: row.icon,
        guidance: row.guidance,
        active: row.active,
        minPrice: row.min_price,
        maxPrice: row.max_price,
      })),
    };
  });

  app.post('/v1/admin/categories', async (request, reply) => {
    const auth = admin(request, 'catalog.manage');
    const body = parse(categoryBody, request.body);
    const result = await withTransaction(s.pool, async (tx) => {
      const inserted = await q<{ id: string }>(
        tx,
        `INSERT INTO waste_categories (id, code, name, icon, guidance, min_price, max_price)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (code) DO NOTHING RETURNING id`,
        [
          uuidv7(s.clock().getTime()),
          body.code,
          body.name,
          body.icon ?? null,
          body.guidance ?? null,
          body.minPrice ?? null,
          body.maxPrice ?? null,
        ],
      );
      const id = inserted.rows[0]?.id;
      if (!id) throw new AppError(409, 'CATEGORY_CODE_TAKEN', 'admin.category_code_taken');
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'admin',
        action: 'category.create',
        targetType: 'waste_category',
        targetId: id,
        after: body,
      });
      return { id, ...body };
    });
    reply.code(201);
    return result;
  });

  app.put('/v1/admin/categories/:id', async (request) => {
    const auth = admin(request, 'catalog.manage');
    const { id } = parse(idParams, request.params);
    const body = parse(
      categoryBody.omit({ code: true }).partial().extend({ active: z.boolean().optional() }),
      request.body,
    );
    return withTransaction(s.pool, async (tx) => {
      const before = (
        await q(
          tx,
          'SELECT name, icon, guidance, active, min_price, max_price FROM waste_categories WHERE id = $1',
          [id],
        )
      ).rows[0];
      if (!before) throw new AppError(404, 'CATEGORY_NOT_FOUND', 'error.not_found');
      await q(
        tx,
        `UPDATE waste_categories SET
           name = COALESCE($2, name),
           icon = CASE WHEN $3 THEN $4 ELSE icon END,
           guidance = CASE WHEN $5 THEN $6 ELSE guidance END,
           active = COALESCE($7, active),
           min_price = CASE WHEN $8 THEN $9 ELSE min_price END,
           max_price = CASE WHEN $10 THEN $11 ELSE max_price END
         WHERE id = $1`,
        [
          id,
          body.name ?? null,
          body.icon !== undefined,
          body.icon ?? null,
          body.guidance !== undefined,
          body.guidance ?? null,
          body.active ?? null,
          body.minPrice !== undefined,
          body.minPrice ?? null,
          body.maxPrice !== undefined,
          body.maxPrice ?? null,
        ],
      );
      await writeAudit(tx, {
        actorId: auth.userId,
        actorRole: 'admin',
        action: 'category.update',
        targetType: 'waste_category',
        targetId: id,
        before,
        after: body,
      });
      return one(
        (
          await q(
            tx,
            'SELECT id, code, name, icon, guidance, active FROM waste_categories WHERE id = $1',
            [id],
          )
        ).rows,
      );
    });
  });
}
