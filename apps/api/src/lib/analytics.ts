import type { ActorRole } from '@setorsampah/shared';
import { q, type Db } from '../db/tx';

/**
 * Product events for the success metrics (PRD ANL-1, DESIGN 11). Events must never hold
 * names, phone numbers or account details, so a property whose name looks personal is
 * refused before anything is written.
 */
export interface AnalyticsEvent {
  name: string;
  bankSampahId?: string | null;
  actorRole?: ActorRole | null;
  /** When it happened by the app's clock; defaults to the database's time. */
  at?: Date;
  properties?: Record<string, unknown>;
}

const PERSONAL_WORDS = new Set([
  'name',
  'phone',
  'email',
  'address',
  'account',
  'holder',
  'pin',
  'otp',
  'code',
  'password',
]);

/** "accountNumber" and "account_number" both give ["account", "number"]. */
function words(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function findPersonalKeys(value: unknown, path = ''): string[] {
  if (value === null || typeof value !== 'object') return [];
  if (Array.isArray(value))
    return value.flatMap((item, i) => findPersonalKeys(item, `${path}[${i}]`));
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => {
    const here = path ? `${path}.${key}` : key;
    const own = words(key).some((word) => PERSONAL_WORDS.has(word)) ? [here] : [];
    return [...own, ...findPersonalKeys(child, here)];
  });
}

export async function recordEvent(db: Db, event: AnalyticsEvent): Promise<void> {
  const properties = event.properties ?? {};
  const personal = findPersonalKeys(properties);
  if (personal.length > 0) {
    throw new Error(
      `analytics event "${event.name}" has properties that may hold personal data: ${personal.join(', ')}`,
    );
  }
  await q(
    db,
    `INSERT INTO analytics_events (name, bank_sampah_id, actor_role, properties, at)
     VALUES ($1, $2, $3, $4, COALESCE($5::timestamptz, now()))`,
    [
      event.name,
      event.bankSampahId ?? null,
      event.actorRole ?? null,
      JSON.stringify(properties),
      event.at ?? null,
    ],
  );
}
