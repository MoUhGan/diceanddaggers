import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  effectivePermissions,
  ERROR_CODES,
  MemberSummary,
  ROLE_ORDER,
  UpdateMemberRequest,
  type MemberListResponse,
} from '@vtt/shared';
import { ApiError } from '../http/api-error.js';
import { noRevocations, type RevocationHub } from '../realtime/revocation-hub.js';
import { requirePrincipal, notFound } from '../security/campaign-access.js';
import { uuidParam } from '../http/params.js';
import { validationDetails } from '../http/validation.js';
import { canManage, isMemberManager, type Actor } from './member-policy.js';
import type { MemberRefusal, MemberRow, MemberStore } from './member-store.js';

/**
 * Campaign members REST (API_CONTRACTS.md §5.6–§5.8) — T1.13.
 *
 * Every active member sees the roster (display name + role only). Owner / co-DM member
 * managers also get admin fields (active flag, grants, version) and inactive members.
 * DELETE deactivates; on yourself it means "leave". Live socket eviction: T1.17.
 */

function ifMatch(req: FastifyRequest): number | null {
  const h = req.headers['if-match'];
  if (h === undefined) return null;
  const m = /^"([0-9]{1,15})"$/.exec(h.trim());
  if (!m?.[1]) {
    throw new ApiError(
      412,
      ERROR_CODES.PRECONDITION_FAILED,
      'This member changed elsewhere. Reload and try again.',
    );
  }
  return Number(m[1]);
}

/** Project one member for THIS viewer: admin fields only for member managers. */
export function toMemberSummary(viewer: Actor, m: MemberRow): MemberSummary {
  const role = m.isOwner ? 'dm' : m.role;
  const target = {
    profileId: m.profileId,
    role,
    isOwner: m.isOwner,
    isActive: m.isActive,
    permissions: m.permissions,
  };
  return MemberSummary.parse({
    profileId: m.profileId,
    displayName: m.displayName,
    role,
    isOwner: m.isOwner,
    isSelf: m.profileId === viewer.profileId,
    canManage: canManage(viewer, target),
    lastSeenAt: m.lastSeenAt?.toISOString() ?? null,
    admin: isMemberManager(viewer)
      ? {
          isActive: m.isActive,
          permissions: effectivePermissions(m.permissions, role),
          joinedAt: m.joinedAt.toISOString(),
          version: m.version,
        }
      : null,
  });
}

function refuse(r: MemberRefusal): never {
  switch (r.kind) {
    case 'not_found':
      throw notFound();
    case 'stale':
      throw new ApiError(
        412,
        ERROR_CODES.PRECONDITION_FAILED,
        'This member changed elsewhere. Reload and try again.',
      );
    case 'precondition_required':
      throw new ApiError(
        428,
        'PRECONDITION_REQUIRED',
        'Send If-Match with the version you are editing.',
      );
    case 'invalid_state':
      throw new ApiError(409, 'INVALID_STATE', r.message);
    case 'denied':
      if (r.denial.kind === 'invalid') {
        throw new ApiError(422, ERROR_CODES.VALIDATION_FAILED, 'Some fields are not valid.', {}, [
          { field: r.denial.field, message: r.denial.message },
        ]);
      }
      throw new ApiError(403, ERROR_CODES.FORBIDDEN, r.denial.message);
  }
}

export function registerMemberRoutes(
  app: FastifyInstance,
  store: MemberStore,
  revocations: RevocationHub = noRevocations,
): void {
  app.get(
    '/api/campaigns/:campaignId/members',
    { config: { access: { campaign: 'members.read' } } },
    async (req, reply): Promise<MemberListResponse> => {
      const { profileId } = requirePrincipal(req.principal);
      const list = await store.list(uuidParam(req, 'campaignId'), profileId);
      if (!list) throw notFound();
      const data = list.members
        .map((m) => toMemberSummary(list.actor, m))
        .sort(
          (a, b) =>
            ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
            a.displayName.localeCompare(b.displayName) ||
            a.profileId.localeCompare(b.profileId),
        );
      return { data, meta: { requestId: reply.request.id } };
    },
  );

  app.patch(
    '/api/campaigns/:campaignId/members/:profileId',
    {
      config: {
        access: {
          campaign: 'members.manage',
          deniedAudit: {
            action: 'member.update',
            targetType: 'campaign_member',
            targetParam: 'profileId',
          },
        },
      },
    },
    async (req, reply) => {
      const { profileId } = requirePrincipal(req.principal);
      const campaignId = uuidParam(req, 'campaignId');
      const target = uuidParam(req, 'profileId');
      const parsed = UpdateMemberRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'Some fields are not valid.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      const result = await store.update(
        campaignId,
        profileId,
        target,
        ifMatch(req),
        parsed.data,
        req.id,
      );
      if (result.kind !== 'ok') refuse(result);
      // Post-commit: the member's sockets leave this campaign's rooms and resync.
      revocations.membersChanged(campaignId, [target]);
      reply.header('etag', `"${result.member.version}"`);
      return { data: toMemberSummary(result.actor, result.member), meta: { requestId: req.id } };
    },
  );

  app.delete(
    '/api/campaigns/:campaignId/members/:profileId',
    { config: { access: { campaign: 'members.read' } } },
    async (req, reply) => {
      const { profileId } = requirePrincipal(req.principal);
      const campaignId = uuidParam(req, 'campaignId');
      const target = uuidParam(req, 'profileId');
      const result = await store.deactivate(campaignId, profileId, target, ifMatch(req), req.id);
      if (result.kind !== 'ok') refuse(result);
      revocations.membersChanged(campaignId, [target]); // post-commit
      return reply.code(204).send();
    },
  );
}
