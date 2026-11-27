/**
 * Load times (stage 7.1, PRD 9): first load under 3 seconds and later loads under
 * 1.5 seconds on a mid-range Android phone on 4G. Measured with Lighthouse's mobile
 * profile, which is stricter than plain 4G: 150 ms round trips, 1.6 Mbit/s down,
 * 750 kbit/s up, and the processor slowed 4 times. "Loaded" means the sign-in screen
 * can be used: its phone field is on screen.
 *
 * The preview server doesn't compress files, while Caddy does in production, so real
 * first loads move about a third of these bytes.
 */
import { expect, test, type Page } from '@playwright/test';
import { localOnly } from './support/world';

async function timeToUsable(page: Page, load: () => Promise<unknown>): Promise<number> {
  const started = Date.now();
  await load();
  await page.locator('#phone').waitFor();
  return Date.now() - started;
}

test('the sign-in screen is usable within 3 s, and within 1.5 s on later visits', async ({
  page,
  context,
}) => {
  await localOnly(context);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1_000_000) / 8,
    uploadThroughput: (750 * 1_000) / 8,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  const first = await timeToUsable(page, () => page.goto('/masuk', { waitUntil: 'commit' }));
  // The service worker finishes caching the app before the next visit.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForTimeout(1_000);
  const later = await timeToUsable(page, () => page.reload({ waitUntil: 'commit' }));

  console.log(`load times: first ${first} ms, later ${later} ms`);
  expect(first).toBeLessThan(3_000);
  expect(later).toBeLessThan(1_500);
});
