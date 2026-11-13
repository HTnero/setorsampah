/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

/**
 * Caches the app shell so the PWA opens without a connection (PRD PWA-2).
 * API calls are never cached here; the collector's offline queue comes in phase 4.
 * A new version waits until every tab is closed, so a collector is never switched
 * to new code mid-pickup (DESIGN.md 3.4).
 */
import { build, files, version } from '$service-worker';

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = `shell-${version}`;
const SHELL = '/';
const ASSETS = [...build, ...files];

sw.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([...ASSETS, SHELL])));
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(async (keys) => {
      for (const key of keys) {
        if (key !== CACHE) await caches.delete(key);
      }
    }),
  );
});

sw.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== sw.location.origin) return;
  if (url.pathname.startsWith('/v1/') || url.pathname === '/healthz') return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      if (ASSETS.includes(url.pathname)) {
        const cached = await cache.match(url.pathname);
        if (cached) return cached;
      }
      try {
        return await fetch(request);
      } catch (err) {
        // Offline: serve the cached file, or the app shell for page navigations.
        const fallback =
          (await cache.match(url.pathname)) ??
          (request.mode === 'navigate' ? await cache.match(SHELL) : undefined);
        if (fallback) return fallback;
        throw err;
      }
    })(),
  );
});
