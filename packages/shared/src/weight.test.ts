import { describe, expect, it } from 'vitest';
import { formatWeight, parseWeightInput } from './weight';

describe('parseWeightInput', () => {
  it('accepts a comma or a dot as the decimal separator', () => {
    expect(parseWeightInput('2,5')).toBe(25);
    expect(parseWeightInput('2.5')).toBe(25);
    expect(parseWeightInput('3')).toBe(30);
    expect(parseWeightInput(' 12,0 kg ')).toBe(120);
    expect(parseWeightInput('0,1')).toBe(1);
  });

  it('refuses more than one decimal, negatives and other text', () => {
    expect(parseWeightInput('2,55')).toBeNull();
    expect(parseWeightInput('1.250')).toBeNull();
    expect(parseWeightInput('-1')).toBeNull();
    expect(parseWeightInput('')).toBeNull();
    expect(parseWeightInput('dua')).toBeNull();
  });
});

describe('formatWeight', () => {
  it('always shows one decimal with a comma', () => {
    expect(formatWeight(25)).toBe('2,5 kg');
    expect(formatWeight(30)).toBe('3,0 kg');
    expect(formatWeight(0)).toBe('0,0 kg');
  });
});
