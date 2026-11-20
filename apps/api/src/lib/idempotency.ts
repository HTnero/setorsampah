import { createHash } from 'node:crypto';
import { q, type Db } from '../db/tx';
import { AppError } from './errors';

/**
 * Makes a write safe to repeat (DESIGN 4.3, 7.1): the first request with a given
 * Idempotency-Key runs and its response is stored; a repeat gets the stored response
 * without running again.
 *
 * Pass the pool, not a transaction client: if `run` fails, the claim is removed so the
 * client can retry, and that removal must not be rolled back with the failed work.
 */
export interface StoredResponse<T> {
  statusCode: number;
  body: T;
}

const KEY_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;

export async function withIdempotency<T>(
  db: Db,
  request: { scope: string; key: string; requestHash: string },
  run: () => Promise<StoredResponse<T>>,
): Promise<StoredResponse<T> & { replayed: boolean }> {
  if (!KEY_PATTERN.test(request.key)) {
    throw new AppError(400, 'IDEMPOTENCY_KEY_INVALID', 'error.request_failed');
  }
  const { scope, key, requestHash } = request;

  const claim = await q(
    db,
    `INSERT INTO idempotency_keys (scope, key, request_hash) VALUES ($1, $2, $3)
     ON CONFLICT (scope, key) DO NOTHING
     RETURNING key`,
    [scope, key, requestHash],
  );

  if (claim.rowCount === 0) {
    const { rows } = await q<{
      request_hash: string;
      status_code: number | null;
      response: unknown;
    }>(
      db,
      'SELECT request_hash, status_code, response FROM idempotency_keys WHERE scope = $1 AND key = $2',
      [scope, key],
    );
    const row = rows[0];
    if (!row) throw new AppError(409, 'IDEMPOTENCY_RETRY', 'error.request_failed');
    if (row.request_hash !== requestHash) {
      throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'error.request_failed');
    }
    if (row.status_code === null) {
      throw new AppError(409, 'IDEMPOTENCY_IN_PROGRESS', 'error.request_failed');
    }
    return { statusCode: row.status_code, body: row.response as T, replayed: true };
  }

  try {
    const result = await run();
    await q(
      db,
      `UPDATE idempotency_keys SET status_code = $3, response = $4, completed_at = now()
       WHERE scope = $1 AND key = $2`,
      [scope, key, result.statusCode, JSON.stringify(result.body ?? null)],
    );
    return { ...result, replayed: false };
  } catch (err) {
    await q(
      db,
      'DELETE FROM idempotency_keys WHERE scope = $1 AND key = $2 AND status_code IS NULL',
      [scope, key],
    ).catch(() => undefined);
    throw err;
  }
}

/** JSON with object keys sorted, so equal payloads always produce the same text. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

/** Fingerprint of a request, stored with its key to catch a key reused for another request. */
export function hashRequest(method: string, path: string, body: unknown): string {
  return createHash('sha256')
    .update(`${method.toUpperCase()} ${path}\n${stableStringify(body)}`)
    .digest('hex');
}
