import { describe, expect, it } from 'vitest';
import { EnvValidationError, isLoopbackUrl, loadEnv } from './env.js';
import { BASE_TEST_ENV } from './test-env.js';

describe('env validation (T0.15 / T0.19)', () => {
  it('reports invalid keys by name only', () => {
    expect(() =>
      loadEnv({ ...BASE_TEST_ENV, GAME_API_PORT: 'not-a-port', WEB_ORIGIN: 'nope' }),
    ).toThrowError(/GAME_API_PORT.*WEB_ORIGIN|WEB_ORIGIN.*GAME_API_PORT/);
    try {
      loadEnv({ ...BASE_TEST_ENV, WEB_ORIGIN: 'super-secret-value' });
      expect.unreachable();
    } catch (e) {
      expect(String(e)).not.toContain('super-secret-value');
    }
  });

  it('requires database and storage settings, naming each missing key', () => {
    try {
      loadEnv({ NODE_ENV: 'development' });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(EnvValidationError);
      const keys = (e as EnvValidationError).invalidKeys;
      for (const k of [
        'DATABASE_URL',
        'S3_ENDPOINT',
        'S3_REGION',
        'S3_BUCKET',
        'S3_ACCESS_KEY_ID',
        'S3_SECRET_ACCESS_KEY',
      ]) {
        expect(keys).toContain(k);
      }
    }
  });

  it('never echoes a secret value in the error', () => {
    const secret = 'pw-0123456789abcdef';
    try {
      loadEnv({ ...BASE_TEST_ENV, DATABASE_URL: `mysql://u:${secret}@127.0.0.1/x` });
      expect.unreachable();
    } catch (e) {
      expect(String(e)).toContain('DATABASE_URL');
      expect(String(e)).not.toContain(secret);
    }
  });

  it('refuses non-loopback database/storage hosts outside production', () => {
    for (const nodeEnv of ['development', 'test']) {
      expect(() =>
        loadEnv({
          ...BASE_TEST_ENV,
          NODE_ENV: nodeEnv,
          DATABASE_URL: 'postgres://u:p@postgres.railway.internal:5432/railway',
        }),
      ).toThrowError(/DATABASE_URL/);
      expect(() =>
        loadEnv({
          ...BASE_TEST_ENV,
          NODE_ENV: nodeEnv,
          S3_ENDPOINT: 'https://storage.example.com',
        }),
      ).toThrowError(/S3_ENDPOINT/);
      expect(() =>
        loadEnv({ ...BASE_TEST_ENV, NODE_ENV: nodeEnv, WEB_ORIGIN: 'https://evil.example' }),
      ).toThrowError(/WEB_ORIGIN/);
    }
  });

  it('allows hosted endpoints only in production, and then requires an https web origin', () => {
    const hosted = {
      ...BASE_TEST_ENV,
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://u:p@postgres.railway.internal:5432/railway',
      S3_ENDPOINT: 'https://storage.example.com',
    };
    expect(() => loadEnv(hosted)).toThrowError(/WEB_ORIGIN/); // http://localhost:3000
    const env = loadEnv({
      ...hosted,
      WEB_ORIGIN: 'https://vtt.example.com',
      GAME_ACCESS_JWT_ISSUER: 'https://vtt.example.com',
    });
    expect(env.databaseUrl).toContain('railway.internal');
    expect(env.webOrigin).toBe('https://vtt.example.com');
  });

  it('defaults to localhost:4000, honours Railway-style PORT, path-style S3', () => {
    const env = loadEnv(BASE_TEST_ENV);
    expect(env.port).toBe(4000);
    expect(env.host).toBe('127.0.0.1');
    expect(env.storage.forcePathStyle).toBe(true);
    expect(loadEnv({ ...BASE_TEST_ENV, PORT: '8080' }).port).toBe(8080);
    expect(loadEnv({ ...BASE_TEST_ENV, S3_FORCE_PATH_STYLE: 'false' }).storage.forcePathStyle).toBe(
      false,
    );
  });

  it('isLoopbackUrl recognises loopback hosts only', () => {
    expect(isLoopbackUrl('http://127.0.0.1:8333')).toBe(true);
    expect(isLoopbackUrl('postgres://u:p@localhost:5432/x')).toBe(true);
    expect(isLoopbackUrl('http://[::1]:8333')).toBe(true);
    expect(isLoopbackUrl('http://192.168.1.251:8333')).toBe(false);
    expect(isLoopbackUrl('http://127.0.0.1.evil.example')).toBe(false);
  });
});

describe('game-access JWT settings (T1.06, ADR-032)', () => {
  const key = { kty: 'OKP', crv: 'Ed25519', x: 'B'.repeat(43), kid: 'k2' };
  const withKeys = (keys: unknown) => ({
    ...BASE_TEST_ENV,
    GAME_ACCESS_JWT_PUBLIC_KEYS: JSON.stringify(keys),
  });

  it('accepts a JWKS with a current and a previous public Ed25519 key', () => {
    const env = loadEnv(withKeys({ keys: [{ ...key, kid: 'k1' }, key] }));
    expect(env.gameAccess.publicKeys.map((k) => k.kid)).toEqual(['k1', 'k2']);
    expect(env.gameAccess.issuer).toBe('http://localhost:3000');
    expect(env.gameAccess.audience).toBe('dnd-vtt-game-api');
  });

  it('rejects private key material, other algorithms, bad JSON and duplicate key ids', () => {
    for (const bad of [
      { keys: [{ ...key, d: 'C'.repeat(43) }] }, // private part must never be here
      { keys: [{ kty: 'RSA', n: 'x', e: 'AQAB', kid: 'r' }] },
      { keys: [{ ...key, crv: 'Ed448' }] },
      { keys: [] },
      { keys: [key, key] },
    ]) {
      expect(() => loadEnv(withKeys(bad)), JSON.stringify(bad)).toThrow(
        /GAME_ACCESS_JWT_PUBLIC_KEYS/,
      );
    }
    expect(() => loadEnv({ ...BASE_TEST_ENV, GAME_ACCESS_JWT_PUBLIC_KEYS: 'not json' })).toThrow(
      /GAME_ACCESS_JWT_PUBLIC_KEYS/,
    );
  });

  it('requires a local issuer outside production and https in production', () => {
    expect(() =>
      loadEnv({ ...BASE_TEST_ENV, GAME_ACCESS_JWT_ISSUER: 'https://vtt.example.com' }),
    ).toThrow(/GAME_ACCESS_JWT_ISSUER/);
    expect(() =>
      loadEnv({
        ...BASE_TEST_ENV,
        NODE_ENV: 'production',
        WEB_ORIGIN: 'https://vtt.example.com',
        GAME_ACCESS_JWT_ISSUER: 'http://vtt.example.com',
      }),
    ).toThrow(/GAME_ACCESS_JWT_ISSUER/);
  });
});
