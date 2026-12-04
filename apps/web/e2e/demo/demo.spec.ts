/**
 * Records docs/DEMO_SCRIPT.md as video, scene by scene, through the app on
 * http://localhost:5173 and notify-sink on http://localhost:8025, against the running
 * development stack's API and data. Port 5173 serves the built app here (vite preview),
 * not the dev server: the dev server loads code on demand, so it can't work offline,
 * and the offline part of the demo is the point. notify-sink is relayed by relay.ts. Each scene is one browser window with recording on:
 * phone-sized (360 px) for Sari and Budi, laptop-sized for the operator, the admin and
 * notify-sink. Sign-in codes are read from notify-sink, the admin's authenticator code
 * is computed from the demo secret, and the photos are drawn in the browser.
 *
 *   docker compose --env-file .env -f infra/compose/docker-compose.yml run --rm e2e npm run demo:video
 *
 * Scene videos (WebM) go to demos/raw/; a full ffmpeg (not the one in the Playwright
 * image, which only writes WebM) turns them into MP4. Run it on freshly seeded demo
 * data, at least a minute after the last run (a number can get a new code once a minute).
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  expect,
  request,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { totp } from '../support/api';

const APP = 'http://localhost:5173';
const SINK = 'http://localhost:8025';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'demos', 'raw');
/** The PIN Sari and Budi get the first time (or already have from an earlier run). */
const PIN = process.env.DEMO_PIN ?? '418273';

const SARI = { local: '081200000003', intl: '+6281200000003' };
const BUDI = { local: '081200000002', intl: '+6281200000002', name: 'Budi Petugas' };
const OPERATOR = { email: 'operator@setorsampah.test', password: 'operator-demo-2026!' };
const ADMIN = {
  email: 'admin@setorsampah.test',
  password: 'admin-demo-2026!',
  totpSecret: 'JBSWY3DPEHPK3PXP',
};
const PET = '5e3d0000-0000-4000-8000-0000000000c1';
const CARDBOARD = '5e3d0000-0000-4000-8000-0000000000c3';
const BANK = '5e3d0000-0000-4000-8000-000000000001';
const HUB = { latitude: -6.168, longitude: 106.792 };

type State = Awaited<ReturnType<BrowserContext['storageState']>>;
type Kind = 'phone' | 'laptop';

