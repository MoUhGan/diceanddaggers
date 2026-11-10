import { describe, expect, it } from 'vitest';
import { loadServerEnv } from './server-env';

const BASE = {
  DATABASE_URL: 'postgres://placeholder_user:placeholder_pw@127.0.0.1:5432/vtt_dev',
  BETTER_AUTH_SECRET: 'x'.repeat(64),
  BETTER_AUTH_URL: 'http://localhost:3000',
};

describe('web server env (Better Auth config)', () => {
  it('accepts a local configuration and normalizes the auth origin', () => {
    expect(loadServerEnv({ ...BASE, BETTER_AUTH_URL: 'http://localhost:3000/' }).authUrl).toBe(
      'http://localhost:3000',
    );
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
        DATABASE_URL: 'postgres://u:p@db.railway.internal:5432/railway',
      }).authUrl,
    ).toBe('https://vtt.example.com');
  });
});
