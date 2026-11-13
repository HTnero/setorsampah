/**
 * Job worker. Phase 0 only proves it runs and can reach the database: it writes a
 * heartbeat file that the Docker health check reads. Scheduled jobs (DESIGN.md 5.8)
 * are added from phase 1 onwards.
 */
import { writeFile } from 'node:fs/promises';
import { pino } from 'pino';
import { config } from './config';
import { createPool } from './db/pool';
import { loggerOptions } from './logger';

const log = pino(loggerOptions(process.env.SERVICE_NAME ?? 'worker'));
const pool = createPool();

async function heartbeat(): Promise<void> {
  try {
    await pool.query('SELECT 1');
    await writeFile(config.workerHeartbeatFile, String(Date.now()));
    log.debug('heartbeat');
  } catch (err) {
    log.error({ err }, 'heartbeat failed');
  }
}

log.info({ intervalMs: config.workerIntervalMs }, 'worker started');
await heartbeat();
const timer = setInterval(() => void heartbeat(), config.workerIntervalMs);

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  log.info({ signal }, 'worker stopping');
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
