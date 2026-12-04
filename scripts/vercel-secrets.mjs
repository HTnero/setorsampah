// Writes .env.vercel: the secrets the Vercel demo needs, freshly generated (docs/VERCEL.md).
// Paste its contents into the Vercel project's Environment Variables. Never commit it.
//
//   node scripts/vercel-secrets.mjs [--force]

import { createECDH, randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

const out = '.env.vercel';
if (existsSync(out) && !process.argv.includes('--force')) {
  console.error(
    `${out} already exists; pass --force to replace it (the deployed secrets would change).`,
  );
  process.exit(1);
}

const secret = (bytes = 32) => randomBytes(bytes).toString('base64url');
/** A P-256 private key as exactly 32 bytes, as JWK and RFC 8292 expect. */
const pad32 = (key) => Buffer.concat([Buffer.alloc(32 - key.length), key]);
const vapid = createECDH('prime256v1');
vapid.generateKeys();

const lines = [
  `AUTH_SECRET=${secret(48)}`,
  `PIN_PEPPER=${secret(48)}`,
  `DEV_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`,
  `VAPID_PUBLIC_KEY=${vapid.getPublicKey().toString('base64url')}`,
  `VAPID_PRIVATE_KEY=${pad32(vapid.getPrivateKey()).toString('base64url')}`,
  'VAPID_SUBJECT=mailto:demo@setorsampah.id',
  `APP_DB_PASSWORD=${secret(24)}`,
  `CRON_SECRET=${secret(24)}`,
  '',
];
writeFileSync(out, lines.join('\n'), { mode: 0o600 });
console.log(`Wrote ${out}. Paste its lines into Vercel → Settings → Environment Variables.`);
