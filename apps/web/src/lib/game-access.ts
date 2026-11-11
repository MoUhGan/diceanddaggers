import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import type { ServerEnv } from './server-env';

/**
 * Game-access token issuer (ADR-028, ADR-032). SERVER-ONLY.
 *
 * A short-lived EdDSA JWT that the browser sends to game-api (REST bearer + Socket.IO
 * handshake). It proves WHO the caller is and which Better Auth session it came from —
 * never what they may do: campaign membership and role are checked by game-api on every
 * request. The token is held in browser memory only and is never logged.
 */
export const GAME_ACCESS_TTL_SECONDS = 300;

export type GameAccessToken = {
  accessToken: string;
  tokenType: 'Bearer';
  expiresInSeconds: number;
};

export async function issueGameAccessToken(
  config: ServerEnv['gameAccess'],
  subject: { userId: string; sessionId: string },
  now: Date = new Date(),
): Promise<GameAccessToken> {
  const iat = Math.floor(now.getTime() / 1000);
  const accessToken = await new SignJWT({ sid: subject.sessionId })
    .setProtectedHeader({ alg: 'EdDSA', kid: config.kid, typ: 'JWT' })
    .setIssuer(config.issuer)
    .setAudience(config.audience)
    .setSubject(subject.userId)
    .setJti(randomUUID())
    .setIssuedAt(iat)
    .setNotBefore(iat)
    .setExpirationTime(iat + GAME_ACCESS_TTL_SECONDS)
    .sign(config.privateKey);
  return { accessToken, tokenType: 'Bearer', expiresInSeconds: GAME_ACCESS_TTL_SECONDS };
}

/**
 * Fixed-window limiter keyed by account (10 tokens / minute, API_CONTRACTS.md §4.2).
 * In-memory is adequate for the single local web process; a shared store is needed
 * before running several web instances (Gate C note).
 */
export function createAccountLimiter(max: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return {
    take(key: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
      const entry = hits.get(key);
      if (!entry || entry.resetAt <= now) {
        hits.set(key, { count: 1, resetAt: now + windowMs });
        if (hits.size > 10_000) {
          for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
        }
        return { allowed: true, retryAfterSeconds: 0 };
      }
      if (entry.count >= max) {
        return { allowed: false, retryAfterSeconds: Math.ceil((entry.resetAt - now) / 1000) };
      }
      entry.count += 1;
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}
