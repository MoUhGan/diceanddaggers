import { ErrorResponse, Me } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { loadEnv } from '../env.js';
import { createGameAccessVerifier } from '../security/game-access.js';
import { gameAccessConfig, newTestKey, signTestToken } from '../security/test-tokens.js';
import type { MeRecord, ProfileChanges, ProfileStore } from './me-routes.js';
import { BASE_TEST_ENV } from '../test-env.js';

const env = loadEnv(BASE_TEST_ENV);
const key = newTestKey();
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
// session-a → Alice, session-b → Bob.
const verifier = createGameAccessVerifier(gameAccessConfig(key), async (sid) =>
  sid === 'session-a' ? { profileId: ALICE } : sid === 'session-b' ? { profileId: BOB } : null,
);

/** In-memory store with the same semantics as the PostgreSQL one. */
function memoryStore() {
  let clock = 1_000;
  const rows = new Map<string, MeRecord>();
  const add = (profileId: string, displayName: string) =>
    rows.set(profileId, {
      profileId,
      displayName,
      email: `${displayName.toLowerCase()}@example.test`,
      emailVerified: true,
      preferences: {},
      updatedAt: new Date(clock * 1000),
      rev: String(clock++),
    });
  add(ALICE, 'Alice');
  add(BOB, 'Bob');
  const calls: { profileId: string; changes: ProfileChanges }[] = [];
  const store: ProfileStore = {
    get: async (id) => rows.get(id) ?? null,
    update: async (id, changes, expectedRev) => {
      calls.push({ profileId: id, changes });
      const r = rows.get(id);
      if (!r) return { status: 'missing' };
      if (expectedRev !== null && expectedRev !== r.rev) return { status: 'stale' };
      const next: MeRecord = {
        ...r,
        displayName: changes.displayName ?? r.displayName,
        preferences: changes.preferences
          ? { ...(r.preferences as object), ...changes.preferences, version: 1 }
          : r.preferences,
        updatedAt: new Date(clock * 1000),
        rev: String(clock++),
      };
      rows.set(id, next);
      return { status: 'ok', record: next };
    },
  };
  return { store, rows, calls };
}

let app: FastifyInstance | undefined;
let mem: ReturnType<typeof memoryStore>;
let aliceAuth: string;

beforeEach(async () => {
  mem = memoryStore();
  app = await buildApp({ env, logger: false, verifier, profileStore: mem.store });
  aliceAuth = `Bearer ${await signTestToken({ key, sid: 'session-a' })}`;
});
afterEach(async () => {
  await app?.close();
  app = undefined;
});

function api(): FastifyInstance {
  if (!app) throw new Error('app not built');
  return app;
}

const patch = (body: unknown, headers: Record<string, string> = {}) =>
  api().inject({
    method: 'PATCH',
    url: '/api/me',
    headers: { authorization: aliceAuth, 'content-type': 'application/json', ...headers },
    payload: JSON.stringify(body),
  });

