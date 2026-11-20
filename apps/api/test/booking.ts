/** Bank sampah, depositors and staff for the phase 3 tests. */
import { randomUUID } from 'node:crypto';
import { normalizePhone } from '@setorsampah/shared';
import { one, q } from '../src/db/tx';
import { generateWindows } from '../src/scheduling/windows';
import { totpCode } from '../src/identity/totp';
import { Client, registerDepositor, signInAsNewStaff, type TestApp } from './app';
import { ADMIN_LOGIN, createAdmin, createStaff } from './staff';

/** Bank sampah A: a square of about 2.2 km around its hub in Grogol. */
export const AREA_A = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [106.78, -6.179],
      [106.8, -6.179],
      [106.8, -6.159],
      [106.78, -6.159],
      [106.78, -6.179],
    ],
  ],
};
export const HUB_A = { lat: -6.169, lng: 106.79 };

/** Bank sampah B overlaps A's east side; its hub is further east. */
export const AREA_B = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [106.79, -6.175],
      [106.81, -6.175],
      [106.81, -6.165],
      [106.79, -6.165],
      [106.79, -6.175],
    ],
  ],
};
export const HUB_B = { lat: -6.17, lng: 106.8 };

/** Inside A and B, much nearer A's hub. */
export const PIN_BOTH = { lat: -6.168, lng: 106.792 };
/** Inside A only. */
export const PIN_A_ONLY = { lat: -6.162, lng: 106.783 };
/** Outside every area. */
export const PIN_OUTSIDE = { lat: -6.2, lng: 106.9 };

export const WINDOW_TIMES = [
  ['08:00', '10:00'],
  ['10:00', '12:00'],
  ['13:00', '15:00'],
  ['15:00', '17:00'],
] as const;

export interface TestBank {
  id: string;
  categories: { pet: string; kardus: string };
}

async function categories(t: TestApp): Promise<{ pet: string; kardus: string }> {
  const existing = await q<{ code: string; id: string }>(
    t.services.pool,
    `SELECT code, id FROM waste_categories WHERE code IN ('pet', 'kardus')`,
  );
  const byCode = new Map(existing.rows.map((row) => [row.code, row.id]));
  for (const [code, name] of [
    ['pet', 'Botol PET'],
    ['kardus', 'Kardus'],
  ] as const) {
    if (!byCode.has(code)) {
      const { rows } = await q<{ id: string }>(
        t.services.pool,
        'INSERT INTO waste_categories (code, name) VALUES ($1, $2) RETURNING id',
        [code, name],
      );
      byCode.set(code, one(rows).id);
    }
  }
  return { pet: byCode.get('pet') as string, kardus: byCode.get('kardus') as string };
}

/**
 * A bank sampah with PET at Rp 3.000/kg and cardboard at Rp 1.250/kg (PRD 8.4), a fee
 * of Rp 2.000, the default 3 kg minimum, four 2-hour windows every day with room for
 * `capacity`, and its windows generated.
 */
