/** Stage 1.4: who may do what (PRD 3.2, 8.4, 8.7). */
import { describe, expect, it } from 'vitest';
import { ForbiddenError } from './errors';
import { authorize, can, PERMISSIONS, type Action, type Actor } from './policy';

const BANK_A = 'bank-a';
const BANK_B = 'bank-b';
const depositor: Actor = { userId: 'dep-1', role: 'depositor' };
const collector: Actor = { userId: 'col-1', role: 'collector', bankSampahId: BANK_A };
const operatorA: Actor = { userId: 'op-a', role: 'operator', bankSampahId: BANK_A };
const admin: Actor = { userId: 'adm-1', role: 'admin' };

describe('depositors', () => {
  it('act only on their own pickups, balances and payouts', () => {
    expect(can(depositor, 'pickup.view', { ownerId: 'dep-1' })).toBe(true);
    expect(can(depositor, 'pickup.view', { ownerId: 'dep-2' })).toBe(false);
    expect(can(depositor, 'payout.request', { ownerId: 'dep-1' })).toBe(true);
    expect(can(depositor, 'balance.view', {})).toBe(false);
  });

  it("can't do staff work", () => {
    expect(can(depositor, 'pickup.assign', { bankSampahId: BANK_A })).toBe(false);
    expect(can(depositor, 'payout.mark', { bankSampahId: BANK_A })).toBe(false);
  });
});

describe('collectors', () => {
  it('see and work only the pickups assigned to them', () => {
    expect(can(collector, 'pickup.collect', { assigneeId: 'col-1', bankSampahId: BANK_A })).toBe(
      true,
    );
    expect(can(collector, 'pickup.collect', { assigneeId: 'col-2', bankSampahId: BANK_A })).toBe(
      false,
    );
    expect(can(collector, 'pickup.view', { bankSampahId: BANK_A })).toBe(false);
  });
});

describe('operators', () => {
  it("act on their own bank sampah's data only (PRD 8.7)", () => {
    expect(can(operatorA, 'pickup.assign', { bankSampahId: BANK_A })).toBe(true);
    expect(can(operatorA, 'pickup.assign', { bankSampahId: BANK_B })).toBe(false);
    expect(can(operatorA, 'payout.view', { bankSampahId: BANK_B })).toBe(false);
  });

  it('have no way to confirm a weighing on a depositor’s behalf (PRD 8.4)', () => {
    expect(can(operatorA, 'pickup.confirm', { ownerId: 'dep-1', bankSampahId: BANK_A })).toBe(
      false,
    );
    expect(can(admin, 'pickup.confirm', { ownerId: 'dep-1' })).toBe(false);
  });

  it('without a bank sampah, may do nothing scoped to one', () => {
    const lost: Actor = { userId: 'op-x', role: 'operator', bankSampahId: null };
    expect(can(lost, 'pickup.assign', { bankSampahId: null })).toBe(false);
  });
});

describe('platform admins', () => {
  it('manage bank sampah, adjust balances and reverse a mistaken Paid', () => {
    expect(can(admin, 'bank_sampah.manage')).toBe(true);
    expect(can(admin, 'balance.adjust')).toBe(true);
    expect(can(admin, 'payout.reverse_paid')).toBe(true);
    expect(can(operatorA, 'balance.adjust', { bankSampahId: BANK_A })).toBe(false);
  });

  it("don't mark payouts paid or record handovers; that is the operator's job", () => {
    expect(can(admin, 'payout.mark', { bankSampahId: BANK_A })).toBe(false);
    expect(can(admin, 'handover.record', { bankSampahId: BANK_A })).toBe(false);
  });
});

describe('authorize', () => {
  it('throws a 403 error with the action named', () => {
    expect(() => authorize(depositor, 'audit.view')).toThrow(ForbiddenError);
    try {
      authorize(depositor, 'audit.view');
    } catch (err) {
      expect(err).toMatchObject({
        statusCode: 403,
        code: 'FORBIDDEN',
        details: { action: 'audit.view' },
      });
    }
  });

  it('every action allows at least one role', () => {
    for (const action of Object.keys(PERMISSIONS) as Action[]) {
      expect(Object.keys(PERMISSIONS[action]).length, action).toBeGreaterThan(0);
    }
  });
});
