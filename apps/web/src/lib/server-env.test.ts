import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadServerEnv } from './server-env';

const pem = (type: 'ed25519' | 'rsa') =>
  (type === 'rsa'
    ? generateKeyPairSync('rsa', { modulusLength: 2048 })
    : generateKeyPairSync('ed25519')
  ).privateKey
    .export({ type: 'pkcs8', format: 'pem' })
    .toString();

const BASE = {
  DATABASE_URL: 'postgres://placeholder_user:placeholder_pw@127.0.0.1:5432/vtt_dev',
  BETTER_AUTH_SECRET: 'x'.repeat(64),
  BETTER_AUTH_URL: 'http://localhost:3000',
  GAME_ACCESS_JWT_PRIVATE_KEY: pem('ed25519'),
  GAME_ACCESS_JWT_KID: 'test-key',
  GAME_ACCESS_JWT_ISSUER: 'http://localhost:3000',
  GAME_ACCESS_JWT_AUDIENCE: 'dnd-vtt-game-api',
};

describe('web server env (Better Auth config)', () => {
  it('accepts a local configuration and normalizes the auth origin', () => {
    expect(loadServerEnv({ ...BASE, BETTER_AUTH_URL: 'http://localhost:3000/' }).authUrl).toBe(
      'http://localhost:3000',
    );
  });

  it('accepts a one-line PEM with escaped newlines (hosted variables)', () => {
    const oneLine = BASE.GAME_ACCESS_JWT_PRIVATE_KEY.trim().split('\n').join('\\n');
    expect(oneLine).not.toContain('\n');
    const env = loadServerEnv({ ...BASE, GAME_ACCESS_JWT_PRIVATE_KEY: oneLine });
    expect(env.gameAccess.privateKey.asymmetricKeyType).toBe('ed25519');
  });

  it('names missing or malformed variables without echoing values', () => {
    const secret = 'short-secret-value';
    try {
      loadServerEnv({ ...BASE, BETTER_AUTH_SECRET: secret, DATABASE_URL: undefined });
      expect.unreachable();
    } catch (e) {
      expect(String(e)).toMatch(/BETTER_AUTH_SECRET/);
      expect(String(e)).toMatch(/DATABASE_URL/);
      expect(String(e)).not.toContain(secret);
    }
  });

  it('refuses a hosted database behind a local web origin', () => {
    expect(() =>
      loadServerEnv({ ...BASE, DATABASE_URL: 'postgres://u:p@db.railway.internal:5432/railway' }),
    ).toThrow(/DATABASE_URL/);
  });

  it('requires https for a hosted web origin', () => {
    expect(() => loadServerEnv({ ...BASE, BETTER_AUTH_URL: 'http://vtt.example.com' })).toThrow(
      /BETTER_AUTH_URL/,
    );
    expect(
      loadServerEnv({
        ...BASE,
        BETTER_AUTH_URL: 'https://vtt.example.com',
        GAME_ACCESS_JWT_ISSUER: 'https://vtt.example.com',
        SMTP_HOST: 'smtp.example.com',
        DATABASE_URL: 'postgres://u:p@db.railway.internal:5432/railway',
      }).authUrl,
    ).toBe('https://vtt.example.com');
  });
});

describe('profile display names (ADR-033)', () => {
  it('trims, collapses spaces, falls back to the email name and caps at 80 characters', async () => {
    const { profileDisplayName } = await import('./profile');
    expect(profileDisplayName('  Sir   Clumsy ', 'x@example.test')).toBe('Sir Clumsy');
    expect(profileDisplayName('', 'alice@example.test')).toBe('alice');
    expect(profileDisplayName(null, 'bob@example.test')).toBe('bob');
    expect([...profileDisplayName('é'.repeat(100), 'x@example.test')]).toHaveLength(80);
    // The first import of ./profile loads the auth stack: slow when every package tests at once.
  }, 30_000);
});

describe('mail settings (T1.03)', () => {
  it('defaults to the local Mailpit inbox and refuses a remote server for a local origin', () => {
    const env = loadServerEnv(BASE);
    expect(env.mail).toMatchObject({ host: '127.0.0.1', port: 1025, local: true });
    expect(() => loadServerEnv({ ...BASE, SMTP_HOST: 'smtp.example.com' })).toThrow(/SMTP_HOST/);
  });
});

describe('account email templates (T1.03)', () => {
  it('escapes user-controlled names in HTML and keeps the link intact in text', async () => {
    const { verificationEmail, passwordResetEmail } = await import('./mailer');
    const url = 'http://localhost:3000/api/auth/verify-email?token=abc&callbackURL=%2F';
    const v = verificationEmail('<script>alert(1)</script>', url);
    expect(v.html).not.toContain('<script>');
    expect(v.html).toContain('&#60;script&#62;');
    expect(v.text).toContain(url);
    expect(passwordResetEmail('Bob', url).subject).toBe('Reset your Dice & Daggers password');
  });
});

describe('auth rate limit switch', () => {
  it('is on by default and can only be turned off for a local *_test database', () => {
    expect(loadServerEnv(BASE).rateLimit).toBe(true);
    expect(() => loadServerEnv({ ...BASE, AUTH_RATE_LIMIT: 'off' })).toThrow(/AUTH_RATE_LIMIT/);
    const testDb = { ...BASE, DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/vtt_test' };
    expect(loadServerEnv({ ...testDb, AUTH_RATE_LIMIT: 'off' }).rateLimit).toBe(false);
  });
});

describe('game-access signing key (T1.06, ADR-032)', () => {
  it('loads an Ed25519 private key and uses the web origin as issuer', () => {
    const env = loadServerEnv(BASE);
    expect(env.gameAccess.privateKey.asymmetricKeyType).toBe('ed25519');
    expect(env.gameAccess).toMatchObject({ kid: 'test-key', issuer: 'http://localhost:3000' });
  });

  it('refuses another key type, garbage, or an issuer that is not the web origin', () => {
    expect(() => loadServerEnv({ ...BASE, GAME_ACCESS_JWT_PRIVATE_KEY: pem('rsa') })).toThrow(
      /GAME_ACCESS_JWT_PRIVATE_KEY/,
    );
    expect(() =>
      loadServerEnv({ ...BASE, GAME_ACCESS_JWT_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nnope' }),
    ).toThrow(/GAME_ACCESS_JWT_PRIVATE_KEY/);
    expect(() =>
      loadServerEnv({ ...BASE, GAME_ACCESS_JWT_ISSUER: 'http://localhost:4000' }),
    ).toThrow(/GAME_ACCESS_JWT_ISSUER/);
  });

  it('never echoes key material in errors', () => {
    const bad = '-----BEGIN PRIVATE KEY-----\nSECRETKEYMATERIAL\n-----END PRIVATE KEY-----';
    try {
      loadServerEnv({ ...BASE, GAME_ACCESS_JWT_PRIVATE_KEY: bad });
      expect.unreachable();
    } catch (e) {
      expect(String(e)).not.toContain('SECRETKEYMATERIAL');
    }
  });
});
