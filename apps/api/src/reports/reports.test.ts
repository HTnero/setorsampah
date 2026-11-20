/** Operator reports and CSV export (OPS-6). */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../../test/app';
import { adminClient, AREA_B, HUB_B, operatorOf, setupBank } from '../../test/booking';
import { scene, weighed } from '../../test/collection';
import { closePools, resetDatabase } from '../../test/db';
import { toCsv } from './routes';

let t: TestApp;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp(); // Friday 20 November 2026, 10:00 WIB
});
afterEach(() => t.close());
afterAll(closePools);

const RANGE = 'from=2026-11-20&to=2026-11-21';

describe('reports', () => {
  it('shows pickups, kg and rupiah by category, collectors, balances and payouts', async () => {
    const s = await scene(t);
    await weighed(t, s);
    const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
    await s.depositor.post(`/v1/pickups/${s.pickupId}/confirm`, { version: pickup.body.version });

    const res = await s.operator.get(`/v1/reports?${RANGE}`);

    expect(res.status).toBe(200);
    const { tables } = res.body;
    expect(tables.pickups_by_status.rows).toEqual([['completed', 1]]);
    expect(tables.by_category.rows).toEqual([
      ['Botol PET', 2.5, 7500, 1],
      ['Kardus', 1.3, 1625, 1],
    ]);
    expect(tables.collectors.rows).toEqual([['Petugas Uji', 1, 1, 0, 0, 0, 0, 0]]);
    expect(tables.balances.rows).toEqual([['Sari Penyetor', 7125, 0, 0]]);
    expect(tables.payouts_by_method.rows).toEqual([]);
  });

  it('exports CSV that spreadsheet apps read as UTF-8', async () => {
    const s = await scene(t);
    await weighed(t, s);
    const pickup = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
    await s.depositor.post(`/v1/pickups/${s.pickupId}/confirm`, { version: pickup.body.version });

    const res = await s.operator.get(`/v1/reports/by_category/csv?${RANGE}`);

    expect(res.status).toBe(200);
    expect(res.raw.headers['content-type']).toContain('text/csv');
    expect(res.raw.headers['content-disposition']).toContain(
      'by_category_2026-11-20_2026-11-21.csv',
    );
    expect(res.raw.body).toBe(
      '\uFEFFcategory,kg,rupiah,pickups\r\nBotol PET,2.5,7500,1\r\nKardus,1.3,1625,1\r\n',
    );
    expect(toCsv({ columns: ['a'], rows: [['x, "y"'], [null]] })).toBe(
      '\uFEFFa\r\n"x, ""y"""\r\n\r\n',
    );
  });

  it("keeps each bank sampah's reports to its own operators; admins choose the bank sampah", async () => {
    const s = await scene(t);
    const bankB = await setupBank(t, { name: 'Bank Sampah B', area: AREA_B, hub: HUB_B });
    const operatorB = await operatorOf(t, bankB.id, '081200099002');
    const admin = await adminClient(t);

    const other = await operatorB.get(`/v1/reports?${RANGE}&bankSampahId=${s.bank.id}`);
    expect(other.body.bankSampahId).toBe(bankB.id); // the operator's own, whatever is asked
    expect(other.body.tables.balances.rows).toEqual([]);
    expect((await admin.get(`/v1/reports?${RANGE}`)).body.error.code).toBe('BANK_SAMPAH_REQUIRED');
    const chosen = await admin.get(`/v1/reports?${RANGE}&bankSampahId=${s.bank.id}`);
    expect(chosen.status).toBe(200);
    expect((await s.depositor.get(`/v1/reports?${RANGE}`)).status).toBe(403);
  });
});
