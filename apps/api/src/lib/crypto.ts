import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Encryption for data kept at rest: pickup codes, payout account numbers, TOTP secrets
 * (DESIGN 5.3, 8.3). Development uses one local key; production swaps in a cloud KMS
 * behind the same interface (stage 7.5).
 */
export interface Encryptor {
  encrypt(plaintext: string): string;
  decrypt(token: string): string;
}

const FORMAT_VERSION = 'v1';

/** AES-256-GCM. Tokens look like `v1.<iv>.<tag>.<ciphertext>`, each part base64url. */
export function createLocalEncryptor(keyBase64: string): Encryptor {
  const key = Buffer.from(keyBase64, 'base64');
  if (key.length !== 32) {
    throw new Error('DEV_ENCRYPTION_KEY must be 32 random bytes, base64-encoded');
  }

  return {
    encrypt(plaintext: string): string {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return [FORMAT_VERSION, iv, tag, ciphertext]
        .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
        .join('.');
    },

    decrypt(token: string): string {
      const [version, iv, tag, ciphertext, ...rest] = token.split('.');
      if (
        version !== FORMAT_VERSION ||
        iv === undefined ||
        tag === undefined ||
        ciphertext === undefined ||
        rest.length > 0
      ) {
        throw new Error('not a recognised ciphertext');
      }
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(ciphertext, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    },
  };
}
