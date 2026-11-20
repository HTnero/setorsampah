/**
 * The one way the app talks to the API (DESIGN 7.1, 8.1). Every request carries the
 * CSRF header and this browser's device ID; the session itself is an HttpOnly cookie
 * the app never sees.
 */
import { isApiErrorBody } from '@setorsampah/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly messageKey: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

const DEVICE_KEY = 'ss_device_id';
let memoryDeviceId: string | null = null;

/** A random UUID v4. Works over plain http on a LAN too, where crypto.randomUUID doesn't. */
export function uuid4(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** This browser's device ID, created once and kept (DESIGN 8.1, new devices). */
export function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = uuid4();
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    memoryDeviceId ??= uuid4();
    return memoryDeviceId;
  }
}

type Method = 'GET' | 'POST' | 'PUT';

export interface ApiOptions {
  /** Makes a write safe to repeat: a retry gets the first answer (DESIGN 7.1). */
  idempotencyKey?: string;
}

export async function api<T>(
  method: Method,
  path: string,
  body?: unknown,
  options: ApiOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'setorsampah',
    'X-Device-Id': deviceId(),
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'error.network');
  }

  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (isApiErrorBody(data)) {
      const { code, message_key, details } = data.error;
      throw new ApiError(response.status, code, message_key, details ?? {});
    }
    throw new ApiError(response.status, `HTTP_${response.status}`, 'error.internal');
  }
  return data as T;
}
