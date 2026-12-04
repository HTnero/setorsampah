/**
 * Settings for the Vercel deployment (docs/VERCEL.md), derived from what Vercel and its
 * Neon integration provide, so only the secrets have to be entered by hand. Applied to
 * process.env before config.ts reads it.
 */

type Env = Record<string, string | undefined>;

/** Fills in the Vercel defaults. Returns the changed variables' names (for tests). */
export function applyVercelDefaults(env: Env): string[] {
  if (!env.VERCEL) return [];
  const changed: string[] = [];
  const setDefault = (name: string, value: string | undefined) => {
    if (value === undefined || (env[name] !== undefined && env[name] !== '')) return;
    env[name] = value;
    changed.push(name);
  };

  setDefault('NODE_ENV', 'production');
  setDefault('COOKIE_SECURE', 'true');
  setDefault('TRUST_PROXY', 'true');
  // No WhatsApp, SMS or object storage accounts on the free demo.
  setDefault('NOTIFY_PROVIDER', 'demo');
  setDefault('PHOTO_STORE', 'db');
  setDefault('KMS_PROVIDER', 'local');
  // Each function instance keeps few connections; Neon's pooler shares them.
  setDefault('DB_POOL_MAX', '3');
  setDefault(
    'PUBLIC_BASE_URL',
    env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined,
  );

  // Neon's DATABASE_URL connects as the database owner. The API uses the restricted app
  // role instead (stage 1.2), on the same pooled host, with the password set at deploy.
  if (env.DATABASE_URL && env.APP_DB_PASSWORD && !env.APP_DATABASE_URL_READY) {
    const url = new URL(env.DATABASE_URL);
    url.username = env.APP_DB_USER || 'setorsampah_app';
    url.password = env.APP_DB_PASSWORD;
    env.DATABASE_URL = url.toString();
    env.APP_DATABASE_URL_READY = 'true';
    changed.push('DATABASE_URL');
  }
  return changed;
}

/**
 * The path the visitor asked for. Vercel routes /v1/*, /healthz and /pesan to the one API
 * function and passes the original path as `__path` (scripts/vercel-build.mjs).
 */
export function originalUrl(url: string): string {
  const parsed = new URL(url, 'http://localhost');
  const path = parsed.searchParams.get('__path');
  if (path === null || !path.startsWith('/') || path.startsWith('//')) return url;
  parsed.searchParams.delete('__path');
  const query = parsed.searchParams.toString();
  return `${path}${query ? `?${query}` : ''}`;
}
