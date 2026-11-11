import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { decodeJwt, decodeProtectedHeader, jwtVerify } from 'jose';
import { describe, expect, it } from 'vitest';
import { createAccountLimiter, GAME_ACCESS_TTL_SECONDS, issueGameAccessToken } from './game-access';

const { privateKey } = generateKeyPairSync('ed25519');
const config = {
  privateKey,
  kid: 'unit-key',
  issuer: 'http://localhost:3000',
  audience: 'dnd-vtt-game-api',
};
const subject = { userId: 'user_123', sessionId: 'session_456' };

describe('game-access token (T1.07, ADR-032)', () => {
  it('is an EdDSA JWT that verifies with the matching public key and exact claims', async () => {
    const { accessToken, tokenType, expiresInSeconds } = await issueGameAccessToken(
      config,
      subject,
    );
    expect(tokenType).toBe('Bearer');
    expect(expiresInSeconds).toBe(300);

    const { payload, protectedHeader } = await jwtVerify(accessToken, createPublicKey(privateKey), {
      algorithms: ['EdDSA'],
      issuer: 'http://localhost:3000',
      audience: 'dnd-vtt-game-api',
    });
    expect(protectedHeader).toEqual({ alg: 'EdDSA', kid: 'unit-key', typ: 'JWT' });
    // Exactly the agreed claims: identity + session only, no roles or permissions.
    expect(Object.keys(payload).sort()).toEqual([
      'aud',
      'exp',
      'iat',
      'iss',
      'jti',
      'nbf',
      'sid',
      'sub',
    ]);
    expect(payload.sub).toBe('user_123');
    expect(payload.sid).toBe('session_456');
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(GAME_ACCESS_TTL_SECONDS);
    expect(payload.nbf).toBe(payload.iat);
  });

  it('gives every token a unique jti', async () => {
    const a = decodeJwt((await issueGameAccessToken(config, subject)).accessToken);
    const b = decodeJwt((await issueGameAccessToken(config, subject)).accessToken);
    expect(a.jti).not.toBe(b.jti);
  });

  it('fails verification when tampered, signed by another key, or expired', async () => {
    const { accessToken } = await issueGameAccessToken(config, subject);
    const publicKey = createPublicKey(privateKey);
    const [h, p, s] = accessToken.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({ ...decodeJwt(accessToken), sub: 'someone_else' }),
    ).toString('base64url');
    await expect(jwtVerify(`${h}.${forgedPayload}.${s}`, publicKey)).rejects.toThrow();

    const other = generateKeyPairSync('ed25519');
    await expect(jwtVerify(accessToken, createPublicKey(other.privateKey))).rejects.toThrow();

    const old = await issueGameAccessToken(config, subject, new Date(Date.now() - 301_000));
    await expect(jwtVerify(old.accessToken, publicKey)).rejects.toThrow(/exp/);
    expect(decodeProtectedHeader(old.accessToken).alg).toBe('EdDSA');
    expect(p).toBeTruthy();
  });
});

describe('per-account token limiter', () => {
  it('allows 10 per window per account, then reports a retry delay, then resets', () => {
    const limiter = createAccountLimiter(10, 60_000);
    const t0 = 1_000_000;
    for (let i = 0; i < 10; i++) expect(limiter.take('alice', t0).allowed).toBe(true);
    const blocked = limiter.take('alice', t0 + 1_000);
    expect(blocked).toEqual({ allowed: false, retryAfterSeconds: 59 });
    expect(limiter.take('bob', t0 + 1_000).allowed).toBe(true); // separate account
    expect(limiter.take('alice', t0 + 60_001).allowed).toBe(true); // window reset
  });
});
