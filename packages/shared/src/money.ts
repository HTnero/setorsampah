/**
 * Rupiah arithmetic (PRD PRICE-8, WEIGH-3; DESIGN 5.2). Amounts are whole rupiah and
 * weights are whole tenths of a kilogram ("hg"), so every calculation is exact.
 */

function assertWhole(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a whole number of 0 or more, got ${value}`);
  }
}

/** Weight × price per kg, rounded down to the whole rupiah (WEIGH-3). */
export function subtotal(weightHg: number, pricePerKg: number): number {
  assertWhole(weightHg, 'weightHg');
  assertWhole(pricePerKg, 'pricePerKg');
  return Math.floor((weightHg * pricePerKg) / 10);
}

export interface PricedWeight {
  weightHg: number;
  pricePerKg: number;
}

export function grossTotal(items: readonly PricedWeight[]): number {
  return items.reduce((sum, item) => sum + subtotal(item.weightHg, item.pricePerKg), 0);
}

/** The part of the pickup fee actually charged: never more than the gross (DESIGN D-3). */
export function chargedFee(gross: number, fee: number): number {
  assertWhole(gross, 'gross');
  assertWhole(fee, 'fee');
  return Math.min(fee, gross);
}

/** Net credit = gross − fee, floored at Rp 0 (PRICE-8). */
export function netCredit(gross: number, fee: number): number {
  return gross - chargedFee(gross, fee);
}

/** "Rp 7.125": dot as the thousands separator, no decimals (DESIGN 10.6). */
export function formatRupiah(amount: number): string {
  if (!Number.isSafeInteger(amount)) throw new RangeError(`not a whole rupiah amount: ${amount}`);
  const digits = Math.abs(amount)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${amount < 0 ? '-' : ''}Rp ${digits}`;
}
