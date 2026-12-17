import { randomUUID } from 'node:crypto';
import { ERROR_CODES, type ErrorResponse } from '@vtt/shared';
import { auth, authDb, serverEnv } from '../../../lib/auth';
import { createAccountLimiter, issueGameAccessToken } from '../../../lib/game-access';
import { ensureProfile } from '../../../lib/profile';

/**
 * POST /api/game-access — exchange the same-origin Better Auth session cookie for a
 * short-lived game-access JWT (API_CONTRACTS.md §4.2, ADR-028/032/033).
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 30 a minute (was 10): every full page load asks for a token, and quick clicking through a
// few pages hit 10 and showed "Could not load" errors (found by the E2E suite, 2026-12-16).
const limiter = createAccountLimiter(30, 60_000);

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      ...extra,
    },
  });
}

function error(status: number, code: string, message: string, requestId: string, extra = {}) {
  const body: ErrorResponse = { error: { code, message, details: [] }, meta: { requestId } };
  return json(status, body, extra);
}

export async function POST(request: Request): Promise<Response> {
  const requestId = randomUUID();

  // CSRF: a cookie-backed POST must come from our own web origin.
  if (request.headers.get('origin') !== serverEnv.authUrl) {
    return error(403, ERROR_CODES.FORBIDDEN, 'Request origin not allowed.', requestId);
  }

  // Fresh session check against the database (cookie cache is disabled in auth.ts).
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return error(401, ERROR_CODES.UNAUTHENTICATED, 'Sign in to continue.', requestId);
  }

  const limit = limiter.take(session.user.id);
  if (!limit.allowed) {
    return error(
      429,
      ERROR_CODES.RATE_LIMITED,
      'Too many requests. Try again shortly.',
      requestId,
      {
        'retry-after': String(limit.retryAfterSeconds),
      },
    );
  }

  // Only the one fixed audience exists; anything else in the body is ignored, and the
  // caller can never choose the user, session, lifetime or algorithm.
  await ensureProfile(authDb, session.user); // ADR-033 safety net

  const token = await issueGameAccessToken(serverEnv.gameAccess, {
    userId: session.user.id,
    sessionId: session.session.id,
  });
  return json(200, { data: token, meta: { requestId } });
}
