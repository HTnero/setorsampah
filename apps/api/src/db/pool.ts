import pg from 'pg';
import type { Pool } from 'pg';
import { config } from '../config';

export function createPool(): Pool {
  return new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
}
