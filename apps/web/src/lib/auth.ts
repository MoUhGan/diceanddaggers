import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createDb, createPool } from '@vtt/db';
import * as schema from '@vtt/db/schema';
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
export const authDb = createDb(createPool(env.databaseUrl, 5));
const mailer = createMailer(env.mail);

/**
 * Send without awaiting: the HTTP response must not wait on the mail server, or its
 * timing would reveal whether an address has an account. Failures are logged without
 * the link (a bearer secret) or the address.
 */
function sendInBackground(to: string, message: ReturnType<typeof verificationEmail>): void {
  void mailer.send({ to, ...message }).catch((err: unknown) => {
    console.error('[auth] email delivery failed:', err instanceof Error ? err.name : 'error');
  });
}

export const auth = betterAuth({
  appName: 'Tabletop',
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
    sendResetPassword: async ({ user, url }) => {
      sendInBackground(user.email, passwordResetEmail(user.name, url));
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    expiresIn: 60 * 60 * 24,
    sendVerificationEmail: async ({ user, url }) => {
      sendInBackground(user.email, verificationEmail(user.name, url));
    },
  },
  session: {
    // Game-access tokens must see logout/revocation immediately (AUTH §3.2).
    cookieCache: { enabled: false },
  },
  databaseHooks: {
    user: {
      create: {
        // ADR-033: every account gets exactly one VTT profile (idempotent upsert).
        after: async (user) => {
          await ensureProfile(authDb, user);
        },
      },
    },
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