describe('GET /api/me (T1.10)', () => {
  it('returns only the caller’s own allowlisted profile, with an ETag and no-store', async () => {
    const res = await api().inject({
      method: 'GET',
      url: '/api/me',
      headers: { authorization: aliceAuth },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { data: unknown; meta: { requestId: string } };
    const me = Me.parse(body.data); // strict: no extra fields slipped through
    expect(me.profileId).toBe(ALICE);
    expect(me.displayName).toBe('Alice');
    expect(me.preferences).toMatchObject({ version: 1, theme: 'system', diceAnimation: true });
    expect(res.headers.etag).toBe(`"${mem.rows.get(ALICE)?.rev}"`);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(body.meta.requestId).toBe(res.headers['x-request-id']);
  });

  it('a different token gets a different profile; identity is never taken from the request', async () => {
    const bobAuth = `Bearer ${await signTestToken({ key, sid: 'session-b' })}`;
    const res = await api().inject({
      method: 'GET',
      url: `/api/me?profileId=${ALICE}`,
      headers: { authorization: bobAuth, 'x-profile-id': ALICE },
    });
    expect((res.json() as { data: Me }).data.profileId).toBe(BOB);
  });

  it('requires a valid token', async () => {
    const res = await api().inject({ method: 'GET', url: '/api/me' });
    expect(res.statusCode).toBe(401);
    ErrorResponse.parse(res.json());
  });
});

describe('PATCH /api/me (T1.10)', () => {
  it('updates the display name (normalized) and merges preferences', async () => {
    const res = await patch({
      displayName: '  Dungeon   Master ',
      preferences: { diceAnimation: false },
    });
    expect(res.statusCode).toBe(200);
    const me = Me.parse((res.json() as { data: unknown }).data);
    expect(me.displayName).toBe('Dungeon Master');
    expect(me.preferences.diceAnimation).toBe(false);
    expect(me.preferences.theme).toBe('system');

    const res2 = await patch({ preferences: { theme: 'dark' } });
    const me2 = Me.parse((res2.json() as { data: unknown }).data);
    expect(me2.preferences).toMatchObject({ theme: 'dark', diceAnimation: false });
    expect(me2.displayName).toBe('Dungeon Master');
    expect(mem.rows.get(BOB)?.displayName).toBe('Bob'); // nobody else touched
  });

  it('rejects identity/permission/unknown fields with 422 and changes nothing', async () => {
    for (const body of [
      { displayName: 'X', profileId: BOB },
      { displayName: 'X', authUserId: 'someone' },
      { displayName: 'X', role: 'dm' },
      { preferences: { isAdmin: true } },
      { displayName: '' },
      { displayName: 'a'.repeat(81) },
      { displayName: 'evil\u202etxt' },
      {},
      [],
      null,
    ]) {
      const res = await patch(body);
      expect(res.statusCode, JSON.stringify(body)).toBe(422);
      const err = ErrorResponse.parse(res.json());
      expect(err.error.code).toBe('VALIDATION_FAILED');
      expect(err.error.details.length).toBeGreaterThan(0);
    }
    expect(mem.calls).toHaveLength(0);
    expect(mem.rows.get(ALICE)?.displayName).toBe('Alice');
  });

  it('names only client-sent fields in validation details', async () => {
    const res = await patch({ displayName: 'X', profileId: BOB, preferences: { theme: 'neon' } });
    const { details } = ErrorResponse.parse(res.json()).error;
    expect(details).toEqual(
      expect.arrayContaining([
        { field: 'profileId', message: 'This field cannot be changed.' },
        { field: 'preferences.theme', message: 'Invalid value.' },
      ]),
    );
  });

  it('honours If-Match: current ETag succeeds, stale or malformed gives 412', async () => {
    const etag = (
      await api().inject({ method: 'GET', url: '/api/me', headers: { authorization: aliceAuth } })
    ).headers.etag as string;
    const ok = await patch({ displayName: 'First' }, { 'if-match': etag });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers.etag).not.toBe(etag);

    for (const ifMatch of [etag, 'W/"1"', 'garbage']) {
      const stale = await patch({ displayName: 'Second' }, { 'if-match': ifMatch });
      expect(stale.statusCode, ifMatch).toBe(412);
      expect(ErrorResponse.parse(stale.json()).error.code).toBe('PRECONDITION_FAILED');
    }
    expect(mem.rows.get(ALICE)?.displayName).toBe('First');
    expect((await patch({ displayName: 'Any' }, { 'if-match': '*' })).statusCode).toBe(200);
  });

  it('non-JSON bodies are rejected without echoing internals', async () => {
    const res = await api().inject({
      method: 'PATCH',
      url: '/api/me',
      headers: { authorization: aliceAuth, 'content-type': 'application/json' },
      payload: '{"displayName":',
    });
    expect(res.statusCode).toBe(400);
    expect(ErrorResponse.parse(res.json()).error.message).toBe('The request was not valid.');
  });
});
