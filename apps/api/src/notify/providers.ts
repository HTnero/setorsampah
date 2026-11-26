/**
 * Real message providers (stage 7.5), behind the same MessageSender as the development
 * sink: WhatsApp through Meta's WhatsApp Cloud API with approved templates, and SMS
 * through Twilio. Both are switched on with NOTIFY_PROVIDER=live once the accounts exist.
 *
 * WhatsApp templates must be approved before launch (DESIGN 9). Each is registered as
 * `<prefix><template>` in Bahasa Indonesia:
 * - `otp` as an Authentication template; its one variable is the code.
 * - every other template with the body "SetorSampah: {{1}} {{2}}", where {{1}} is the
 *   message and {{2}} the link (Meta doesn't allow a body that is only a variable).
 */
import type { Channel, Message, MessageSender } from './messages';

export interface WhatsAppConfig {
  token: string;
  phoneNumberId: string;
  templatePrefix: string;
  language: string;
  apiVersion: string;
}

export interface TwilioConfig {
  accountSid: string;
  authToken: string;
  from: string;
}

type Fetch = typeof fetch;

/** +6281234567890 → 6281234567890, the form the Cloud API takes. */
const digits = (phone: string) => phone.replace(/\D/g, '');

/** The WhatsApp Cloud API request body for one message. */
export function whatsappBody(config: WhatsAppConfig, message: Message): Record<string, unknown> {
  const name = `${config.templatePrefix}${message.template}`;
  const language = { code: config.language };
  if (message.template === 'otp') {
    const code = message.params?.code ?? '';
    return {
      messaging_product: 'whatsapp',
      to: digits(message.to),
      type: 'template',
      template: {
        name,
        language,
        components: [
          { type: 'body', parameters: [{ type: 'text', text: code }] },
          // Authentication templates carry the code on their copy-code button too.
          {
            type: 'button',
            sub_type: 'url',
            index: '0',
            parameters: [{ type: 'text', text: code }],
          },
        ],
      },
    };
  }
  const link = message.params?.link ?? '';
  const text =
    link && message.text.endsWith(link) ? message.text.slice(0, -link.length).trim() : message.text;
  return {
    messaging_product: 'whatsapp',
    to: digits(message.to),
    type: 'template',
    template: {
      name,
      language,
      components: [
        {
          type: 'body',
          parameters: [
            // Template variables can't hold line breaks or long runs of spaces.
            { type: 'text', text: text.replace(/\s+/g, ' ').slice(0, 1000) },
            { type: 'text', text: link || '-' },
          ],
        },
      ],
    },
  };
}

export function whatsappCloudSender(config: WhatsAppConfig, fetcher: Fetch = fetch): MessageSender {
  return {
    async send(channel, message) {
      if (channel !== 'whatsapp') throw new Error('the WhatsApp sender only sends WhatsApp');
      const res = await fetcher(
        `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${config.token}`, 'content-type': 'application/json' },
          body: JSON.stringify(whatsappBody(config, message)),
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!res.ok) throw new Error(`WhatsApp Cloud API answered ${res.status}`);
    },
  };
}

export function twilioSmsSender(config: TwilioConfig, fetcher: Fetch = fetch): MessageSender {
  return {
    async send(channel, message) {
      if (channel !== 'sms') throw new Error('the Twilio sender only sends SMS');
      const form = new URLSearchParams({
        To: message.to,
        // A Messaging Service SID starts with MG; anything else is a sender number.
        [config.from.startsWith('MG') ? 'MessagingServiceSid' : 'From']: config.from,
        Body: message.text,
      });
      const auth = Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64');
      const res = await fetcher(
        `https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`,
        {
          method: 'POST',
          headers: {
            authorization: `Basic ${auth}`,
            'content-type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!res.ok) throw new Error(`Twilio answered ${res.status}`);
    },
  };
}

/** WhatsApp and SMS together; refuses to start with settings missing. */
export function liveSender(
  whatsapp: WhatsAppConfig,
  twilio: TwilioConfig,
  fetcher: Fetch = fetch,
): MessageSender {
  const missing = [
    ...(!whatsapp.token ? ['WHATSAPP_TOKEN'] : []),
    ...(!whatsapp.phoneNumberId ? ['WHATSAPP_PHONE_NUMBER_ID'] : []),
    ...(!twilio.accountSid ? ['TWILIO_ACCOUNT_SID'] : []),
    ...(!twilio.authToken ? ['TWILIO_AUTH_TOKEN'] : []),
    ...(!twilio.from ? ['TWILIO_FROM'] : []),
  ];
  if (missing.length > 0) {
    throw new Error(`NOTIFY_PROVIDER=live needs ${missing.join(', ')}`);
  }
  const senders: Record<Channel, MessageSender> = {
    whatsapp: whatsappCloudSender(whatsapp, fetcher),
    sms: twilioSmsSender(twilio, fetcher),
  };
  return { send: (channel, message) => senders[channel].send(channel, message) };
}
