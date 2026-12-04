/** The message sender the API and the worker use, chosen by NOTIFY_PROVIDER (stage 7.5). */
import type { Pool } from 'pg';
import { config } from '../config';
import { demoSender } from './demo';
import { httpSender, type MessageSender } from './messages';
import { liveSender } from './providers';

export function senderFromConfig(pool: Pool): MessageSender {
  if (config.notifyProvider === 'live') return liveSender(config.whatsapp, config.twilio);
  if (config.notifyProvider === 'demo') return demoSender(pool);
  return httpSender(config.notifyBaseUrl);
}
