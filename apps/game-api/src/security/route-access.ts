import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/api-error.js';
import { requireCampaignAccess, requirePrincipal, type Queryable } from './campaign-access.js';
import type { Capability } from './capabilities.js';
import { playRefusal } from './play-gate.js';

/**
 * Route access declarations (AUTH_AND_PERMISSIONS.md §7 "used by every route").
 *
 * Every `/api/*` route MUST declare `config.access`; the server refuses to start
 * otherwise, so a new route cannot silently skip the policy layer.
 *
 * - `self`: the caller's own account data (identity from the token only).
 * - `account`: any signed-in account; not campaign-scoped (list own campaigns, create a
 *   campaign, redeem an invitation). Anything campaign-specific is decided in the store.
 * - `{ campaign: capability }`: enforced BEFORE the handler by `requireCampaignAccess`
 *   on the `:campaignId` path parameter (401 → 404 → 403). Stores re-check inside their
 *   transaction (with row locks) for race-safety, target-specific rules and auditing.
 * - `play: true` (T2.14): game content. After the capability, a PLAYER must also be
 *   eligible to play (shared rule, §8.0 F) — otherwise `403 CHARACTER_REQUIRED`.
 */
export type RouteAccess =
  | 'self'
  | 'account'
  | {
      campaign: Capability;
      /** Record a 403 refusal in `audit_log` (ADR-036) as this action/target. */
      deniedAudit?: { action: string; targetType: string; targetParam?: string };
      /** Game content: players must be eligible to play (T2.14 play gate). */
      play?: true;
    };

declare module 'fastify' {
  interface FastifyContextConfig {
    access?: RouteAccess;
  }
}

export function enforceRouteAccess(app: FastifyInstance, accessDb: Queryable | undefined): void {
  app.addHook('onRoute', (route) => {
    if (!route.url.startsWith('/api/')) return;
    const access = (route.config as { access?: RouteAccess } | undefined)?.access;
    if (!access) {
      throw new Error(`Route ${String(route.method)} ${route.url} declares no access policy`);
    }
    if (typeof access === 'object') {
      if (!route.url.includes(':campaignId')) {
        throw new Error(`Route ${route.url} declares campaign access but has no :campaignId`);
      }
      if (!accessDb) {
        throw new Error(
          `Route ${route.url} needs campaign access checks but no accessDb was given`,
        );
      }
    }
  });

  app.addHook('preHandler', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    const access = req.routeOptions.config.access;
    if (access === undefined) return; // unmatched route: the 404 handler answers
    requirePrincipal(req.principal);
    if (typeof access === 'object' && accessDb) {
      const params = req.params as Record<string, unknown>;
      const campaignId =
        typeof params.campaignId === 'string' ? params.campaignId.toLowerCase() : '';
      try {
        const a = await requireCampaignAccess(accessDb, req.principal, campaignId, access.campaign);
        if (access.play) {
          const refusal = await playRefusal(accessDb, a);
          if (refusal) throw refusal;
        }
      } catch (err) {
        // Only a 403 means "known campaign, member, not allowed": that is worth auditing.
        // 404s are not recorded against a campaign the caller cannot see.
        if (
          err instanceof ApiError &&
          err.statusCode === 403 &&
          access.deniedAudit &&
          req.principal
        ) {
          const a = access.deniedAudit;
          const target = a.targetParam ? params[a.targetParam] : campaignId;
          await accessDb.query(
            `INSERT INTO audit_log (actor_profile_id, campaign_id, action, target_type, target_id,
                                    outcome, request_id, metadata)
             VALUES ($1, $2, $3, $4, $5, 'denied', $6, '{}')`,
            [
              req.principal.profileId,
              campaignId,
              a.action,
              a.targetType,
              typeof target === 'string' ? target.slice(0, 64) : null,
              req.id,
            ],
          );
        }
        throw err;
      }
    }
  });
}
