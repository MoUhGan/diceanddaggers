import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  CreatedInvite,
  CreateInviteRequest,
  ERROR_CODES,
  InviteSummary,
  inviteStatus,
  type InviteListResponse,
} from '@vtt/shared';
import { ApiError } from '../http/api-error.js';
import { requirePrincipal, notFound } from '../security/campaign-access.js';
import { UUID_RE, uuidParam } from '../http/params.js';
import { validationDetails } from '../http/validation.js';
import { canonicalJson } from './campaign-routes.js';
import type { InviteRecord, InviteStore } from './invite-store.js';

/**
 * Invitations REST (API_CONTRACTS.md §5.9) — T1.14.
 *
 * The code is in the response body ONCE (and only to its creator). The share link puts
 * it in the URL fragment (`/join#<code>`), which browsers never send to servers, so it
 * cannot leak through request logs or Referer headers.
 */

const ROUTE_KEY = 'POST /api/campaigns/:campaignId/invites';
export function toInviteSummary(i: InviteRecord): InviteSummary {
  return InviteSummary.parse({
    id: i.id,
    invitedRole: i.invitedRole,
    status: inviteStatus(i),
    expiresAt: i.expiresAt.toISOString(),
    maxUses: i.maxUses,
    usesCount: i.usesCount,
    revokedAt: i.revokedAt ? i.revokedAt.toISOString() : null,
    createdAt: i.createdAt.toISOString(),
    createdBy: i.createdBy,
  });
}

type Refusal =
  | { kind: 'not_found' }
  | { kind: 'forbidden'; message: string }
  | { kind: 'invalid_state'; message: string };

function refuse(r: Refusal): never {
  if (r.kind === 'not_found') throw notFound();
  if (r.kind === 'forbidden') throw new ApiError(403, ERROR_CODES.FORBIDDEN, r.message);
  throw new ApiError(409, 'INVALID_STATE', r.message);
}

export function registerInviteRoutes(
  app: FastifyInstance,
  store: InviteStore,
  webOrigin: string,
): void {
  app.get(
    '/api/campaigns/:campaignId/invites',
    { config: { access: { campaign: 'invites.manage' } } },
    async (req, reply): Promise<InviteListResponse> => {
      const { profileId } = requirePrincipal(req.principal);
      const r = await store.list(uuidParam(req, 'campaignId'), profileId);
      if (r.kind !== 'ok') refuse(r);
      return {
        data: r.invites.map((i) => ({
          ...toInviteSummary(i),
          inviteCode: i.code ?? null,
          inviteUrl: i.code ? `${webOrigin}/join#${i.code}` : null,
        })),
        meta: { requestId: reply.request.id },
      };
    },
  );

  app.post(
    '/api/campaigns/:campaignId/invites',
    {
      config: {
        access: {
          campaign: 'invites.manage',
          deniedAudit: { action: 'invite.create', targetType: 'campaign_invite' },
        },
      },
    },
    async (req, reply) => {
      const { profileId } = requirePrincipal(req.principal);
      const campaignId = uuidParam(req, 'campaignId');
      const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || !UUID_RE.test(key)) {
        throw new ApiError(
          400,
          ERROR_CODES.BAD_REQUEST,
          'An Idempotency-Key header (UUID) is required.',
        );
      }
      // An empty body means "use the defaults" (player, 7 days, 1 use).
      const parsed = CreateInviteRequest.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'Some fields are not valid.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      const requestHash = createHash('sha256')
        .update(canonicalJson({ campaignId, ...parsed.data }))
        .digest('hex');
      const result = await store.create(
        campaignId,
        profileId,
        parsed.data,
        { routeKey: ROUTE_KEY, key: key.toLowerCase(), requestHash },
        req.id,
        // The idempotency receipt: metadata only, never the code (API_CONTRACTS §5.9).
        (invite) => ({ data: toInviteSummary(invite) }),
      );
      switch (result.kind) {
        case 'created': {
          const data = CreatedInvite.parse({
            ...toInviteSummary(result.invite),
            inviteCode: result.code,
            inviteUrl: `${webOrigin}/join#${result.code}`,
            codeUnavailable: false,
          });
          // Never let a shared cache or the browser's back/forward cache keep the code.
          reply.code(201).header('cache-control', 'no-store');
          return { data, meta: { requestId: req.id } };
        }
        case 'replay': {
          const stored = InviteSummary.parse((result.body as { data: unknown }).data);
          reply.code(201).header('idempotent-replayed', 'true');
          return {
            data: CreatedInvite.parse({
              ...stored,
              inviteCode: null,
              inviteUrl: null,
              codeUnavailable: true,
            }),
            meta: { requestId: req.id },
          };
        }
        case 'key_reused':
          throw new ApiError(
            422,
            'IDEMPOTENCY_KEY_REUSED',
            'This request key was already used for a different request.',
          );
        case 'in_progress':
          throw new ApiError(409, ERROR_CODES.CONFLICT, 'This request is still being processed.');
        case 'rate_limited':
          throw new ApiError(
            429,
            ERROR_CODES.RATE_LIMITED,
            'You are creating invitations too quickly. Try again later.',
            {
              'retry-after': String(result.retryAfterSeconds),
            },
          );
        case 'too_many_open':
          throw new ApiError(
            409,
            'TOO_MANY_OPEN_INVITES',
            'This campaign has too many open invitations. Revoke some first.',
          );
        case 'email_unverified':
          throw new ApiError(
            403,
            'EMAIL_NOT_VERIFIED',
            'Confirm your email address before sending invitations.',
          );
        default:
          return refuse(result);
      }
    },
  );

  app.delete(
    '/api/campaigns/:campaignId/invites/:inviteId',
    {
      config: {
        access: {
          campaign: 'invites.manage',
          deniedAudit: {
            action: 'invite.revoke',
            targetType: 'campaign_invite',
            targetParam: 'inviteId',
          },
        },
      },
    },
    async (req, reply) => {
      const { profileId } = requirePrincipal(req.principal);
      const r = await store.revoke(
        uuidParam(req, 'campaignId'),
        profileId,
        uuidParam(req, 'inviteId'),
        req.id,
      );
      if (r.kind !== 'ok') refuse(r);
      return reply.code(204).send();
    },
  );
}
