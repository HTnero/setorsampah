import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';

/** Either the pool (one statement, auto-commit) or a client inside a transaction. */
export type Db = Pool | PoolClient;

/** Runs one parameterised query on a pool or a transaction client. */
export function q<R extends QueryResultRow = QueryResultRow>(
  db: Db,
  text: string,
  values: unknown[] = [],
): Promise<QueryResult<R>> {
  return (db as PoolClient).query<R>(text, values);
}

/** The first row, or an error when there is none. */
export function one<T>(rows: readonly T[], what = 'row'): T {
  const row = rows[0];
  if (row === undefined) throw new Error(`expected a ${what}, found none`);
  return row;
}

/** Runs `fn` in a transaction: committed if it returns, rolled back if it throws. */
export async function withTransaction<T>(
  pool: Pool,
  fn: (tx: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
