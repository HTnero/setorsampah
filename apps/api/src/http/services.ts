import type { Pool } from 'pg';
import type { Encryptor } from '../lib/crypto';
import type { MessageSender } from '../notify/messages';

/** Everything route handlers need, passed in so tests can supply their own. */
export interface Services {
  pool: Pool;
  sender: MessageSender;
  encryptor: Encryptor;
  /** The current time. Tests move it forward to check expiries and lockouts. */
  clock: () => Date;
  settings: {
    authSecret: string;
    pinPepper: string;
    cookieSecure: boolean;
    publicBaseUrl: string;
  };
}
