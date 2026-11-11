import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ERROR_CODES,
  Me,
  sanitizePreferences,
  UpdateMeRequest,
  type UpdateMeBody,
} from '@vtt/shared';
import type { z } from 'zod';
import { ApiError, type ApiErrorDetail } from '../http/api-error.js';

/**
 * `GET/PATCH /api/me` (API_CONTRACTS.md §4.3, T1.10).
 *
 * Identity comes ONLY from the verified game-access token (`req.principal`); the routes
 * take no user or profile identifier, so a caller can never address someone else's
 * profile. Responses are built field by field from an allowlist and checked against the
 * strict `Me` contract before they leave the server.
 */

/** What the store reads for one profile. `rev` is an opaque revision for ETags. */
export type MeRecord = {
  profileId: string;
  displayName: string;
  email: string;
  emailVerified: boolean;
  preferences: unknown;
  updatedAt: Date;
  rev: string;
};

export type ProfileChanges = {
  displayName?: string;
  preferences?: NonNullable<UpdateMeBody['preferences']>;
};

export type UpdateResult =
  { status: 'ok'; record: MeRecord } | { status: 'stale' } | { status: 'missing' };

export interface ProfileStore {
  get(profileId: string): Promise<MeRecord | null>;
  /** Atomic: applies all changes or none. `expectedRev` null = no precondition. */
  update(
    profileId: string,
    changes: ProfileChanges,
    expectedRev: string | null,
  ): Promise<UpdateResult>;
}

const etagOf = (rev: string) => `"${rev}"`;

function toMe(r: MeRecord): Me {
  return Me.parse({
    profileId: r.profileId,
    displayName: r.displayName,
    email: r.email,
    emailVerified: r.emailVerified,
    preferences: sanitizePreferences(r.preferences),
    updatedAt: r.updatedAt.toISOString(),
  });
}

/**
 * `If-Match` → expected revision. Absent = unconditional; `*` = any existing profile.
 * Only a single strong ETag is meaningful here; anything else can never match.
 */
function expectedRevision(header: string | undefined): string | null | false {
  if (header === undefined) return null;
  const v = header.trim();
  if (v === '*') return null;
  const m = /^"([0-9]{1,24})"$/.exec(v);
  return m?.[1] ?? false;
}

/** Map validation issues to client-safe details naming only fields the client sent. */
export function validationDetails(issues: readonly z.core.$ZodIssue[]): ApiErrorDetail[] {
  const details: ApiErrorDetail[] = [];
  for (const issue of issues) {
    const base = issue.path.map(String).join('.');
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        details.push({
          field: base ? `${base}.${key}` : key,
          message: 'This field cannot be changed.',
        });
      }
    } else if (issue.code === 'custom') {
      details.push({ field: base || 'body', message: issue.message });
    } else {
      details.push({ field: base || 'body', message: 'Invalid value.' });
    }
  }
  return details.slice(0, 20);
}

function send(reply: FastifyReply, record: MeRecord) {
  reply.header('etag', etagOf(record.rev));
  return { data: toMe(record), meta: { requestId: reply.request.id } };
}

function principalOf(req: FastifyRequest) {
  // The onRequest hook guarantees this for /api/*; fail closed if it ever does not.
  if (!req.principal) throw new ApiError(401, ERROR_CODES.UNAUTHENTICATED, 'Sign in to continue.');
  return req.principal;
}

const notFound = () => new ApiError(404, ERROR_CODES.NOT_FOUND, 'Not found.');

export function registerMeRoutes(app: FastifyInstance, store: ProfileStore): void {
  app.get('/api/me', async (req, reply) => {
    const record = await store.get(principalOf(req).profileId);
    if (!record) throw notFound();
    return send(reply, record);
  });

  app.patch('/api/me', async (req, reply) => {
    const { profileId } = principalOf(req);
    const parsed = UpdateMeRequest.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(
        422,
        ERROR_CODES.VALIDATION_FAILED,
        'Some fields are not valid.',
        {},
        validationDetails(parsed.error.issues),
      );
    }
    const expected = expectedRevision(req.headers['if-match']);
    if (expected === false) {
      throw new ApiError(
        412,
        ERROR_CODES.PRECONDITION_FAILED,
        'Your profile changed elsewhere. Reload and try again.',
      );
    }
    const changes: ProfileChanges = {};
    if (parsed.data.displayName !== undefined) changes.displayName = parsed.data.displayName;
    if (parsed.data.preferences !== undefined) changes.preferences = parsed.data.preferences;

    const result = await store.update(profileId, changes, expected);
    if (result.status === 'missing') throw notFound();
    if (result.status === 'stale') {
      throw new ApiError(
        412,
        ERROR_CODES.PRECONDITION_FAILED,
        'Your profile changed elsewhere. Reload and try again.',
      );
    }
    return send(reply, result.record);
  });
}
