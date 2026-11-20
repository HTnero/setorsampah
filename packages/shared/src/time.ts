/**
 * Local time for bank sampah (DESIGN 4.1). Indonesia has no daylight saving time, so each
 * zone is a fixed offset from UTC and no time zone database is needed.
 */

export const BANK_TIME_ZONES = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'] as const;
export type BankTimeZone = (typeof BANK_TIME_ZONES)[number];

const OFFSET_MINUTES: Record<BankTimeZone, number> = {
  'Asia/Jakarta': 7 * 60,
  'Asia/Makassar': 8 * 60,
  'Asia/Jayapura': 9 * 60,
};

export const TIME_ZONE_LABEL: Record<BankTimeZone, string> = {
  'Asia/Jakarta': 'WIB',
  'Asia/Makassar': 'WITA',
  'Asia/Jayapura': 'WIT',
};

const DAY_NAMES = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{2}):(\d{2})$/;

const pad = (n: number): string => String(n).padStart(2, '0');

/** The instant moved by the zone's offset, to be read with the getUTC* methods. */
function shifted(instant: Date, tz: BankTimeZone): Date {
  return new Date(instant.getTime() + OFFSET_MINUTES[tz] * 60_000);
}

function parseDate(date: string): [number, number, number] {
  const m = DATE_PATTERN.exec(date);
  if (!m) throw new RangeError(`expected a date as YYYY-MM-DD, got "${date}"`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** The local calendar date, as YYYY-MM-DD. */
export function localDate(instant: Date, tz: BankTimeZone): string {
  const d = shifted(instant, tz);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** The local time of day, as HH:MM. */
export function localTime(instant: Date, tz: BankTimeZone): string {
  const d = shifted(instant, tz);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** The instant of a local date and time. */
export function zonedToUtc(date: string, time: string, tz: BankTimeZone): Date {
  const [year, month, day] = parseDate(date);
  const t = TIME_PATTERN.exec(time);
  if (!t) throw new RangeError(`expected a time as HH:MM, got "${time}"`);
  const utc = Date.UTC(year, month - 1, day, Number(t[1]), Number(t[2]));
  return new Date(utc - OFFSET_MINUTES[tz] * 60_000);
}

/** ISO weekday of a calendar date: Monday = 1 … Sunday = 7. */
export function isoWeekday(date: string): number {
  const [year, month, day] = parseDate(date);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

export function addDays(date: string, days: number): string {
  const [year, month, day] = parseDate(date);
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** "Sab, 14 Nov · 08.00–10.00 WIB" (DESIGN 10.6). */
export function formatWindow(
  start: Date,
  end: Date,
  tz: BankTimeZone,
  options: { withZone?: boolean } = {},
): string {
  const s = shifted(start, tz);
  const e = shifted(end, tz);
  const day = DAY_NAMES[s.getUTCDay()] ?? '';
  const month = MONTH_NAMES[s.getUTCMonth()] ?? '';
  const hours = (d: Date) => `${pad(d.getUTCHours())}.${pad(d.getUTCMinutes())}`;
  const zone = options.withZone ? ` ${TIME_ZONE_LABEL[tz]}` : '';
  return `${day}, ${s.getUTCDate()} ${month} · ${hours(s)}–${hours(e)}${zone}`;
}

/** Age in whole years on a given local date (both YYYY-MM-DD). */
export function ageOn(dateOfBirth: string, today: string): number {
  const [birthYear, birthMonth, birthDay] = parseDate(dateOfBirth);
  const [year, month, day] = parseDate(today);
  let age = year - birthYear;
  if (month < birthMonth || (month === birthMonth && day < birthDay)) age -= 1;
  return age;
}

/** Under 18 on the given local date (PRD 3.1: a minor needs a guardian). */
export function isMinor(dateOfBirth: string, today: string): boolean {
  return ageOn(dateOfBirth, today) < 18;
}
