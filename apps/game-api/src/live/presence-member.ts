import { loadCampaignAccess, type Queryable } from '../security/campaign-access.js';

/**
 * May this person watch who is online in the campaign (owner request 2026-12-18)? Any
 * current member, any role; checked on every `presence.watch`, with access changes ending
 * a watch through the revocation hub.
 */
export const createPresenceMember =
  (db: Queryable) =>
  async (campaignId: string, profileId: string): Promise<boolean> =>
    (await loadCampaignAccess(db, campaignId, profileId)) !== null;
