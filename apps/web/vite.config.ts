import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

const apiTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [sveltekit()],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy: {
      '/v1': apiTarget,
      '/healthz': apiTarget,
    },
    watch: {
      usePolling: process.env.VITE_POLLING === 'true',
      interval: 500,
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
