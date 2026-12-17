import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

/** T1.07 — POST /api/game-access through the real route, from the browser. */
type Res = { status: number; body: unknown; headers: Record<string, string> };

async function post(page: Page, path: string, body: unknown = {}): Promise<Res> {
  return page.evaluate(
    async ({ path, body }) => {
      const r = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'same-origin',
      });
      const text = await r.text();
      return {
        status: r.status,
        body: text ? (JSON.parse(text) as unknown) : null,
        headers: Object.fromEntries(r.headers.entries()),
      };
    },
    { path, body },
  );
}

function payloadOf(token: string): Record<string, unknown> {
  const part = token.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
}

async function signUp(page: Page): Promise<string> {
  await page.goto('/');
  const email = `ga-${randomUUID()}@example.test`;
  const r = await post(page, '/api/auth/sign-up/email', {
    email,
    password: `Pw-${randomUUID()}`,
    name: 'Token Tester',
  });
  expect(r.status).toBe(200);
  const s = await page.evaluate(
    async () =>
      (await (await fetch('/api/auth/get-session')).json()) as {
        user: { id: string };
      },
  );
  return s.user.id;
}

test('signed-out callers get 401 and no token', async ({ page }) => {
  await page.goto('/');
  const r = await post(page, '/api/game-access');
  expect(r.status).toBe(401);
  expect(r.body).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
  expect(r.headers['cache-control']).toBe('no-store');
});

test('a signed-in user gets a 5-minute token for themselves, with no role claims', async ({
  page,
}) => {
  const userId = await signUp(page);
  // Attempted overrides in the body are ignored.
  const r = await post(page, '/api/game-access', { audience: 'other', sub: 'admin', role: 'dm' });
  expect(r.status).toBe(200);
  expect(r.headers['cache-control']).toBe('no-store');
  const data = (
    r.body as { data: { accessToken: string; tokenType: string; expiresInSeconds: number } }
  ).data;
  expect(data.tokenType).toBe('Bearer');
  expect(data.expiresInSeconds).toBe(300);
  const claims = payloadOf(data.accessToken);
  expect(claims.sub).toBe(userId);
  expect(claims.aud).toBe('dnd-vtt-game-api');
  expect(claims.iss).toBe('http://localhost:3000');
  expect(Object.keys(claims).sort()).toEqual([
    'aud',
    'exp',
    'iat',
    'iss',
    'jti',
    'nbf',
    'sid',
    'sub',
  ]);
});

test('requests from another origin are refused before any session lookup', async ({ request }) => {
  const r = await request.post('/api/game-access', {
    headers: { origin: 'http://evil.example', 'content-type': 'application/json' },
    data: {},
  });
  expect(r.status()).toBe(403);
});

test('each account is limited to 30 tokens per minute', async ({ page }) => {
  await signUp(page);
  const statuses: number[] = [];
  for (let i = 0; i < 31; i++) statuses.push((await post(page, '/api/game-access')).status);
  expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true);
  expect(statuses[30]).toBe(429);
  const again = await post(page, '/api/game-access');
  expect(Number(again.headers['retry-after'])).toBeGreaterThan(0);
});
