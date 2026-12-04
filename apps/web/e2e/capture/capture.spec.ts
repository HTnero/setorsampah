/**
 * Screenshots for the demo video and the slides (not a test): one pickup from booking
 * to payout, through the real app on a 360 px phone, plus a few desktop views. Run on
 * a freshly seeded development stack so the lists hold only demo data:
 *
 *   docker compose --env-file .env -f infra/compose/docker-compose.yml run --rm e2e npm run capture
 *
 * The pictures land in logs/capture/ (not committed).
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { newCollector, newDepositor, PIN, SEED, staff, type Person } from '../support/api';
import { localOnly, settled } from '../support/world';

const OUT = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  '..',
  'logs',
  'capture',
);
const ORIGIN = 'http://127.0.0.1:4173';

test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

async function shot(page: Page, name: string): Promise<void> {
  await settled(page);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
}

async function phoneFor(browser: Browser, person: Person): Promise<BrowserContext> {
  const context = await browser.newContext({
    baseURL: ORIGIN,
    viewport: { width: 360, height: 800 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
    permissions: ['geolocation'],
    geolocation: { latitude: SEED.address.lat, longitude: SEED.address.lng },
    storageState: await person.storageState(),
  });
  await localOnly(context);
  return context;
}

async function desktopFor(browser: Browser, person?: Person): Promise<BrowserContext> {
  const context = await browser.newContext({
    baseURL: ORIGIN,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
    ...(person ? { storageState: await person.storageState() } : {}),
  });
  return context;
}

/** A photo of a scale's display, drawn in the browser, for the weighing step. */
async function scalePhoto(browser: Browser): Promise<Buffer> {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.setContent(`<body style="margin:0;display:grid;place-items:center;height:100vh;
    background:radial-gradient(circle at 30% 20%,#8a8f94,#3b3f44)">
    <div style="width:420px;height:260px;border-radius:28px;background:#d9dcde;box-shadow:0 18px 40px #0007;
      display:grid;place-items:center">
      <div style="width:330px;height:140px;border-radius:12px;background:#9fbf8f;box-shadow:inset 0 4px 12px #0005;
        font:700 92px/140px 'DejaVu Sans Mono',monospace;color:#1d2a17;text-align:center">4.2<span
        style="font-size:40px"> kg</span></div></div></body>`);
  const jpeg = await page.screenshot({ type: 'jpeg', quality: 85 });
  await page.close();
  return jpeg;
}

