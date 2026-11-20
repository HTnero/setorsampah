/**
 * Sending WhatsApp and SMS messages (PRD 6.4, DESIGN 9). Development sends to the
 * notify-sink mock; tests use the in-memory sender; the real provider plugs in at
 * stage 7.5 behind the same interface.
 *
 * Security messages (OTP, guardian consent, phone change) are sent straight away. The
 * notification outbox for everything else arrives in phase 6.
 */
import { AppError } from '../lib/errors';

export type Channel = 'whatsapp' | 'sms';

export interface Message {
  to: string;
  template: string;
  text: string;
  params?: Record<string, string>;
}

export interface MessageSender {
  send(channel: Channel, message: Message): Promise<void>;
}

export function httpSender(baseUrl: string): MessageSender {
  return {
    async send(channel, message) {
      const res = await fetch(`${baseUrl}/${channel}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`${channel} provider answered ${res.status}`);
    },
  };
}

export interface MemorySender extends MessageSender {
  sent: Array<Message & { channel: Channel }>;
  /** Channels that fail, to test the SMS fallback. */
  down: Set<Channel>;
}

export function memorySender(): MemorySender {
  const sent: Array<Message & { channel: Channel }> = [];
  const down = new Set<Channel>();
  return {
    sent,
    down,
    async send(channel, message) {
      if (down.has(channel)) throw new Error(`${channel} is down`);
      sent.push({ channel, ...message });
    },
  };
}

/** WhatsApp first, then SMS (AUTH-1); or SMS only when the user asked for it (PRD 7.4). */
export async function sendWithFallback(
  sender: MessageSender,
  message: Message,
  preferred: Channel = 'whatsapp',
): Promise<Channel> {
  const order: Channel[] = preferred === 'sms' ? ['sms'] : ['whatsapp', 'sms'];
  for (const channel of order) {
    try {
      await sender.send(channel, message);
      return channel;
    } catch {
      // try the next channel
    }
  }
  throw new AppError(503, 'MESSAGE_NOT_SENT', 'auth.message_not_sent');
}

// --- Message texts (Bahasa Indonesia) ------------------------------------------

export function otpMessage(to: string, code: string): Message {
  return {
    to,
    template: 'otp',
    params: { code },
    text:
      `Kode verifikasi SetorSampah: ${code}. Berlaku 5 menit. ` +
      'Jangan berikan kode ini kepada siapa pun, termasuk petugas.',
  };
}

export function guardianConsentMessage(to: string, depositorName: string, link: string): Message {
  return {
    to,
    template: 'guardian_consent_request',
    params: { depositor: depositorName, link },
    text:
      `${depositorName} mendaftar di SetorSampah dan mencantumkan Anda sebagai orang tua/wali. ` +
      `Karena ia belum berusia 18 tahun, akunnya aktif setelah Anda memberi persetujuan: ${link} ` +
      '(berlaku 7 hari). Abaikan pesan ini jika Anda tidak mengenalnya.',
  };
}

export function phoneChangedMessage(to: string): Message {
  return {
    to,
    template: 'phone_changed',
    text:
      'Nomor HP akun SetorSampah Anda baru saja diganti ke nomor lain. ' +
      'Jika bukan Anda yang menggantinya, segera hubungi bank sampah Anda.',
  };
}
