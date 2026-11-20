import pg from 'pg';
import { runMigrations } from '../src/db/migrations';
import { testDb } from './env';

export default async function setup(): Promise<void> {
  const admin = new pg.Client({ connectionString: testDb.adminUrl });
  try {
    await admin.connect();
  } catch (err) {
    throw new Error(
      `API tests need PostgreSQL at ${new URL(testDb.adminUrl).host} ` +
        `(set TEST_DATABASE_ADMIN_URL): ${(err as Error).message}`,
    );
  }
  try {
    const database = admin.escapeIdentifier(testDb.name);
    await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${database}`);
  } finally {
    await admin.end();
  }
  await runMigrations({ databaseUrl: testDb.ownerUrl, appRole: testDb.appRole });
}
