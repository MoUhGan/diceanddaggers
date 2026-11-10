import { z } from 'zod';

/**
 * Server-only configuration for game-api. Values are validated at startup;
 * on failure we report only the offending variable NAMES, never values.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  GAME_API_HOST: z.string().min(1).default('127.0.0.1'),
  // Railway injects PORT at Gate C; GAME_API_PORT is the local name.
  GAME_API_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  WEB_ORIGIN: z.url().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type Env = {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  webOrigin: string;
  logLevel: z.infer<typeof EnvSchema>['LOG_LEVEL'];
};

export class EnvValidationError extends Error {
  constructor(public readonly invalidKeys: string[]) {
    super(`Invalid or missing environment variables: ${invalidKeys.join(', ')}`);
    this.name = 'EnvValidationError';
  }
}

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const keys = [...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? '(root)')))];
    throw new EnvValidationError(keys);
  }
  const e = parsed.data;
  return {
    nodeEnv: e.NODE_ENV,
    host: e.GAME_API_HOST,
    port: e.GAME_API_PORT ?? e.PORT ?? 4000,
    webOrigin: new URL(e.WEB_ORIGIN).origin,
    logLevel: e.LOG_LEVEL,
  };
}
