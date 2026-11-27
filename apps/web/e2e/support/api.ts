/**
 * Sets up people and pickups through the API, the way the app would, so the browser
 * tests start from a known state. Codes come from notify-sink, as a person would read
 * them from WhatsApp.
 */
import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { request, type APIRequestContext, type APIResponse } from '@playwright/test';

export const API_URL = process.env.E2E_API_URL ?? 'http://api:3000';
export const NOTIFY_URL = process.env.E2E_NOTIFY_URL ?? 'http://notify-sink:8025';
/** The browser's origin; the API's cookies are moved to it. */
export const APP_ORIGIN = 'http://127.0.0.1:4173';
/** Every person made by the tests uses this PIN (not a weak one: AUTH-3). */
export const PIN = '418273';

export const SEED = {
  bankSampahId: '5e3d0000-0000-4000-8000-000000000001',
  operator: { email: 'operator@setorsampah.test', password: 'operator-demo-2026!' },
  admin: {
    email: 'admin@setorsampah.test',
    password: 'admin-demo-2026!',
    totpSecret: 'JBSWY3DPEHPK3PXP',
  },
  categories: {
    pet: '5e3d0000-0000-4000-8000-0000000000c1',
    cardboard: '5e3d0000-0000-4000-8000-0000000000c3',
  },
  /** Inside the demo bank sampah's area, near its hub (seed.ts). */
  address: { lat: -6.168, lng: 106.792 },
} as const;

/** A new Indonesian mobile number for each person the tests create. */
export function newPhone(): string {
  return `+62812${String(randomInt(0, 100_000_000)).padStart(8, '0')}`;
}

/** A browser session: an API context with this person's cookie and device. */
export class Person {
  constructor(
    readonly api: APIRequestContext,
    readonly deviceId: string,
    readonly userId: string,
  ) {}

  headers(extra: Record<string, string> = {}): Record<string, string> {
    return { 'X-Requested-With': 'setorsampah', 'X-Device-Id': this.deviceId, ...extra };
  }

  async get<T = unknown>(path: string): Promise<T> {
    return json<T>(await this.api.get(path, { headers: this.headers() }), `GET ${path}`);
  }

  async post<T = unknown>(
    path: string,
    data: unknown,
    extra: Record<string, string> = {},
  ): Promise<T> {
    return json<T>(
      await this.api.post(path, { headers: this.headers(extra), data }),
      `POST ${path}`,
    );
  }

  async put<T = unknown>(path: string, data: unknown): Promise<T> {
    return json<T>(await this.api.put(path, { headers: this.headers(), data }), `PUT ${path}`);
  }

  /** Cookies and the device ID for the browser, as a Playwright storage state. */
  async storageState(): Promise<StorageState> {
    const state = await this.api.storageState();
    return {
      cookies: state.cookies.map((cookie) => ({ ...cookie, domain: '127.0.0.1' })),
      origins: [
        { origin: APP_ORIGIN, localStorage: [{ name: 'ss_device_id', value: this.deviceId }] },
      ],
    };
  }
}

export type StorageState = Awaited<ReturnType<APIRequestContext['storageState']>>;

