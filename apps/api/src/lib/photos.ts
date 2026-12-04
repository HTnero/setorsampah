/**
 * Photo storage (DESIGN 3, 6.1). Production and development use an S3-compatible
 * bucket (SeaweedFS in Docker); the Vercel demo keeps photos in the database; tests use
 * memory. Requests to S3 are signed with AWS
 * Signature Version 4, written out here so the API needs no AWS SDK.
 */
import { createHash, createHmac } from 'node:crypto';
import type { Pool } from 'pg';

export interface PhotoStore {
  /** Creates the bucket when it doesn't exist yet. Also the health check. */
  ensureReady(): Promise<void>;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<{ body: Buffer; contentType: string } | null>;
}

export function memoryPhotoStore(): PhotoStore & { objects: Map<string, Buffer> } {
  const objects = new Map<string, Buffer>();
  const types = new Map<string, string>();
  return {
    objects,
    async ensureReady() {},
    async put(key, body, contentType) {
      objects.set(key, body);
      types.set(key, contentType);
    },
    async get(key) {
      const body = objects.get(key);
      return body ? { body, contentType: types.get(key) ?? 'application/octet-stream' } : null;
    },
  };
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string) =>
  createHmac('sha256', key).update(data).digest();

export interface S3Settings {
  endpoint: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  region?: string;
}

/** Signs a request with AWS Signature Version 4 (header form). Exported for tests. */
export function signRequest(input: {
  method: string;
  url: URL;
  headers: Record<string, string>;
  payloadHash: string;
  accessKey: string;
  secretKey: string;
  region: string;
  now: Date;
}): Record<string, string> {
  const amzDate = input.now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    ...Object.fromEntries(Object.entries(input.headers).map(([k, v]) => [k.toLowerCase(), v])),
    host: input.url.host,
    'x-amz-content-sha256': input.payloadHash,
    'x-amz-date': amzDate,
  };
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names
    .map((name) => `${name}:${String(headers[name]).trim()}\n`)
    .join('');
  const signedHeaders = names.join(';');
  const query = [...input.url.searchParams.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const canonicalRequest = [
    input.method,
    input.url.pathname,
    query,
    canonicalHeaders,
    signedHeaders,
    input.payloadHash,
  ].join('\n');
  const scope = `${dateStamp}/${input.region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${input.secretKey}`, dateStamp), input.region), 's3'),
    'aws4_request',
  );
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export function s3PhotoStore(settings: S3Settings): PhotoStore {
  const region = settings.region ?? 'us-east-1';
  const base = settings.endpoint.replace(/\/$/, '');

  async function send(
    method: string,
    path: string,
    body?: Buffer,
    contentType?: string,
  ): Promise<Response> {
    const url = new URL(`${base}${path}`);
    const headers = signRequest({
      method,
      url,
      headers: contentType ? { 'content-type': contentType } : {},
      payloadHash: sha256(body ?? ''),
      accessKey: settings.accessKey,
      secretKey: settings.secretKey,
      region,
      now: new Date(),
    });
    delete headers.host;
    return fetch(url, { method, headers, body: body ? new Uint8Array(body) : undefined });
  }

  const objectPath = (key: string) =>
    `/${settings.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;

  return {
    async ensureReady() {
      const head = await send('HEAD', `/${settings.bucket}`);
      if (head.ok) return;
      if (head.status !== 404) throw new Error(`photo storage answered ${head.status}`);
      const created = await send('PUT', `/${settings.bucket}`);
      if (!created.ok && created.status !== 409) {
        throw new Error(`photo bucket could not be created: ${created.status}`);
      }
    },
    async put(key, body, contentType) {
      const res = await send('PUT', objectPath(key), body, contentType);
      if (!res.ok) throw new Error(`photo upload failed: ${res.status}`);
    },
    async get(key) {
      const res = await send('GET', objectPath(key));
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`photo download failed: ${res.status}`);
      return {
        body: Buffer.from(await res.arrayBuffer()),
        contentType: res.headers.get('content-type') ?? 'image/jpeg',
      };
    },
  };
}

/**
 * Photos kept in the database (PHOTO_STORE=db), for hosting without object storage such
 * as the Vercel demo (docs/VERCEL.md). Photos are compressed on the phone to about 300 KB.
 */
export function pgPhotoStore(pool: Pool): PhotoStore {
  return {
    async ensureReady() {
      await pool.query('SELECT 1 FROM photo_objects LIMIT 0');
    },
    async put(key, body, contentType) {
      await pool.query(
        `INSERT INTO photo_objects (key, content_type, body) VALUES ($1, $2, $3)
         ON CONFLICT (key) DO UPDATE SET content_type = EXCLUDED.content_type, body = EXCLUDED.body`,
        [key, contentType, body],
      );
    },
    async get(key) {
      const { rows } = await pool.query<{ content_type: string; body: Buffer }>(
        'SELECT content_type, body FROM photo_objects WHERE key = $1',
        [key],
      );
      const row = rows[0];
      return row ? { body: row.body, contentType: row.content_type } : null;
    },
  };
}
