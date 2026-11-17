import { afterEach, describe, expect, it } from 'vitest';
import { ErrorResponse, LivenessResponse, ReadinessResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { loadEnv } from './env.js';
import { BASE_TEST_ENV } from './test-env.js';

const env = loadEnv(BASE_TEST_ENV);
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('health endpoints', () => {
  it('GET /health/live returns ok', async () => {
    app = await buildApp({ env, logger: false });
    const res = await app.inject({ method: 'GET', url: '/health/live' });
    expect(res.statusCode).toBe(200);
    expect(LivenessResponse.parse(res.json())).toEqual({ status: 'ok', service: 'game-api' });
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('GET /health/ready is ready when all probes pass', async () => {
    app = await buildApp({
      env,
      logger: false,
      readinessProbes: [{ name: 'fake-db', check: async () => ({ ok: true }) }],
    });
    const res = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(res.statusCode).toBe(200);
    expect(ReadinessResponse.parse(res.json()).status).toBe('ready');
  });

  it('GET /health/ready is 503 when a dependency fails, without leaking error text', async () => {
    app = await buildApp({
      env,
      logger: false,
      readinessProbes: [
        {
          name: 'fake-db',
          check: async () => {
            throw new Error('password authentication failed for user secret_user');
          },
        },
      ],
    });
    const res = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(res.statusCode).toBe(503);
    const body = ReadinessResponse.parse(res.json());
    expect(body.status).toBe('not_ready');
    expect(res.body).not.toContain('secret_user');
  });

  it('readiness reports not_ready once shutdown begins (liveness stays up)', async () => {
    app = await buildApp({ env, logger: false, isShuttingDown: () => true });
    expect((await app.inject({ method: 'GET', url: '/health/ready' })).statusCode).toBe(503);
    expect((await app.inject({ method: 'GET', url: '/health/live' })).statusCode).toBe(200);
  });
});

describe('errors and request IDs', () => {
  it('unknown route returns the standard NOT_FOUND envelope', async () => {
    app = await buildApp({ env, logger: false });
    const res = await app.inject({ method: 'GET', url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('NOT_FOUND');
  });

  it('500s are generic and never echo internals', async () => {
    app = await buildApp({ env, logger: false });
    app.get('/boom', async () => {
      throw new Error('db connection string postgres://user:pw@host');
    });
    const res = await app.inject({ method: 'GET', url: '/boom' });
    expect(res.statusCode).toBe(500);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('INTERNAL_ERROR');
    expect(res.body).not.toContain('postgres://');
  });

  it('echoes a valid UUID x-request-id and replaces a junk one', async () => {
    app = await buildApp({ env, logger: false });
    const id = '6e9c89b6-02b9-4320-a508-8fb0cad8dca5';
    const good = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { 'x-request-id': id },
    });
    expect(good.headers['x-request-id']).toBe(id);
    const junk = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { 'x-request-id': '<script>' },
    });
    expect(junk.headers['x-request-id']).not.toBe('<script>');
  });
});

describe('CORS', () => {
  it('allows the configured web origin and refuses others', async () => {
    app = await buildApp({ env, logger: false });
    const allowed = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { origin: 'http://localhost:3000' },
    });
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    const evil = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { origin: 'http://evil.example' },
    });
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('lets the web app use every method its routes need (PUT saves the campaign story)', async () => {
    app = await buildApp({ env, logger: false });
    const pre = await app.inject({
      method: 'OPTIONS',
      url: '/api/campaigns/00000000-0000-4000-8000-000000000000/story',
      headers: {
        origin: 'http://localhost:3000',
        'access-control-request-method': 'PUT',
        'access-control-request-headers': 'authorization,content-type,if-match',
      },
    });
    const methods = String(pre.headers['access-control-allow-methods'] ?? '');
    for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) expect(methods).toContain(m);
  });

  it('does not allow credentials or the 127.0.0.1 alias of the web origin', async () => {
    app = await buildApp({ env, logger: false });
    const alias = await app.inject({
      method: 'OPTIONS',
      url: '/health/live',
      headers: { origin: 'http://127.0.0.1:3000', 'access-control-request-method': 'GET' },
    });
    expect(alias.headers['access-control-allow-origin']).toBeUndefined();
    expect(alias.headers['access-control-allow-credentials']).toBeUndefined();
  });
});

describe('security headers (T0.20)', () => {
  it('sends nosniff and private/no-store on every response, including errors', async () => {
    app = await buildApp({ env, logger: false });
    for (const url of ['/health/live', '/does-not-exist']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['cache-control']).toBe('private, no-store');
    }
  });
});
