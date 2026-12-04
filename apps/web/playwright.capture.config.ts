/**
 * Screenshots for the demo video and slides (e2e/capture). Same server as the browser
 * tests, without their global setup, so a freshly seeded stack shows only demo data.
 *   docker compose ... run --rm e2e npm run capture
 */
import { defineConfig } from '@playwright/test';
import base from './playwright.config';

export default defineConfig({
  ...base,
  testDir: 'e2e/capture',
  testIgnore: [],
  globalSetup: undefined,
  reporter: [['list']],
  outputDir: 'test-results/capture-artifacts',
});
