/**
 * T1.04 — login throttling is ON by default (AUTH_AND_PERMISSIONS.md §12): Better Auth's
 * built-in rule allows 3 sign-in attempts per 10 s per client IP. Uses the real handler
 * (the same code the /api/auth route runs) against the test database.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

describe('sign-in rate limiting (default on)', () => {
  it('answers 429 after three rapid attempts from one IP, without affecting another IP', async () => {
    const { auth } = await import('./auth');
    const attempt = (ip: string) =>
      auth.handler(
        new Request('http://localhost:3000/api/auth/sign-in/email', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'http://localhost:3000',
            'x-forwarded-for': ip,
          },
          body: JSON.stringify({
            email: `nobody-${randomUUID()}@example.test`,
            password: 'wrong-password-123',
          }),
        }),
      );
    const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await attempt(ip)).status);
    expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
    expect(statuses[3]).toBe(429);
    expect((await attempt('198.51.100.9')).status).toBe(401); // other clients unaffected
  });
});
