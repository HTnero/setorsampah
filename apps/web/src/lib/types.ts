/** Shapes the identity API returns (apps/api/src/identity). */

export type Mode = 'depositor' | 'collector' | 'operator' | 'admin';

export type UserStatus = 'active' | 'pending_guardian_consent' | 'suspended' | 'deleted';

/** What GET /v1/me and every sign-in step return about the signed-in user. */
export interface Me {
  id: string;
  name: string;
  phoneMasked: string | null;
  status: UserStatus;
  mode: Mode;
  modes: Mode[];
  bankSampahId: string | null;
  hasPin: boolean;
  isMinor: boolean;
  guardianConsent: 'pending' | 'given' | 'withdrawn' | null;
}

export interface OtpChallenge {
  challengeId: string;
  channel: 'whatsapp' | 'sms';
  expiresAt: string;
  resendAfter: string;
  phoneMasked?: string;
}

export type OtpVerifyResult =
  { next: 'register' | 'pin' | 'set_pin'; proof: string } | { next: 'done'; me: Me };

export interface SignedIn {
  next: 'done' | 'address';
  me: Me;
}

export type PinResetResult =
  | { route: 'direct' }
  | {
      route: 'operator_approval';
      status: 'pending' | 'approved';
      bankSampah: Array<{ id: string; name: string }>;
    };

export interface GuardianInvite {
  depositorFirstName: string;
  guardianPhoneMasked: string;
  status: 'pending' | 'given' | 'withdrawn';
  expiresAt: string | null;
}

export interface PinResetRequest {
  id: string;
  name: string;
  phoneMasked: string | null;
  createdAt: string;
}