async function json<T>(res: APIResponse, what: string): Promise<T> {
  const text = await res.text();
  if (!res.ok()) throw new Error(`${what} → ${res.status()}: ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

async function newContext(): Promise<APIRequestContext> {
  return request.newContext({ baseURL: API_URL });
}

/** The newest code sent to this number since `since`. */
async function codeSentTo(phone: string, since: number): Promise<string> {
  const sink = await request.newContext({ baseURL: NOTIFY_URL });
  try {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const res = await sink.get('/api/messages');
      const { messages } = (await res.json()) as {
        messages: Array<{
          to: string;
          template?: string;
          params?: { code?: string };
          receivedAt: string;
        }>;
      };
      const found = messages.find(
        (m) => m.to === phone && m.template === 'otp' && Date.parse(m.receivedAt) >= since - 2000,
      );
      if (found?.params?.code) return found.params.code;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  } finally {
    await sink.dispose();
  }
  throw new Error(`no code reached notify-sink for ${phone}`);
}

interface Verified {
  next: 'register' | 'set_pin' | 'pin' | 'done';
  proof?: string;
  me?: { id: string };
}

/** Phone number and code: the first two sign-in steps. */
async function verifyPhone(person: Person, phone: string): Promise<Verified> {
  const since = Date.now();
  const challenge = await person.post<{ challengeId: string }>('/v1/auth/otp', { phone });
  const code = await codeSentTo(phone, since);
  return person.post<Verified>('/v1/auth/otp/verify', { challengeId: challenge.challengeId, code });
}

/** A new adult depositor with an address inside the demo bank sampah's area. */
export async function newDepositor(name = 'Rina Uji'): Promise<Person & { phone: string }> {
  const api = await newContext();
  const deviceId = randomUUID();
  const phone = newPhone();
  const draft = new Person(api, deviceId, '');
  const verified = await verifyPhone(draft, phone);
  if (verified.next !== 'register' || !verified.proof) {
    throw new Error(`expected a new number, got ${verified.next}`);
  }
  const registered = await draft.post<{ me: { id: string } }>('/v1/auth/register', {
    proof: verified.proof,
    name,
    dateOfBirth: '1991-04-17',
    acceptTerms: true,
    acceptPrivacy: true,
    pin: PIN,
  });
  const person = Object.assign(new Person(api, deviceId, registered.me.id), { phone });
  await person.put('/v1/me/address', {
    ...SEED.address,
    text: 'Jl. Uji Coba No. 7, RT 02/RW 05',
    landmark: 'Rumah cat biru',
  });
  return person;
}

/** Operator (and platform admin) sign-in on the web (AUTH-7). */
export async function staff(role: 'operator' | 'admin'): Promise<Person> {
  const api = await newContext();
  const person = new Person(api, randomUUID(), '');
  const login = role === 'operator' ? SEED.operator : SEED.admin;
  const result = await person.post<{ me: { id: string } }>('/v1/auth/staff-login', {
    email: login.email,
    password: login.password,
    ...(role === 'admin' ? { totp: totp(SEED.admin.totpSecret) } : {}),
  });
  return new Person(api, person.deviceId, result.me.id);
}

/** A new collector created by the operator, signed in on their phone with a first PIN. */
export async function newCollector(operator: Person, name = 'Joko Uji'): Promise<Person> {
  const phone = newPhone();
  const created = await operator.post<{ id: string }>('/v1/ops/collectors', {
    name,
    phone,
    photoKey: 'e2e/collector.jpg',
  });
  const api = await newContext();
  const person = new Person(api, randomUUID(), created.id);
  const verified = await verifyPhone(person, phone);
  if (verified.next !== 'set_pin' || !verified.proof) {
    throw new Error(`expected a first PIN for the collector, got ${verified.next}`);
  }
  await person.post('/v1/auth/pin/setup', { proof: verified.proof, pin: PIN });
  return person;
}

interface Window {
  id: string;
  startAt: string;
  state: string;
}

/** Books the earliest open window, with 4 kg of PET and 2 kg of cardboard. */
export async function book(depositor: Person): Promise<{ id: string; version: number }> {
  const first = await depositor.get<{ dates: string[] }>('/v1/windows');
  for (const date of first.dates) {
    const day = await depositor.get<{ windows: Window[] }>(`/v1/windows?date=${date}`);
    const open = day.windows.find((w) => w.state === 'open');
    if (!open) continue;
    return depositor.post<{ id: string; version: number }>(
      '/v1/pickups',
      {
        windowId: open.id,
        items: [
          { categoryId: SEED.categories.pet, estimatedHg: 40 },
          { categoryId: SEED.categories.cardboard, estimatedHg: 20 },
        ],
        note: 'Di depan pagar',
      },
      { 'Idempotency-Key': randomUUID() },
    );
  }
  throw new Error('no open window in the booking dates');
}

/** A collector's phone sending queued actions (DESIGN 6.1). */
export class CollectorPhone {
  private seq = 0;
  constructor(readonly person: Person) {}

  async send(type: string, pickupId: string, payload: Record<string, unknown> = {}) {
    this.seq += 1;
    const result = await this.person.post<{ results: Array<{ status: string }> }>('/v1/sync', {
      actions: [
        {
          actionId: randomUUID(),
          seq: this.seq,
          type,
          pickupId,
          clientTime: new Date().toISOString(),
          location: SEED.address,
          payload,
        },
      ],
    });
    const status = result.results[0]?.status;
    if (status !== 'applied' && status !== 'code_valid') {
      throw new Error(`${type} on ${pickupId}: ${JSON.stringify(result.results[0])}`);
    }
  }
}

/**
 * Assigned, collected and weighed (5 kg PET, 2 kg cardboard), then confirmed by the
 * depositor: a completed pickup with money on the balance.
 */
export async function completePickup(
  depositor: Person,
  operator: Person,
  phone: CollectorPhone,
  pickupId: string,
): Promise<void> {
  await operator.post('/v1/ops/pickups/assign', {
    pickupIds: [pickupId],
    collectorId: phone.person.userId,
  });
  await phone.send('start', pickupId);
  await phone.send('arrived', pickupId);
  const state = await phone.person.get<{
    catalog: Array<{ id: string; prices: Array<{ pricePerKg: number }> }>;
  }>('/v1/collector/state');
  // The first price is today's; later ones are already scheduled (PRICE-5).
  const priceOf = (categoryId: string): number | undefined =>
    state.catalog.find((c) => c.id === categoryId)?.prices[0]?.pricePerKg;
  const photo = randomUUID();
  await phone.send('submit_weighing', pickupId, {
    items: [
      { categoryId: SEED.categories.pet, actualHg: 50, pricePerKg: priceOf(SEED.categories.pet) },
      {
        categoryId: SEED.categories.cardboard,
        actualHg: 20,
        pricePerKg: priceOf(SEED.categories.cardboard),
      },
    ],
    photoClientIds: [photo],
  });
  // The scale photo, as the phone uploads it once the action is in.
  const upload = await phone.person.api.put(`/v1/photos/${photo}`, {
    headers: phone.person.headers({ 'Content-Type': 'image/jpeg' }),
    data: TINY_JPEG,
  });
  if (!upload.ok()) throw new Error(`photo upload → ${upload.status()}: ${await upload.text()}`);
  const pickup = await depositor.get<{ version: number }>(`/v1/pickups/${pickupId}`);
  await depositor.post(`/v1/pickups/${pickupId}/confirm`, { version: pickup.version });
}

/** A 1×1 JPEG. */
export const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64',
);

/** RFC 6238 code for the admin's demo authenticator secret. */
export function totp(secret: string, at = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of secret.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  }
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  const value = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(value).padStart(6, '0');
}
