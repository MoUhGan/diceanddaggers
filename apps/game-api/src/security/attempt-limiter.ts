/**
 * Sliding-window attempt limiter (in memory). Used to slow down invitation-code guessing
 * per account and per IP (AUTH_AND_PERMISSIONS.md §6.2). In-memory state is correct for
 * the single game-api instance planned for Phase 1–8; a multi-replica deployment needs a
 * shared store (noted for Gate C). Keys are opaque (profile id / IP), never codes.
 */
export type LimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };

export class AttemptLimiter {
  readonly #hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Record one attempt for `key`; refuse once `max` attempts fall inside the window. */
  hit(key: string): LimitResult {
    const t = this.now();
    const recent = (this.#hits.get(key) ?? []).filter((x) => x > t - this.windowMs);
    if (recent.length >= this.max) {
      this.#hits.set(key, recent);
      const oldest = recent[0] ?? t;
      return {
        ok: false,
        retryAfterSeconds: Math.max(1, Math.ceil((oldest + this.windowMs - t) / 1000)),
      };
    }
    recent.push(t);
    this.#hits.set(key, recent);
    if (this.#hits.size > 10_000) this.#prune(t);
    return { ok: true };
  }

  #prune(t: number): void {
    for (const [k, v] of this.#hits) {
      if (!v.some((x) => x > t - this.windowMs)) this.#hits.delete(k);
    }
  }
}
