/**
 * The API in-process for tests: a real database (the test database), an in-memory
 * WhatsApp/SMS box, and a clock the test can move forward.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../src/app';
import type { Services } from '../src/http/services';
import { createLocalEncryptor } from '../src/lib/crypto';
import { memoryPhotoStore } from '../src/lib/photos';
import { memorySender, type MemorySender } from '../src/notify/messages';
import { appPool } from './db';

export const TEST_START = new Date('2026-11-20T03:00:00Z'); // 10:00 WIB

export interface TestApp {
  app: FastifyInstance;
  services: Services;
  sender: MemorySender;
  /** Moves the clock forward. */
  advance(ms: number): void;
  now(): Date;
  close(): Promise<void>;
}

export async function startApp(): Promise<TestApp> {
  let now = TEST_START;
  const sender = memorySender();
  const encryptionKey = randomBytes(32).toString('base64');
  const services: Services = {
    pool: appPool(),
    sender,
    encryptor: createLocalEncryptor(encryptionKey),
    clock: () => now,
    photos: memoryPhotoStore(),
    settings: {
      authSecret: 'test-auth-secret',
      pinPepper: 'test-pin-pepper',
      cookieSecure: false,
      publicBaseUrl: 'http://app.test',
    },
  };
  const app = buildApp({ checks: {}, services });
  await app.ready();
  return {
    app,
    services,
    sender,
    advance(ms) {
      now = new Date(now.getTime() + ms);
    },
    now: () => now,
    close: () => app.close(),
  };
}

/** The most recent OTP sent to a phone number, read from the message text. */
export function lastCode(sender: MemorySender, phone: string): string {
  const message = [...sender.sent].reverse().find((m) => m.to === phone && m.template === 'otp');
  const code = message?.params?.code;
  if (!code) throw new Error(`no OTP was sent to ${phone}`);
  return code;
}

export interface Response {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  raw: LightMyRequestResponse;
}

/** A browser: keeps its cookies, sends its device ID and the CSRF header. */
export class Client {
  readonly deviceId: string;
  private cookies = new Map<string, string>();

  constructor(
    private readonly app: FastifyInstance,
    deviceId: string = randomUUID(),
  ) {
    this.deviceId = deviceId;
  }

  get signedIn(): boolean {
    return this.cookies.has('ss_session');
  }

  async call(
    method: 'GET' | 'POST' | 'PUT',
    url: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {
      'x-requested-with': 'setorsampah',
      'x-device-id': this.deviceId,
      ...extraHeaders,
    };
    if (this.cookies.size > 0) {
      headers.cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    }
    const raw = await this.app.inject({
      method,
      url,
      headers,
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    });
    const setCookie = raw.headers['set-cookie'];
    for (const line of Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : []) {
      const [pair] = line.split(';');
      const [name, ...rest] = (pair ?? '').split('=');
      if (!name) continue;
      const value = rest.join('=');
      if (/max-age=0/i.test(line) || value === '') this.cookies.delete(name.trim());
      else this.cookies.set(name.trim(), value);
    }
    let parsed: unknown = undefined;
    try {
      parsed = raw.body ? JSON.parse(raw.body) : undefined;
    } catch {
      parsed = raw.body;
    }
    return { status: raw.statusCode, body: parsed, raw };
  }

  get(url: string): Promise<Response> {
    return this.call('GET', url);
  }

  post(url: string, body?: unknown): Promise<Response> {
    return this.call('POST', url, body);
  }

  put(url: string, body?: unknown): Promise<Response> {
    return this.call('PUT', url, body);
  }

  /** A write with an Idempotency-Key, as the app sends for bookings (DESIGN 7.1). */
  postOnce(url: string, body: unknown, key: string = randomUUID()): Promise<Response> {
    return this.call('POST', url, body, { 'idempotency-key': key });
  }
}

/** Requests and verifies an OTP; returns the verify response. */
export async function signInWithOtp(t: TestApp, client: Client, phone: string): Promise<Response> {
  const requested = await client.post('/v1/auth/otp', { phone });
  if (requested.status !== 200)
    throw new Error(`OTP request failed: ${JSON.stringify(requested.body)}`);
  const verified = await client.post('/v1/auth/otp/verify', {
    challengeId: requested.body.challengeId,
    code: lastCode(t.sender, normalize(phone)),
  });
  t.advance(61_000); // so the next OTP for this number isn't refused as too soon
  return verified;
}

function normalize(phone: string): string {
  return phone.startsWith('0') ? `+62${phone.slice(1)}` : phone;
}

/** Registers an adult depositor and returns the signed-in client. */
export async function registerDepositor(
  t: TestApp,
  phone: string,
  options: { pin?: string; name?: string; dateOfBirth?: string; client?: Client } = {},
): Promise<Client> {
  const client = options.client ?? new Client(t.app);
  const verified = await signInWithOtp(t, client, phone);
  if (verified.body.next !== 'register')
    throw new Error(`expected register, got ${verified.body.next}`);
  const registered = await client.post('/v1/auth/register', {
    proof: verified.body.proof,
    name: options.name ?? 'Sari Penyetor',
    dateOfBirth: options.dateOfBirth ?? '1990-05-01',
    acceptTerms: true,
    acceptPrivacy: true,
    pin: options.pin ?? '482916',
  });
  if (registered.status !== 201)
    throw new Error(`register failed: ${JSON.stringify(registered.body)}`);
  return client;
}

/** A staff member created by an operator signs in for the first time: OTP, then a new PIN. */
export async function signInAsNewStaff(t: TestApp, phone: string, pin = '582047'): Promise<Client> {
  const client = new Client(t.app);
  const verified = await signInWithOtp(t, client, phone);
  if (verified.body.next !== 'set_pin')
    throw new Error(`expected set_pin, got ${verified.body.next}`);
  const set = await client.post('/v1/auth/pin/setup', { proof: verified.body.proof, pin });
  if (set.status !== 200) throw new Error(`PIN setup failed: ${JSON.stringify(set.body)}`);
  return client;
}
