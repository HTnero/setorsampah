/**
 * Browser tests (stage 7.2): the built PWA on a 360 px phone screen, run by
 * `docker compose run --rm e2e` against the development stack's API and notify-sink.
 * See e2e/README.md.
 */
import { defineConfig } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
  testDir: 'e2e',
  // Screenshots and the demo recording run on their own (playwright.capture.config.ts,
  // playwright.demo.config.ts).
  testIgnore: ['capture/**', 'demo/**'],
  // One worker: the tests share the development database and its rate limits.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['json', { outputFile: 'test-results/results.json' }]],
  globalSetup: './e2e/global-setup.ts',
  outputDir: 'test-results/artifacts',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    // A mid-size Android phone held upright (PRD 9: screens from 360 px).
    viewport: { width: 360, height: 800 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
    permissions: ['geolocation'],
    geolocation: { latitude: -6.168, longitude: 106.792 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  // The production build (from `npm run build:web`), served with /v1 proxied to the API.
  // 127.0.0.1 counts as a secure origin, so the service worker and install checks work.
  webServer: {
    command: `npm run preview -- --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/manifest.webmanifest`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
