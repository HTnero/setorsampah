/** Minimal valid rows for tests. Each helper returns the new row's ID. */
import { randomInt } from 'node:crypto';
import { one, q, type Db } from '../src/db/tx';

const AREA =
  'SRID=4326;POLYGON((106.78 -6.179, 106.80 -6.179, 106.80 -6.159, 106.78 -6.159, 106.78 -6.179))';

export async function createBank(db: Db, name = 'Bank Sampah Uji'): Promise<string> {
  const { rows } = await q<{ id: string }>(
    db,
    `INSERT INTO bank_sampah (name, hub, service_area)
     VALUES ($1, ST_GeogFromText('SRID=4326;POINT(106.79 -6.169)'), ST_GeogFromText($2))
     RETURNING id`,
    [name, AREA],
  );
  return one(rows).id;
}

export async function createUser(db: Db, name = 'Pengguna Uji'): Promise<string> {
  const phone = `+62812${String(randomInt(0, 100_000_000)).padStart(8, '0')}`;
  const { rows } = await q<{ id: string }>(
    db,
    'INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id',
    [name, phone],
  );
  return one(rows).id;
}

export async function createWindow(db: Db, bankSampahId: string, capacity = 6): Promise<string> {
  const { rows } = await q<{ id: string }>(
    db,
    `INSERT INTO time_windows (bank_sampah_id, date, start_at, end_at, capacity)
     VALUES ($1, '2026-12-01', '2026-12-01T01:00:00Z', '2026-12-01T03:00:00Z', $2)
     RETURNING id`,
    [bankSampahId, capacity],
  );
  return one(rows).id;
}

export async function createPickup(
  db: Db,
  input: { depositorId: string; bankSampahId: string; windowId: string; status?: string },
): Promise<string> {
  const { rows } = await q<{ id: string }>(
    db,
    `INSERT INTO pickups (depositor_id, bank_sampah_id, window_id, status, address_snapshot,
                          fee_snapshot, code_ciphertext)
     VALUES ($1, $2, $3, $4, '{"text": "Jl. Uji 1"}', 2000, 'v1.test')
     RETURNING id`,
    [input.depositorId, input.bankSampahId, input.windowId, input.status ?? 'requested'],
  );
  return one(rows).id;
}

/** A bank sampah, a depositor and their (empty) ledger account. */
export async function createAccount(
  db: Db,
): Promise<{ bankSampahId: string; depositorId: string; accountId: string }> {
  const bankSampahId = await createBank(db);
  const depositorId = await createUser(db, 'Penyetor Uji');
  const { rows } = await q<{ id: string }>(
    db,
    'INSERT INTO ledger_accounts (depositor_id, bank_sampah_id) VALUES ($1, $2) RETURNING id',
    [depositorId, bankSampahId],
  );
  return { bankSampahId, depositorId, accountId: one(rows).id };
}

/** Postgres error code of a rejected promise, for `expect(...).rejects`. */
export async function pgErrorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (err) {
    return (err as { code?: string }).code;
  }
}
