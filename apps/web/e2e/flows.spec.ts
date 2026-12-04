/**
 * A depositor's main flow in the app itself (IMPLEMENTATION_PLAN 6): register with a
 * phone number, code and PIN, then book a pickup in three steps. The layout and
 * accessibility checks also run on the screens that only appear inside this flow
 * (code entry, registration, PIN, booking steps 2 and 3).
 */
import { expect, request, test, type Page } from '@playwright/test';
import { newPhone, NOTIFY_URL, PIN, SEED } from './support/api';
import { axeProblems, layoutProblems } from './support/checks';
import { localOnly, settled } from './support/world';

async function screenIsFine(page: Page, name: string): Promise<void> {
  await settled(page);
  const problems = [...(await layoutProblems(page)), ...(await axeProblems(page))];
  expect(problems, `${problems.length} problem(s) on ${name}`).toEqual([]);
}

async function codeFor(phone: string, since: number): Promise<string> {
  const sink = await request.newContext({ baseURL: NOTIFY_URL });
  try {
    for (let attempt = 0; attempt < 40; attempt += 1) {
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
  throw new Error(`no code for ${phone}`);
}

test('a new depositor registers and books a pickup', async ({ page, context }) => {
  await localOnly(context);
  const phone = newPhone();

  // 1. Phone number.
  await page.goto('/masuk');
  await page.locator('#phone').fill(`0${phone.slice(3)}`);
  const since = Date.now();
  await page.getByRole('button', { name: 'Kirim kode' }).click();

  // 2. The code from WhatsApp.
  await expect(page).toHaveURL(/\/masuk\/kode$/);
  await screenIsFine(page, '/masuk/kode');
  await page.locator('.code-input').fill(await codeFor(phone, since));

  // 3. Name, date of birth and consents, then a PIN entered twice.
  await expect(page).toHaveURL(/\/daftar$/);
  await screenIsFine(page, '/daftar (details)');
  await page.locator('#name').fill('Dewi Uji');
  await page.locator('#dob').fill('1993-02-11');
  for (const box of await page.getByRole('checkbox').all()) await box.check();
  await page.getByRole('button', { name: 'Lanjut' }).click();
  await screenIsFine(page, '/daftar (PIN)');
  await page.keyboard.type(PIN);
  await expect(page.getByText('Ulangi PIN')).toBeVisible();
  await page.keyboard.type(PIN);
  await expect(page).toHaveURL(/127\.0\.0\.1:4173\/$/);

  // The pickup address is set on a map; here it is set the way that screen saves it.
  const deviceId = await page.evaluate(() => localStorage.getItem('ss_device_id') ?? '');
  const saved = await page.request.put('/v1/me/address', {
    headers: { 'X-Requested-With': 'setorsampah', 'X-Device-Id': deviceId },
    data: { ...SEED.address, text: 'Jl. Uji Alur No. 3', landmark: 'Warung kopi' },
  });
  expect(saved.ok()).toBe(true);

  // 4. Booking, step 1: what and how much (3 kg minimum, 0.5 kg per tap).
  await page.goto('/setor');
  await settled(page);
  const more = page.getByRole('button', { name: /^Tambah Botol plastik PET/ });
  for (let tap = 0; tap < 8; tap += 1) await more.click();
  await page.getByRole('button', { name: 'Lanjut' }).click();

  // Step 2: the first open window, on the first day that has one. `all()` does not wait,
  // so the day chips must be on screen first; late in the day, today has no open window.
  const open = page.locator('button.option:not([disabled])').first();
  await page.locator('button.day-chip').first().waitFor();
  await settled(page);
  for (const day of await page.locator('button.day-chip').all()) {
    if (await open.isVisible().catch(() => false)) break;
    await day.click();
    await settled(page);
  }
  await expect(open).toBeVisible();
  await screenIsFine(page, '/setor (schedule)');
  await open.click();
  await page.getByRole('button', { name: 'Lanjut' }).click();

  // Step 3: check and send.
  await screenIsFine(page, '/setor (review)');
  await page.getByRole('button', { name: 'Pesan' }).click();
  await expect(page).toHaveURL(/\/penjemputan\/[0-9a-f-]{36}\?baru=1$/);
  await screenIsFine(page, '/penjemputan/[id] (new booking)');
});
