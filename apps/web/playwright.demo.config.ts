/**
 * Records docs/DEMO_SCRIPT.md as video (e2e/demo) against the running development
 * stack's API and data. The app is the production build, served at
 * http://localhost:5173 inside the e2e container (offline only works in the build);
 * notify-sink is relayed to http://localhost:8025 by e2e/demo/relay.ts.
 *   docker compose ... run --rm e2e npm run demo:video
 * Rebuild the app first (npm run build:web, part of verify.ps1) if its code changed.
 */
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e/demo',
  workers: 1,
  retries: 0,
  reporter: [['list']],
  globalSetup: './e2e/demo/relay.ts',
  outputDir: 'test-results/demo-artifacts',
  // Nothing waits for ever: a stuck step fails with a screenshot instead.
  expect: { timeout: 15_000 },
  use: {
    baseURL: 'http://localhost:5173',
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 5173 --strictPort',
    url: 'http://127.0.0.1:5173/manifest.webmanifest',
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
