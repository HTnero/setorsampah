/// <reference types="vite/client" />
// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
  /** Build-time settings (stage 7.5); see infra/docker/web.Dockerfile. */
  interface ImportMetaEnv {
    readonly VITE_TILE_URL?: string;
    readonly VITE_TILE_ATTRIBUTION?: string;
  }

  namespace App {
    // interface Error {}
    // interface Locals {}
    // interface PageData {}
  }
}

export {};
