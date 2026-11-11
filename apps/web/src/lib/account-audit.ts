/**
 * Account audit events (T1.17, ADR-036). SERVER-ONLY.
 *
 * Written from Better Auth's database hooks (sign-up, sign-in, sign-out / session end,
 * email confirmation), its `onPasswordReset` callback and an after-hook on
 * `/change-password`. Rows hold the actor's
 * profile id, a dotted action and a few SAFE facts — never an email address, IP,
 * password, token, link or request body.
 *
 * Auditing must never break authentication: failures are logged (error name only) and
 * swallowed.
 */

export type AuditDb = { query: (sql: string, params: unknown[]) => Promise<unknown> };

export type AccountAction =
  | 'account.create'
  | 'account.sign_in'
  | 'account.sign_out'
  | 'account.session_end'
  | 'account.email_verified'
  | 'account.password_reset'
  | 'account.password_change';

/** How a session started, from the Better Auth endpoint path. */
export function signInMethod(path: string | undefined): string {
  switch (path) {
    case '/sign-in/email':
      return 'password';
    case '/sign-up/email':
      return 'sign_up';
    case '/verify-email':
      return 'email_verification';
    case '/reset-password':
      return 'password_reset';
    default:
      return 'other';
  }
}

/** Which account action a hook represents, or null when it is not worth recording. */
export function actionFor(
  hook: 'user.create' | 'user.update' | 'session.create' | 'session.delete',
  path: string | undefined,
  facts: { emailVerified?: boolean } = {},
): AccountAction | null {
  switch (hook) {
    case 'user.create':
      return 'account.create';
    case 'session.create':
      return 'account.sign_in';
    case 'session.delete':
      return path === '/sign-out' ? 'account.sign_out' : 'account.session_end';
    case 'user.update':
      return path === '/verify-email' && facts.emailVerified ? 'account.email_verified' : null;
  }
}

export async function recordAccountEvent(
  db: AuditDb,
  authUserId: string,
  action: AccountAction,
  metadata: Record<string, string> = {},
): Promise<void> {
  try {
    await db.query(
      `INSERT INTO audit_log (actor_profile_id, action, target_type, target_id, outcome, metadata)
       SELECT p.id, $2, 'account', p.id::text, 'success', $3::jsonb
         FROM profiles p WHERE p.auth_user_id = $1`,
      [authUserId, action, JSON.stringify(metadata)],
    );
  } catch (err) {
    console.error('[audit] account event not recorded:', err instanceof Error ? err.name : 'error');
  }
}
