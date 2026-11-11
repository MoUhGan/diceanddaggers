import type { FastifyInstance } from 'fastify';
import {
  ERROR_CODES,
  INVITE_CODE_RE,
  INVITE_INVALID_MESSAGE,
  RedeemInviteResult,
} from '@vtt/shared';
import { ApiError } from '../http/api-error.js';
import { UUID_RE } from '../http/params.js';
import { AttemptLimiter } from '../security/attempt-limiter.js';
import type { RedeemStore } from './redeem-store.js';

/**
 * `POST /api/invites/redeem` (API_CONTRACTS.md §5.10) — T1.15.
 *
 * Requires a signed-in account with a confirmed email. Every unusable code gets the
 * same 404 `INVITE_INVALID` answer. Attempts are limited per account and per IP before
 * anything is looked up, so codes cannot be guessed at speed.
 */

export type RedeemLimits = {
  perProfile: { max: number; windowMs: number };
  perIp: { max: number; windowMs: number };
};

export const DEFAULT_REDEEM_LIMITS: RedeemLimits = {
  perProfile: { max: 10, windowMs: 10 * 60_000 },
  perIp: { max: 30, windowMs: 10 * 60_000 },
};

const invalid = () => new ApiError(404, 'INVITE_INVALID', INVITE_INVALID_MESSAGE);

export function registerRedeemRoute(
  app: FastifyInstance,
  store: RedeemStore,
  limits: RedeemLimits = DEFAULT_REDEEM_LIMITS,
): void {
  const byProfile = new AttemptLimiter(limits.perProfile.max, limits.perProfile.windowMs);
  const byIp = new AttemptLimiter(limits.perIp.max, limits.perIp.windowMs);

  app.post('/api/invites/redeem', { config: { access: 'account' } }, async (req, reply) => {
    const principal = req.principal;
    if (!principal) throw new ApiError(401, ERROR_CODES.UNAUTHENTICATED, 'Sign in to continue.');

    for (const verdict of [byProfile.hit(`p:${principal.profileId}`), byIp.hit(`ip:${req.ip}`)]) {
      if (!verdict.ok) {
        throw new ApiError(429, ERROR_CODES.RATE_LIMITED, 'Too many attempts. Try again later.', {
          'retry-after': String(verdict.retryAfterSeconds),
        });
      }
    }

    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || !UUID_RE.test(key)) {
      throw new ApiError(
        400,
        ERROR_CODES.BAD_REQUEST,
        'An Idempotency-Key header (UUID) is required.',
      );
    }
    const body = req.body;
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new ApiError(422, ERROR_CODES.VALIDATION_FAILED, 'Some fields are not valid.');
    }
    const extra = Object.keys(body).filter((k) => k !== 'inviteCode');
    if (extra.length > 0) {
      throw new ApiError(
        422,
        ERROR_CODES.VALIDATION_FAILED,
        'Some fields are not valid.',
        {},
        extra.slice(0, 20).map((field) => ({ field, message: 'This field is not allowed.' })),
      );
    }
    // A malformed code is answered exactly like an unknown one.
    const code = (body as { inviteCode?: unknown }).inviteCode;
    if (typeof code !== 'string' || !INVITE_CODE_RE.test(code)) throw invalid();

    const out = await store.redeem(principal.profileId, code, key.toLowerCase(), req.id);
    switch (out.kind) {
      case 'ok':
        // A join grants access but revokes nothing; live roster updates for the DM view
        // arrive with campaign rooms (Phase 2).
        return {
          data: RedeemInviteResult.parse(out.result),
          meta: { requestId: reply.request.id },
        };
      case 'invalid':
        throw invalid();
      case 'email_unverified':
        throw new ApiError(
          403,
          'EMAIL_NOT_VERIFIED',
          'Confirm your email address before joining a campaign.',
        );
      case 'key_reused':
        throw new ApiError(
          422,
          'IDEMPOTENCY_KEY_REUSED',
          'This request key was already used for a different request.',
        );
      case 'in_progress':
        throw new ApiError(409, ERROR_CODES.CONFLICT, 'This request is still being processed.');
    }
  });
}
