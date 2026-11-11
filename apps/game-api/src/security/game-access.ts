import { createLocalJWKSet, errors as joseErrors, jwtVerify, type JWTPayload } from 'jose';
import { ERROR_CODES } from '@vtt/shared';
import type { Env } from '../env.js';
import { ApiError } from '../http/api-error.js';

/**
 * Game-access token verification (ADR-032, AUTH_AND_PERMISSIONS.md §4.2).
 *
 * A valid token proves only WHO is calling and from which Better Auth session. It never
 * grants campaign access: every route and command still checks current membership.
 */
export type Principal = {
  profileId: string;
  authUserId: string;
  sessionId: string;
  tokenId: string;
  /** Token expiry (ms since epoch) — sockets are disconnected at this moment. */
  expiresAt: number;
};

/** Resolve an ACTIVE session for (sid, sub) to its profile, or null. */
export type SessionLookup = (
  sessionId: string,
  authUserId: string,
) => Promise<{ profileId: string } | null>;

export const CLOCK_TOLERANCE_SECONDS = 30;
const MAX_TOKEN_LENGTH = 4096;

const unauthenticated = () =>
  new ApiError(401, ERROR_CODES.UNAUTHENTICATED, 'Sign in to continue.');
const expired = () => new ApiError(401, 'TOKEN_EXPIRED', 'Your session token expired.');

export type GameAccessVerifier = ReturnType<typeof createGameAccessVerifier>;

export function createGameAccessVerifier(config: Env['gameAccess'], lookupSession: SessionLookup) {
  // Only the configured public keys; an unknown `kid` simply fails (no key fetching).
  const keys = createLocalJWKSet({
    keys: config.publicKeys.map((k) => ({
      kty: k.kty,
      crv: k.crv,
      x: k.x,
      kid: k.kid,
      alg: 'EdDSA',
      use: 'sig',
    })),
  });

  async function verifyToken(token: string): Promise<Principal> {
    if (!token || token.length > MAX_TOKEN_LENGTH) throw unauthenticated();
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, keys, {
        algorithms: ['EdDSA'],
        issuer: config.issuer,
        audience: config.audience,
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['sub', 'sid', 'jti', 'iat', 'nbf', 'exp'],
      }));
    } catch (err) {
      if (err instanceof joseErrors.JWTExpired) throw expired();
      throw unauthenticated();
    }
    const { sub, sid, jti, exp } = payload as JWTPayload & { sid?: unknown };
    if (typeof sub !== 'string' || typeof sid !== 'string' || typeof jti !== 'string') {
      throw unauthenticated();
    }
    // Revocation: the Better Auth session behind the token must still be active and
    // belong to the same user (logout, password reset or expiry ends access).
    const found = await lookupSession(sid, sub);
    if (!found) throw unauthenticated();
    return {
      profileId: found.profileId,
      authUserId: sub,
      sessionId: sid,
      tokenId: jti,
      expiresAt: (exp ?? 0) * 1000,
    };
  }

  return {
    verifyToken,
    async verifyAuthorizationHeader(header: string | undefined): Promise<Principal> {
      const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(header ?? '');
      if (!match?.[1]) throw unauthenticated();
      return verifyToken(match[1]);
    },
  };
}