export async function setupBank(
  t: TestApp,
  options: {
    name?: string;
    area?: typeof AREA_A;
    hub?: { lat: number; lng: number };
    capacity?: number;
    tz?: string;
  } = {},
): Promise<TestBank> {
  const pool = t.services.pool;
  const hub = options.hub ?? HUB_A;
  const { rows } = await q<{ id: string }>(
    pool,
    `INSERT INTO bank_sampah (name, tz, hub, service_area, pickup_fee)
     VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography,
             ST_SetSRID(ST_GeomFromGeoJSON($5), 4326)::geography, 2000)
     RETURNING id`,
    [
      options.name ?? 'Bank Sampah A',
      options.tz ?? 'Asia/Jakarta',
      hub.lng,
      hub.lat,
      JSON.stringify(options.area ?? AREA_A),
    ],
  );
  const id = one(rows).id;
  const cats = await categories(t);
  for (const [categoryId, price] of [
    [cats.pet, 3000],
    [cats.kardus, 1250],
  ] as const) {
    await q(pool, 'INSERT INTO bank_categories (bank_sampah_id, category_id) VALUES ($1, $2)', [
      id,
      categoryId,
    ]);
    await q(
      pool,
      `INSERT INTO prices (bank_sampah_id, category_id, price_per_kg, effective_from)
       VALUES ($1, $2, $3, '2026-01-01T00:00:00Z')`,
      [id, categoryId, price],
    );
  }
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    for (const [start, end] of WINDOW_TIMES) {
      await q(
        pool,
        `INSERT INTO slot_templates (bank_sampah_id, weekday, start_time, end_time, capacity)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, weekday, start, end, options.capacity ?? 6],
      );
    }
  }
  await generateWindows(pool, t.now(), id);
  return { id, categories: cats };
}

/** A registered depositor with a pickup address. */
export async function depositorAt(
  t: TestApp,
  phone: string,
  pin: { lat: number; lng: number } = PIN_BOTH,
  options: { name?: string } = {},
): Promise<Client> {
  const client = await registerDepositor(t, phone, options);
  const res = await client.put('/v1/me/address', {
    ...pin,
    text: 'Jl. Mawar No. 12, RT 03/RW 05',
    landmark: 'dekat masjid',
  });
  if (res.status !== 200) throw new Error(`address failed: ${JSON.stringify(res.body)}`);
  return client;
}

/** The id of a window of `bankSampahId` on a local date at a local start time (WIB). */
export async function windowAt(
  t: TestApp,
  bankSampahId: string,
  date: string,
  start: string,
): Promise<string> {
  const { rows } = await q<{ id: string }>(
    t.services.pool,
    `SELECT id FROM time_windows
     WHERE bank_sampah_id = $1 AND date = $2::date
       AND to_char(start_at AT TIME ZONE 'Asia/Jakarta', 'HH24:MI') = $3`,
    [bankSampahId, date, start],
  );
  return one(rows, `window ${date} ${start}`).id;
}

/** Books 2,5 kg of PET and 1,3 kg of cardboard in a window. */
export async function book(client: Client, bank: TestBank, windowId: string, key?: string) {
  return client.postOnce(
    '/v1/pickups',
    {
      windowId,
      items: [
        { categoryId: bank.categories.pet, estimatedHg: 25 },
        { categoryId: bank.categories.kardus, estimatedHg: 13 },
      ],
      note: 'Sampah di depan pagar',
    },
    key,
  );
}

/** Phone numbers are stored as +628…; the tests write them as people type them. */
function stored(phone: string): string {
  const normalized = normalizePhone(phone);
  if (!normalized) throw new Error(`not a mobile number: ${phone}`);
  return normalized;
}

/** An operator of the bank sampah, signed in on the PWA. */
export async function operatorOf(t: TestApp, bankSampahId: string, phone: string): Promise<Client> {
  await createStaff(t.services.pool, { bankSampahId, role: 'operator', phone: stored(phone) });
  return signInAsNewStaff(t, phone);
}

/** A collector of the bank sampah, signed in on the PWA. */
export async function collectorOf(
  t: TestApp,
  bankSampahId: string,
  phone: string,
): Promise<{ client: Client; userId: string }> {
  const userId = await createStaff(t.services.pool, {
    bankSampahId,
    role: 'collector',
    phone: stored(phone),
  });
  return { client: await signInAsNewStaff(t, phone), userId };
}

/** A platform admin signed in to the web admin. */
export async function adminClient(t: TestApp): Promise<Client> {
  await createAdmin(t.services);
  const client = new Client(t.app, randomUUID());
  const res = await client.post('/v1/auth/staff-login', {
    email: ADMIN_LOGIN.email,
    password: ADMIN_LOGIN.password,
    totp: totpCode(ADMIN_LOGIN.totpSecret, t.now()),
  });
  if (res.status !== 200) throw new Error(`admin login failed: ${JSON.stringify(res.body)}`);
  return client;
}

/** Notifications waiting in the outbox for a user. */
export async function outboxFor(
  t: TestApp,
  userId: string,
): Promise<Array<{ template: string; channel: string; payload: Record<string, unknown> }>> {
  const { rows } = await q<{
    template: string;
    channel: string;
    payload: Record<string, unknown>;
  }>(
    t.services.pool,
    'SELECT template, channel, payload FROM notifications_outbox WHERE recipient_id = $1 ORDER BY created_at',
    [userId],
  );
  return rows;
}

/** A signed-in client's user id. */
export async function userIdOf(client: Client): Promise<string> {
  const me = await client.get('/v1/me');
  return me.body.id as string;
}
