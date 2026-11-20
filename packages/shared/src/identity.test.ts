import { describe, expect, it } from 'vitest';
import { maskPhone, normalizePhone, pinProblem } from './identity';
import { ageOn, isMinor } from './time';

describe('normalizePhone', () => {
  it('accepts the usual ways of writing an Indonesian mobile number', () => {
    expect(normalizePhone('081234567890')).toBe('+6281234567890');
    expect(normalizePhone('0812-3456-7890')).toBe('+6281234567890');
    expect(normalizePhone('62 812 3456 7890')).toBe('+6281234567890');
    expect(normalizePhone('+62 (812) 3456.7890')).toBe('+6281234567890');
  });

  it('refuses landlines, foreign numbers and nonsense', () => {
    expect(normalizePhone('0215551234')).toBeNull(); // Jakarta landline
    expect(normalizePhone('+6591234567')).toBeNull(); // Singapore
    expect(normalizePhone('0812')).toBeNull();
    expect(normalizePhone('halo')).toBeNull();
  });
});

describe('maskPhone', () => {
  it('shows the first four and last four digits', () => {
    expect(maskPhone('+6281234567890')).toBe('0812••••7890');
  });
});

describe('pinProblem (AUTH-3, PRD 8.1)', () => {
  it('refuses 123456, 111111 and other easy PINs', () => {
    expect(pinProblem('123456')).toBe('sequence');
    expect(pinProblem('987654')).toBe('sequence');
    expect(pinProblem('111111')).toBe('repeated');
    expect(pinProblem('121212')).toBe('common');
  });

  it('refuses anything that is not six digits', () => {
    expect(pinProblem('12345')).toBe('format');
    expect(pinProblem('12345a')).toBe('format');
    expect(pinProblem('1234567')).toBe('format');
  });

  it('accepts an ordinary PIN', () => {
    expect(pinProblem('482916')).toBeNull();
    expect(pinProblem('135792')).toBeNull();
  });
});

describe('age', () => {
  it('counts whole years, turning over on the birthday', () => {
    expect(ageOn('2008-11-20', '2026-11-19')).toBe(17);
    expect(ageOn('2008-11-20', '2026-11-20')).toBe(18);
    expect(isMinor('2008-11-21', '2026-11-20')).toBe(true);
    expect(isMinor('1990-05-01', '2026-11-20')).toBe(false);
  });
});
