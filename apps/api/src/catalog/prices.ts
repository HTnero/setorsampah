/** Prices in effect at a moment (PRICE-3, PRICE-4, PRICE-5). Price rows are never updated. */
import { q, type Db } from '../db/tx';

export interface OfferedCategory {
  id: string;
  code: string;
  name: string;
  icon: string | null;
  guidance: string | null;
  pricePerKg: number;
}

/**
 * Categories a bank sampah takes at `at`: accepted by the bank, active in the catalogue,
 * and with a price already in effect.
 */
export async function offeredCategories(
  db: Db,
  bankSampahId: string,
  at: Date,
): Promise<OfferedCategory[]> {
  const { rows } = await q<{
    id: string;
    code: string;
    name: string;
    icon: string | null;
    guidance: string | null;
    price_per_kg: number;
  }>(
    db,
    `SELECT c.id, c.code, c.name, c.icon, c.guidance, p.price_per_kg
     FROM bank_categories bc
     JOIN waste_categories c ON c.id = bc.category_id
     JOIN LATERAL (
       SELECT price_per_kg FROM prices
       WHERE bank_sampah_id = bc.bank_sampah_id AND category_id = c.id AND effective_from <= $2
       ORDER BY effective_from DESC LIMIT 1
     ) p ON true
     WHERE bc.bank_sampah_id = $1 AND bc.accepted AND c.active
     ORDER BY c.name`,
    [bankSampahId, at],
  );
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    icon: row.icon,
    guidance: row.guidance,
    pricePerKg: row.price_per_kg,
  }));
}

/** The price of one category at `at`, or null when none was in effect yet. */
export async function priceAt(
  db: Db,
  bankSampahId: string,
  categoryId: string,
  at: Date,
): Promise<number | null> {
  const { rows } = await q<{ price_per_kg: number }>(
    db,
    `SELECT price_per_kg FROM prices
     WHERE bank_sampah_id = $1 AND category_id = $2 AND effective_from <= $3
     ORDER BY effective_from DESC LIMIT 1`,
    [bankSampahId, categoryId, at],
  );
  return rows[0]?.price_per_kg ?? null;
}
