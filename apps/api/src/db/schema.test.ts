/** Stages 1.1 and 1.2: tables, constraints and the app role's rights (DESIGN 4.2, 4.3). */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { appPool, closePools, ownerPool, resetDatabase } from '../../test/db';
import {
  createAccount,
  createBank,
  createPickup,
  createUser,
  createWindow,
  pgErrorCode,
} from '../../test/fixtures';
import { claimWindowSlot, releaseWindowSlot } from '../scheduling/windows';
import { one, q } from './tx';

beforeEach(resetDatabase);
afterAll(closePools);

const DESIGN_TABLES = [
  'users',
  'bank_sampah',
  'staff_memberships',
  'platform_admins',
  'devices',
  'sessions',
  'otp_challenges',
  'guardians',
  'consents',
  'addresses',
  'interest_registrations',
  'waste_categories',
  'bank_categories',
  'prices',
  'slot_templates',
  'time_windows',
  'closures',
  'pickups',
  'pickup_items',
  'pickup_events',
  'pickup_photos',
  'code_attempts',
  'ledger_accounts',
  'ledger_entries',
  'payout_accounts',
  'payout_requests',
  'handovers',
  'handover_lines',
  'handover_pickups',
  'disputes',
  'audit_log',
  'fraud_flags',
  'notifications_outbox',
  'analytics_events',
  'idempotency_keys',
  'system_alerts',
  'job_runs',
];

describe('schema', () => {
  it('has every table in DESIGN 4.2', async () => {
    const { rows } = await q<{ tablename: string }>(
      ownerPool(),
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
    );
    const present = new Set(rows.map((row) => row.tablename));
    expect(DESIGN_TABLES.filter((table) => !present.has(table))).toEqual([]);
  });

  it('has PostGIS, and finds a pin inside a service area', async () => {
    const bankSampahId = await createBank(appPool());
    const { rows } = await q<{ inside: boolean; outside: boolean }>(
      appPool(),
      `SELECT ST_Covers(service_area, ST_GeogFromText('SRID=4326;POINT(106.792 -6.168)')) AS inside,
              ST_Covers(service_area, ST_GeogFromText('SRID=4326;POINT(106.900 -6.300)')) AS outside
       FROM bank_sampah WHERE id = $1`,
      [bankSampahId],
    );
    expect(one(rows)).toEqual({ inside: true, outside: false });
  });
});

describe('time window capacity (DESIGN 4.3)', () => {
  it('gives out exactly the places there are, even to simultaneous bookings', async () => {
    const bankSampahId = await createBank(appPool());
    const windowId = await createWindow(appPool(), bankSampahId, 3);
    const claims = await Promise.all(
      Array.from({ length: 10 }, () => claimWindowSlot(appPool(), windowId)),
    );
    expect(claims.filter(Boolean)).toHaveLength(3);
    const { rows } = await q<{ booked: number }>(
      appPool(),
      'SELECT booked FROM time_windows WHERE id = $1',
      [windowId],
    );
    expect(one(rows).booked).toBe(3);

    await releaseWindowSlot(appPool(), windowId);
    expect(await claimWindowSlot(appPool(), windowId)).toBe(true);
  });

  it('refuses a closed window', async () => {
    const bankSampahId = await createBank(appPool());
    const windowId = await createWindow(appPool(), bankSampahId, 3);
    await q(appPool(), 'UPDATE time_windows SET closed = true WHERE id = $1', [windowId]);
    expect(await claimWindowSlot(appPool(), windowId)).toBe(false);
  });
});

