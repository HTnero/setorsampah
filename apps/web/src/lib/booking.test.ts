import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { dayChip, estimate, formatKg, parseKg, STATUS, windowLabel } from './booking';
import { errorText } from './errors';
import { id } from './i18n/id';

describe('weights (DESIGN 10.1, 10.6)', () => {
  it('writes tenths of a kilogram with a decimal comma', () => {
    expect(formatKg(25)).toBe('2,5 kg');
    expect(formatKg(30)).toBe('3 kg');
    expect(formatKg(0)).toBe('0 kg');
  });

  it('reads "2,5" and "2.5" alike, and refuses anything else', () => {
    expect(parseKg('2,5')).toBe(25);
    expect(parseKg(' 2.5 ')).toBe(25);
    expect(parseKg('3')).toBe(30);
    for (const bad of ['', 'dua', '2,55', '-1', '1,2,3']) expect(parseKg(bad), bad).toBeNull();
  });

  it('estimates subtotals as the server does (PRD 8.4)', () => {
    expect(estimate(25, 3000)).toBe(7500);
    expect(estimate(13, 1250)).toBe(1625);
  });
});

describe('dates and windows', () => {
  it('labels a window in the bank sampah time zone', () => {
    expect(windowLabel('2026-11-21T01:00:00.000Z', '2026-11-21T03:00:00.000Z')).toBe(
      'Sab, 21 Nov · 08.00–10.00',
    );
    expect(
      windowLabel('2026-11-21T00:00:00.000Z', '2026-11-21T02:00:00.000Z', 'Asia/Makassar'),
    ).toBe('Sab, 21 Nov · 08.00–10.00');
  });

  it('labels a day chip', () => {
    expect(dayChip('2026-11-21')).toBe('Sab 21');
    expect(dayChip('2026-11-23')).toBe('Sen 23');
  });
});

describe('statuses (DESIGN 10.4)', () => {
  it('has a Bahasa label and a hint for every status', () => {
    for (const entry of Object.values(STATUS)) {
      expect(id[entry.label]).toBeTruthy();
      expect(id[entry.hint]).toBeTruthy();
    }
    expect(id[STATUS.en_route.label]).toBe('Dalam perjalanan');
  });
});

describe('booking errors', () => {
  it('says the minimum weight', () => {
    const err = new ApiError(400, 'BELOW_MINIMUM_WEIGHT', 'booking.below_minimum', {
      minWeightHg: 30,
      totalHg: 25,
    });
    expect(errorText(err)).toBe('Total perkiraan berat minimal 3 kg.');
  });

  it('keeps the input when a window has just filled (PRD 7.1)', () => {
    expect(errorText(new ApiError(409, 'WINDOW_FULL', 'booking.window_full'))).toContain(
      'isian Anda tidak hilang',
    );
  });
});
