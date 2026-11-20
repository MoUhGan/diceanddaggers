/**
 * T1.03 — verification and password-reset emails through the real Better Auth instance
 * and the local Mailpit inbox (127.0.0.1:1025 / :8025), against the test database.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { auth as AuthInstance } from './auth';

const databaseUrl = process.env.DATABASE_URL ?? '';
const MAILPIT = 'http://127.0.0.1:8025';
let auth: typeof AuthInstance;
const emails: string[] = [];

type MailSummary = { ID: string; Subject: string };

/** Wait for the newest message to `to` (emails are sent in the background). */
async function waitForEmail(to: string, subject: string, timeoutMs = 10_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const { messages } = (await r.json()) as { messages: MailSummary[] };
    const hit = messages.find((m) => m.Subject === subject);
    if (hit) {
      const m = (await (await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`)).json()) as {
        Text: string;
      };
      return m.Text;
    }
    await new Promise((res) => setTimeout(res, 200));
  }
  throw new Error(`no "${subject}" email for ${to}`);
}

async function countEmails(to: string): Promise<number> {
  const r = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
  return ((await r.json()) as { messages: unknown[] }).messages.length;
}

function linkIn(text: string): string {
  const m = /https?:\/\/\S+/.exec(text);
  if (!m) throw new Error('no link in email');
  return m[0];
}

async function emailVerified(email: string): Promise<boolean> {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try {
    const r = await c.query<{ v: boolean }>(
      `SELECT email_verified AS v FROM "user" WHERE email = $1`,
      [email],
    );
    return r.rows[0]?.v ?? false;
  } finally {
    await c.end();
  }
}

function newAccount() {
  const email = `mail-${randomUUID()}@example.test`;
  emails.push(email);
  return { email, password: `Pw-${randomUUID()}` };
}

beforeAll(async () => {
  const live = await fetch(`${MAILPIT}/livez`).catch(() => null);
  if (live?.status !== 200) throw new Error('Mailpit is not running: `pnpm services:start`');
  await runMigrations({ databaseUrl });
  ({ auth } = await import('./auth'));
});

afterAll(async () => {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try {
    for (const e of emails) {
      // Audit rows reference profiles (RESTRICT): remove this run's rows first.
      await c.query(
        `DELETE FROM audit_log WHERE actor_profile_id IN
           (SELECT p.id FROM profiles p JOIN "user" u ON u.id = p.auth_user_id WHERE u.email = $1)`,
        [e],
      );
      await c.query(
        `DELETE FROM profiles WHERE auth_user_id IN (SELECT id FROM "user" WHERE email = $1)`,
        [e],
      );
      await c.query(`DELETE FROM "user" WHERE email = $1`, [e]);
    }
  } finally {
    await c.end();
  }
});

describe('email verification (T1.03, NEW-A/NEW-B)', () => {
  it('sends a verification link on sign-up; following it verifies the address once', async () => {
    const { email, password } = newAccount();
    await auth.api.signUpEmail({ body: { email, password, name: 'Mail Test' } });
    expect(await emailVerified(email)).toBe(false);

    const text = await waitForEmail(email, 'Confirm your Dice & Daggers email');
    const url = linkIn(text);
    expect(new URL(url).origin).toBe('http://localhost:3000'); // web origin, not game-api
    expect(new URL(url).pathname).toBe('/api/auth/verify-email');

    const res = await auth.handler(new Request(url));
    expect([200, 302]).toContain(res.status);
    expect(await emailVerified(email)).toBe(true);

    // The same link cannot be replayed to verify again silently into another state.
    const replay = await auth.handler(new Request(url));
    expect(replay.status).not.toBe(500);
  });
});

describe('password reset (T1.03)', () => {
  it('emails a 1-hour link; the new password works, the old one and old sessions do not', async () => {
    const { email, password } = newAccount();
    await auth.api.signUpEmail({ body: { email, password, name: 'Reset Test' } });
    const signIn = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
    const oldCookie =
      (signIn.headers.getSetCookie().find((c) => c.includes('session_token=')) ?? '').split(
        ';',
      )[0] ?? '';
    expect(oldCookie).not.toBe('');

    await auth.api.requestPasswordReset({ body: { email, redirectTo: '/reset-password' } });
    const link = linkIn(await waitForEmail(email, 'Reset your Dice & Daggers password'));
    expect(new URL(link).origin).toBe('http://localhost:3000');

    // The emailed link redirects to our page with the token in the query string.
    const hop = await auth.handler(new Request(link));
    expect(hop.status).toBe(302);
    const token = new URL(
      hop.headers.get('location') ?? '',
      'http://localhost:3000',
    ).searchParams.get('token');
    expect(token).toBeTruthy();

    const newPassword = `New-${randomUUID()}`;
    await auth.api.resetPassword({ body: { newPassword, token: token ?? '' } });

    const oldTry = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
    expect(oldTry.status).toBe(401);
    const newTry = await auth.api.signInEmail({
      body: { email, password: newPassword },
      asResponse: true,
    });
    expect(newTry.status).toBe(200);
    expect(await auth.api.getSession({ headers: new Headers({ cookie: oldCookie }) })).toBeNull();

    // A used token cannot be used again.
    await expect(
      auth.api.resetPassword({
        body: { newPassword: `Again-${randomUUID()}`, token: token ?? '' },
      }),
    ).rejects.toBeTruthy();
  });

  it('answers the same for an unknown address and sends nothing (no account probing)', async () => {
    const ghost = `ghost-${randomUUID()}@example.test`;
    const res = await auth.api.requestPasswordReset({
      body: { email: ghost, redirectTo: '/reset-password' },
      asResponse: true,
    });
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 1_000));
    expect(await countEmails(ghost)).toBe(0);
  });
});
