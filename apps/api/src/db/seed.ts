/**
 * Development and demo data (stage 1.7): one bank sampah near Universitas Tarumanagara
 * in Grogol, West Jakarta, the waste catalogue with prices, a weekly timetable, and one
 * user for each role. All names, numbers and places are made up.
 *
 * Safe to run any number of times: every row has a fixed ID and is inserted or updated.
 */
import type { PoolClient } from 'pg';
import { config } from '../config';
import { hashSecret } from '../identity/secrets';
import { createLocalEncryptor, type Encryptor } from '../lib/crypto';
import { generateWindows } from '../scheduling/windows';
import { one, q } from './tx';

export const SEED = {
  bankSampahId: '5e3d0000-0000-4000-8000-000000000001',
  users: {
    admin: '5e3d0000-0000-4000-8000-0000000000a1',
    operator: '5e3d0000-0000-4000-8000-0000000000a2',
    collector: '5e3d0000-0000-4000-8000-0000000000a3',
    depositor: '5e3d0000-0000-4000-8000-0000000000a4',
  },
} as const;

// A square of roughly 2.2 km × 2.2 km around the hub.
const HUB = 'SRID=4326;POINT(106.7900 -6.1690)';
const SERVICE_AREA =
  'SRID=4326;POLYGON((106.7800 -6.1790, 106.8000 -6.1790, 106.8000 -6.1590, 106.7800 -6.1590, 106.7800 -6.1790))';
const DEPOSITOR_PIN = 'SRID=4326;POINT(106.7920 -6.1680)';

/** The waste category catalogue (PRICE-1), with demo prices per kg. */
export const CATEGORIES = [
  {
    id: '5e3d0000-0000-4000-8000-0000000000c1',
    code: 'pet',
    name: 'Botol plastik PET',
    icon: 'bottle',
    price: 3000,
    guidance: 'Botol minuman bening. Kosongkan, lepas label jika bisa, pipihkan.',
  },
  {
    id: '5e3d0000-0000-4000-8000-0000000000c2',
    code: 'hdpe',
    name: 'Plastik HDPE',
    icon: 'jerrycan',
    price: 2500,
    guidance: 'Botol sampo, sabun, jeriken. Bilas dan keringkan.',
  },
  {
    id: '5e3d0000-0000-4000-8000-0000000000c3',
    code: 'cardboard',
    name: 'Kardus',
    icon: 'box',
    price: 1250,
    guidance: 'Kardus kering, dilipat rata. Tanpa lakban sebisa mungkin.',
  },
  {
    id: '5e3d0000-0000-4000-8000-0000000000c4',
    code: 'mixed_paper',
    name: 'Kertas campur',
    icon: 'paper',
    price: 800,
    guidance: 'Koran, HVS, majalah. Kering dan diikat.',
  },
  {
    id: '5e3d0000-0000-4000-8000-0000000000c5',
    code: 'aluminium',
    name: 'Kaleng aluminium',
    icon: 'can',
    price: 9000,
    guidance: 'Kaleng minuman. Kosongkan dan pipihkan.',
  },
  {
    id: '5e3d0000-0000-4000-8000-0000000000c6',
    code: 'glass',
    name: 'Botol kaca',
    icon: 'glass',
    price: 300,
    guidance: 'Botol kaca utuh, tanpa tutup. Jangan dicampur kaca pecah.',
  },
] as const;

// Monday to Saturday, four 2-hour windows (SLOT-1).
const WINDOWS = [
  ['08:00', '10:00'],
  ['10:00', '12:00'],
  ['13:00', '15:00'],
  ['15:00', '17:00'],
] as const;
const WINDOW_CAPACITY = 6;
const PRICES_FROM = '2026-01-01T00:00:00+07:00';

export interface SeedSummary {
  bankSampah: number;
  users: number;
  categories: number;
  prices: number;
  slotTemplates: number;
}

