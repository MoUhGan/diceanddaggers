import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createDb, createPool } from '@vtt/db';
import * as schema from '@vtt/db/schema';
import { loadServerEnv } from './server-env';

/**
 * Better Auth server instance (AUTH_AND_PERMISSIONS.md §3). SERVER-ONLY.
 *
 * P0-05 scope: this file is the single source the Better Auth CLI reads to generate
 * packages/db/src/schema/auth.ts (`pnpm --filter @vtt/web auth:generate`). The
 * /api/auth route, sign-up profile hook (G-08) and email verification (NEW-A/B) are
 * wired in P0-08 / Phase 1. Any option that changes tables (plugins, additional
 * fields) must be followed by auth:generate + db:generate.
 */
const env = loadServerEnv();
const db = createDb(createPool(env.databaseUrl));

export const auth = betterAuth({
  appName: 'Tabletop',
  baseURL: env.authUrl,
  secret: env.authSecret,
  trustedOrigins: [env.authUrl],
  database: drizzleAdapter(db, { provider: 'pg', schema }),
  emailAndPassword: { enabled: true },
  session: {
    // Game-access tokens must see logout/revocation immediately (AUTH §3.2).
    cookieCache: { enabled: false },
  },
  advanced: {
    // Host-only cookies (no Domain attribute); Secure follows the https origin at Gate C.
    useSecureCookies: env.authUrl.startsWith('https://'),
  },
  telemetry: { enabled: false },
});