describe('open pickups per depositor (BOOK-4)', () => {
  it('allows two open pickups and refuses a third until one is closed', async () => {
    const bankSampahId = await createBank(appPool());
    const windowId = await createWindow(appPool(), bankSampahId);
    const depositorId = await createUser(appPool());
    const input = { depositorId, bankSampahId, windowId };

    const first = await createPickup(appPool(), input);
    await createPickup(appPool(), input);
    expect(await pgErrorCode(createPickup(appPool(), input))).toBe('23514');

    await q(appPool(), `UPDATE pickups SET status = 'cancelled' WHERE id = $1`, [first]);
    await expect(createPickup(appPool(), input)).resolves.toBeTypeOf('string');
  });

  it('holds when bookings arrive at the same moment', async () => {
    const bankSampahId = await createBank(appPool());
    const windowId = await createWindow(appPool(), bankSampahId);
    const depositorId = await createUser(appPool());
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        createPickup(appPool(), { depositorId, bankSampahId, windowId }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
  });

  it("doesn't count another depositor's pickups", async () => {
    const bankSampahId = await createBank(appPool());
    const windowId = await createWindow(appPool(), bankSampahId);
    const a = await createUser(appPool());
    const b = await createUser(appPool());
    await createPickup(appPool(), { depositorId: a, bankSampahId, windowId });
    await createPickup(appPool(), { depositorId: a, bankSampahId, windowId });
    await expect(
      createPickup(appPool(), { depositorId: b, bankSampahId, windowId }),
    ).resolves.toBeTypeOf('string');
  });
});

describe('ledger and payout constraints', () => {
  it('never lets a bucket go below zero (BAL-3)', async () => {
    const { accountId } = await createAccount(appPool());
    expect(
      await pgErrorCode(
        q(appPool(), 'UPDATE ledger_accounts SET available = -1 WHERE id = $1', [accountId]),
      ),
    ).toBe('23514');
  });

  it('allows one open payout request per depositor per bank sampah (PAY-12)', async () => {
    const { accountId, depositorId } = await createAccount(appPool());
    const insert = () =>
      q(
        appPool(),
        `INSERT INTO payout_requests (account_id, amount, method, requested_by)
         VALUES ($1, 10000, 'cash', $2)`,
        [accountId, depositorId],
      );
    await insert();
    expect(await pgErrorCode(insert())).toBe('23505');
  });

  it('requires a slip photo before a cash payout is marked paid (PAY-8)', async () => {
    const { accountId, depositorId } = await createAccount(appPool());
    expect(
      await pgErrorCode(
        q(
          appPool(),
          `INSERT INTO payout_requests (account_id, amount, method, requested_by, status, paid_at, paid_by)
           VALUES ($1, 10000, 'cash', $2, 'paid', now(), $2)`,
          [accountId, depositorId],
        ),
      ),
    ).toBe('23514');
  });

  it('requires the figures before a pickup can be completed', async () => {
    const bankSampahId = await createBank(appPool());
    const windowId = await createWindow(appPool(), bankSampahId);
    const depositorId = await createUser(appPool());
    const pickupId = await createPickup(appPool(), { depositorId, bankSampahId, windowId });
    expect(
      await pgErrorCode(
        q(appPool(), `UPDATE pickups SET status = 'completed' WHERE id = $1`, [pickupId]),
      ),
    ).toBe('23514');
  });
});

describe('append-only tables (stage 1.2)', () => {
  async function addEntry(): Promise<void> {
    const { accountId } = await createAccount(appPool());
    await q(
      appPool(),
      `INSERT INTO ledger_entries (account_id, txn_id, type, bucket, amount, bucket_balance_after,
                                   reference_type, reference_id)
       VALUES ($1, gen_random_uuid(), 'adjustment', 'available', 100, 100, 'dispute', gen_random_uuid())`,
      [accountId],
    );
  }

  it('lets the app add ledger entries but not change or delete them', async () => {
    await addEntry();
    expect(await pgErrorCode(q(appPool(), 'UPDATE ledger_entries SET amount = 1'))).toBe('42501');
    expect(await pgErrorCode(q(appPool(), 'DELETE FROM ledger_entries'))).toBe('42501');
  });

  it('stops even the owner role from changing them', async () => {
    await addEntry();
    expect(await pgErrorCode(q(ownerPool(), 'UPDATE ledger_entries SET amount = 1'))).toBe('23001');
    expect(await pgErrorCode(q(ownerPool(), 'DELETE FROM ledger_entries'))).toBe('23001');
  });

  it('protects the audit log the same way', async () => {
    await q(
      appPool(),
      `INSERT INTO audit_log (actor_role, action, target_type, target_id)
       VALUES ('system', 'test.action', 'test', '1')`,
    );
    expect(await pgErrorCode(q(appPool(), 'DELETE FROM audit_log'))).toBe('42501');
    expect(await pgErrorCode(q(ownerPool(), 'UPDATE audit_log SET action = $1', ['x']))).toBe(
      '23001',
    );
  });

  it("doesn't let the app change the migration history", async () => {
    expect(
      await pgErrorCode(q(appPool(), `INSERT INTO schema_migrations (id) VALUES ('9999_x.sql')`)),
    ).toBe('42501');
  });
});
