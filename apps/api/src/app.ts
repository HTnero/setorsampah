import { randomUUID } from 'node:crypto';
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyServerOptions,
} from 'fastify';
import { apiError } from '@setorsampah/shared';
import { registerAuth } from './http/auth';
import { registerRateLimits } from './lib/ratelimit';
import type { Services } from './http/services';
import { bookingRoutes } from './booking/routes';
import { adminCatalogRoutes } from './catalog/admin-routes';
import { settingsRoutes } from './catalog/settings-routes';
import { collectionRoutes } from './collection/routes';
import { disputeRoutes } from './disputes/routes';
import { handoverRoutes } from './handover/routes';
import { identityRoutes } from './identity/routes';
import { demoMessageRoutes } from './notify/demo';
import { pushRoutes } from './notify/routes';
import { reportRoutes } from './reports/routes';
import { metricsRoutes } from './analytics/metrics';
import { payoutRoutes } from './payouts/routes';
import { AppError } from './lib/errors';
import { oversightRoutes } from './oversight/routes';

export type HealthCheck = () => Promise<void>;

declare module 'fastify' {
  interface FastifyInstance {
    /** Every route registered, for the tenant-isolation and contract tests (stage 7.3). */
    routeList: Array<{ method: string; url: string }>;
  }
}

export interface AppOptions {
  /** Named dependency checks run by GET /healthz, for example the database. */
  checks: Record<string, HealthCheck>;
  logger?: FastifyServerOptions['logger'];
  version?: string;
  checkTimeoutMs?: number;
  /** Behind a reverse proxy, take the client's address from X-Forwarded-For. */
  trustProxy?: boolean;
  /** Database, messaging and clock. Without them only /healthz and /v1/meta exist. */
  services?: Services;
  /** The public demo's message page, /pesan (NOTIFY_PROVIDER=demo, notify/demo.ts). */
  demoMessages?: boolean;
}

function withTimeout(check: HealthCheck, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    check().then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function buildApp(options: AppOptions): FastifyInstance {
  const version = options.version ?? '0.0.0-dev';
  const app = Fastify({
    logger: options.logger ?? false,
    // Reuse an incoming X-Request-Id (from a proxy) or create one.
    requestIdHeader: 'x-request-id',
    genReqId: () => randomUUID(),
    trustProxy: options.trustProxy ?? false,
  });

  const routeList: Array<{ method: string; url: string }> = [];
  app.decorate('routeList', routeList);
  app.addHook('onRoute', (route) => {
    for (const method of [route.method].flat()) routeList.push({ method, url: route.url });
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  app.get('/healthz', async (_request, reply) => {
    const results: Record<string, 'ok' | 'error'> = {};
    await Promise.all(
      Object.entries(options.checks).map(async ([name, check]) => {
        try {
          await withTimeout(check, options.checkTimeoutMs ?? 2000);
          results[name] = 'ok';
        } catch (err) {
          results[name] = 'error';
          app.log.warn({ check: name, err }, 'health check failed');
        }
      }),
    );
    const healthy = Object.values(results).every((result) => result === 'ok');
    return reply
      .code(healthy ? 200 : 503)
      .send({ status: healthy ? 'ok' : 'degraded', version, checks: results });
  });

  app.get('/v1/meta', async () => ({
    name: 'SetorSampah API',
    version,
    time: new Date().toISOString(),
  }));

  if (options.services) {
    registerAuth(app, options.services);
    registerRateLimits(app, options.services);
    identityRoutes(app, options.services);
    adminCatalogRoutes(app, options.services);
    settingsRoutes(app, options.services);
    bookingRoutes(app, options.services);
    collectionRoutes(app, options.services);
    payoutRoutes(app, options.services);
    handoverRoutes(app, options.services);
    disputeRoutes(app, options.services);
    oversightRoutes(app, options.services);
    pushRoutes(app, options.services);
    reportRoutes(app, options.services);
    metricsRoutes(app, options.services);
    if (options.demoMessages) demoMessageRoutes(app, options.services.pool);
  }

  app.setNotFoundHandler((request, reply) => {
    reply
      .code(404)
      .send(apiError('NOT_FOUND', 'error.not_found', { method: request.method, url: request.url }));
  });

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error instanceof AppError) {
      if (error.statusCode >= 500) request.log.error({ err: error }, 'request failed');
      return reply
        .code(error.statusCode)
        .send(apiError(error.code, error.messageKey, error.details));
    }
    const status =
      error.statusCode !== undefined && error.statusCode >= 400 && error.statusCode < 500
        ? error.statusCode
        : 500;
    if (status >= 500) {
      request.log.error({ err: error }, 'unhandled error');
      return reply.code(500).send(apiError('INTERNAL', 'error.internal'));
    }
    if (error.validation) {
      return reply
        .code(400)
        .send(
          apiError('VALIDATION_FAILED', 'error.validation_failed', { issues: error.validation }),
        );
    }
    return reply.code(status).send(apiError('REQUEST_FAILED', 'error.request_failed'));
  });

  return app;
}
