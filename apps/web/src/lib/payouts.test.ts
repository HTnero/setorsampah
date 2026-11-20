import { describe, expect, it } from 'vitest';
import { id } from './i18n/id';
import {
  availableEntries,
  ENTRY_LABEL,
  formatVariance,
  METHOD_LABEL,
  PAYOUT_STATUS,
  parseRupiah,
  variance,
  type LedgerEntry,
} from './payouts';

describe('handover variance (HAND-3, HAND-4)', () => {
  it('shows 18,5 kg received of 20,0 kg as −1,5 kg (−7,5%) and asks for a note', () => {
    const v = variance(200, 185);
    expect(v).toEqual({ hg: -15, percent: -7.5, needsNote: true });
    expect(formatVariance(v.hg, v.percent)).toBe('−1,5 kg (−7,5%)');
  });

  it('needs no note at exactly 5%, and one just above it', () => {
    expect(variance(200, 190).needsNote).toBe(false);
    expect(variance(200, 189).needsNote).toBe(true);
    expect(variance(200, 211).needsNote).toBe(true);
  });

  it('asks for a note when something arrives that nobody expected', () => {
    expect(variance(0, 5)).toEqual({ hg: 5, percent: null, needsNote: true });
    expect(formatVariance(5, null)).toBe('+0,5 kg');
    expect(variance(0, 0).needsNote).toBe(false);
  });
});

describe('payout amounts', () => {
  it('reads rupiah as people type it', () => {
    expect(parseRupiah('50000')).toBe(50_000);
    expect(parseRupiah('50.000')).toBe(50_000);
    expect(parseRupiah('Rp 50.000')).toBe(50_000);
    for (const bad of ['', 'lima', '50,5', '-1']) expect(parseRupiah(bad), bad).toBeNull();
  });
});

describe('history', () => {
  it('builds the running balance from the available entries only', () => {
    const entry = (id: number, bucket: LedgerEntry['bucket']): LedgerEntry => ({
      id,
      type: 'payout_reserve',
      bucket,
      amount: 1,
      balanceAfter: 1,
      reference: { type: 'payout', id: 'x' },
      reason: null,
      createdAt: '2026-11-20T03:00:00Z',
    });
    expect(
      availableEntries([entry(2, 'reserved'), entry(1, 'available')]).map((e) => e.id),
    ).toEqual([1]);
  });

  it('has text for every label it uses', () => {
    for (const key of [
      ...Object.values(ENTRY_LABEL),
      ...Object.values(METHOD_LABEL),
      ...Object.values(PAYOUT_STATUS).map((s) => s.label),
    ]) {
      expect(id[key], key).toBeTruthy();
    }
  });
});
