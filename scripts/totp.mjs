/**
 * Development helper: prints the current 6-digit admin sign-in code (TOTP, RFC 6238),
 * the same code an authenticator app shows for the secret. Keeps printing a new code
 * every 30 seconds until stopped with Ctrl+C.
 *
 *   docker compose --env-file .env -f infra/compose/docker-compose.yml exec api node scripts/totp.mjs
 *
 * Defaults to the demo admin's secret from the seed. Never use with a production secret
 * on a shared machine.
 */
import { createHmac } from 'node:crypto';

const secret = (process.argv[2] ?? 'JBSWY3DPEHPK3PXP').replace(/[\s=]+/g, '').toUpperCase();

function code(at) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of secret) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error(`not a base32 secret: ${char}`);
    bits += index.toString(2).padStart(5, '0');
  }
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

function show() {
  const now = Date.now();
  const left = 30 - (Math.floor(now / 1000) % 30);
  console.log(`Kode admin: ${code(now)}  (berlaku ${left} detik lagi)`);
  setTimeout(show, left * 1000 + 50);
}

console.log('Ctrl+C untuk berhenti.');
show();
