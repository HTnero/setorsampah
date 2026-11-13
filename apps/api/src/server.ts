import { buildApp } from './app';
import { config } from './config';
import { createPool } from './db/pool';
import { loggerOptions } from './logger';

const pool = createPool();

const app = buildApp({
  logger: loggerOptions(process.env.SERVICE_NAME ?? 'api'),
  version: config.version,
  checks: {
    database: async () => {
      await pool.query('SELECT 1');
    },
    storage: async () => {
      const res = await fetch(config.storageHealthUrl);
      if (!res.ok) throw new Error(`storage answered ${res.status}`);
    },
  },
});

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

try {
  await app.listen({ port: config.port, host: config.host });
} catch (err) {
  app.log.error({ err }, 'failed to start');
  process.exit(1);
}
