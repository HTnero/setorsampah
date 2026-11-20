import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Creates a fresh test database and applies every migration before the tests run.
    globalSetup: ['./test/global-setup.ts'],
    // Database tests share one test database, so test files run one after another.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
