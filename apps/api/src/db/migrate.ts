/**
 * Applies every .sql file in db/migrations that hasn't run yet, in name order,
 * each in its own transaction. Safe to run from several containers at once.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pino } from 'pino';
import { loggerOptions } from '../logger';
import { createPool } from './pool';

const log = pino(loggerOptions('migrate'));
const LOCK_ID = 48151623;
const dir =
  process.env.MIGRATIONS_DIR ??
  fileURLToPath(new URL('../../../../db/migrations/', import.meta.url));

async function main(): Promise<void> {
  const pool = createPool();
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         id text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const { rows } = await client.query<{ id: string }>('SELECT id FROM schema_migrations');
    const applied = new Set(rows.map((row) => row.id));
    const files = (await readdir(dir)).filter((file) => file.endsWith('.sql')).sort();

    let count = 0;
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await readFile(path.join(dir, file), 'utf8');
      const started = Date.now();
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`migration ${file} failed: ${(err as Error).message}`);
      }
      count += 1;
      log.info({ migration: file, ms: Date.now() - started }, 'migration applied');
    }
    log.info({ applied: count, total: files.length }, 'migrations complete');
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => undefined);
    client.release();
    await pool.end();
  }
}

main().catch((err: unknown) => {
  log.error({ err }, 'migration run failed');
  process.exit(1);
});
