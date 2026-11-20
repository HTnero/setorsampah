import pg from 'pg';
import type { Pool } from 'pg';
import { config } from '../config';

// Postgres bigint (type OID 20) arrives as a string by default. Rupiah amounts, weights
// and counts all fit in a JavaScript number, so parse them, and fail loudly if one doesn't.
const INT8_OID = 20;
pg.types.setTypeParser(INT8_OID, (value: string) => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new RangeError(`bigint value ${value} is too large for a JavaScript number`);
  }
  return parsed;
});

export function createPool(connectionString: string = config.databaseUrl, max = 10): Pool {
  return new pg.Pool({ connectionString, max });
}
