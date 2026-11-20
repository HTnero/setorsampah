/** Disputes as the operator and admin screens show them (PRD 5.14). */
import type { MessageKey } from './i18n';

export interface Dispute {
  id: string;
  subject: { type: 'pickup' | 'payout'; id: string };
  bankSampah: { id: string; name: string };
  depositor: { id: string; name: string };
  reason: string;
  photos: number;
  operatorResponse: string | null;
  operatorRespondedAt: string | null;
  responseDueAt: string;
  resolutionDue: string;
  overdue: boolean;
  status: 'open' | 'decided';
  decision: 'upheld' | 'rejected' | null;
  decisionReason: string | null;
  adjustmentAmount: number | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface DisputeDetail extends Dispute {
  pickup?: {
    id: string;
    status: string;
    gross: number | null;
    fee: number;
    net: number | null;
    attempt: number;
    collectorName: string | null;
    submittedAt: string | null;
    completedAt: string | null;
    address: string | null;
  } | null;
  items?: Array<{
    attempt: number;
    name: string;
    estimatedHg: number | null;
    actualHg: number | null;
    pricePerKg: number | null;
    subtotal: number | null;
  }>;
  timeline?: Array<{
    from: string | null;
    to: string;
    actorRole: string;
    deviceTime: string | null;
    serverTime: string;
    location: { lat: number; lng: number } | null;
  }>;
  pickupPhotos?: Array<{ clientId: string; kind: string; stored: boolean }>;
  codes?: Array<{ mode: string; enteredAt: string; checkedAt: string; result: string }>;
  payout?: {
    id: string;
    amount: number;
    method: 'cash' | 'ewallet' | 'bank';
    status: string;
    requestedAt: string;
    paidAt: string | null;
    paidBy: string | null;
    transferDate: string | null;
    transferReference: string | null;
    hasSlip: boolean;
  } | null;
}

export const DISPUTE_STATUS: Record<
  Dispute['status'],
  { label: MessageKey; tone: 'warning' | 'success' }
> = {
  open: { label: 'dispute.status_open', tone: 'warning' },
  decided: { label: 'dispute.status_decided', tone: 'success' },
};
