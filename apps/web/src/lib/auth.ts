import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createAuthMiddleware, isAPIError } from 'better-auth/api';
import { createDb, createPool } from '@vtt/db';
import * as schema from '@vtt/db/schema';
import { actionFor, recordAccountEvent, signInMethod } from './account-audit';
import { createMailer, passwordResetEmail, verificationEmail } from './mailer';
import { ensureProfile } from './profile';
import { loadServerEnv } from './server-env';

/**
 * Better Auth server instance (AUTH_AND_PERMISSIONS.md §3). SERVER-ONLY.
 *
 * Mounted at /api/auth/[...all] (T1.02). This file is also the single source the
 * Better Auth CLI reads to generate packages/db/src/schema/auth.ts (`pnpm auth:generate`);
 * any option that changes tables (plugins, additional fields) must be followed by
 * auth:generate + db:generate (ADR-027). Verification and password-reset emails go to
 * the local Mailpit inbox (T1.03).
 */
const env = loadServerEnv();

/** Validated server-only configuration (shared by server routes such as /api/game-access). */
export const serverEnv = env;

/** Server-side Drizzle handle shared by the auth hooks and web server routes. */
const authPool = createPool(env.databaseUrl, 5);
export const authDb = createDb(authPool);
const mailer = createMailer(env.mail);

/**
 * Send without awaiting: the HTTP response must not wait on the mail server, or its
 * timing would reveal whether an address has an account. Failures are logged without
 * the link (a bearer secret) or the address.
 */
function sendInBackground(to: string, message: ReturnType<typeof verificationEmail>): void {
  void mailer.send({ to, ...message }).catch((err: unknown) => {
    // Our own Brevo errors carry only an HTTP status; other errors may quote an address.
    const detail =
      err instanceof Error
        ? err.message.startsWith('Brevo send failed')
          ? err.message
          : err.name
        : 'error';
    console.error('[auth] email delivery failed:', detail);
  });
}

/**
 * Make the verification link land on `/verified` (which explains what happened and points
 * back to where the person was going) instead of jumping straight into the app — the
 * browser that opens the link may not be the one that signed up.
 */
export function withVerifiedLanding(url: string): string {
  try {
    const u = new URL(url);
    const next = u.searchParams.get('callbackURL') ?? '/';
    const safe = next.startsWith('/') && !next.startsWith('//') ? next : '/';
    u.searchParams.set('callbackURL', `/verified?next=${encodeURIComponent(safe)}`);
    return u.toString();
  } catch {
    return url;
  }
}

export const auth = betterAuth({
  appName: 'Dice & Daggers',
  baseURL: env.authUrl,
  secret: env.authSecret,
  // CSRF/origin protection: cookie-backed writes are accepted from this origin only.
  trustedOrigins: [env.authUrl],
  database: drizzleAdapter(authDb, { provider: 'pg', schema }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
    maxPasswordLength: 128,
    // Login does not require a verified email; redeeming an invite does (NEW-B, T1.15).
    requireEmailVerification: false,
    resetPasswordTokenExpiresIn: 60 * 60,
    // A reset signs out every other session (AUTH §3.2).
    revokeSessionsOnPasswordReset: true,
    // Called by Better Auth only after a successful reset (T1.17 audit).
    onPasswordReset: async ({ user }) => {
      await recordAccountEvent(authPool, user.id, 'account.password_reset');
    },
    sendResetPassword: async ({ user, url }) => {
      sendInBackground(user.email, passwordResetEmail(user.name, url));
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    // The emailed link only VERIFIES; it never signs a browser in. Otherwise whoever opens it
    // (another person, or another browser on the same machine) would be signed in as this user.
    autoSignInAfterVerification: false,
    expiresIn: 60 * 60 * 24,
    sendVerificationEmail: async ({ user, url }) => {
      sendInBackground(user.email, verificationEmail(user.name, withVerifiedLanding(url)));
    },
  },
  session: {
    // Game-access tokens must see logout/revocation immediately (AUTH §3.2).
    cookieCache: { enabled: false },
  },
  databaseHooks: {
    // T1.17: account events go to audit_log (safe facts only; never emails, tokens or IPs).
    user: {
      create: {
        // ADR-033: every account gets exactly one VTT profile (idempotent upsert).
        after: async (user) => {
          await ensureProfile(authDb, user);
          await recordAccountEvent(authPool, user.id, 'account.create');
        },
      },
      update: {
        after: async (user, ctx) => {
          const action = actionFor('user.update', ctx?.path, { emailVerified: user.emailVerified });
          if (action) await recordAccountEvent(authPool, user.id, action);
        },
      },
    },
    session: {
      create: {
        after: async (session, ctx) => {
          await recordAccountEvent(authPool, session.userId, 'account.sign_in', {
            method: signInMethod(ctx?.path),
          });
        },
      },
      delete: {
        after: async (session, ctx) => {
          const action = actionFor('session.delete', ctx?.path);
          if (action) await recordAccountEvent(authPool, session.userId, action);
        },
      },
    },
  },
  hooks: {
    // Password changes are written by a bulk update whose hook does not identify the
    // user, so they are audited at the endpoint, after a successful call only.
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/change-password' || isAPIError(ctx.context.returned)) return;
      const userId = ctx.context.session?.user.id;
      if (userId) await recordAccountEvent(authPool, userId, 'account.password_change');
    }),
  },
  rateLimit: {
    // Throttle sign-in, sign-up and reset attempts (AUTH §12). In-memory is adequate
    // for the single local web process; revisit before multiple hosted instances.
    // Better Auth adds stricter built-in rules: sign-in/sign-up 3 per 10 s, reset and
    // verification emails 3 per minute, per client IP.
    enabled: env.rateLimit,
    window: 60,
    max: 30,
  },
  advanced: {
    // Host-only cookies (no Domain attribute); Secure follows the https origin at Gate C.
    useSecureCookies: env.authUrl.startsWith('https://'),
  },
  telemetry: { enabled: false },
});