/**
 * Demo sign-ins for the web admin (AUTH-7). Development only: never load the seed into a
 * real deployment. The admin's authenticator secret can be typed into any TOTP app.
 */
export const DEMO_LOGINS = {
  admin: {
    email: 'admin@setorsampah.test',
    password: 'admin-demo-2026!',
    totpSecret: 'JBSWY3DPEHPK3PXP',
  },
  operator: { email: 'operator@setorsampah.test', password: 'operator-demo-2026!' },
} as const;

export interface SeedDeps {
  pinPepper: string;
  encryptor: Encryptor;
}

function defaultDeps(): SeedDeps {
  return { pinPepper: config.pinPepper, encryptor: createLocalEncryptor(config.encryptionKey) };
}

export async function seed(tx: PoolClient, deps: SeedDeps = defaultDeps()): Promise<SeedSummary> {
  const { users } = SEED;

  await q(
    tx,
    `INSERT INTO bank_sampah (id, name, hub, service_area, tz, min_weight_hg, pickup_fee,
                              min_payout, payout_methods, payout_note, hub_address)
     VALUES ($1, 'Bank Sampah Contoh RW 05', ST_GeogFromText($2), ST_GeogFromText($3),
             'Asia/Jakarta', 30, 2000, 10000, ARRAY['cash', 'ewallet'],
             'Pencairan tunai di posko Senin-Sabtu 09.00-15.00. Transfer e-wallet tanpa biaya.',
             'Posko RW 05, Jl. Contoh Raya No. 5, Grogol Petamburan')
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name, hub = EXCLUDED.hub, service_area = EXCLUDED.service_area,
       tz = EXCLUDED.tz, min_weight_hg = EXCLUDED.min_weight_hg, pickup_fee = EXCLUDED.pickup_fee,
       min_payout = EXCLUDED.min_payout, payout_methods = EXCLUDED.payout_methods,
       payout_note = EXCLUDED.payout_note, hub_address = EXCLUDED.hub_address, updated_at = now()`,
    [SEED.bankSampahId, HUB, SERVICE_AREA],
  );

  const people: Array<[string, string, string | null, string | null, string | null]> = [
    // id, name, phone, email, date of birth
    [users.admin, 'Admin Platform', null, 'admin@setorsampah.test', null],
    [users.operator, 'Sri Operator', '+6281200000001', null, '1980-03-12'],
    [users.collector, 'Budi Petugas', '+6281200000002', null, '1992-08-21'],
    [users.depositor, 'Sari Penyetor', '+6281200000003', null, '1990-05-01'],
  ];
  for (const [id, name, phone, email, dob] of people) {
    await q(
      tx,
      `INSERT INTO users (id, name, phone, email, date_of_birth) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, phone = EXCLUDED.phone,
         email = EXCLUDED.email, date_of_birth = EXCLUDED.date_of_birth, updated_at = now()`,
      [id, name, phone, email, dob],
    );
  }

  // The demo depositor signs in by phone; on first sign-in the app asks for a new PIN.
  await q(tx, 'UPDATE users SET is_depositor = true WHERE id = $1', [users.depositor]);

  await q(tx, 'UPDATE users SET email = $2, password_hash = $3 WHERE id = $1', [
    users.admin,
    DEMO_LOGINS.admin.email,
    await hashSecret(DEMO_LOGINS.admin.password, deps.pinPepper),
  ]);
  await q(tx, 'UPDATE users SET email = $2, password_hash = $3 WHERE id = $1', [
    users.operator,
    DEMO_LOGINS.operator.email,
    await hashSecret(DEMO_LOGINS.operator.password, deps.pinPepper),
  ]);
  await q(
    tx,
    `INSERT INTO platform_admins (user_id, totp_secret_ciphertext) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET totp_secret_ciphertext = EXCLUDED.totp_secret_ciphertext`,
    [users.admin, deps.encryptor.encrypt(DEMO_LOGINS.admin.totpSecret)],
  );

  const memberships: Array<[string, string, 'operator' | 'collector']> = [
    ['5e3d0000-0000-4000-8000-0000000000b1', users.operator, 'operator'],
    ['5e3d0000-0000-4000-8000-0000000000b2', users.collector, 'collector'],
  ];
  for (const [id, userId, role] of memberships) {
    await q(
      tx,
      `INSERT INTO staff_memberships (id, user_id, bank_sampah_id, role, shift_days)
       VALUES ($1, $2, $3, $4, ARRAY[1, 2, 3, 4, 5, 6]::smallint[])
       ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, active = true`,
      [id, userId, SEED.bankSampahId, role],
    );
  }

  await q(
    tx,
    `INSERT INTO consents (id, user_id, kind, version) VALUES
       ('5e3d0000-0000-4000-8000-0000000000d1', $1, 'terms', '2026-11'),
       ('5e3d0000-0000-4000-8000-0000000000d2', $1, 'privacy_processing', '2026-11')
     ON CONFLICT (id) DO NOTHING`,
    [users.depositor],
  );

  await q(
    tx,
    `INSERT INTO addresses (depositor_id, pin, text, landmark)
     VALUES ($1, ST_GeogFromText($2), 'Jl. Contoh No. 12, RT 03/RW 05, Grogol', 'Pagar hijau, dekat musala')
     ON CONFLICT (depositor_id) DO UPDATE SET pin = EXCLUDED.pin, text = EXCLUDED.text,
       landmark = EXCLUDED.landmark, updated_at = now()`,
    [users.depositor, DEPOSITOR_PIN],
  );

  for (const c of CATEGORIES) {
    await q(
      tx,
      `INSERT INTO waste_categories (id, code, name, icon, guidance) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name = EXCLUDED.name,
         icon = EXCLUDED.icon, guidance = EXCLUDED.guidance`,
      [c.id, c.code, c.name, c.icon, c.guidance],
    );
    await q(
      tx,
      `INSERT INTO bank_categories (bank_sampah_id, category_id) VALUES ($1, $2)
       ON CONFLICT (bank_sampah_id, category_id) DO UPDATE SET accepted = true`,
      [SEED.bankSampahId, c.id],
    );
    await q(
      tx,
      `INSERT INTO prices (bank_sampah_id, category_id, price_per_kg, effective_from, created_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (bank_sampah_id, category_id, effective_from) DO NOTHING`,
      [SEED.bankSampahId, c.id, c.price, PRICES_FROM, users.operator],
    );
  }

  for (let weekday = 1; weekday <= 6; weekday += 1) {
    for (const [start, end] of WINDOWS) {
      await q(
        tx,
        `INSERT INTO slot_templates (bank_sampah_id, weekday, start_time, end_time, capacity)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (bank_sampah_id, weekday, start_time)
           DO UPDATE SET end_time = EXCLUDED.end_time, capacity = EXCLUDED.capacity`,
        [SEED.bankSampahId, weekday, start, end, WINDOW_CAPACITY],
      );
    }
  }

  // Windows for today and the next 7 days, so the demo can be booked straight away (SLOT-2).
  await generateWindows(tx, new Date(), SEED.bankSampahId);

  const counts = one(
    (
      await q<{
        bank_sampah: number;
        users: number;
        categories: number;
        prices: number;
        slot_templates: number;
      }>(
        tx,
        `SELECT (SELECT count(*) FROM bank_sampah)::bigint AS bank_sampah,
                (SELECT count(*) FROM users)::bigint AS users,
                (SELECT count(*) FROM waste_categories)::bigint AS categories,
                (SELECT count(*) FROM prices)::bigint AS prices,
                (SELECT count(*) FROM slot_templates)::bigint AS slot_templates`,
      )
    ).rows,
  );
  return {
    bankSampah: counts.bank_sampah,
    users: counts.users,
    categories: counts.categories,
    prices: counts.prices,
    slotTemplates: counts.slot_templates,
  };
}
