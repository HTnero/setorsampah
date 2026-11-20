import { createECDH, createPublicKey, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { render, whatsappText } from './templates';
import { encryptPayload, vapidToken } from './webpush';

const b = (value: string) => Buffer.from(value, 'base64url');

describe('Web Push (RFC 8291, RFC 8292)', () => {
  it('reproduces the encrypted message in RFC 8291 section 5', () => {
    const body = encryptPayload(
      b('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24'),
      {
        p256dh:
          'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      },
      {
        serverKey: b('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
        salt: b('DGv6ra1nlYgDCS1FRnbzlw'),
      },
    );
    expect(body.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml' +
        'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
        'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('signs a VAPID token for the push service origin that verifies with the public key', () => {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const publicKey = ecdh.getPublicKey();
    const keys = {
      publicKey: publicKey.toString('base64url'),
      privateKey: ecdh.getPrivateKey().toString('base64url'),
      subject: 'mailto:dev@setorsampah.local',
    };
    const now = new Date('2026-11-20T03:00:00Z');
    const [header, claims, signature] = vapidToken(
      'https://fcm.googleapis.com/fcm/send/abc',
      keys,
      now,
    ).split('.');
    const key = createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: publicKey.subarray(1, 33).toString('base64url'),
        y: publicKey.subarray(33).toString('base64url'),
      },
      format: 'jwk',
    });
    expect(
      verify(
        'sha256',
        Buffer.from(`${header}.${claims}`),
        { key, dsaEncoding: 'ieee-p1363' },
        b(signature ?? ''),
      ),
    ).toBe(true);
    expect(JSON.parse(b(claims ?? '').toString())).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: now.getTime() / 1000 + 12 * 3600,
      sub: 'mailto:dev@setorsampah.local',
    });
  });
});

describe('notification texts', () => {
  it('says what happened, with the amount and a link', () => {
    const paid = render('payout_paid', { amount: 25000 });
    expect(paid.body).toContain('Rp 25.000');
    expect(whatsappText(paid, 'https://app.example')).toMatch(/https:\/\/app\.example\/saldo$/);
    expect(render('pickup_arrived', { pickupId: 'p1' }).path).toBe('/penjemputan/p1');
    expect(render('unknown_template', {}).title).toBe('SetorSampah');
  });
});
