/**
 * Status and type values used by the API, the web app and the database. The database
 * CHECK lists in db/migrations/0002_core_schema.sql must match these arrays.
 */

export const PICKUP_STATUSES = [
  'requested',
  'assigned',
  'en_route',
  'arrived',
  'awaiting_confirmation',
  'completed',
  'cancelled',
  'failed',
  'expired',
] as const;
export type PickupStatus = (typeof PICKUP_STATUSES)[number];

export const OPEN_PICKUP_STATUSES = [
  'requested',
  'assigned',
  'en_route',
  'arrived',
  'awaiting_confirmation',
] as const satisfies readonly PickupStatus[];

export const FINAL_PICKUP_STATUSES = [
  'completed',
  'cancelled',
  'failed',
  'expired',
] as const satisfies readonly PickupStatus[];

export const PAYOUT_STATUSES = ['requested', 'paid', 'received', 'cancelled'] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export const PAYOUT_METHODS = ['cash', 'ewallet', 'bank'] as const;
export type PayoutMethod = (typeof PAYOUT_METHODS)[number];

export const LEDGER_ENTRY_TYPES = [
  'pickup_credit',
  'pickup_fee',
  'owed_offset',
  'payout_reserve',
  'payout_release',
  'payout_paid',
  'payout_unpaid',
  'adjustment',
] as const;
export type LedgerEntryType = (typeof LEDGER_ENTRY_TYPES)[number];

export const LEDGER_BUCKETS = ['available', 'reserved', 'owed'] as const;
export type LedgerBucket = (typeof LEDGER_BUCKETS)[number];

export const ACTOR_ROLES = ['depositor', 'collector', 'operator', 'admin', 'system'] as const;
export type ActorRole = (typeof ACTOR_ROLES)[number];

export function isOpenPickupStatus(status: PickupStatus): boolean {
  return (OPEN_PICKUP_STATUSES as readonly PickupStatus[]).includes(status);
}
