import type { ActorRole } from '@setorsampah/shared';
import { q, type Db } from '../db/tx';

/**
 * One row per staff action that changes prices, fees, balances, payouts, users or
 * settings, with the values before and after (PRD ADM-5). Write it in the same
 * transaction as the change. The table is append-only.
 */
export interface AuditEntry {
  actorId: string | null;
  actorRole: ActorRole;
  action: string;
  targetType: string;
  targetId: string;
  before?: unknown;
  after?: unknown;
}

const json = (value: unknown): string | null =>
  value === undefined ? null : JSON.stringify(value);

export async function writeAudit(db: Db, entry: AuditEntry): Promise<void> {
  await q(
    db,
    `INSERT INTO audit_log (actor_id, actor_role, action, target_type, target_id, before, after)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      entry.actorId,
      entry.actorRole,
      entry.action,
      entry.targetType,
      entry.targetId,
      json(entry.before),
      json(entry.after),
    ],
  );
}
