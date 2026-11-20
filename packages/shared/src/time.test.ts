import { describe, expect, it } from 'vitest';
import { addDays, formatWindow, isoWeekday, localDate, localTime, zonedToUtc } from './time';

describe('local time for bank sampah', () => {
  it('converts a local WIB time to UTC and back', () => {
    const start = zonedToUtc('2026-11-14', '08:00', 'Asia/Jakarta');
    expect(start.toISOString()).toBe('2026-11-14T01:00:00.000Z');
    expect(localDate(start, 'Asia/Jakarta')).toBe('2026-11-14');
    expect(localTime(start, 'Asia/Jakarta')).toBe('08:00');
  });

  it('uses the right offset for WITA and WIT', () => {
    expect(zonedToUtc('2026-11-14', '08:00', 'Asia/Makassar').toISOString()).toBe(
      '2026-11-14T00:00:00.000Z',
    );
    expect(zonedToUtc('2026-11-14', '08:00', 'Asia/Jayapura').toISOString()).toBe(
      '2026-11-13T23:00:00.000Z',
    );
  });

  it('rolls the local date over at local midnight', () => {
    expect(localDate(new Date('2026-11-13T16:59:00Z'), 'Asia/Jakarta')).toBe('2026-11-13');
    expect(localDate(new Date('2026-11-13T17:00:00Z'), 'Asia/Jakarta')).toBe('2026-11-14');
  });

  it('knows the ISO weekday and adds days across months', () => {
    expect(isoWeekday('2026-11-14')).toBe(6); // Saturday
    expect(isoWeekday('2026-11-15')).toBe(7); // Sunday
    expect(addDays('2026-11-28', 7)).toBe('2026-12-05');
  });
});

describe('formatWindow', () => {
  it('formats a window as DESIGN 10.6 shows it', () => {
    const start = zonedToUtc('2026-11-14', '08:00', 'Asia/Jakarta');
    const end = zonedToUtc('2026-11-14', '10:00', 'Asia/Jakarta');
    expect(formatWindow(start, end, 'Asia/Jakarta')).toBe('Sab, 14 Nov · 08.00–10.00');
    expect(formatWindow(start, end, 'Asia/Jakarta', { withZone: true })).toBe(
      'Sab, 14 Nov · 08.00–10.00 WIB',
    );
  });
});
