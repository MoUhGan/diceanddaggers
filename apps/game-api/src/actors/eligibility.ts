import { sanitizeCampaignSettings, type ReadinessBlocker, type CreationStatus } from '@vtt/shared';
import type { Queryable } from '../security/campaign-access.js';

/**
 * Play eligibility (API_CONTRACTS.md §8.0 F) — THE one place that decides whether a member
 * may play. Readiness views (T2.13) show it; the play gate (T2.14/T2.15) enforces it.
 *
 * - DM, co-DM and spectators: always, in their own role (no PC needed).
 * - `requiredBeforePlay` OFF: every active player.
 * - Otherwise a player needs a SELECTED own PC that is neither rejected nor retired, and
 *   that PC is approved — or ready while approval is OFF — or the player holds an active
 *   waiver (not expired, not revoked, for any of their PCs or for the selected one).
 */

export type EligibilityInput = {
  role: 'dm' | 'co_dm' | 'player' | 'spectator';
  requiredBeforePlay: boolean;
  approvalRequired: boolean;
  /** Non-retired PCs the member owns in this campaign. */
  ownCharacters: number;
  selected: { status: CreationStatus; ownedByMember: boolean } | null;
  /** An active waiver covering the selected character exists. */
  waiver: boolean;
};

export type Eligibility = {
  eligible: boolean;
  blocker: ReadinessBlocker | null;
  /** Eligible only because of a DM waiver. */
  viaWaiver: boolean;
};

const ok = (viaWaiver = false): Eligibility => ({ eligible: true, blocker: null, viaWaiver });
const no = (blocker: ReadinessBlocker): Eligibility => ({
  eligible: false,
  blocker,
  viaWaiver: false,
});

export function decideEligibility(i: EligibilityInput): Eligibility {
  if (i.role !== 'player') return ok();
  if (!i.requiredBeforePlay) return ok();
  if (!i.selected) return no(i.ownCharacters > 0 ? 'not_selected' : 'no_character');
  const s = i.selected.status;
  if (!i.selected.ownedByMember || s === 'rejected' || s === 'retired') return no('unplayable');
  if (s === 'approved') return ok();
  if (s === 'ready' && !i.approvalRequired) return ok();
  if (i.waiver) return ok(true);
  return no(s === 'ready' || s === 'pending_review' ? 'needs_approval' : 'needs_ready');
}

export type ReadinessRow = {
  profileId: string;
  displayName: string;
  role: EligibilityInput['role'];
  selectedActor: { id: string; name: string; status: CreationStatus } | null;
  ownCharacters: number;
  waiver: { id: string; expiresAt: string; actorId: string | null } | null;
} & Eligibility;

type DbRow = {
  profile_id: string;
  display_name: string;
  role: EligibilityInput['role'];
  actor_id: string | null;
  actor_name: string | null;
  actor_status: CreationStatus | null;
  owned: boolean | null;
  own_characters: number;
  waiver_id: string | null;
  waiver_expires: Date | null;
  waiver_actor: string | null;
};

/**
 * Readiness of every active member (or just one), computed from the database in one query.
 * The campaign owner is included through their `dm` membership row.
 */
export async function loadReadiness(
  db: Queryable,
  campaignId: string,
  onlyProfileId: string | null = null,
): Promise<{ settings: ReturnType<typeof sanitizeCampaignSettings>; rows: ReadinessRow[] }> {
  const settings = sanitizeCampaignSettings(
    (
      await db.query<{ settings: unknown }>(`SELECT settings FROM campaigns WHERE id = $1`, [
        campaignId,
      ])
    ).rows[0]?.settings,
  );
  const r = await db.query<DbRow>(
    `SELECT m.profile_id, p.display_name, m.role,
            a.id AS actor_id, a.name AS actor_name, a.creation_status AS actor_status,
            (a.owner_profile_id = m.profile_id AND a.kind = 'pc') AS owned,
            (SELECT count(*)::int FROM actors x
              WHERE x.campaign_id = m.campaign_id AND x.owner_profile_id = m.profile_id
                AND x.kind = 'pc' AND x.creation_status <> 'retired') AS own_characters,
            wv.id AS waiver_id, wv.expires_at AS waiver_expires, wv.actor_id AS waiver_actor
       FROM campaign_members m
       JOIN profiles p ON p.id = m.profile_id
       LEFT JOIN actors a ON a.id = m.selected_actor_id AND a.campaign_id = m.campaign_id
       LEFT JOIN LATERAL (
         SELECT w.id, w.expires_at, w.actor_id FROM character_waivers w
          WHERE w.campaign_id = m.campaign_id AND w.profile_id = m.profile_id
            AND w.revoked_at IS NULL AND w.expires_at > now()
            AND m.selected_actor_id IS NOT NULL
            AND (w.actor_id IS NULL OR w.actor_id = m.selected_actor_id)
          ORDER BY w.expires_at DESC, w.id LIMIT 1) wv ON true
      WHERE m.campaign_id = $1 AND m.is_active AND ($2::uuid IS NULL OR m.profile_id = $2)
      ORDER BY lower(p.display_name), m.profile_id`,
    [campaignId, onlyProfileId],
  );
  const rows = r.rows.map((x): ReadinessRow => {
    const selected =
      x.actor_id && x.actor_name !== null && x.actor_status
        ? { id: x.actor_id, name: x.actor_name, status: x.actor_status }
        : null;
    return {
      profileId: x.profile_id,
      displayName: x.display_name,
      role: x.role,
      selectedActor: selected,
      ownCharacters: x.own_characters,
      waiver:
        x.waiver_id && x.waiver_expires
          ? { id: x.waiver_id, expiresAt: x.waiver_expires.toISOString(), actorId: x.waiver_actor }
          : null,
      ...decideEligibility({
        role: x.role,
        requiredBeforePlay: settings.characters.requiredBeforePlay,
        approvalRequired: settings.characters.approvalRequired,
        ownCharacters: x.own_characters,
        selected: selected ? { status: selected.status, ownedByMember: x.owned === true } : null,
        waiver: x.waiver_id !== null,
      }),
    };
  });
  return { settings, rows };
}

/** Who may play (players only), for the live play gate (T2.15). */
export function createPlayable(db: Queryable) {
  return async (campaignId: string, profileId?: string): Promise<Map<string, boolean>> => {
    const { rows } = await loadReadiness(db, campaignId, profileId ?? null);
    return new Map(rows.filter((r) => r.role === 'player').map((r) => [r.profileId, r.eligible]));
  };
}
