/**
 * Web Push (DESIGN 9, NOTIF-2) written out with node:crypto, so no package is needed:
 * the payload is encrypted with "aes128gcm" (RFC 8291, RFC 8188) and the request is
 * signed with a VAPID token (RFC 8292). Checked against the RFC 8291 example.
 */
import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  randomBytes,
  sign,
} from 'node:crypto';

export interface PushSubscription {
  endpoint: string;
  /** The browser's P-256 public key, base64url (65 bytes uncompressed). */
  p256dh: string;
  /** The browser's authentication secret, base64url (16 bytes). */
  auth: string;
}

export interface PushMessage {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

export interface PushSender {
  /** 'gone' means the browser dropped the subscription (404 or 410): forget it. */
  send(subscription: PushSubscription, message: PushMessage): Promise<'sent' | 'gone'>;
}

export interface VapidKeys {
  /** Uncompressed P-256 public key, base64url; the browser subscribes with it. */
  publicKey: string;
  /** The private scalar, base64url (32 bytes). */
  privateKey: string;
  /** A contact for the push services, such as mailto:ops@example.org. */
  subject: string;
}

const RECORD_SIZE = 4096;

function hkdf(salt: Buffer, ikm: Buffer, info: Buffer, length: number): Buffer {
  const prk = createHmac('sha256', salt).update(ikm).digest();
  return createHmac('sha256', prk)
    .update(Buffer.concat([info, Buffer.from([1])]))
    .digest()
    .subarray(0, length);
}

/**
 * The encrypted request body for one subscription (RFC 8291 section 3). `serverKey` and
 * `salt` are only passed by the test that reproduces the RFC's example.
 */
export function encryptPayload(
  plaintext: Buffer,
  subscription: Pick<PushSubscription, 'p256dh' | 'auth'>,
  options: { serverKey?: Buffer; salt?: Buffer } = {},
): Buffer {
  const ecdh = createECDH('prime256v1');
  if (options.serverKey) ecdh.setPrivateKey(options.serverKey);
  else ecdh.generateKeys();
  const serverPublic = ecdh.getPublicKey();
  const clientPublic = Buffer.from(subscription.p256dh, 'base64url');
  const secret = ecdh.computeSecret(clientPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), clientPublic, serverPublic]);
  const ikm = hkdf(Buffer.from(subscription.auth, 'base64url'), secret, keyInfo, 32);
  const salt = options.salt ?? randomBytes(16);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(RECORD_SIZE);
  const header = Buffer.concat([
    salt,
    recordSize,
    Buffer.from([serverPublic.length]),
    serverPublic,
  ]);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  // One record: the plaintext and the last-record delimiter 0x02 (RFC 8188 section 2).
  const body = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return Buffer.concat([header, body]);
}

/** A VAPID token for the push service at `endpoint` (RFC 8292 section 2), valid 12 hours. */
export function vapidToken(endpoint: string, keys: VapidKeys, now: Date): string {
  const publicKey = Buffer.from(keys.publicKey, 'base64url');
  const key = createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: keys.privateKey,
      x: publicKey.subarray(1, 33).toString('base64url'),
      y: publicKey.subarray(33, 65).toString('base64url'),
    },
    format: 'jwk',
  });
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now.getTime() / 1000) + 12 * 3600,
    sub: keys.subject,
  })}`;
  const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  return `${unsigned}.${signature.toString('base64url')}`;
}

export function webPushSender(keys: VapidKeys, clock: () => Date = () => new Date()): PushSender {
  return {
    async send(subscription, message) {
      const body = encryptPayload(Buffer.from(JSON.stringify(message)), subscription);
      const res = await fetch(subscription.endpoint, {
        method: 'POST',
        headers: {
          authorization: `vapid t=${vapidToken(subscription.endpoint, keys, clock())}, k=${keys.publicKey}`,
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          ttl: String(24 * 3600),
          urgency: 'high',
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 404 || res.status === 410) return 'gone';
      if (!res.ok) throw new Error(`push service answered ${res.status}`);
      return 'sent';
    },
  };
}

export interface MemoryPush extends PushSender {
  sent: Array<{ endpoint: string; message: PushMessage }>;
  /** Endpoints the push service no longer knows. */
  gone: Set<string>;
}

export function memoryPush(): MemoryPush {
  const sent: MemoryPush['sent'] = [];
  const gone = new Set<string>();
  return {
    sent,
    gone,
    async send(subscription, message) {
      if (gone.has(subscription.endpoint)) return 'gone';
      sent.push({ endpoint: subscription.endpoint, message });
      return 'sent';
    },
  };
}
