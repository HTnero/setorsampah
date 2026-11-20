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
  encryptionKey: process.env.DEV_ENCRYPTION_KEY ?? '',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  storageHealthUrl: process.env.STORAGE_HEALTH_URL ?? 'http://localhost:9333/cluster/status',
  version: process.env.APP_VERSION ?? '0.0.0-dev',
  workerHeartbeatFile: process.env.WORKER_HEARTBEAT_FILE ?? '/tmp/worker-heartbeat',
  workerIntervalMs: int('WORKER_INTERVAL_MS', 30_000),
};
