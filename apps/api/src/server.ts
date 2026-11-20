import { buildApp } from './app';
import { config } from './config';
import { createPool } from './db/pool';
import { createLocalEncryptor } from './lib/crypto';
import { s3PhotoStore } from './lib/photos';
import { loggerOptions } from './logger';
import { httpSender } from './notify/messages';

const pool = createPool();
const photos = s3PhotoStore(config.s3);

const app = buildApp({
  logger: loggerOptions(process.env.SERVICE_NAME ?? 'api'),
  version: config.version,
  services: {
    pool,
    sender: httpSender(config.notifyBaseUrl),
    encryptor: createLocalEncryptor(config.encryptionKey),
    photos,
    clock: () => new Date(),
    settings: {
      authSecret: config.authSecret,
      pinPepper: config.pinPepper,
      cookieSecure: config.cookieSecure,
      publicBaseUrl: config.publicBaseUrl,
    },
  },
  checks: {
    database: async () => {
      await pool.query('SELECT 1');
    },
    storage: async () => {
      const res = await fetch(config.storageHealthUrl);
      if (!res.ok) throw new Error(`storage answered ${res.status}`);
    },
    // A signed request to the photo bucket, creating it on first use.
    photos: () => photos.ensureReady(),
  },
});

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

try {
  await app.listen({ port: config.port, host: config.host });
} catch (err) {
  app.log.error({ err }, 'failed to start');
  process.exit(1);
}
