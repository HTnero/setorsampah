/**
 * Applies every .sql file in db/migrations that hasn't run yet, in name order, each in its
 * own transaction; then makes sure the app's restricted role exists and has exactly the
 * rights it needs (stage 1.2). Safe to run from several containers at once.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PoolClient } from 'pg';
import { createPool } from './pool';

export const DEFAULT_MIGRATIONS_DIR = fileURLToPath(
  new URL('../../../../db/migrations/', import.meta.url),
);

/** Rows in these tables are never changed or removed, by the app or anyone else. */
export const APPEND_ONLY_TABLES = [
  'ledger_entries',
  'audit_log',
  'pickup_events',
  'analytics_events',
] as const;

const LOCK_ID = 48151623;

export interface AppRole {
  name: string;
  password: string;
}

export interface MigrateOptions {
  /** Connection as the database owner. */
  databaseUrl: string;
  appRole: AppRole;
  dir?: string;
  onApplied?: (file: string, ms: number) => void;
}

export async function runMigrations(
  options: MigrateOptions,
): Promise<{ applied: string[]; total: number }> {
  const dir = options.dir ?? DEFAULT_MIGRATIONS_DIR;
  const pool = createPool(options.databaseUrl, 1);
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
    const done = new Set(rows.map((row) => row.id));
    const files = (await readdir(dir)).filter((file) => file.endsWith('.sql')).sort();

    const applied: string[] = [];
    for (const file of files) {
      if (done.has(file)) continue;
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
      applied.push(file);
      options.onApplied?.(file, Date.now() - started);
    }

    await ensureAppRole(client, options.appRole);
    await applyGrants(client, options.appRole.name);
    return { applied, total: files.length };
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => undefined);
    client.release();
    await pool.end();
  }
}

async function ensureAppRole(client: PoolClient, role: AppRole): Promise<void> {
  const name = client.escapeIdentifier(role.name);
  const password = client.escapeLiteral(role.password);
  const existing = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role.name]);
  if (existing.rowCount === 0) {
    try {
      await client.query(`CREATE ROLE ${name} LOGIN PASSWORD ${password}`);
    } catch (err) {
      // Another container created it at the same moment.
      if ((err as { code?: string }).code !== '42710') throw err;
    }
  }
  // Only a superuser may name the SUPERUSER attribute, even to switch it off. On hosted
  // databases such as Neon the owner isn't one, and can't create a superuser either.
  const { rows } = await client.query<{ rolsuper: boolean }>(
    'SELECT rolsuper FROM pg_roles WHERE rolname = current_user',
  );
  const superuser = rows[0]?.rolsuper ? 'NOSUPERUSER ' : '';
  await client.query(
    `ALTER ROLE ${name} WITH LOGIN ${superuser}NOCREATEDB NOCREATEROLE PASSWORD ${password}`,
  );
}

/** Re-applied after every run, so tables added by new migrations are covered too. */
async function applyGrants(client: PoolClient, roleName: string): Promise<void> {
  const role = client.escapeIdentifier(roleName);
  await client.query(`
    GRANT USAGE ON SCHEMA public TO ${role};
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role};
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role};
    REVOKE UPDATE, DELETE, TRUNCATE ON ${APPEND_ONLY_TABLES.join(', ')} FROM ${role};
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON schema_migrations, spatial_ref_sys FROM ${role};
  `);
}
