import type { LoggerOptions } from 'pino';
import { config } from './config';

/**
 * Personal data never reaches the logs (DESIGN.md 8.3). Any log field with one of these
 * names is replaced before it is written. Add new names here as features arrive.
 */
export const REDACTED_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  '*.phone',
  '*.pin',
  '*.otp',
  '*.code',
  '*.password',
  '*.address',
  '*.accountNumber',
  '*.account_number',
  '*.holderName',
  '*.holder_name',
];

export function loggerOptions(service: string): LoggerOptions {
  return {
    level: config.logLevel,
    base: { service },
    redact: { paths: REDACTED_PATHS, censor: '[redacted]' },
    timestamp: () => `,"time":"${new Date().toISOString()}"`,
  };
}
