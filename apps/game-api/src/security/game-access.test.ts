import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../http/api-error.js';
import { createGameAccessVerifier, type SessionLookup } from './game-access.js';
import { AUDIENCE, gameAccessConfig, ISSUER, newTestKey, signTestToken } from './test-tokens.js';

// T1.08 — every way a game-access token can be wrong must fail closed.
const current = newTestKey('current');
const previous = newTestKey('previous');
const stranger = newTestKey('current'); // same kid, different key material

const active: SessionLookup = async (sid, sub) =>
  sid === 'session-1' && sub === 'user-1' ? { profileId: 'profile-1' } : null;
const verifier = createGameAccessVerifier(gameAccessConfig(current, previous), active);

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof ApiError ? `${e.statusCode}:${e.code}` : 'UNEXPECTED';
  }
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

describe('game-access token verification (T1.08)', () => {
  it('accepts a valid token and resolves the principal', async () => {
    const p = await verifier.verifyToken(await signTestToken({ key: current }));
    expect(p).toMatchObject({
      profileId: 'profile-1',
      authUserId: 'user-1',
      sessionId: 'session-1',
    });
    expect(p.expiresAt).toBeGreaterThan(Date.now());
  });

  it('accepts the previous key during rotation, rejects keys that are not configured', async () => {
    expect(await codeOf(verifier.verifyToken(await signTestToken({ key: previous })))).toBe('OK');
    const retired = newTestKey('retired');
    expect(await codeOf(verifier.verifyToken(await signTestToken({ key: retired })))).toBe(
      '401:UNAUTHENTICATED',
    );
    // A known kid signed by the wrong private key.
    expect(await codeOf(verifier.verifyToken(await signTestToken({ key: stranger })))).toBe(
      '401:UNAUTHENTICATED',
    );
  });

  it('rejects other algorithms, including alg=none and HMAC with the public key', async () => {
    const claims = {
      iss: ISSUER,
      aud: AUDIENCE,
      sub: 'user-1',
      sid: 'session-1',
      jti: 'x',
      iat: Math.floor(Date.now() / 1000),
      nbf: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 300,
    };
    const none = `${b64({ alg: 'none', typ: 'JWT', kid: 'current' })}.${b64(claims)}.`;
    expect(await codeOf(verifier.verifyToken(none))).toBe('401:UNAUTHENTICATED');
    const head = b64({ alg: 'HS256', typ: 'JWT', kid: 'current' });
    const body = b64(claims);
    const sig = createHmac('sha256', current.jwk.x).update(`${head}.${body}`).digest('base64url');
    expect(await codeOf(verifier.verifyToken(`${head}.${body}.${sig}`))).toBe(
      '401:UNAUTHENTICATED',
    );
  });

  it('enforces issuer, audience and required claims', async () => {
    for (const o of [
      { iss: 'http://localhost:4000' },
      { aud: 'someone-else' },
      { omit: ['sid' as const] },
      { omit: ['jti' as const] },
    ]) {
      expect(await codeOf(verifier.verifyToken(await signTestToken({ key: current, ...o })))).toBe(
        '401:UNAUTHENTICATED',
      );
    }
  });

  it('allows 30 s of clock skew and no more', async () => {
    const ok = [{ exp: -20 }, { nbf: 20, iat: 20 }];
    for (const o of ok) {
      expect(await codeOf(verifier.verifyToken(await signTestToken({ key: current, ...o })))).toBe(
        'OK',
      );
    }
    expect(
      await codeOf(verifier.verifyToken(await signTestToken({ key: current, exp: -45 }))),
    ).toBe('401:TOKEN_EXPIRED');
    expect(
      await codeOf(verifier.verifyToken(await signTestToken({ key: current, nbf: 60, iat: 60 }))),
    ).toBe('401:UNAUTHENTICATED');
  });

  it('rejects a revoked/unknown session or a session of a different user', async () => {
    for (const o of [{ sid: 'session-logged-out' }, { sub: 'user-2' }]) {
      expect(await codeOf(verifier.verifyToken(await signTestToken({ key: current, ...o })))).toBe(
        '401:UNAUTHENTICATED',
      );
    }
  });

  it('requires a well-formed "Bearer <jwt>" header', async () => {
    const token = await signTestToken({ key: current });
    expect(await codeOf(verifier.verifyAuthorizationHeader(`Bearer ${token}`))).toBe('OK');
    for (const h of [undefined, '', token, `bearer ${token}`, `Bearer ${token} x`, 'Basic abc']) {
      expect(await codeOf(verifier.verifyAuthorizationHeader(h))).toBe('401:UNAUTHENTICATED');
    }
    expect(await codeOf(verifier.verifyToken('x'.repeat(5000)))).toBe('401:UNAUTHENTICATED');
  });
});
