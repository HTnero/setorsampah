import type { Pool } from 'pg';
import { createPool } from '../src/db/pool';
import { testDb } from './env';

let owner: Pool | undefined;
let app: Pool | undefined;

/** Connections as the database owner: only for setting up and cleaning up tests. */
export function ownerPool(): Pool {
  owner ??= createPool(testDb.ownerUrl, 4);
  return owner;
}

/** Connections as the app's restricted role: what the code under test uses. */
export function appPool(): Pool {
  app ??= createPool(testDb.appUrl, 12);
  return app;
}

export async function closePools(): Promise<void> {
  await Promise.all([owner?.end(), app?.end()]);
  owner = undefined;
  app = undefined;
}

/** Empties every table, so each test starts from nothing. */
export async function resetDatabase(): Promise<void> {
  const { rows } = await ownerPool().query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables
     WHERE schemaname = 'public' AND tablename NOT IN ('schema_migrations', 'spatial_ref_sys')`,
  );
  if (rows.length === 0) return;
  const tables = rows.map((row) => `"${row.tablename}"`).join(', ');
  await ownerPool().query(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
}
