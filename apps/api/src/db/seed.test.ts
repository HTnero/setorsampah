/** Stage 1.7: seed data loads, and loading it twice changes nothing. */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { appPool, closePools, resetDatabase } from '../../test/db';
import { SEED, seed } from './seed';
import { one, q, withTransaction } from './tx';

beforeEach(resetDatabase);
afterAll(closePools);

describe('seed', () => {
  it('loads one bank sampah, four users, six categories with prices and the timetable', async () => {
    const summary = await withTransaction(appPool(), seed);
    expect(summary).toEqual({
      bankSampah: 1,
      users: 4,
      categories: 6,
      prices: 6,
      slotTemplates: 24,
    });
  });

  it('can be run again without creating duplicates', async () => {
    const first = await withTransaction(appPool(), seed);
    const second = await withTransaction(appPool(), seed);
    expect(second).toEqual(first);
  });

  it("puts the depositor's address inside the bank sampah's service area", async () => {
    await withTransaction(appPool(), seed);
    const { rows } = await q<{ covered: boolean }>(
      appPool(),
      `SELECT ST_Covers(b.service_area, a.pin) AS covered
       FROM addresses a, bank_sampah b
       WHERE a.depositor_id = $1 AND b.id = $2`,
      [SEED.users.depositor, SEED.bankSampahId],
    );
    expect(one(rows).covered).toBe(true);
  });

  it('gives the operator and the collector a membership of that bank sampah', async () => {
    await withTransaction(appPool(), seed);
    const { rows } = await q<{ user_id: string; role: string }>(
      appPool(),
      `SELECT user_id, role FROM staff_memberships WHERE bank_sampah_id = $1 AND active ORDER BY role`,
      [SEED.bankSampahId],
    );
    expect(rows).toEqual([
      { user_id: SEED.users.collector, role: 'collector' },
      { user_id: SEED.users.operator, role: 'operator' },
    ]);
  });
});
