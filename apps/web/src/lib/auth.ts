import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createDb, createPool } from '@vtt/db';
import * as schema from '@vtt/db/schema';
import { ensureProfile } from './profile';
import { loadServerEnv } from './server-env';

/**
 * Better Auth server instance (AUTH_AND_PERMISSIONS.md §3). SERVER-ONLY.
 *
 * Mounted at /api/auth/[...all] (T1.02). This file is also the single source the
 * Better Auth CLI reads to generate packages/db/src/schema/auth.ts (`pnpm auth:generate`);
 * any option that changes tables (plugins, additional fields) must be followed by
 * auth:generate + db:generate (ADR-027). Email verification and password reset are
 * wired with the local Mailpit inbox in T1.03.
 */
const env = loadServerEnv();

/** Server-side Drizzle handle shared by the auth hooks and web server routes. */
export const authDb = createDb(createPool(env.databaseUrl, 5));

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
    enabled: true,
    window: 60,
    max: 30,
  },
  advanced: {
    // Host-only cookies (no Domain attribute); Secure follows the https origin at Gate C.
    useSecureCookies: env.authUrl.startsWith('https://'),
  },
  telemetry: { enabled: false },
});
