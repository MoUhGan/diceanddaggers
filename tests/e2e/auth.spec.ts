import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

/**
 * T1.02 — the mounted Better Auth route (/api/auth/[...all]) driven from the browser,
 * against the disposable test database. UI pages arrive in T1.04.
 */
type Res = { status: number; body: unknown };

async function call(page: Page, path: string, body?: unknown): Promise<Res> {
  return page.evaluate(
    async ({ path, body }) => {
      const init: RequestInit =
        body === undefined
          ? { method: 'GET', credentials: 'same-origin' }
          : {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
              credentials: 'same-origin',
            };
      const r = await fetch(path, init);
      const text = await r.text();
      return { status: r.status, body: text ? (JSON.parse(text) as unknown) : null };
    },
    { path, body },
  );
}

test('sign up, session, sign out, sign in through the real auth route', async ({
  page,
  context,
}) => {
  const email = `e2e-${randomUUID()}@example.test`;
  const password = `Pw-${randomUUID()}`;
  await page.goto('/');

  const signUp = await call(page, '/api/auth/sign-up/email', {
    email,
    password,
    name: 'E2E Player',
  });
  expect(signUp.status).toBe(200);

  const cookies = await context.cookies();
  const session = cookies.find((c) => c.name.includes('session_token'));
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe('Lax');

  const me = await call(page, '/api/auth/get-session');
  expect((me.body as { user?: { email?: string } }).user?.email).toBe(email);

  expect((await call(page, '/api/auth/sign-out', {})).status).toBe(200);
  expect((await call(page, '/api/auth/get-session')).body).toBeNull();

  expect((await call(page, '/api/auth/sign-in/email', { email, password })).status).toBe(200);
  const again = await call(page, '/api/auth/get-session');
  expect((again.body as { user?: { email?: string } }).user?.email).toBe(email);
});

test('rejects a wrong password and a too-short password without leaking details', async ({
  page,
}) => {
  await page.goto('/');
  const email = `e2e-${randomUUID()}@example.test`;
  const password = `Pw-${randomUUID()}`;
  expect(
    (await call(page, '/api/auth/sign-up/email', { email, password, name: 'E2E' })).status,
  ).toBe(200);
  await call(page, '/api/auth/sign-out', {});

  const wrong = await call(page, '/api/auth/sign-in/email', {
    email,
    password: 'not-the-password',
  });
  expect(wrong.status).toBe(401);
  expect(JSON.stringify(wrong.body)).not.toContain(password);

  const short = await call(page, '/api/auth/sign-up/email', {
    email: `e2e-${randomUUID()}@example.test`,
    password: 'short1',
    name: 'E2E',
  });
  expect(short.status).toBe(400);
});

test('refuses a cookie-backed auth request from another origin (CSRF)', async ({ request }) => {
  const res = await request.post('/api/auth/sign-in/email', {
    headers: { origin: 'http://evil.example', 'content-type': 'application/json' },
    data: { email: 'someone@example.test', password: 'whatever-password' },
  });
  expect(res.status()).toBe(403);
});
