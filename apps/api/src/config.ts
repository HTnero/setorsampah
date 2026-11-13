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
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://setorsampah:setorsampah_dev@localhost:5432/setorsampah',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  storageHealthUrl: process.env.STORAGE_HEALTH_URL ?? 'http://localhost:9333/cluster/status',
  version: process.env.APP_VERSION ?? '0.0.0-dev',
  workerHeartbeatFile: process.env.WORKER_HEARTBEAT_FILE ?? '/tmp/worker-heartbeat',
  workerIntervalMs: int('WORKER_INTERVAL_MS', 30_000),
};
