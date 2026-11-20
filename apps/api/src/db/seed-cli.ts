/** Command line: npm run seed -w @setorsampah/api */
import { pino } from 'pino';
import { loggerOptions } from '../logger';
import { createPool } from './pool';
import { seed } from './seed';
import { withTransaction } from './tx';

const log = pino(loggerOptions(process.env.SERVICE_NAME ?? 'seed'));
const pool = createPool();

withTransaction(pool, seed)
  .then((summary) => log.info(summary, 'seed data loaded'))
  .catch((err: unknown) => {
    log.error({ err }, 'seeding failed');
    process.exitCode = 1;
  })
  .finally(() => void pool.end());
