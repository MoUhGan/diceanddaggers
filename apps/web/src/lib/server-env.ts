import { createPrivateKey, type KeyObject } from 'node:crypto';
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
  // Outgoing mail (T1.03). Locally: the Mailpit inbox on 127.0.0.1:1025 (NEW-A).
  SMTP_HOST: z.string().min(1).default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  MAIL_FROM: z.string().min(3).default('Dice & Daggers <no-reply@localhost>'),
  // Hosted mail over HTTPS (Brevo). Railway blocks outbound SMTP below the Pro plan;
  // when set, mail goes to Brevo's API instead of the SMTP server above.
  BREVO_API_KEY: z.string().min(1).optional(),
  // Login/sign-up rate limiting. 'off' is accepted ONLY for a local *_test database
  // (browser test suites sign up many accounts from one IP in seconds).
  AUTH_RATE_LIMIT: z.enum(['on', 'off']).default('on'),
  // Game-access JWT signing (ADR-032). The private key never leaves this server.
  GAME_ACCESS_JWT_PRIVATE_KEY: z.string().includes('PRIVATE KEY'),
  GAME_ACCESS_JWT_KID: z.string().min(1).max(100),
  GAME_ACCESS_JWT_ISSUER: z.url(),
  GAME_ACCESS_JWT_AUDIENCE: z.string().min(1).max(100),
});

export type ServerEnv = {
  nodeEnv: 'development' | 'test' | 'production';
  databaseUrl: string;
  authSecret: string;
  authUrl: string;
  rateLimit: boolean;
  gameAccess: { privateKey: KeyObject; kid: string; issuer: string; audience: string };
  mail: {
    host: string;
    port: number;
    user?: string;
    password?: string;
    from: string;
    /** Set: send with Brevo's HTTPS API instead of SMTP. */
    brevoApiKey?: string;
    /** Local Mailpit: plain SMTP. Anything else must use TLS. */
    local: boolean;
  };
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
  if (localAuth && !LOOPBACK.has(e.SMTP_HOST)) {
    throw new Error('A local web origin must use a local mail server: SMTP_HOST');
  }
  if (localAuth && e.BREVO_API_KEY) {
    throw new Error('A local web origin must use a local mail server: BREVO_API_KEY');
  }
  if (e.AUTH_RATE_LIMIT === 'off') {
    const db = new URL(e.DATABASE_URL);
    if (!localAuth || !LOOPBACK.has(db.hostname) || !db.pathname.endsWith('_test')) {
      throw new Error(
        'Rate limiting can only be turned off for a local *_test database: AUTH_RATE_LIMIT',
      );
    }
  }
  let privateKey: KeyObject;
  try {
    // Hosted variables (Railway) hold the PEM on one line with literal "\n" escapes.
    privateKey = createPrivateKey(e.GAME_ACCESS_JWT_PRIVATE_KEY.replaceAll('\\n', '\n'));
  } catch {
    throw new Error('Invalid web server environment variables: GAME_ACCESS_JWT_PRIVATE_KEY');
  }
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('The game-access key must be Ed25519: GAME_ACCESS_JWT_PRIVATE_KEY');
  }
  if (!localAuth && authUrl.protocol !== 'https:') {
    throw new Error('A hosted web origin must be https://: BETTER_AUTH_URL');
  }
  if (new URL(e.GAME_ACCESS_JWT_ISSUER).origin !== authUrl.origin) {
    throw new Error('The token issuer must be the web origin: GAME_ACCESS_JWT_ISSUER');
  }
  return {
    nodeEnv: e.NODE_ENV,
    databaseUrl: e.DATABASE_URL,
    authSecret: e.BETTER_AUTH_SECRET,
    authUrl: authUrl.origin,
    rateLimit: e.AUTH_RATE_LIMIT === 'on',
    gameAccess: {
      privateKey,
      kid: e.GAME_ACCESS_JWT_KID,
      issuer: authUrl.origin,
      audience: e.GAME_ACCESS_JWT_AUDIENCE,
    },
    mail: {
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      ...(e.SMTP_USER ? { user: e.SMTP_USER } : {}),
      ...(e.SMTP_PASSWORD ? { password: e.SMTP_PASSWORD } : {}),
      from: e.MAIL_FROM,
      ...(e.BREVO_API_KEY ? { brevoApiKey: e.BREVO_API_KEY } : {}),
      local: LOOPBACK.has(e.SMTP_HOST),
    },
  };
}
