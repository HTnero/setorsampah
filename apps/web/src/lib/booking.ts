/** Booking data from the API and how the app shows it (DESIGN 10.4, 10.6). */
import { formatRupiah, formatWindow, isoWeekday, type BankTimeZone } from '@setorsampah/shared';
import type { MessageKey } from './i18n';

export { formatRupiah };

export type PickupStatus =
  | 'requested'
  | 'assigned'
  | 'en_route'
  | 'arrived'
  | 'awaiting_confirmation'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'expired';

export const OPEN_STATUSES: readonly PickupStatus[] = [
  'requested',
  'assigned',
  'en_route',
  'arrived',
  'awaiting_confirmation',
];

export type WindowState = 'open' | 'full' | 'closed' | 'booking_closed';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Coverage {
  covered: boolean;
  banks: Array<{ id: string; name: string; distanceM: number }>;
}

export interface Address extends LatLng {
  text: string;
  landmark: string | null;
}

export interface AddressResponse {
  address: Address | null;
  coverage: Coverage;
}

export interface Category {
  id: string;
  code: string;
  name: string;
  icon: string | null;
  guidance: string | null;
  pricePerKg: number;
}

export interface PriceBank {
  id: string;
  name: string;
  pickupFee: number;
  minWeightHg: number;
  categories: Category[];
}

export interface PricesResponse {
  covered: boolean;
  banks: PriceBank[];
}

export interface TimeWindow {
  id: string;
  startAt: string;
  endAt: string;
  state: WindowState;
}

export interface WindowsResponse {
  date: string;
  dates: string[];
  bankSampah: { id: string; name: string; pickupFee: number; minWeightHg: number };
  fromNextNearest: boolean;
  windows: TimeWindow[];
}

export interface PickupItem {
  categoryId: string;
  name: string;
  estimatedHg: number | null;
  actualHg: number | null;
  pricePerKg: number | null;
  subtotal: number | null;
}

export interface Pickup {
  id: string;
  status: PickupStatus;
  version: number;
  bankSampah: { id: string; name: string; tz: string };
  window: { id: string; startAt: string; endAt: string };
  address: { text: string; landmark: string | null };
  items: PickupItem[];
  note: string | null;
  fee: number;
  estimateGross: number | null;
  gross: number | null;
  net: number | null;
  code: string | null;
  collector: { name: string; photoKey: string | null } | null;
  canCancel: boolean;
  attempt: number;
  cancelReason: string | null;
  cancelledByRole: string | null;
  createdAt: string;
}

export interface PickupSummary {
  id: string;
  status: PickupStatus;
  bankSampahName: string;
  window: { startAt: string; endAt: string };
  fee: number;
  estimateGross: number | null;
  gross: number | null;
  net: number | null;
  createdAt: string;
}

/** "2,5 kg" (DESIGN 10.6). Weights are whole tenths of a kilogram. */
export function formatKg(hg: number): string {
  const whole = Math.floor(hg / 10);
  const tenth = hg % 10;
  return `${whole}${tenth ? `,${tenth}` : ''} kg`;
}

/** Reads "2,5", "2.5" or "3" as tenths of a kilogram; null if it isn't a weight (DESIGN 10.1). */
export function parseKg(input: string): number | null {
  const match = /^(\d{1,4})(?:[.,](\d))?$/.exec(input.trim());
  if (!match) return null;
  return Number(match[1]) * 10 + Number(match[2] ?? 0);
}

/** Subtotal, rounded down to the rupiah, as the server computes it (WEIGH-3). */
export function estimate(hg: number, pricePerKg: number): number {
  return Math.floor((hg * pricePerKg) / 10);
}

type Tone = 'info' | 'warning' | 'success' | 'danger';

/** The same label everywhere for each status (DESIGN 10.4). */
export const STATUS: Record<PickupStatus, { label: MessageKey; tone: Tone; hint: MessageKey }> = {
  requested: { label: 'status.requested', tone: 'info', hint: 'status.requested_hint' },
  assigned: { label: 'status.assigned', tone: 'info', hint: 'status.assigned_hint' },
  en_route: { label: 'status.en_route', tone: 'info', hint: 'status.en_route_hint' },
  arrived: { label: 'status.arrived', tone: 'info', hint: 'status.arrived_hint' },
  awaiting_confirmation: {
    label: 'status.awaiting_confirmation',
    tone: 'warning',
    hint: 'status.awaiting_confirmation_hint',
  },
  completed: { label: 'status.completed', tone: 'success', hint: 'status.completed_hint' },
  cancelled: { label: 'status.cancelled', tone: 'danger', hint: 'status.cancelled_hint' },
  failed: { label: 'status.failed', tone: 'danger', hint: 'status.failed_hint' },
  expired: { label: 'status.expired', tone: 'danger', hint: 'status.expired_hint' },
};

export const WINDOW_STATE: Record<WindowState, MessageKey> = {
  open: 'window.open',
  full: 'window.full',
  closed: 'window.closed',
  booking_closed: 'window.booking_closed',
};

function zone(tz: string): BankTimeZone {
  return tz === 'Asia/Makassar' || tz === 'Asia/Jayapura' ? tz : 'Asia/Jakarta';
}

/** "Sab, 21 Nov · 08.00–10.00" in the bank sampah's time zone. */
export function windowLabel(startAt: string, endAt: string, tz = 'Asia/Jakarta'): string {
  return formatWindow(new Date(startAt), new Date(endAt), zone(tz));
}

const DAYS = ['', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

/** "Sab 21" for a YYYY-MM-DD date. */
export function dayChip(date: string): string {
  return `${DAYS[isoWeekday(date)] ?? ''} ${Number(date.slice(8, 10))}`;
}

export const WEEKDAYS: Array<{ value: number; label: MessageKey }> = [
  { value: 1, label: 'weekday.1' },
  { value: 2, label: 'weekday.2' },
  { value: 3, label: 'weekday.3' },
  { value: 4, label: 'weekday.4' },
  { value: 5, label: 'weekday.5' },
  { value: 6, label: 'weekday.6' },
  { value: 7, label: 'weekday.7' },
];