const PROFILES = {
  phone: {
    viewport: { width: 360, height: 800 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    // Playwright records at the page's CSS size; the MP4 step scales it up.
    recordVideo: { size: { width: 360, height: 800 } },
  },
  laptop: {
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    recordVideo: { size: { width: 1280, height: 800 } },
  },
} as const;

/** A pause long enough for someone watching to read the screen. */
const beat = (page: Page, ms = 1600): Promise<void> => page.waitForTimeout(ms);

async function settled(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page
    .locator('.loading')
    .first()
    .waitFor({ state: 'detached', timeout: 15_000 })
    .catch(() => undefined);
}

/**
 * One scene: a fresh window with recording on, optionally carrying an earlier window's
 * sign-in and offline data, saved as demos/raw/<name>.webm.
 */
async function scene(
  browser: Browser,
  name: string,
  kind: Kind,
  state: State | undefined,
  body: (page: Page, context: BrowserContext) => Promise<void>,
): Promise<State> {
  const profile = PROFILES[kind];
  const context = await browser.newContext({
    baseURL: APP,
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
    permissions: ['geolocation'],
    geolocation: HUB,
    ...profile,
    recordVideo: { dir: join(OUT, '.tmp'), size: profile.recordVideo.size },
    ...(state ? { storageState: state } : {}),
  });
  const page = await context.newPage();
  await body(page, context);
  await beat(page, 1200);
  const saved = await context.storageState({ indexedDB: true });
  const video = page.video();
  await context.close();
  if (video) {
    await video.saveAs(join(OUT, `${name}.webm`));
    await video.delete();
  }
  return saved;
}

/** The newest sign-in code sent to this number since `since`, read from notify-sink. */
async function codeSentTo(phone: string, since: number): Promise<string> {
  const sink = await request.newContext({ baseURL: SINK });
  try {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const { messages } = (await (await sink.get('/api/messages')).json()) as {
        messages: Array<{
          to: string;
          template?: string;
          params?: { code?: string };
          receivedAt: string;
        }>;
      };
      const found = messages.find(
        (m) => m.to === phone && m.template === 'otp' && Date.parse(m.receivedAt) >= since - 2000,
      );
      if (found?.params?.code) return found.params.code;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  } finally {
    await sink.dispose();
  }
  throw new Error(`no sign-in code for ${phone} in notify-sink`);
}

/** Phone number, code, then a new PIN (first time) or the PIN (new device). */
async function phoneSignIn(page: Page, who: { local: string; intl: string }): Promise<void> {
  await page.goto('/masuk');
  await settled(page);
  await page.locator('#phone').pressSequentially(who.local, { delay: 70 });
  await beat(page, 600);
  const since = Date.now();
  await page.getByRole('button', { name: 'Kirim kode', exact: true }).click();
  await expect(page).toHaveURL(/\/masuk\/kode$/);
  await beat(page, 1200);
  const code = await codeSentTo(who.intl, since);
  await page.locator('.code-input').pressSequentially(code, { delay: 150 });
  await page.waitForURL((url) => url.pathname !== '/masuk/kode');
  if (page.url().endsWith('/masuk/pin-baru')) {
    await beat(page, 800);
    await page.keyboard.type(PIN, { delay: 150 });
    await expect(page.getByText('Ulangi PIN')).toBeVisible();
    await page.keyboard.type(PIN, { delay: 150 });
  } else if (page.url().endsWith('/masuk/pin')) {
    await beat(page, 800);
    await page.keyboard.type(PIN, { delay: 150 });
  }
  await page.waitForURL((url) => !url.pathname.startsWith('/masuk'));
  await settled(page);
}

/** Email and password on the web; the admin's authenticator code when asked. */
async function staffSignIn(
  page: Page,
  who: { email: string; password: string; totpSecret?: string },
): Promise<void> {
  await page.goto('/admin/masuk');
  await settled(page);
  await page.locator('#email').pressSequentially(who.email, { delay: 30 });
  await page.locator('#password').pressSequentially(who.password, { delay: 30 });
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  if (who.totpSecret) {
    await page.locator('#totp').waitFor();
    await beat(page, 800);
    await page.locator('#totp').pressSequentially(totp(who.totpSecret), { delay: 120 });
    await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  }
  await page.waitForURL((url) => url.pathname !== '/admin/masuk');
  await settled(page);
}

/** A photo drawn in the browser: a scale's display, or a signed payout slip. */
async function photo(browser: Browser, kind: 'scale' | 'slip'): Promise<Buffer> {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.setContent(
    kind === 'scale'
      ? `<body style="margin:0;display:grid;place-items:center;height:100vh;
          background:radial-gradient(circle at 30% 20%,#8a8f94,#3b3f44)">
          <div style="width:420px;height:260px;border-radius:28px;background:#d9dcde;
            box-shadow:0 18px 40px #0007;display:grid;place-items:center">
            <div style="width:330px;height:140px;border-radius:12px;background:#9fbf8f;
              box-shadow:inset 0 4px 12px #0005;font:700 92px/140px monospace;color:#1d2a17;
              text-align:center">4.2<span style="font-size:40px"> kg</span></div></div></body>`
      : `<body style="margin:0;display:grid;place-items:center;height:100vh;background:#c9b79c">
          <div style="width:440px;padding:28px;background:#fffdf7;box-shadow:0 12px 30px #0005;
            font:18px/1.5 sans-serif;color:#222;transform:rotate(-2deg)">
            <b>Bukti pencairan tunai</b><br>Bank Sampah Contoh RW 05<br>
            Nama: Sari Penyetor<br>Jumlah: Rp 10.000<br><br>
            Tanda tangan: <span style="font:italic 30px cursive">Sari P.</span></div></body>`,
  );
  const jpeg = await page.screenshot({ type: 'jpeg', quality: 85 });
  await page.close();
  return jpeg;
}

/** Sari's pickup as the server has it, read with her saved sign-in. */
async function pickupStatus(state: State, pickupId: string): Promise<string> {
  const deviceId =
    state.origins
      .find((o) => o.origin === APP)
      ?.localStorage.find((item) => item.name === 'ss_device_id')?.value ?? '';
  const api = await request.newContext({ baseURL: APP, storageState: state });
  try {
    const res = await api.get(`/v1/pickups/${pickupId}`, {
      headers: { 'X-Requested-With': 'setorsampah', 'X-Device-Id': deviceId },
    });
    return ((await res.json()) as { status: string }).status;
  } finally {
    await api.dispose();
  }
}

test.setTimeout(20 * 60_000);
test.use({ launchOptions: { slowMo: 120 } });

test('DEMO_SCRIPT.md, recorded', async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  let pickupId = '';
  let pickupCode = '';

  // 1. Sari signs in and books a pickup (DEMO_SCRIPT step 1).
  let sari = await scene(browser, '01-sari-masuk', 'phone', undefined, async (page) => {
    await phoneSignIn(page, SARI);
    await beat(page);
  });

  await scene(browser, '02-notify-sink', 'laptop', undefined, async (page) => {
    await page.goto(SINK);
    await page.waitForLoadState('networkidle');
    await beat(page, 3000);
  });

  sari = await scene(browser, '03-sari-setor', 'phone', sari, async (page) => {
    await page.goto('/');
    await settled(page);
    await beat(page);
    await page.goto('/setor');
    await settled(page);
    const pet = page.getByRole('button', { name: /^Tambah Botol plastik PET/ });
    for (let tap = 0; tap < 9; tap += 1) await pet.click();
    const cardboard = page.getByRole('button', { name: /^Tambah Kardus/ });
    for (let tap = 0; tap < 2; tap += 1) await cardboard.click();
    await beat(page);
    await page.getByRole('button', { name: 'Lanjut', exact: true }).click();
    const open = page.locator('button.option:not([disabled])').first();
    // `all()` does not wait: let the day chips appear first.
    await page.locator('button.day-chip').first().waitFor();
    await settled(page);
    for (const day of await page.locator('button.day-chip').all()) {
      if (await open.isVisible().catch(() => false)) break;
      await day.click();
      await settled(page);
    }
    await open.click();
    await beat(page);
    await page.getByRole('button', { name: 'Lanjut', exact: true }).click();
    await page
      .locator('textarea')
      .first()
      .pressSequentially('Di depan pagar hijau.', { delay: 40 });
    await beat(page);
    await page.getByRole('button', { name: 'Pesan', exact: true }).click();
    await expect(page).toHaveURL(/\/penjemputan\/[0-9a-f-]{36}/);
    await settled(page);
    pickupId = new URL(page.url()).pathname.split('/')[2] ?? '';
    pickupCode = ((await page.locator('.code').first().textContent()) ?? '').replace(/\D/g, '');
    expect(pickupCode).toMatch(/^\d{4}$/);
    await beat(page, 2500);
  });

  // 2. The operator assigns it to Budi (step 2).
  let operator = await scene(browser, '04-operator-tugaskan', 'laptop', undefined, async (page) => {
    await staffSignIn(page, OPERATOR);
    await beat(page);
    await page.goto('/operator/penjemputan');
    await settled(page);
    // Sari's unassigned pickups (an earlier, interrupted run may have left one too).
    const cards = page
      .locator('li.card', { hasText: 'Sari' })
      .filter({ hasText: 'Belum ada petugas' });
    for (const day of await page.locator('.chips').first().locator('button').all()) {
      if ((await cards.count()) > 0) break;
      await day.click();
      await settled(page);
    }
    await expect(cards.first()).toBeVisible();
    await beat(page);
    for (const card of await cards.all()) await card.getByRole('checkbox').check();
    await page.locator('#collector').selectOption({ label: BUDI.name });
    await beat(page, 800);
    await page.getByRole('button', { name: 'Tugaskan', exact: true }).click();
    await settled(page);
    await expect(page.locator('li.card', { hasText: BUDI.name }).first()).toBeVisible();
    await beat(page, 2000);
  });

  // 3. Budi collects it with no connection (step 3).
  const budi = await scene(
    browser,
    '05-budi-offline',
    'phone',
    undefined,
    async (page, context) => {
      await phoneSignIn(page, BUDI);
      const card = page.locator(`a[href="/petugas/${pickupId}"]`);
      await expect(card).toBeVisible();
      // Once the service worker holds the app, it opens with no connection at all.
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
      });
      await page.reload();
      await settled(page);
      await beat(page);

      await context.setOffline(true);
      await page.reload();
      await expect(page.getByText('Anda sedang offline', { exact: false })).toBeVisible();
      await expect(card).toBeVisible();
      await beat(page, 2200);
      await card.click();
      await settled(page);
      await beat(page);
      await page.getByRole('button', { name: 'Mulai', exact: true }).click();
      await beat(page, 900);
      await page.getByRole('button', { name: 'Tiba', exact: true }).click();
      await beat(page, 900);
      await page.getByRole('link', { name: 'Timbang', exact: true }).click();
      await settled(page);
      await beat(page, 800);
      await page.locator(`#w-${PET}`).pressSequentially('4,2', { delay: 120 });
      await page.locator(`#w-${CARDBOARD}`).pressSequentially('1,1', { delay: 120 });
      await page.locator('#scale-photo').setInputFiles({
        name: 'timbangan.jpg',
        mimeType: 'image/jpeg',
        buffer: await photo(browser, 'scale'),
      });
      await page.locator('img.preview').waitFor();
      await beat(page);
      await page.getByRole('button', { name: 'Kirim hasil timbangan', exact: true }).click();
      await page.locator('#code').waitFor();
      await beat(page);
      await page.locator('#code').pressSequentially(pickupCode, { delay: 200 });
      await page.getByRole('button', { name: 'Masukkan kode', exact: true }).click();
      await expect(page.getByText('Menunggu verifikasi').first()).toBeVisible();
      await beat(page, 2200);

      await page.getByRole('link', { name: 'Hari ini', exact: true }).click();
      await page.getByRole('link', { name: 'Akun', exact: true }).click();
      await page.waitForURL(/\/akun$/);
      await page.getByRole('button', { name: 'Keluar', exact: true }).click();
      await expect(page.getByRole('alert')).toContainText('belum tersinkron');
      await beat(page, 2500);

      await context.setOffline(false);
      await page.goBack();
      await expect.poll(() => pickupStatus(sari, pickupId), { timeout: 60_000 }).toBe('completed');
      await settled(page);
      await beat(page, 2500);
    },
  );

  // 4. Sari sees the credit, and 5. asks to be paid (steps 4 and 5).
  sari = await scene(browser, '06-sari-saldo-cairkan', 'phone', sari, async (page) => {
    await page.goto(`/penjemputan/${pickupId}`);
    await settled(page);
    await beat(page, 2500);
    await page.goto(`/saldo/${BANK}`);
    await settled(page);
    await beat(page, 2000);
    await page.goto(`/saldo/${BANK}/cairkan`);
    await settled(page);
    const cash = page.getByRole('button', { name: 'Tunai', exact: true });
    if (await cash.isVisible().catch(() => false)) await cash.click();
    await page.locator('#amount').pressSequentially('10000', { delay: 100 });
    await beat(page);
    await page.getByRole('button', { name: 'Lanjut', exact: true }).click();
    await beat(page, 900);
    await page.keyboard.type(PIN, { delay: 150 });
    await page.waitForURL((url) => !url.pathname.endsWith('/cairkan'));
    await settled(page);
    await beat(page, 2000);
  });

  operator = await scene(browser, '07-operator-bayar', 'laptop', operator, async (page) => {
    await page.goto('/operator/pencairan');
    await settled(page);
    await beat(page);
    await page.locator('button.option', { hasText: 'Sari' }).first().click();
    await settled(page);
    await beat(page);
    await page.getByText('Nama sudah dicek langsung').click();
    await page.locator('#slip').setInputFiles({
      name: 'bukti.jpg',
      mimeType: 'image/jpeg',
      buffer: await photo(browser, 'slip'),
    });
    await expect(page.getByRole('button', { name: 'Tandai dibayar', exact: true })).toBeEnabled({
      timeout: 15_000,
    });
    await beat(page);
    await page.getByRole('button', { name: 'Tandai dibayar', exact: true }).click();
    await settled(page);
    await beat(page, 2000);
  });

  sari = await scene(browser, '08-sari-diterima', 'phone', sari, async (page) => {
    await page.goto('/saldo');
    await settled(page);
    await beat(page);
    await page.getByRole('button', { name: 'Diterima', exact: true }).first().click();
    await expect(page.getByText('Pencairan tercatat diterima', { exact: false })).toBeVisible();
    await beat(page, 2000);
  });

  // 6. Handover at the hub (step 6).
  await scene(browser, '09-budi-serah-terima', 'phone', budi, async (page) => {
    await page.goto('/petugas/serah-terima');
    await settled(page);
    await beat(page);
    await page.getByRole('button', { name: 'Mulai serah terima', exact: true }).click();
    await settled(page);
    await beat(page, 2000);
  });

  await scene(browser, '10-operator-serah-terima', 'laptop', operator, async (page) => {
    await page.goto('/operator/serah-terima');
    await settled(page);
    await page.locator('button.option', { hasText: 'Budi' }).first().click();
    await settled(page);
    await beat(page);
    // Received as expected, except 0,1 kg less cardboard: over 5%, so a note is needed.
    for (const input of await page.locator('input[id^="hg-"]').all()) {
      const id = (await input.getAttribute('id')) ?? '';
      const label = (await page.locator(`label[for="${id}"]`).textContent()) ?? '';
      const match = /(\d+),(\d) kg/.exec(label);
      let hg = match ? Number(match[1]) * 10 + Number(match[2]) : 0;
      if (id === `hg-${CARDBOARD}`) hg = Math.max(0, hg - 1);
      await input.pressSequentially(`${Math.floor(hg / 10)},${hg % 10}`, { delay: 120 });
    }
    await page.locator('#note').pressSequentially('Kardus sedikit basah, ditimbang ulang.', {
      delay: 30,
    });
    await beat(page);
    await page.getByRole('button', { name: 'Simpan serah terima', exact: true }).click();
    await settled(page);
    await beat(page, 2500);
  });

  // 7. The platform view (step 7).
  await scene(browser, '11-admin', 'laptop', undefined, async (page) => {
    await staffSignIn(page, ADMIN);
    for (const path of ['/admin/laporan', '/admin/audit', '/admin/pencairan', '/admin/fraud']) {
      await page.goto(path);
      await settled(page);
      await beat(page, 2500);
    }
  });
});
