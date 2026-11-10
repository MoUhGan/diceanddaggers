import { z } from 'zod';

/**
 * Server-only configuration for the web app (Better Auth). NEVER import this from a
 * client component: these values must not reach the browser bundle.
 * Values come from the git-ignored apps/web/.env.local written by
 * scripts/local/bootstrap.ps1. Errors name variables only, never values.
 */
const ServerEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  BETTER_AUTH_SECRET: z.string().min(32),
  // The WEB origin (decision C-04): Better Auth is mounted on web, not game-api.
  BETTER_AUTH_URL: z.url(),
});

export type ServerEnv = {
  nodeEnv: 'development' | 'test' | 'production';
  databaseUrl: string;
  authSecret: string;
  authUrl: string;
};

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function loadServerEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  const parsed = ServerEnvSchema.safeParse(source);
  if (!parsed.success) {
    const keys = [...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? '(root)')))];
    throw new Error(`Invalid or missing web server environment variables: ${keys.join(', ')}`);
  }
  const e = parsed.data;
  // NODE_ENV is "production" during every `next build`/`next start`, including local
  // ones, so the hosted/local distinction is made from the auth URL itself.
  const authUrl = new URL(e.BETTER_AUTH_URL);
  const localAuth = LOOPBACK.has(authUrl.hostname);
  if (localAuth && !LOOPBACK.has(new URL(e.DATABASE_URL).hostname)) {
    throw new Error('A local web origin must use a local database: DATABASE_URL');
  }
  if (!localAuth && authUrl.protocol !== 'https:') {
    throw new Error('A hosted web origin must be https://: BETTER_AUTH_URL');
  }
  return {
    nodeEnv: e.NODE_ENV,
    databaseUrl: e.DATABASE_URL,
    authSecret: e.BETTER_AUTH_SECRET,
    authUrl: authUrl.origin,
  };
}
