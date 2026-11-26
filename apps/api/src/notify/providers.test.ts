/** Real provider adapters (stage 7.5), against recorded requests instead of the services. */
import { describe, expect, it } from 'vitest';
import { unwrapWithGcpKms } from '../lib/kms';
import { sendWithFallback } from './messages';
import { liveSender, whatsappBody, type TwilioConfig, type WhatsAppConfig } from './providers';

const WA: WhatsAppConfig = {
  token: 'wa-token',
  phoneNumberId: '1234567890',
  templatePrefix: 'setorsampah_',
  language: 'id',
  apiVersion: 'v21.0',
};
const TW: TwilioConfig = { accountSid: 'AC123', authToken: 'tw-secret', from: '+15550001111' };

function recorder(status = 200, json: unknown = {}) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(json), { status });
  }) as typeof fetch;
  return { calls, fetcher };
}

describe('WhatsApp Cloud API', () => {
  it('sends an approved template with the message and the link as its two variables', async () => {
    const { calls, fetcher } = recorder();
    const sender = liveSender(WA, TW, fetcher);

    await sender.send('whatsapp', {
      to: '+6281234567890',
      template: 'pickup_arrived',
      text: 'Petugas SetorSampah sudah tiba. https://app.example/penjemputan/p1',
      params: { title: 'Petugas sudah tiba', link: 'https://app.example/penjemputan/p1' },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://graph.facebook.com/v21.0/1234567890/messages');
    expect(new Headers(calls[0]?.init.headers).get('authorization')).toBe('Bearer wa-token');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      messaging_product: 'whatsapp',
      to: '6281234567890',
      type: 'template',
      template: {
        name: 'setorsampah_pickup_arrived',
        language: { code: 'id' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Petugas SetorSampah sudah tiba.' },
              { type: 'text', text: 'https://app.example/penjemputan/p1' },
            ],
          },
        ],
      },
    });
  });

  it('sends the OTP as an authentication template with a copy-code button', () => {
    const body = whatsappBody(WA, {
      to: '+6281234567890',
      template: 'otp',
      text: 'Kode 123456',
      params: { code: '123456' },
    }) as {
      template: { components: Array<{ type: string; parameters: Array<{ text: string }> }> };
    };
    expect(body.template.components.map((c) => [c.type, c.parameters[0]?.text])).toEqual([
      ['body', '123456'],
      ['button', '123456'],
    ]);
  });
});

describe('Twilio SMS', () => {
  it('posts the text as a form with basic auth, and falls back to it when WhatsApp fails', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response('{}', { status: String(url).includes('facebook') ? 500 : 201 });
    }) as typeof fetch;

    const channel = await sendWithFallback(liveSender(WA, TW, fetcher), {
      to: '+6281234567890',
      template: 'otp',
      text: 'Kode SetorSampah Anda: 123456',
      params: { code: '123456' },
    });

    expect(channel).toBe('sms');
    const sms = calls[1];
    expect(sms?.url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json');
    expect(new Headers(sms?.init.headers).get('authorization')).toBe(
      `Basic ${Buffer.from('AC123:tw-secret').toString('base64')}`,
    );
    expect(Object.fromEntries(new URLSearchParams(String(sms?.init.body)))).toEqual({
      To: '+6281234567890',
      From: '+15550001111',
      Body: 'Kode SetorSampah Anda: 123456',
    });
  });

  it('refuses to start live sending with settings missing', () => {
    expect(() => liveSender({ ...WA, token: '' }, { ...TW, from: '' })).toThrow(
      'NOTIFY_PROVIDER=live needs WHATSAPP_TOKEN, TWILIO_FROM',
    );
  });
});

describe('Cloud KMS', () => {
  it('unwraps the data key with the instance service account token', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      const body = String(url).includes('metadata')
        ? { access_token: 'ya29.token' }
        : { plaintext: Buffer.alloc(32, 7).toString('base64') };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    const key = 'projects/p/locations/asia-southeast2/keyRings/setorsampah/cryptoKeys/data';

    const plaintext = await unwrapWithGcpKms(key, 'd3JhcHBlZA==', fetcher);

    expect(Buffer.from(plaintext, 'base64')).toEqual(Buffer.alloc(32, 7));
    expect(new Headers(calls[0]?.init.headers).get('metadata-flavor')).toBe('Google');
    expect(calls[1]?.url).toBe(`https://cloudkms.googleapis.com/v1/${key}:decrypt`);
    expect(new Headers(calls[1]?.init.headers).get('authorization')).toBe('Bearer ya29.token');
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ ciphertext: 'd3JhcHBlZA==' });
  });
});
