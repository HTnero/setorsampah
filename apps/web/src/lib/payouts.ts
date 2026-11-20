/** Balances, payouts and handover as the app shows them (PRD 4.5 to 4.7, 5.9 to 5.11). */
import type { MessageKey } from './i18n';

export type PayoutMethod = 'cash' | 'ewallet' | 'bank';
export type PayoutStatus = 'requested' | 'paid' | 'received' | 'cancelled';

export const METHOD_LABEL: Record<PayoutMethod, MessageKey> = {
  cash: 'payout.cash',
  ewallet: 'payout.ewallet',
  bank: 'payout.bank',
};

export const PAYOUT_STATUS: Record<
  PayoutStatus,
  { label: MessageKey; tone: 'warning' | 'success' | 'danger' | '' }
> = {
  requested: { label: 'saldo.status_requested', tone: 'warning' },
  paid: { label: 'saldo.status_paid', tone: 'success' },
  received: { label: 'saldo.status_received', tone: 'success' },
  cancelled: { label: 'saldo.status_cancelled', tone: '' },
};

export interface PayoutAccountView {
  type: 'ewallet' | 'bank';
  providerOrBank: string;
  holderName: string;
  accountMasked: string;
  accountNumber?: string;
}

export interface Payout {
  id: string;
  bankSampah: { id: string; name: string };
  amount: number;
  method: PayoutMethod;
  status: PayoutStatus;
  disputed: boolean;
  account: PayoutAccountView | null;
  paidAt: string | null;
  transferDate: string | null;
  transferReference: string | null;
  hasSlip: boolean;
  receivedAt: string | null;
  receivedSource: 'depositor' | 'auto' | null;
  cancelReason: string | null;
  createdAt: string;
}

export interface OpsPayout extends Payout {
  depositorName: string;
  depositorPhoneMasked?: string | null;
  ageDays?: number;
}

export interface Balance {
  bankSampah: { id: string; name: string };
  available: number;
  reserved: number;
  owed: number;
  minPayout: number;
  payoutMethods: PayoutMethod[];
  payoutNote: string | null;
  payouts: Payout[];
}

export interface LedgerEntry {
  id: number;
  type: string;
  bucket: 'available' | 'reserved' | 'owed';
  amount: number;
  balanceAfter: number;
  reference: { type: string; id: string };
  reason: string | null;
  createdAt: string;
}

/** What each ledger entry means to the depositor (BAL-4). */
export const ENTRY_LABEL: Record<string, MessageKey> = {
  pickup_credit: 'saldo.entry_pickup_credit',
  pickup_fee: 'saldo.entry_pickup_fee',
  owed_offset: 'saldo.entry_owed_offset',
  payout_reserve: 'saldo.entry_payout_reserve',
  payout_release: 'saldo.entry_payout_release',
  payout_paid: 'saldo.entry_payout_paid',
  payout_unpaid: 'saldo.entry_payout_unpaid',
  adjustment: 'saldo.entry_adjustment',
};

/**
 * The entries that make up the available balance, so each row's running balance follows
 * from the one below it. Money leaving a held request shows on the request itself.
 */
export function availableEntries(entries: readonly LedgerEntry[]): LedgerEntry[] {
  return entries.filter((entry) => entry.bucket === 'available');
}

/** "50000", "50.000" or "Rp 50.000" typed by a person, in whole rupiah; null if not a number. */
export function parseRupiah(input: string): number | null {
  const digits = input.replace(/^\s*rp\s*/i, '').replace(/[.\s]/g, '');
  if (!/^\d{1,9}$/.test(digits)) return null;
  return Number(digits);
}

/** "-10.000", "−10000" or "+625": a signed whole-rupiah adjustment; null if not a number. */
export function parseSignedRupiah(input: string): number | null {
  const text = input.trim().replace(/^[−–]/, '-');
  const negative = text.startsWith('-');
  const amount = parseRupiah(text.replace(/^[+-]\s*/, ''));
  if (amount === null || amount === 0) return null;
  return negative ? -amount : amount;
}

export interface HandoverLine {
  categoryId: string;
  name: string;
  expectedHg: number;
  receivedHg: number | null;
  varianceHg: number | null;
  variancePercent: number | null;
  noteRequired: boolean;
}

export interface Handover {
  id: string;
  collector: { id: string; name: string };
  status: 'open' | 'received';
  note: string | null;
  needsNote: boolean;
  createdAt: string;
  completedAt: string | null;
  lines: HandoverLine[];
  pickups: Array<{ id: string; status: string; returned: boolean; address: string | null }>;
}

/** HAND-4: more than 5% off what was expected. Mirrors the API's rule. */
export const VARIANCE_NOTE_PERCENT = 5;

export function variance(
  expectedHg: number,
  receivedHg: number,
): { hg: number; percent: number | null; needsNote: boolean } {
  const hg = receivedHg - expectedHg;
  if (expectedHg === 0) return { hg, percent: null, needsNote: receivedHg > 0 };
  return {
    hg,
    percent: Math.round((hg / expectedHg) * 1000) / 10,
    needsNote: Math.abs(hg) * 100 > VARIANCE_NOTE_PERCENT * expectedHg,
  };
}

/** "−1,5 kg (−7,5%)": signed, with a real minus sign and a decimal comma. */
export function formatVariance(hg: number, percent: number | null): string {
  const sign = hg > 0 ? '+' : hg < 0 ? '−' : '';
  const kg = `${sign}${(Math.abs(hg) / 10).toFixed(1).replace('.', ',')} kg`;
  if (percent === null) return kg;
  const pct = `${percent > 0 ? '+' : percent < 0 ? '−' : ''}${Math.abs(percent).toFixed(1).replace('.', ',')}%`;
  return `${kg} (${pct})`;
}

/** "18 Nov 2026" in WIB. */
export function shortDate(iso: string, timeZone = 'Asia/Jakarta'): string {
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  }).format(new Date(iso));
}

/** Today's date in WIB as YYYY-MM-DD, for a transfer date field. */
export function todayWib(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(now);
}
