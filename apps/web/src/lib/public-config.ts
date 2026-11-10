import { z } from 'zod';

/**
 * Browser-safe configuration ONLY. Anything here is shipped to every visitor,
 * so it must never contain secrets (no DB URLs, auth/S3/LiveKit/AI keys).
 */
const PublicConfigSchema = z.object({
  gameApiUrl: z.url(),
});

export type PublicConfig = z.infer<typeof PublicConfigSchema>;

export function parsePublicConfig(raw: { gameApiUrl: string | undefined }): PublicConfig {
  const parsed = PublicConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Invalid public configuration: NEXT_PUBLIC_GAME_API_URL must be a URL.');
  }
  return { gameApiUrl: new URL(parsed.data.gameApiUrl).origin };
}

// NEXT_PUBLIC_* values are inlined at build time; must be read via literal property access.
export const publicConfig: PublicConfig = parsePublicConfig({
  gameApiUrl: process.env.NEXT_PUBLIC_GAME_API_URL ?? 'http://localhost:4000',
});
