/**
 * T1.17 — account events are written to audit_log by the real Better Auth instance
 * (test database + local Mailpit), with safe facts only.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { auth as AuthInstance } from './auth';

const databaseUrl = process.env.DATABASE_URL ?? '';
const MAILPIT = 'http://127.0.0.1:8025';
let auth: typeof AuthInstance;
const email = `audit-${randomUUID()}@example.test`;
const password = `Pw-${randomUUID()}`;

async function db<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

type Row = { action: string; metadata: Record<string, string>; target_type: string };
const events = () =>
  db(async (c) => {
    const r = await c.query<Row>(
      `SELECT a.action, a.metadata, a.target_type FROM audit_log a
         JOIN profiles p ON p.id = a.actor_profile_id
         JOIN "user" u ON u.id = p.auth_user_id
        WHERE u.email = $1 ORDER BY a.occurred_at, a.id`,
      [email],
    );
    return r.rows;
  });

async function linkFor(subject: string): Promise<string> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const r = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const { messages } = (await r.json()) as { messages: { ID: string; Subject: string }[] };
    const hit = messages.find((m) => m.Subject === subject);
    if (hit) {
      const m = (await (await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`)).json()) as {
        Text: string;
      };
      const link = /https?:\/\/\S+/.exec(m.Text)?.[0];
      if (link) return link;
    }
    await new Promise((res) => setTimeout(res, 200));
  }
  throw new Error(`no "${subject}" email`);
}

const cookieOf = (res: Response) =>
  (res.headers.getSetCookie().find((c) => c.includes('session_token=')) ?? '').split(';')[0] ?? '';

beforeAll(async () => {
  await runMigrations({ databaseUrl });
  ({ auth } = await import('./auth'));
});

afterAll(async () => {
  await db(async (c) => {
    await c.query(
      `DELETE FROM audit_log WHERE actor_profile_id IN
         (SELECT p.id FROM profiles p JOIN "user" u ON u.id = p.auth_user_id WHERE u.email = $1)`,
      [email],
    );
    await c.query(
      `DELETE FROM profiles WHERE auth_user_id IN (SELECT id FROM "user" WHERE email = $1)`,
      [email],
    );
    await c.query(`DELETE FROM "user" WHERE email = $1`, [email]);
  });
});

describe('account audit events (T1.17)', () => {
  it('records sign-up, sign-in, email confirmation, sign-out and password reset — safely', async () => {
    const signUp = await auth.handler(
      new Request('http://localhost:3000/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ email, password, name: 'Audit Test' }),
      }),
    );
    expect(signUp.status).toBe(200);
    expect((await events()).map((e) => e.action)).toEqual(['account.create', 'account.sign_in']);
    expect((await events())[1]?.metadata).toEqual({ method: 'sign_up' });

    // Confirm the email through the real link (auto sign-in after verification).
    const verify = await auth.handler(
      new Request(await linkFor('Confirm your Dice & Daggers email')),
    );
    expect([200, 302]).toContain(verify.status);
    const afterVerify = (await events()).map((e) => e.action);
    expect(afterVerify).toContain('account.email_verified');

    // Password sign-in, then sign-out of that session.
    const signIn = await auth.handler(
      new Request('http://localhost:3000/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ email, password }),
      }),
    );
    expect(signIn.status).toBe(200);
    const out = await auth.handler(
      new Request('http://localhost:3000/api/auth/sign-out', {
        method: 'POST',
        headers: { cookie: cookieOf(signIn), origin: 'http://localhost:3000' },
      }),
    );
    expect(out.status).toBe(200);
    const recent = await events();
    expect(
      recent.some((e) => e.action === 'account.sign_in' && e.metadata.method === 'password'),
    ).toBe(true);
    expect(recent.at(-1)?.action).toBe('account.sign_out');

    // Password reset through the emailed link.
    const resetTo = `Pw-${randomUUID()}`;
    await auth.api.requestPasswordReset({ body: { email, redirectTo: '/reset-password' } });
    const resetLink = new URL(await linkFor('Reset your Dice & Daggers password'));
    const token = resetLink.pathname.split('/').pop() ?? '';
    await auth.handler(
      new Request('http://localhost:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ token, newPassword: resetTo }),
      }),
    );
    expect((await events()).map((e) => e.action)).toContain('account.password_reset');

    // A signed-in password change; a FAILED change (wrong current password) is not recorded.
    const again = await auth.handler(
      new Request('http://localhost:3000/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ email, password: resetTo }),
      }),
    );
    const change = (current: string) =>
      auth.handler(
        new Request('http://localhost:3000/api/auth/change-password', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: cookieOf(again),
            origin: 'http://localhost:3000',
          },
          body: JSON.stringify({ currentPassword: current, newPassword: `Pw-${randomUUID()}` }),
        }),
      );
    expect((await change('wrong-password-123')).status).not.toBe(200);
    expect((await events()).filter((e) => e.action === 'account.password_change')).toHaveLength(0);
    expect((await change(resetTo)).status).toBe(200);
    expect((await events()).filter((e) => e.action === 'account.password_change')).toHaveLength(1);

    // Nothing sensitive in any row.
    const all = await events();
    const text = JSON.stringify(all);
    for (const secret of [email, password, token, resetTo]) expect(text).not.toContain(secret);
    expect(all.every((e) => e.target_type === 'account')).toBe(true);
  });
});
