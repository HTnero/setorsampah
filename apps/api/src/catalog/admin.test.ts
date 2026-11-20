/**
 * Platform admin: bank sampah with service areas, suspension and operators (ADM-1,
 * AREA-1, AREA-3), and the waste catalogue (PRICE-1).
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, startApp, type TestApp } from '../../test/app';
import {
  adminClient,
  AREA_A,
  depositorAt,
  HUB_A,
  operatorOf,
  PIN_BOTH,
  setupBank,
} from '../../test/booking';
import { closePools, resetDatabase } from '../../test/db';
import { q } from '../db/tx';

let t: TestApp;
let admin: Client;
beforeEach(async () => {
  await resetDatabase();
  t = await startApp();
  admin = await adminClient(t);
});
afterEach(() => t.close());
afterAll(closePools);

const NEW_BANK = {
  name: 'Bank Sampah Melati',
  tz: 'Asia/Jakarta',
  hub: HUB_A,
  hubAddress: 'Jl. Melati Raya 1',
  serviceArea: AREA_A,
};

describe('bank sampah (ADM-1, AREA-1)', () => {
  it('creates a bank sampah with its hub and service area, and covers addresses inside it', async () => {
    const res = await admin.post('/v1/admin/bank-sampah', NEW_BANK);

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: 'Bank Sampah Melati', status: 'active', hub: HUB_A });
    expect(res.body.serviceArea.type).toBe('Polygon');
    const depositor = await depositorAt(t, '081200004001', PIN_BOTH);
    const coverage = await depositor.get('/v1/me/address');
    expect(coverage.body.coverage.banks.map((b: { id: string }) => b.id)).toEqual([res.body.id]);
  });

  it('refuses a service area whose edges cross', async () => {
    const res = await admin.post('/v1/admin/bank-sampah', {
      ...NEW_BANK,
      serviceArea: {
        type: 'Polygon',
        coordinates: [
          [
            [106.78, -6.179],
            [106.8, -6.159],
            [106.8, -6.179],
            [106.78, -6.159],
            [106.78, -6.179],
          ],
        ],
      },
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('AREA_INVALID');
  });

  it('takes a suspended bank sampah out of coverage until it is reactivated', async () => {
    const bank = await setupBank(t);
    const depositor = await depositorAt(t, '081200004002', PIN_BOTH);

    await admin.post(`/v1/admin/bank-sampah/${bank.id}/suspend`, { reason: 'Audit keuangan' });
    expect((await depositor.get('/v1/me/address')).body.coverage.covered).toBe(false);

    await admin.post(`/v1/admin/bank-sampah/${bank.id}/reactivate`, { reason: 'Audit selesai' });
    expect((await depositor.get('/v1/me/address')).body.coverage.covered).toBe(true);
  });

  it('creates an operator who can sign in to the web admin', async () => {
    const created = await admin.post('/v1/admin/bank-sampah', NEW_BANK);
    const res = await admin.post(`/v1/admin/bank-sampah/${created.body.id}/operators`, {
      name: 'Bu Operator',
      email: 'Operator.Melati@example.test',
      password: 'kata-sandi-panjang',
    });
    expect(res.status).toBe(201);

    const web = new Client(t.app);
    const login = await web.post('/v1/auth/staff-login', {
      email: 'operator.melati@example.test',
      password: 'kata-sandi-panjang',
    });
    expect(login.status).toBe(200);
    expect(login.body.me.mode).toBe('operator');
    const settings = await web.get('/v1/ops/settings');
    expect(settings.body.bankSampah.id).toBe(created.body.id);

    const short = await admin.post(`/v1/admin/bank-sampah/${created.body.id}/operators`, {
      name: 'Pak Operator',
      email: 'pak@example.test',
      password: 'pendek',
    });
    expect(short.status).toBe(400);
  });

  it('is for platform admins only', async () => {
    const bank = await setupBank(t);
    const operator = await operatorOf(t, bank.id, '081200004003');
    expect((await operator.get('/v1/admin/bank-sampah')).status).toBe(403);
    expect((await operator.post('/v1/admin/bank-sampah', NEW_BANK)).status).toBe(403);
  });

  it('writes every change to the audit log (ADM-5)', async () => {
    const created = await admin.post('/v1/admin/bank-sampah', NEW_BANK);
    await admin.put(`/v1/admin/bank-sampah/${created.body.id}`, {
      name: 'Bank Sampah Melati Baru',
    });
    const { rows } = await q<{ action: string }>(
      t.services.pool,
      'SELECT action FROM audit_log WHERE target_id = $1 ORDER BY id',
      [created.body.id],
    );
    expect(rows.map((row) => row.action)).toEqual(['bank_sampah.create', 'bank_sampah.update']);
  });
});

describe('waste catalogue (PRICE-1)', () => {
  it('adds, edits and retires a category', async () => {
    const created = await admin.post('/v1/admin/categories', {
      code: 'aluminium',
      name: 'Kaleng aluminium',
      guidance: 'Bilas dan pipihkan.',
    });
    expect(created.status).toBe(201);
    const duplicate = await admin.post('/v1/admin/categories', { code: 'aluminium', name: 'Lagi' });
    expect(duplicate.status).toBe(409);

    await admin.put(`/v1/admin/categories/${created.body.id}`, { active: false });
    const list = await admin.get('/v1/admin/categories');
    expect(list.body.categories).toEqual([
      expect.objectContaining({
        code: 'aluminium',
        active: false,
        guidance: 'Bilas dan pipihkan.',
      }),
    ]);
  });
});
