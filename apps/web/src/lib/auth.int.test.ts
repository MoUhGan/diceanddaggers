/**
 * P0-08 local login evidence: the real Better Auth instance (apps/web/src/lib/auth.ts)
 * against the disposable vtt_test database. The HTTP route (/api/auth/[...all]), the
 * profile hook (G-08) and email verification (NEW-A/B) are Phase 1 work; this proves the
 * configured library, generated schema and cookie policy work together locally.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { auth as AuthInstance } from './auth';

const databaseUrl = process.env.DATABASE_URL ?? '';
const email = `login-${randomUUID()}@example.test`;
const password = `Pw-${randomUUID()}`;
let auth: typeof AuthInstance;

beforeAll(async () => {
  await runMigrations({ databaseUrl });
  ({ auth } = await import('./auth'));
});

afterAll(async () => {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try {
    // Audit rows reference profiles (RESTRICT): remove this run's rows first.
    await c.query(
      `DELETE FROM audit_log WHERE actor_profile_id IN
         (SELECT p.id FROM profiles p JOIN "user" u ON u.id = p.auth_user_id WHERE u.email = $1)`,
      [email],
    );
    await c.query(
      `DELETE FROM profiles WHERE auth_user_id IN (SELECT id FROM "user" WHERE email = $1)`,
      [email],
    );
    await c.query(`DELETE FROM "user" WHERE email = $1`, [email]); // cascades session/account
  } finally {
    await c.end();
  }
});

function sessionCookie(res: Response): string {
  const raw = res.headers.getSetCookie().find((c) => c.includes('session_token='));
  if (!raw) throw new Error('no session cookie set');
  return raw;
}

describe('local login with Better Auth (P0-08)', () => {
  let cookie = '';

  it('signs up, stores only a password hash, and signs in with a safe session cookie', async () => {
    await auth.api.signUpEmail({ body: { email, password, name: 'Login Test' } });

    const c = new pg.Client({ connectionString: databaseUrl });
    await c.connect();
    try {
      const r = await c.query<{ password: string }>(
        `SELECT a.password FROM account a JOIN "user" u ON u.id = a.user_id WHERE u.email = $1`,
        [email],
      );
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0]?.password).not.toContain(password);
      expect(r.rows[0]?.password.length).toBeGreaterThan(40);
    } finally {
      await c.end();
    }

    // ADR-033: the sign-up hook created exactly one profile, and re-running is a no-op.
    const { ensureProfile } = await import('./profile');
    const { authDb } = await import('./auth');
    const profileCount = async () => {
      const pc = new pg.Client({ connectionString: databaseUrl });
      await pc.connect();
      try {
        const r = await pc.query<{ n: number; name: string }>(
          `SELECT count(*)::int AS n, max(p.display_name) AS name FROM profiles p
           JOIN "user" u ON u.id = p.auth_user_id WHERE u.email = $1`,
          [email],
        );
        return r.rows[0];
      } finally {
        await pc.end();
      }
    };
    expect(await profileCount()).toEqual({ n: 1, name: 'Login Test' });
    const userRow = await new pg.Client({ connectionString: databaseUrl });
    await userRow.connect();
    const u = await userRow.query<{ id: string }>('SELECT id FROM "user" WHERE email = $1', [
      email,
    ]);
    await userRow.end();
    await ensureProfile(authDb, { id: u.rows[0]?.id ?? '', name: 'Other', email });
    expect(await profileCount()).toEqual({ n: 1, name: 'Login Test' });

    const res = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
    expect(res.status).toBe(200);
    const setCookie = sessionCookie(res);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).not.toMatch(/Domain=/i); // host-only
    expect(setCookie).not.toMatch(/;\s*Secure/i); // plain http locally; Secure at Gate C (https)
    cookie = setCookie.split(';')[0] ?? '';
  });

  it('resolves the session from the cookie', async () => {
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.email).toBe(email);
  });

  it('rejects a wrong password without revealing which part was wrong', async () => {
    const res = await auth.api.signInEmail({
      body: { email, password: 'definitely-wrong-password' },
      asResponse: true,
    });
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain(password);
  });

  it('signs out and the old cookie no longer resolves a session', async () => {
    await auth.api.signOut({ headers: new Headers({ cookie }) });
    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull();
  });
});
