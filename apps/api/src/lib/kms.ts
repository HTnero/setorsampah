/**
 * Encryption keys from a cloud KMS (stage 7.5, DESIGN 8.3): envelope encryption. The
 * data key that encrypts payout account numbers, pickup codes and TOTP secrets is kept
 * only wrapped (encrypted by a Cloud KMS key in the Jakarta region); the service unwraps
 * it once at start and holds it in memory. KMS_PROVIDER=local keeps the development
 * key. Wrapping a new data key once:
 *
 *   openssl rand 32 > dek.bin
 *   gcloud kms encrypt --location asia-southeast2 --keyring setorsampah --key data \
 *     --plaintext-file dek.bin --ciphertext-file - | base64 -w0   # → ENCRYPTION_KEY_WRAPPED
 *   shred -u dek.bin
 */
import { config } from '../config';
import { createLocalEncryptor, type Encryptor } from './crypto';

type Fetch = typeof fetch;

const METADATA_TOKEN_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

/** An access token: GCP_ACCESS_TOKEN if set, else the instance's service account. */
async function accessToken(fetcher: Fetch): Promise<string> {
  if (process.env.GCP_ACCESS_TOKEN) return process.env.GCP_ACCESS_TOKEN;
  const res = await fetcher(METADATA_TOKEN_URL, {
    headers: { 'metadata-flavor': 'Google' },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`metadata server answered ${res.status}`);
  const body = (await res.json()) as { access_token?: string };
  if (!body.access_token) throw new Error('metadata server gave no access token');
  return body.access_token;
}

/** Unwraps the base64 data key with Cloud KMS; returns it base64. */
export async function unwrapWithGcpKms(
  keyName: string,
  wrapped: string,
  fetcher: Fetch = fetch,
): Promise<string> {
  const res = await fetcher(`https://cloudkms.googleapis.com/v1/${keyName}:decrypt`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await accessToken(fetcher)}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ ciphertext: wrapped }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Cloud KMS answered ${res.status}`);
  const body = (await res.json()) as { plaintext?: string };
  if (!body.plaintext) throw new Error('Cloud KMS gave no plaintext');
  return body.plaintext;
}

export async function encryptorFromConfig(fetcher: Fetch = fetch): Promise<Encryptor> {
  if (config.kmsProvider !== 'gcp') return createLocalEncryptor(config.encryptionKey);
  if (!config.gcpKmsKey || !config.encryptionKeyWrapped) {
    throw new Error('KMS_PROVIDER=gcp needs GCP_KMS_KEY and ENCRYPTION_KEY_WRAPPED');
  }
  return createLocalEncryptor(
    await unwrapWithGcpKms(config.gcpKmsKey, config.encryptionKeyWrapped, fetcher),
  );
}
