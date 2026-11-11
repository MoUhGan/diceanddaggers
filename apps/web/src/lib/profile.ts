import type { Db } from '@vtt/db';
import { profiles } from '@vtt/db/schema';
import { toSafeDisplayName } from '@vtt/shared';

/**
 * Ensure the VTT profile for a Better Auth user exists (ADR-033). SERVER-ONLY.
 * Called by the sign-up hook and, as a safety net, before issuing a game-access token
 * (T1.07). Idempotent: concurrent or repeated calls never create a second profile.
 */
export function profileDisplayName(name: string | null | undefined, email: string): string {
  // Same rules as PATCH /api/me (T1.10), but sign-up never fails over a name.
  return (
    toSafeDisplayName(name ?? '') || toSafeDisplayName(email.split('@')[0] ?? '') || 'Adventurer'
  );
}

export async function ensureProfile(
  db: Db,
  user: { id: string; name?: string | null; email: string },
): Promise<void> {
  await db
    .insert(profiles)
    .values({ authUserId: user.id, displayName: profileDisplayName(user.name, user.email) })
    .onConflictDoNothing({ target: profiles.authUserId });
}
