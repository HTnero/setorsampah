import { ForbiddenError } from './errors';

/**
 * Who may do what (PRD 3.2, DESIGN 7.1). Every staff and depositor endpoint calls
 * `authorize` before touching data; this table is the only place the rules live.
 *
 * Scopes:
 * - own:      the resource belongs to the actor (their pickup, balance or payout)
 * - assigned: the pickup is assigned to the actor (collectors)
 * - bank:     the resource belongs to the actor's bank sampah (operators)
 * - any:      no restriction (platform admins)
 */
export type SessionRole = 'depositor' | 'collector' | 'operator' | 'admin';
type Scope = 'own' | 'assigned' | 'bank' | 'any';
type Rule = Partial<Record<SessionRole, Scope>>;

export interface Actor {
  userId: string;
  role: SessionRole;
  /** The bank sampah of a collector or operator. */
  bankSampahId?: string | null;
}

export interface Resource {
  ownerId?: string | null;
  assigneeId?: string | null;
  bankSampahId?: string | null;
}

export const PERMISSIONS = {
  'pickup.book': { depositor: 'own' },
  'pickup.view': { depositor: 'own', collector: 'assigned', operator: 'bank', admin: 'any' },
  'pickup.cancel_own': { depositor: 'own' },
  // Only the depositor confirms a weighing; nobody may confirm on their behalf (PRD 3.2).
  'pickup.confirm': { depositor: 'own' },
  'pickup.collect': { collector: 'assigned' },
  'pickup.assign': { operator: 'bank', admin: 'any' },
  'pickup.cancel': { operator: 'bank', admin: 'any' },
  'balance.view': { depositor: 'own', admin: 'any' },
  'balance.adjust': { admin: 'any' },
  'payout.request': { depositor: 'own' },
  'payout.confirm_received': { depositor: 'own' },
  'payout.view': { depositor: 'own', operator: 'bank', admin: 'any' },
  'payout.mark': { operator: 'bank' },
  'payout.create_on_behalf': { admin: 'any' },
  'payout.reverse_paid': { admin: 'any' },
  'settings.manage': { operator: 'bank', admin: 'any' },
  'collectors.manage': { operator: 'bank', admin: 'any' },
  'handover.record': { operator: 'bank' },
  'pin_reset.approve': { operator: 'bank', admin: 'any' },
  'bank_sampah.manage': { admin: 'any' },
  'catalog.manage': { admin: 'any' },
  'dispute.open': { depositor: 'own' },
  'dispute.respond': { operator: 'bank' },
  'dispute.decide': { admin: 'any' },
  'user.suspend': { admin: 'any' },
  'audit.view': { admin: 'any' },
} as const satisfies Record<string, Rule>;

export type Action = keyof typeof PERMISSIONS;

export function can(actor: Actor, action: Action, resource: Resource = {}): boolean {
  const rule: Rule = PERMISSIONS[action];
  const scope = rule[actor.role];
  switch (scope) {
    case undefined:
      return false;
    case 'any':
      return true;
    case 'own':
      return Boolean(resource.ownerId) && resource.ownerId === actor.userId;
    case 'assigned':
      return Boolean(resource.assigneeId) && resource.assigneeId === actor.userId;
    case 'bank':
      return Boolean(actor.bankSampahId) && resource.bankSampahId === actor.bankSampahId;
  }
}

/** Throws a 403 error unless the actor may perform the action on the resource. */
export function authorize(actor: Actor, action: Action, resource: Resource = {}): void {
  if (!can(actor, action, resource)) throw new ForbiddenError({ action });
}
