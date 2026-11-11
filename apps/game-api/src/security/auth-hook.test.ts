import { ErrorResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { loadEnv } from '../env.js';
import { BASE_TEST_ENV } from '../test-env.js';
import { createGameAccessVerifier } from './game-access.js';
import { gameAccessConfig, newTestKey, signTestToken } from './test-tokens.js';

// T1.08: every /api/* route requires a verified bearer token; health stays public.
const env = loadEnv(BASE_TEST_ENV);
const key = newTestKey();
const verifier = createGameAccessVerifier(gameAccessConfig(key), async (sid) =>
  sid === 'session-1' ? { profileId: 'profile-1' } : null,
);
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function withProbeRoute(): Promise<FastifyInstance> {
  const a = await buildApp({ env, logger: false, verifier });
  a.get('/api/probe', { config: { access: 'self' } }, async (req) => ({
    profileId: req.principal?.profileId ?? null,
  }));
  return a;
}

describe('REST authentication hook (T1.08)', () => {
  it('lets a valid bearer token through and exposes the principal', async () => {
    app = await withProbeRoute();
    const token = await signTestToken({ key });
    const res = await app.inject({
      method: 'GET',
      url: '/api/probe',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ profileId: 'profile-1' });
  });

  it('answers 401 with the standard envelope and no details for every bad credential', async () => {
    app = await withProbeRoute();
    const expired = await signTestToken({ key, exp: -60 });
    for (const authorization of [undefined, 'Bearer nope', `Bearer ${expired}`, 'Basic abc']) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/probe',
        ...(authorization ? { headers: { authorization } } : {}),
      });
      expect(res.statusCode).toBe(401);
      expect(res.headers['www-authenticate']).toBe('Bearer');
      const body = ErrorResponse.parse(res.json());
      expect(['UNAUTHENTICATED', 'TOKEN_EXPIRED']).toContain(body.error.code);
      expect(body.error.details).toEqual([]);
    }
  });

  it('denies /api/* even for routes that do not exist (no route probing)', async () => {
    app = await withProbeRoute();
    const res = await app.inject({ method: 'GET', url: '/api/does-not-exist' });
    expect(res.statusCode).toBe(401);
  });

  it('keeps health checks public', async () => {
    app = await withProbeRoute();
    expect((await app.inject({ method: 'GET', url: '/health/live' })).statusCode).toBe(200);
  });

  it('fails closed when no verifier is configured', async () => {
    app = await buildApp({ env, logger: false });
    app.get('/api/probe', { config: { access: 'self' } }, async () => ({ leaked: true }));
    expect((await app.inject({ method: 'GET', url: '/api/probe' })).statusCode).toBe(401);
  });
});
