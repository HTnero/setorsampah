/**
 * The API as one Vercel Function (docs/VERCEL.md): the same app as server.ts, with the
 * differences a serverless host needs.
 * - Photos are kept in the database and messages go to the demo message page, since the
 *   free demo has no object storage or WhatsApp and SMS accounts (lib/vercel-env.ts).
 * - Nothing runs between requests, so the worker's background work runs after a request,
 *   at most once a minute, and from a daily cron request (GET /v1/internal/cron).
 * Bundled by scripts/vercel-build.mjs.
 */
import './serverless-env';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { buildApp } from './app';
import { checkProductionConfig, config } from './config';
import { createPool } from './db/pool';
import { runBackgroundWork } from './jobs/tick';
import { encryptorFromConfig } from './lib/kms';
import { pgPhotoStore, s3PhotoStore } from './lib/photos';
import { originalUrl } from './lib/vercel-env';
import { loggerOptions } from './logger';
import { senderFromConfig } from './notify/sender';
import { webPushSender } from './notify/webpush';

const BACKGROUND_EVERY_MS = 60_000;

/** Keeps the function alive for work after the response (Vercel's waitUntil). */
function afterResponse(work: Promise<unknown>): void {
  const context = (globalThis as unknown as Record<symbol, unknown>)[
    Symbol.for('@vercel/request-context')
  ] as { get?: () => { waitUntil?: (promise: Promise<unknown>) => void } | undefined } | undefined;
  context?.get?.()?.waitUntil?.(work);
}

async function start(): Promise<FastifyInstance> {
  checkProductionConfig();
  const pool = createPool(config.databaseUrl, config.dbPoolMax);
  const sender = senderFromConfig(pool);
  const photos = config.photoStore === 'db' ? pgPhotoStore(pool) : s3PhotoStore(config.s3);
  const push = webPushSender(config.vapid);
  const log = pino(loggerOptions('jobs'));
  const background = () =>
    runBackgroundWork({ pool, sender, push, log, publicBaseUrl: config.publicBaseUrl });

  const app = buildApp({
    logger: loggerOptions('api'),
    version: config.version,
    trustProxy: config.trustProxy,
    demoMessages: config.notifyProvider === 'demo',
    services: {
      pool,
      sender,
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
      photos: () => photos.ensureReady(),
    },
  });

  // Vercel's daily cron request; it sends CRON_SECRET as a bearer token.
  app.get('/v1/internal/cron', async (request, reply) => {
    if (!config.cronSecret || request.headers.authorization !== `Bearer ${config.cronSecret}`) {
      return reply.code(404).send();
    }
    return background();
  });

  let lastRun = 0;
  app.addHook('onResponse', async () => {
    const now = Date.now();
    if (now - lastRun < BACKGROUND_EVERY_MS) return;
    lastRun = now;
    afterResponse(
      background().catch((err: unknown) => log.error({ err }, 'background work failed')),
    );
  });

  await app.ready();
  return app;
}

let app: Promise<FastifyInstance> | undefined;

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  app ??= start().catch((err: unknown) => {
    app = undefined;
    throw err;
  });
  const ready = await app;
  req.url = originalUrl(req.url ?? '/');
  ready.server.emit('request', req, res);
}
