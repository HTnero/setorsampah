function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (Number.isNaN(value)) throw new Error(`${name} must be a whole number, got "${raw}"`);
  return value;
}

export const config = {
  port: int('PORT', 3000),
  host: process.env.HOST ?? '0.0.0.0',
  /** The app's restricted role (stage 1.2): used by the API, the worker and the seed. */
  databaseUrl:
    process.env.DATABASE_URL ??
    'postgres://setorsampah_app:setorsampah_app_dev@localhost:5432/setorsampah',
  /** The owner role: used only to run migrations. */
  migrateDatabaseUrl:
    process.env.MIGRATE_DATABASE_URL ??
    'postgres://setorsampah:setorsampah_dev@localhost:5432/setorsampah',
  appDbUser: process.env.APP_DB_USER ?? 'setorsampah_app',
  appDbPassword: process.env.APP_DB_PASSWORD ?? 'setorsampah_app_dev',
  /** 32 random bytes, base64. Development only; production uses a cloud KMS (stage 7.5). */
  encryptionKey: process.env.DEV_ENCRYPTION_KEY ?? 'rZkrBmMSz4AMrKk5ebZcJQ2M0xeah2WZ7w16D4C4B7g=',
  /** Secret for hashing OTP codes, proofs and guardian links. Development default only. */
  authSecret: process.env.AUTH_SECRET ?? 'dev-only-auth-secret-change-in-production',
  /** Mixed into every PIN and password before hashing (DESIGN 8.1). Development default only. */
  pinPepper: process.env.PIN_PEPPER ?? 'dev-only-pin-pepper-change-in-production',
  /** Send the session cookie over HTTPS only. Off for local development over http. */
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  /** Where the PWA is served; used in links sent by WhatsApp. */
  publicBaseUrl: process.env.PUBLIC_BASE_URL ?? 'http://localhost:5173',
  /** WhatsApp and SMS provider; the notify-sink mock in development. */
  notifyBaseUrl: process.env.NOTIFY_BASE_URL ?? 'http://localhost:8025',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  storageHealthUrl: process.env.STORAGE_HEALTH_URL ?? 'http://localhost:9333/cluster/status',
  /** S3-compatible photo storage (SeaweedFS in development). */
  s3: {
    endpoint: process.env.S3_ENDPOINT ?? 'http://localhost:8333',
    bucket: process.env.S3_BUCKET ?? 'setorsampah-photos',
    accessKey: process.env.S3_ACCESS_KEY ?? 'devaccesskey',
    secretKey: process.env.S3_SECRET_KEY ?? 'devsecretkey',
  },
  /**
   * Web Push signing keys (RFC 8292). The defaults are a development pair only; set
   * VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY from a new pair in production.
   */
  vapid: {
    publicKey:
      process.env.VAPID_PUBLIC_KEY ??
      'BNmfAwbPDYbF5X-HxQ2ftBqoE6LR_-Qz5ZWhPKk8KM9VRS6lQuQJ9vTLV3G0-hTDj-21_kal--s4xUORxEgvDik',
    privateKey: process.env.VAPID_PRIVATE_KEY ?? '6kZ-uXGTk5UMia-kfk1qGTVh8S5vJ014Ax3pjP3ic0Q',
    subject: process.env.VAPID_SUBJECT ?? 'mailto:dev@setorsampah.local',
  },
  version: process.env.APP_VERSION ?? '0.0.0-dev',
  workerHeartbeatFile: process.env.WORKER_HEARTBEAT_FILE ?? '/tmp/worker-heartbeat',
  workerIntervalMs: int('WORKER_INTERVAL_MS', 30_000),
};
