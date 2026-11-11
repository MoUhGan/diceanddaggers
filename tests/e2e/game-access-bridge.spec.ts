import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { io } from 'socket.io-client';

/**
 * T1.08 — the full bridge: a token issued by web's /api/game-access is accepted by the
 * real game-api (REST bearer + Socket.IO handshake) and stops working at sign-out.
 */
const API = 'http://127.0.0.1:4000';

async function signUpAndGetToken(page: Page): Promise<string> {
  await page.goto('/');
  return page.evaluate(async (email) => {
    const post = (path: string, body: unknown) =>
      fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    await post('/api/auth/sign-up/email', { email, password: `Pw-${email}`, name: 'Bridge' });
    const r = await post('/api/game-access', {});
    return ((await r.json()) as { data: { accessToken: string } }).data.accessToken;
  }, `bridge-${randomUUID()}@example.test`);
}

function socketOutcome(token: string): Promise<string> {
  return new Promise((resolve) => {
    const s = io(API, {
      transports: ['websocket'],
      auth: { token },
      extraHeaders: { origin: 'http://localhost:3000' },
      reconnection: false,
      timeout: 3_000,
    });
    s.once('connect', async () => {
      const ack = (await s
        .timeout(3_000)
        .emitWithAck('handshake.hello', { protocolVersion: 1 })) as {
        ok: boolean;
      };
      s.close();
      resolve(ack.ok ? 'hello-ok' : 'hello-failed');
    });
    s.once('connect_error', (e) => {
      s.close();
      resolve(`error:${e.message}`);
    });
  });
}

test('a web-issued token works on game-api REST and Socket.IO, and dies at sign-out', async ({
  page,
  request,
}) => {
  const token = await signUpAndGetToken(page);

  // REST: the token passes authentication (the route itself does not exist yet → 404).
  const authed = await request.get(`${API}/api/not-yet-a-route`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(authed.status()).toBe(404);
  const anonymous = await request.get(`${API}/api/not-yet-a-route`);
  expect(anonymous.status()).toBe(401);

  // Socket.IO: same token, real handshake.
  expect(await socketOutcome(token)).toBe('hello-ok');

  // Sign out on web → the session row is gone → the unexpired token is refused everywhere.
  await page.evaluate(() =>
    fetch('/api/auth/sign-out', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }),
  );
  const after = await request.get(`${API}/api/not-yet-a-route`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(after.status()).toBe(401);
  expect(await socketOutcome(token)).toBe('error:UNAUTHENTICATED');
});
