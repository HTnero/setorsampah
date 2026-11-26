/**
 * Request rate limits (PRD 9, DESIGN 8.3): OTP, PIN, login and payout requests, kept per
 * IP address, per device and per account in fixed windows in the database, so every API
 * instance shares them. They sit on top of the per-number OTP limits (AUTH-2), the PIN
 * lockouts (AUTH-4) and the per-pickup code limit (D-9). Over a limit: 429 with
 * Retry-After.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { q, type Db } from '../db/tx';
import type { Services } from '../http/services';
import { AppError } from './errors';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

type Subject = 'ip' | 'device' | 'user' | 'email';

export interface Rule {
  /** Short name, part of the stored key. */
  name: string;
  subject: Subject;
  max: number;
  windowMs: number;
}

/** The limits for each route, by method and route path. */
export const RULES: Record<string, Rule[]> = {
  'POST /v1/auth/otp': [
    { name: 'otp', subject: 'ip', max: 30, windowMs: HOUR },
    { name: 'otp', subject: 'device', max: 15, windowMs: HOUR },
  ],
  'POST /v1/auth/otp/verify': [
    { name: 'otp_verify', subject: 'ip', max: 60, windowMs: HOUR },
    { name: 'otp_verify', subject: 'device', max: 30, windowMs: HOUR },
  ],
  'POST /v1/auth/register': [{ name: 'register', subject: 'ip', max: 20, windowMs: HOUR }],
  'POST /v1/auth/pin/login': [
    { name: 'pin_login', subject: 'ip', max: 30, windowMs: 15 * MINUTE },
    { name: 'pin_login', subject: 'device', max: 15, windowMs: 15 * MINUTE },
  ],
  'POST /v1/auth/pin-reset': [{ name: 'pin_reset', subject: 'ip', max: 20, windowMs: HOUR }],
  'POST /v1/auth/pin-reset/complete': [
    { name: 'pin_reset_complete', subject: 'ip', max: 20, windowMs: HOUR },
  ],
  'POST /v1/auth/pin/setup': [{ name: 'pin_setup', subject: 'ip', max: 30, windowMs: 15 * MINUTE }],
  'POST /v1/me/phone/otp': [{ name: 'phone_otp', subject: 'user', max: 10, windowMs: HOUR }],
  'POST /v1/guardian/:token/otp': [
    { name: 'guardian_otp', subject: 'ip', max: 20, windowMs: HOUR },
  ],
  'POST /v1/auth/staff-login': [
    { name: 'staff_login', subject: 'ip', max: 30, windowMs: 15 * MINUTE },
    // Staff passwords have no lockout of their own, so the account is limited too.
    { name: 'staff_login', subject: 'email', max: 10, windowMs: 15 * MINUTE },
  ],
  'POST /v1/payouts': [
    { name: 'payout', subject: 'user', max: 10, windowMs: HOUR },
    { name: 'payout', subject: 'ip', max: 30, windowMs: HOUR },
  ],
};

function subjectOf(request: FastifyRequest, subject: Subject): string | null {
  switch (subject) {
    case 'ip':
      return request.ip;
    case 'device':
      return request.deviceId;
    case 'user':
      return request.auth?.userId ?? null;
    case 'email': {
      const body = request.body as { email?: unknown } | undefined;
      return typeof body?.email === 'string' ? body.email.trim().toLowerCase() : null;
    }
  }
}

/** Counts one hit; throws 429 once the window's limit is passed. */
export async function hit(db: Db, rule: Rule, subject: string, now: Date): Promise<void> {
  const windowStart = new Date(Math.floor(now.getTime() / rule.windowMs) * rule.windowMs);
  const { rows } = await q<{ hits: number }>(
    db,
    `INSERT INTO rate_limits (key, window_start, hits) VALUES ($1, $2, 1)
     ON CONFLICT (key, window_start) DO UPDATE SET hits = rate_limits.hits + 1
     RETURNING hits`,
    [`${rule.name}:${rule.subject}:${subject}`, windowStart],
  );
  if ((rows[0]?.hits ?? 0) > rule.max) {
    const retryAfterSeconds = Math.ceil(
      (windowStart.getTime() + rule.windowMs - now.getTime()) / 1000,
    );
    throw new AppError(429, 'RATE_LIMITED', 'error.rate_limited', { retryAfterSeconds });
  }
}

export function registerRateLimits(app: FastifyInstance, s: Services): void {
  // After the body is parsed and the session is known.
  app.addHook('preHandler', async (request, reply) => {
    const rules = RULES[`${request.method} ${request.routeOptions.url ?? ''}`];
    if (!rules) return;
    const now = s.clock();
    for (const rule of rules) {
      const subject = subjectOf(request, rule.subject);
      if (!subject) continue;
      try {
        await hit(s.pool, rule, subject, now);
      } catch (err) {
        if (err instanceof AppError && err.statusCode === 429) {
          reply.header('retry-after', String(err.details?.retryAfterSeconds ?? 60));
        }
        throw err;
      }
    }
  });
}

/** Removes windows older than a day. */
export async function cleanRateLimits(db: Db, now: Date): Promise<number> {
  const result = await q(db, 'DELETE FROM rate_limits WHERE window_start < $1', [
    new Date(now.getTime() - 24 * HOUR),
  ]);
  return result.rowCount ?? 0;
}
