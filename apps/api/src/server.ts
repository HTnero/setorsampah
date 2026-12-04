import { buildApp } from './app';
import { checkProductionConfig, config } from './config';
import { createPool } from './db/pool';
import { encryptorFromConfig } from './lib/kms';
import { pgPhotoStore, s3PhotoStore } from './lib/photos';
import { loggerOptions } from './logger';
import { senderFromConfig } from './notify/sender';

checkProductionConfig();
const pool = createPool(config.databaseUrl, config.dbPoolMax);
const photos = config.photoStore === 'db' ? pgPhotoStore(pool) : s3PhotoStore(config.s3);

const app = buildApp({
  logger: loggerOptions(process.env.SERVICE_NAME ?? 'api'),
  version: config.version,
  trustProxy: config.trustProxy,
  demoMessages: config.notifyProvider === 'demo',
  services: {
    pool,
    sender: senderFromConfig(pool),
    encryptor: await encryptorFromConfig(),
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
    ...(config.photoStore === 's3'
      ? {
          storage: async () => {
            const res = await fetch(config.storageHealthUrl);
            if (!res.ok) throw new Error(`storage answered ${res.status}`);
          },
        }
      : {}),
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
