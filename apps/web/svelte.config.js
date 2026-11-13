import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    // Single-page app: every route falls back to index.html (DESIGN.md 3.2).
    adapter: adapter({ fallback: 'index.html' }),
  },
};

export default config;
