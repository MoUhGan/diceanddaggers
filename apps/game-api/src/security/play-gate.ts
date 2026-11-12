import { loadReadiness } from '../actors/eligibility.js';
import { ApiError } from '../http/api-error.js';
import type { Queryable } from './campaign-access.js';
import type { CampaignAccess } from './capabilities.js';

/**
 * The play gate (T2.14; API_CONTRACTS.md §8.0 F, CHARACTER_SHEETS.md §3.5). Game content —
 * the table snapshot, scenes as players see them, map/token images — is for members who
 * may PLAY. DM, co-DMs and spectators always may in their own role; a player needs an
 * eligible character (or an active DM waiver), decided by the ONE shared rule.
 *
 * Not gated: the lobby, readiness, characters and the editor, members, profile — a player
 * must be able to get ready without being ready.
 */

export const CHARACTER_REQUIRED = 'CHARACTER_REQUIRED';

/** null when this member may play; otherwise the refusal to send. */
export async function playRefusal(db: Queryable, access: CampaignAccess): Promise<ApiError | null> {
  if (access.role !== 'player') return null;
  const { rows } = await loadReadiness(db, access.campaignId, access.profileId);
  const me = rows[0];
  if (me?.eligible) return null;
  return new ApiError(
    403,
    CHARACTER_REQUIRED,
    'Your character is not ready for play yet. Open the lobby to see what is missing.',
  );
}
