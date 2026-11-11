import { gameAccess } from './game-access-client';
import { publicConfig } from './public-config';

/**
 * Small typed helpers for game-api calls from the browser. The token stays inside the
 * in-memory GameAccessClient; errors surface only the server's SAFE code/message.
 */

export type ApiFailure = {
  status: number;
  code: string;
  message: string;
  details: { field: string; message: string }[];
};

export class GameApiError extends Error {
  constructor(public readonly failure: ApiFailure) {
    super(failure.message);
    this.name = 'GameApiError';
  }
}

export const gameApiUrl = (path: string) => new URL(path, publicConfig.gameApiUrl).toString();

/** fetch → `{ res, json }`, throwing GameApiError with the server's safe error body. */
export async function callGameApi(
  path: string,
  init: RequestInit = {},
): Promise<{ res: Response; json: unknown }> {
  const res = await gameAccess.apiFetch(gameApiUrl(path), { cache: 'no-store', ...init });
  const json: unknown = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const e = (json as { error?: Partial<ApiFailure> } | null)?.error;
    throw new GameApiError({
      status: res.status,
      code: e?.code ?? 'UNKNOWN',
      message: e?.message ?? 'Something went wrong.',
      details: Array.isArray(e?.details) ? e.details : [],
    });
  }
  return { res, json };
}

/** A user-facing sentence for a failed call (field details first, then the message). */
export function describeFailure(err: unknown): string {
  if (err instanceof GameApiError) {
    const f = err.failure;
    if (f.status === 401) return 'Your session ended. Sign in again.';
    if (f.details[0]) return f.details[0].message;
    if (f.status >= 500) return 'Something went wrong on our side. Try again shortly.';
    return f.message;
  }
  return 'Could not reach the game server. Check your connection and try again.';
}
