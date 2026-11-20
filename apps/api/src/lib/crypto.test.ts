import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createLocalEncryptor } from './crypto';
import { uuidv7 } from './uuid';

const key = randomBytes(32).toString('base64');

describe('createLocalEncryptor', () => {
  it('decrypts what it encrypts, and never produces the same ciphertext twice', () => {
    const enc = createLocalEncryptor(key);
    const a = enc.encrypt('4821');
    const b = enc.encrypt('4821');
    expect(a).not.toBe(b);
    expect(a.startsWith('v1.')).toBe(true);
    expect(a).not.toContain('4821');
    expect(enc.decrypt(a)).toBe('4821');
    expect(enc.decrypt(enc.encrypt(''))).toBe('');
    expect(enc.decrypt(enc.encrypt('Rekening a.n. Sari — 1234567890'))).toBe(
      'Rekening a.n. Sari — 1234567890',
    );
  });

  it('refuses a ciphertext that was changed or made with another key', () => {
    const enc = createLocalEncryptor(key);
    const token = enc.encrypt('4821');
    const parts = token.split('.');
    const tampered = [...parts.slice(0, 3), Buffer.from('9999').toString('base64url')].join('.');
    expect(() => enc.decrypt(tampered)).toThrow();
    expect(() => createLocalEncryptor(randomBytes(32).toString('base64')).decrypt(token)).toThrow();
    expect(() => enc.decrypt('not-a-token')).toThrow('not a recognised ciphertext');
  });

  it('needs a 32-byte key', () => {
    expect(() => createLocalEncryptor(randomBytes(16).toString('base64'))).toThrow(
      /32 random bytes/,
    );
    expect(() => createLocalEncryptor('')).toThrow(/32 random bytes/);
  });
});

describe('uuidv7', () => {
  it('produces version 7 UUIDs that sort by time', () => {
    const early = uuidv7(Date.UTC(2026, 0, 1));
    const late = uuidv7(Date.UTC(2026, 10, 20));
    expect(early).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(early < late).toBe(true);
    expect(uuidv7()).not.toBe(uuidv7());
  });

  it('puts the millisecond timestamp in the first 48 bits', () => {
    const ms = Date.UTC(2026, 10, 20, 3, 0, 0);
    const id = uuidv7(ms);
    expect(Number.parseInt(id.replace(/-/g, '').slice(0, 12), 16)).toBe(ms);
  });
});
