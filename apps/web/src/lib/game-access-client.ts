/**
 * Browser-side holder for the game-access token (T1.09, AUTH_AND_PERMISSIONS.md §4.2).
 *
 * - MEMORY ONLY: never written to localStorage, sessionStorage, cookies or URLs. A page
 *   reload simply asks /api/game-access again (the HttpOnly session cookie stays put).
 * - Single-flight: concurrent callers share one request.
 * - Refreshes 60 s before expiry, and on demand after a TOKEN_EXPIRED response.
 * - `clear()` on sign-out drops the token and cancels the refresh timer.
 */
export const REFRESH_BEFORE_EXPIRY_MS = 60_000;

export class NotSignedInError extends Error {
  constructor() {
    super('Not signed in');
    this.name = 'NotSignedInError';
  }
}

export class GameAccessUnavailableError extends Error {
  constructor(public readonly status: number) {
    super('Game access is temporarily unavailable');
    this.name = 'GameAccessUnavailableError';
  }
}

type Deps = {
  fetch: typeof fetch;
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

const defaultDeps = (): Deps => ({
  fetch: (...args) => fetch(...args),
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
});

export class GameAccessClient {
  #token: { value: string; expiresAt: number } | null = null;
  #inFlight: Promise<string> | null = null;
  #timer: unknown = null;
  #generation = 0;
  #listeners = new Set<(token: string) => void>();
  readonly #deps: Deps;

  constructor(deps: Partial<Deps> = {}) {
    this.#deps = { ...defaultDeps(), ...deps };
  }

  /** A token valid for at least another minute (fetching one if needed). */
  async getToken(): Promise<string> {
    const t = this.#token;
    if (t && t.expiresAt - this.#deps.now() > REFRESH_BEFORE_EXPIRY_MS) return t.value;
    return this.refresh();
  }

  /** Force a new token (e.g. after the server reported TOKEN_EXPIRED). */
  refresh(): Promise<string> {
    if (this.#inFlight) return this.#inFlight;
    const generation = this.#generation;
    this.#inFlight = this.#request(generation).finally(() => {
      this.#inFlight = null;
    });
    return this.#inFlight;
  }

  /** Called with every new token (sockets use it to re-authenticate). */
  onToken(listener: (token: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Sign-out: forget the token and stop refreshing. */
  clear(): void {
    this.#generation += 1;
    this.#token = null;
    if (this.#timer !== null) this.#deps.clearTimeout(this.#timer);
    this.#timer = null;
  }

  async #request(generation: number): Promise<string> {
    const res = await this.#deps.fetch('/api/game-access', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (res.status === 401) {
      this.clear();
      throw new NotSignedInError();
    }
    if (!res.ok) throw new GameAccessUnavailableError(res.status);
    const body = (await res.json()) as { data: { accessToken: string; expiresInSeconds: number } };
    // Signed out while this request was in flight: do not resurrect the token.
    if (generation !== this.#generation) throw new NotSignedInError();

    const expiresAt = this.#deps.now() + body.data.expiresInSeconds * 1000;
    this.#token = { value: body.data.accessToken, expiresAt };
    this.#schedule(expiresAt);
    for (const l of this.#listeners) l(body.data.accessToken);
    return body.data.accessToken;
  }

  #schedule(expiresAt: number): void {
    if (this.#timer !== null) this.#deps.clearTimeout(this.#timer);
    const delay = Math.max(0, expiresAt - this.#deps.now() - REFRESH_BEFORE_EXPIRY_MS);
    this.#timer = this.#deps.setTimeout(() => {
      this.#timer = null;
      // Background refresh; a failure (e.g. signed out elsewhere) just clears state.
      this.refresh().catch(() => this.clear());
    }, delay);
  }

  /**
   * fetch() against game-api with the bearer token. On TOKEN_EXPIRED, refreshes once and
   * retries — only for GET/HEAD, which are safe to repeat (API_CONTRACTS.md §2.5).
   */
  async apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
    const send = async (token: string) =>
      this.#deps.fetch(url, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${token}` },
        credentials: 'omit', // game-api never uses cookies
      });
    const res = await send(await this.getToken());
    const method = (init.method ?? 'GET').toUpperCase();
    if (res.status !== 401 || (method !== 'GET' && method !== 'HEAD')) return res;
    const code = (
      (await res
        .clone()
        .json()
        .catch(() => null)) as { error?: { code?: string } } | null
    )?.error?.code;
    if (code !== 'TOKEN_EXPIRED') return res;
    return send(await this.refresh());
  }
}

/** One client per browser tab. */
export const gameAccess = new GameAccessClient();
