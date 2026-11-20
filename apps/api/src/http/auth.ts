/**
 * Per-request authentication (DESIGN 7.1, 8.1):
 * - every write needs the `X-Requested-With: setorsampah` header (CSRF protection);
 * - the browser sends a device ID it keeps in storage (`X-Device-Id`);
 * - the session comes from an HttpOnly cookie; suspended users are refused (AUTH-12).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AppError } from '../lib/errors';
import type { Actor, SessionRole } from '../lib/policy';
import { rolesOf, findUserById } from '../identity/users';
import {
  loadSession,
  SESSION_COOKIE,
  touchSession,
  type NewSession,
  type SessionKind,
} from '../identity/sessions';
import type { Services } from './services';

export interface AuthContext {
  userId: string;
  tokenHash: string;
  mode: SessionRole;
  kind: SessionKind;
  deviceId: string;
  bankSampahId: string | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null;
    deviceId: string | null;
  }
}

const CSRF_HEADER = 'x-requested-with';
const CSRF_VALUE = 'setorsampah';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name) cookies[name] = decodeURIComponent(value);
  }
  return cookies;
}

export function setSessionCookie(reply: FastifyReply, s: Services, session: NewSession): void {
  const maxAge = Math.max(
    0,
    Math.round((session.expiresAt.getTime() - s.clock().getTime()) / 1000),
  );
  const attributes = [
    `${SESSION_COOKIE}=${encodeURIComponent(session.token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (s.settings.cookieSecure) attributes.push('Secure');
  reply.header('set-cookie', attributes.join('; '));
}

export function clearSessionCookie(reply: FastifyReply, s: Services): void {
  const attributes = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (s.settings.cookieSecure) attributes.push('Secure');
  reply.header('set-cookie', attributes.join('; '));
}

export function registerAuth(app: FastifyInstance, s: Services): void {
  app.decorateRequest('auth', null);
  app.decorateRequest('deviceId', null);

  app.addHook('onRequest', async (request) => {
    if (!request.url.startsWith('/v1/')) return;

    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      if (request.headers[CSRF_HEADER] !== CSRF_VALUE) {
        throw new AppError(403, 'CSRF_HEADER_MISSING', 'error.forbidden');
      }
    }

    const deviceHeader = request.headers['x-device-id'];
    const deviceId =
      typeof deviceHeader === 'string' && UUID.test(deviceHeader) ? deviceHeader : null;
    request.deviceId = deviceId ? deviceId.toLowerCase() : null;

    const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
    if (!token) return;
    const now = s.clock();
    const session = await loadSession(s.pool, token, now);
    if (!session) return;
    if (session.user_status === 'suspended') {
      throw new AppError(403, 'ACCOUNT_SUSPENDED', 'auth.account_suspended');
    }
    if (session.user_status === 'deleted') return;

    await touchSession(s.pool, session, now);
    let bankSampahId: string | null = null;
    if (session.mode === 'collector' || session.mode === 'operator') {
      const user = await findUserById(s.pool, session.user_id);
      bankSampahId = user ? (await rolesOf(s.pool, user)).bankSampahId : null;
    }
    request.auth = {
      userId: session.user_id,
      tokenHash: session.token_hash,
      mode: session.mode,
      kind: session.kind,
      deviceId: session.device_id,
      bankSampahId,
    };
  });
}

/** The signed-in user, optionally in one of the given modes; otherwise a 401 or 403. */
export function requireAuth(request: FastifyRequest, ...modes: SessionRole[]): AuthContext {
  const auth = request.auth;
  if (!auth) throw new AppError(401, 'AUTH_REQUIRED', 'auth.required');
  if (modes.length > 0 && !modes.includes(auth.mode)) {
    throw new AppError(403, 'WRONG_MODE', 'error.forbidden', { mode: auth.mode, needs: modes });
  }
  return auth;
}

export function requireDevice(request: FastifyRequest): string {
  if (!request.deviceId) throw new AppError(400, 'DEVICE_ID_REQUIRED', 'error.request_failed');
  return request.deviceId;
}

export function actorOf(auth: AuthContext): Actor {
  return { userId: auth.userId, role: auth.mode, bankSampahId: auth.bankSampahId };
}

/** Validates a request body or parameters; 400 with the problems listed otherwise. */
export function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown): T {
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;
  throw new AppError(400, 'VALIDATION_FAILED', 'error.validation_failed', {
    issues: result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })),
  });
}
