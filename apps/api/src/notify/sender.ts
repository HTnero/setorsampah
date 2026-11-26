/** The message sender the API and the worker use, chosen by NOTIFY_PROVIDER (stage 7.5). */
import { config } from '../config';
import { httpSender, type MessageSender } from './messages';
import { liveSender } from './providers';

export function senderFromConfig(): MessageSender {
  return config.notifyProvider === 'live'
    ? liveSender(config.whatsapp, config.twilio)
    : httpSender(config.notifyBaseUrl);
}
