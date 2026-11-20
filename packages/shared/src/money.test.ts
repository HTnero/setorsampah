import { describe, expect, it } from 'vitest';
import { chargedFee, formatRupiah, grossTotal, netCredit, subtotal } from './money';

describe('PRD 8.4: weights, prices and the pickup fee', () => {
  it('computes the worked example: 2,5 kg × 3.000 and 1,3 kg × 1.250, fee 2.000', () => {
    expect(subtotal(25, 3000)).toBe(7500);
    expect(subtotal(13, 1250)).toBe(1625);
    const gross = grossTotal([
      { weightHg: 25, pricePerKg: 3000 },
      { weightHg: 13, pricePerKg: 1250 },
    ]);
    expect(gross).toBe(9125);
    expect(netCredit(gross, 2000)).toBe(7125);
  });

  it('credits Rp 0 when the gross is below the fee, and charges only the gross', () => {
    expect(netCredit(1500, 2000)).toBe(0);
    expect(chargedFee(1500, 2000)).toBe(1500);
  });

  it('allows a fee of Rp 0', () => {
    expect(netCredit(9125, 0)).toBe(9125);
  });
});

describe('subtotal', () => {
  it('rounds down to the whole rupiah (WEIGH-3)', () => {
    expect(subtotal(7, 1255)).toBe(878); // 878,5
    expect(subtotal(1, 9)).toBe(0); // 0,9
  });

  it('refuses fractions and negative values', () => {
    expect(() => subtotal(2.5, 3000)).toThrow(RangeError);
    expect(() => subtotal(-1, 3000)).toThrow(RangeError);
    expect(() => subtotal(10, -1)).toThrow(RangeError);
  });
});

describe('formatRupiah', () => {
  it('uses a dot as the thousands separator', () => {
    expect(formatRupiah(0)).toBe('Rp 0');
    expect(formatRupiah(999)).toBe('Rp 999');
    expect(formatRupiah(7125)).toBe('Rp 7.125');
    expect(formatRupiah(1250000)).toBe('Rp 1.250.000');
    expect(formatRupiah(-2000)).toBe('-Rp 2.000');
  });
});
