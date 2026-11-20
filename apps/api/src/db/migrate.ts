/** Command line: npm run migrate -w @setorsampah/api */
import { pino } from 'pino';
import { config } from '../config';
import { loggerOptions } from '../logger';
import { runMigrations } from './migrations';

const log = pino(loggerOptions(process.env.SERVICE_NAME ?? 'migrate'));

runMigrations({
  databaseUrl: config.migrateDatabaseUrl,
  appRole: { name: config.appDbUser, password: config.appDbPassword },
  dir: process.env.MIGRATIONS_DIR,
  onApplied: (file, ms) => log.info({ migration: file, ms }, 'migration applied'),
})
  .then(({ applied, total }) => {
    log.info({ applied: applied.length, total, appRole: config.appDbUser }, 'migrations complete');
  })
  .catch((err: unknown) => {
    log.error({ err }, 'migration run failed');
    process.exit(1);
  });
