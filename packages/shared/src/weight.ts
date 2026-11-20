/**
 * Weights are stored and calculated as whole tenths of a kilogram ("hg"): 2,5 kg = 25.
 * Collectors type weights to one decimal place (WEIGH-1), with a comma or a dot.
 */

const WEIGHT_INPUT = /^\s*(\d{1,4})(?:[.,](\d))?\s*(?:kg)?\s*$/i;

/** Parses "2,5", "2.5", "3" or "2,5 kg" into tenths of a kilogram; null if not valid. */
export function parseWeightInput(input: string): number | null {
  const match = WEIGHT_INPUT.exec(input);
  if (!match) return null;
  const whole = Number(match[1] ?? '0');
  const tenths = match[2] === undefined ? 0 : Number(match[2]);
  return whole * 10 + tenths;
}

/** "2,5 kg" (comma as the decimal separator, always one decimal; DESIGN 10.6). */
export function formatWeight(weightHg: number): string {
  if (!Number.isSafeInteger(weightHg) || weightHg < 0) {
    throw new RangeError(`weight must be whole tenths of a kilogram, got ${weightHg}`);
  }
  return `${Math.floor(weightHg / 10)},${weightHg % 10} kg`;
}