test('capture one pickup, booking to payout', async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });

  // The people: a new depositor and collector with ordinary names; the demo staff.
  const operator = await staff('operator');
  const admin = await staff('admin');
  const collector = await newCollector(operator, 'Agus Prasetyo');
  const depositor = await newDepositor('Rina Kartika');

  // Signed out: the first screen anyone sees.
  const visitor = await (
    await browser.newContext({
      baseURL: ORIGIN,
      viewport: { width: 360, height: 800 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      locale: 'id-ID',
    })
  ).newPage();
  await visitor.goto('/masuk');
  await shot(visitor, '01-masuk');

  // Rina books a pickup.
  const rina = await (await phoneFor(browser, depositor)).newPage();
  await rina.goto('/');
  await shot(rina, '02-beranda');
  await rina.goto('/setor');
  await settled(rina);
  const pet = rina.getByRole('button', { name: /^Tambah Botol plastik PET/ });
  for (let tap = 0; tap < 6; tap += 1) await pet.click();
  const cardboard = rina.getByRole('button', { name: /^Tambah Kardus/ });
  for (let tap = 0; tap < 2; tap += 1) await cardboard.click();
  await shot(rina, '03-setor-jenis');
  await rina.getByRole('button', { name: 'Lanjut', exact: true }).click();
  const open = rina.locator('button.option:not([disabled])').first();
  // `all()` does not wait: let the day chips appear first.
  await rina.locator('button.day-chip').first().waitFor();
  await settled(rina);
  for (const day of await rina.locator('button.day-chip').all()) {
    if (await open.isVisible().catch(() => false)) break;
    await day.click();
    await settled(rina);
  }
  await open.click();
  await shot(rina, '04-setor-jadwal');
  await rina.getByRole('button', { name: 'Lanjut', exact: true }).click();
  await rina.locator('textarea').first().fill('Di depan pagar hijau, dekat warung.');
  await shot(rina, '05-setor-tinjau');
  await rina.getByRole('button', { name: 'Pesan', exact: true }).click();
  await expect(rina).toHaveURL(/\/penjemputan\/[0-9a-f-]{36}/);
  const pickupId = new URL(rina.url()).pathname.split('/')[2] ?? '';
  await shot(rina, '06-pesanan-kode');

  // The operator sees it unassigned, and assigns it to Agus.
  const sri = await (await phoneFor(browser, operator)).newPage();
  await sri.goto('/operator/penjemputan');
  await shot(sri, '07-operator-penjemputan');
  await operator.post('/v1/ops/pickups/assign', {
    pickupIds: [pickupId],
    collectorId: collector.userId,
  });

  // Agus: today's list, the pickup, and the list again with no connection.
  const agusContext = await phoneFor(browser, collector);
  const agus = await agusContext.newPage();
  await agus.goto('/petugas');
  await expect(agus.locator(`a[href="/petugas/${pickupId}"]`)).toBeVisible();
  await shot(agus, '08-petugas-daftar');
  await agus.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await agus.reload();
  await settled(agus);
  await agusContext.setOffline(true);
  await agus.reload();
  await expect(agus.getByText('Anda sedang offline', { exact: false })).toBeVisible();
  await shot(agus, '09-petugas-offline');
  await agusContext.setOffline(false);
  await agus.goto(`/petugas/${pickupId}`);
  await shot(agus, '10-petugas-detail');
  await agus.getByRole('button', { name: 'Mulai', exact: true }).click();
  await agus.getByRole('button', { name: 'Tiba', exact: true }).click();
  await agus.getByRole('link', { name: 'Timbang', exact: true }).click();
  await settled(agus);
  await agus.locator(`#w-${SEED.categories.pet}`).fill('4,2');
  await agus.locator(`#w-${SEED.categories.cardboard}`).fill('1,1');
  await agus.locator('#scale-photo').setInputFiles({
    name: 'timbangan.jpg',
    mimeType: 'image/jpeg',
    buffer: await scalePhoto(browser),
  });
  await agus.locator('img.preview').waitFor();
  await shot(agus, '11-timbang');
  await agus.getByRole('button', { name: 'Kirim hasil timbangan', exact: true }).click();
  await settled(agus);
  await shot(agus, '12-petugas-menunggu');

  // Rina checks the figures on her own phone and confirms.
  await expect
    .poll(async () => (await depositor.get<{ status: string }>(`/v1/pickups/${pickupId}`)).status, {
      timeout: 30_000,
    })
    .toBe('awaiting_confirmation');
  await rina.goto(`/penjemputan/${pickupId}`);
  await rina.getByRole('button', { name: 'Konfirmasi', exact: true }).waitFor();
  await shot(rina, '13-konfirmasi');
  await rina.getByRole('button', { name: 'Konfirmasi', exact: true }).click();
  await expect(rina.getByRole('button', { name: 'Konfirmasi', exact: true })).toHaveCount(0);
  await shot(rina, '14-selesai');
  await rina.goto('/saldo');
  await shot(rina, '15-saldo');
  await rina.goto(`/saldo/${SEED.bankSampahId}`);
  await shot(rina, '16-saldo-riwayat');
  await rina.goto(`/saldo/${SEED.bankSampahId}/cairkan`);
  await settled(rina);
  await rina.locator('#amount').fill('10000');
  await shot(rina, '17-cairkan');
  await depositor.post('/v1/payouts', {
    bankSampahId: SEED.bankSampahId,
    amount: 10_000,
    method: 'cash',
    pin: PIN,
  });

  // The operator's payout queue.
  await sri.goto('/operator/pencairan');
  await shot(sri, '18-operator-pencairan');

  // On a laptop: the WhatsApp messages the app sent, and the platform report.
  const sink = await (await desktopFor(browser)).newPage();
  await sink.goto(process.env.E2E_NOTIFY_URL ?? 'http://notify-sink:8025');
  await sink.waitForLoadState('networkidle');
  await sink.screenshot({ path: join(OUT, '19-whatsapp.png') });
  const adminPage = await (await desktopFor(browser, admin)).newPage();
  await adminPage.goto('/admin/laporan');
  await shot(adminPage, '20-admin-laporan');
  await adminPage.goto('/admin/audit');
  await shot(adminPage, '21-admin-audit');
});
