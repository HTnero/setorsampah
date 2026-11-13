import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { isApiErrorBody } from '@setorsampah/shared';
import { buildApp } from './app';

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('GET /healthz', () => {
  it('answers 200 when every check passes', async () => {
    app = buildApp({ checks: { database: async () => undefined }, version: 'test' });
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', version: 'test', checks: { database: 'ok' } });
  });

  it('answers 503 and names the failing check', async () => {
    app = buildApp({
      checks: {
        database: async () => undefined,
        storage: async () => {
          throw new Error('down');
        },
      },
    });
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(503);
    expect(res.json().checks).toEqual({ database: 'ok', storage: 'error' });
  });

  it('treats a check that hangs as failed', async () => {
    app = buildApp({
      checks: { slow: () => new Promise<void>(() => undefined) },
      checkTimeoutMs: 50,
    });
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(503);
  });
});

describe('request IDs', () => {
  it('returns a new request ID', async () => {
    app = buildApp({ checks: {} });
    const res = await app.inject({ method: 'GET', url: '/v1/meta' });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('reuses an incoming request ID', async () => {
    app = buildApp({ checks: {} });
    const res = await app.inject({
      method: 'GET',
      url: '/v1/meta',
      headers: { 'x-request-id': 'abc-123' },
    });
    expect(res.headers['x-request-id']).toBe('abc-123');
  });
});

describe('errors', () => {
  it('uses the standard envelope for unknown routes', async () => {
    app = buildApp({ checks: {} });
    const res = await app.inject({ method: 'GET', url: '/v1/does-not-exist' });
    expect(res.statusCode).toBe(404);
    const body: unknown = res.json();
    expect(isApiErrorBody(body)).toBe(true);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('hides the details of unexpected errors', async () => {
    app = buildApp({ checks: {} });
    app.get('/boom', async () => {
      throw new Error('secret internal detail');
    });
    const res = await app.inject({ method: 'GET', url: '/boom' });
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('secret internal detail');
    expect(res.json().error.code).toBe('INTERNAL');
  });
});
