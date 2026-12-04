/**
 * The PWA criteria of PRD 8.8 that need a browser (stage 7.2):
 *   - "add to home screen" opens the app full-screen from its icon: Chrome reports the
 *     app installable, with a standalone display and icons;
 *   - with no connection, the collector's loaded pickups are shown with an offline
 *     indicator;
 *   - with unsynced actions, logging out is blocked with the number pending.
 */
import { expect, test, type Page } from '@playwright/test';
import { localOnly, settled, stateFile, world } from './support/world';

/** Waits until a service worker controls the page (a reload is needed the first time). */
async function underServiceWorker(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  if (!(await page.evaluate(() => navigator.serviceWorker.controller !== null))) {
    await page.reload();
    await settled(page);
  }
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
}

test('Chrome can install the app to open full-screen from the home screen', async ({
  page,
  context,
}) => {
  await localOnly(context);
  await page.goto('/masuk');
  await settled(page);
  await underServiceWorker(page);

  const cdp = await context.newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  expect(installabilityErrors).toEqual([]);

  const manifest = (await (await page.request.get('/manifest.webmanifest')).json()) as {
    display: string;
    start_url: string;
    icons: Array<{ sizes: string; purpose?: string; type: string }>;
  };
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url).toBe('/');
  expect(manifest.icons.some((i) => i.sizes === '512x512' && i.type === 'image/png')).toBe(true);
  expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);
});

test.describe('collector without a connection', () => {
  test.use({ storageState: stateFile('collector') });

  test("shows today's loaded pickups offline, and blocks logout while an action waits", async ({
    page,
    context,
  }) => {
    const { assignedPickupId } = world();
    await localOnly(context);

    // Online first, so the phone loads its list and the app shell is cached.
    await page.goto('/petugas');
    await settled(page);
    const card = page.locator(`a[href="/petugas/${assignedPickupId}"]`);
    await expect(card).toBeVisible();
    await underServiceWorker(page);

    // No connection: the app still opens, from the cache, with the same list.
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText('Anda sedang offline', { exact: false })).toBeVisible();
    await expect(card).toBeVisible();

    // An action taken offline waits in the queue.
    await card.click();
    await page.getByRole('button', { name: 'Mulai' }).click();
    await expect(page.getByRole('button', { name: 'Tiba' })).toBeVisible();

    // Logging out now would lose it.
    await page.goto('/akun');
    await page.getByRole('button', { name: 'Keluar' }).click();
    await expect(page.getByRole('alert')).toContainText('Masih ada 1 data yang belum tersinkron');
    await expect(page).toHaveURL(/\/akun$/);

    // Back online, the waiting action reaches the server by itself: no reload, just
    // back to the list (a sync tried while offline once left the queue stuck).
    await context.setOffline(false);
    await page.goBack();
    await expect
      .poll(
        async () => {
          const res = await page.request.get('/v1/collector/state', {
            headers: {
              'X-Requested-With': 'setorsampah',
              'X-Device-Id': await page.evaluate(() => localStorage.getItem('ss_device_id') ?? ''),
            },
          });
          const state = (await res.json()) as { pickups: Array<{ id: string; status: string }> };
          return state.pickups.find((p) => p.id === assignedPickupId)?.status;
        },
        { timeout: 30_000 },
      )
      .toBe('en_route');
    // (Not signing out here: the other tests use this saved session.)
  });
});
