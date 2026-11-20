/**
 * Job worker. Every tick it writes a heartbeat file (read by the Docker health check)
 * and runs whichever scheduled jobs are due (DESIGN 5.8).
 */
import { writeFile } from 'node:fs/promises';
import { pino } from 'pino';
import { config } from './config';
import { createPool } from './db/pool';
import { ALL_JOBS } from './jobs';
import { runDueJobs } from './jobs/scheduler';
import { loggerOptions } from './logger';

const log = pino(loggerOptions(process.env.SERVICE_NAME ?? 'worker'));
const pool = createPool();
let ticking = false;

async function tick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    await pool.query('SELECT 1');
    await writeFile(config.workerHeartbeatFile, String(Date.now()));
    await runDueJobs(pool, ALL_JOBS, log);
  } catch (err) {
    log.error({ err }, 'worker tick failed');
  } finally {
    ticking = false;
  }
}

log.info(
  { intervalMs: config.workerIntervalMs, jobs: ALL_JOBS.map((job) => job.name) },
  'worker started',
);
await tick();
const timer = setInterval(() => void tick(), config.workerIntervalMs);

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
