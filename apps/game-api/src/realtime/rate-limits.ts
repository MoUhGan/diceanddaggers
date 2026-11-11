/**
 * Live-traffic rate limits (T2.38, REALTIME_PROTOCOL.md §11.2). In memory, one API process.
 *
 * Token buckets: each key holds up to `burst` tokens and regains `perSecond` per second; a
 * request takes one or is refused. Memory is bounded: buckets that have refilled completely
 * carry no information and are pruned, and a full table refuses new keys rather than grow.
 */

export type BucketPolicy = { burst: number; perSecond: number };

export type LiveRateLimits = {
  /** `token.move`, per member per campaign. */
  move: BucketPolicy;
  /** Every other durable command (DM ones too), per member per campaign. */
  command: BucketPolicy;
  /** `token.dragPreview`, per member per campaign across all their tabs (dropped). */
  preview: BucketPolicy;
  /** `campaign.join` and `scene.view`, per person. */
  join: BucketPolicy;
  /** `presence.heartbeat`, per socket (dropped). */
  heartbeat: BucketPolicy;
  /** Failed socket handshakes, per client address. */
  authFailure: BucketPolicy;
  /** Requests waiting for an answer on one socket; more are refused at once. */
  maxPendingPerSocket: number;
};

export const DEFAULT_LIVE_RATE_LIMITS: LiveRateLimits = {
  move: { burst: 20, perSecond: 10 },
  command: { burst: 30, perSecond: 10 },
  preview: { burst: 15, perSecond: 15 },
  join: { burst: 10, perSecond: 0.5 },
  heartbeat: { burst: 5, perSecond: 1 },
  authFailure: { burst: 10, perSecond: 1 / 6 },
  maxPendingPerSocket: 32,
};

const MAX_KEYS = 50_000;

export class RateLimiter {
  readonly #policy: BucketPolicy;
  readonly #buckets = new Map<string, { tokens: number; at: number }>();
  readonly #maxKeys: number;

  constructor(policy: BucketPolicy, maxKeys = MAX_KEYS) {
    this.#policy = policy;
    this.#maxKeys = maxKeys;
  }

  /** Take one token for `key`; false = refused. */
  take(key: string, now: number): boolean {
    const { burst, perSecond } = this.#policy;
    let b = this.#buckets.get(key);
    if (!b) {
      if (this.#buckets.size >= this.#maxKeys) {
        this.prune(now);
        if (this.#buckets.size >= this.#maxKeys) return false; // fail closed, never grow
      }
      b = { tokens: burst, at: now };
      this.#buckets.set(key, b);
    } else {
      b.tokens = Math.min(burst, b.tokens + ((now - b.at) / 1000) * perSecond);
      b.at = now;
    }
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  /** Is `key` currently out of tokens (without taking one)? */
  exhausted(key: string, now: number): boolean {
    const b = this.#buckets.get(key);
    if (!b) return false;
    const { burst, perSecond } = this.#policy;
    return Math.min(burst, b.tokens + ((now - b.at) / 1000) * perSecond) < 1;
  }

  /** Drop buckets that have refilled completely. */
  prune(now: number): void {
    const { burst, perSecond } = this.#policy;
    for (const [k, b] of this.#buckets) {
      if (b.tokens + ((now - b.at) / 1000) * perSecond >= burst) this.#buckets.delete(k);
    }
  }

  get size(): number {
    return this.#buckets.size;
  }
}

/** Log a refusal at most once per `everyMs` per key, so a flood cannot flood the logs. */
export class RefusalLog {
  readonly #last = new Map<string, number>();
  constructor(private readonly everyMs = 10_000) {}
  shouldLog(key: string, now: number): boolean {
    const last = this.#last.get(key);
    if (last !== undefined && now - last < this.everyMs) return false;
    if (this.#last.size >= MAX_KEYS) this.#last.clear();
    this.#last.set(key, now);
    return true;
  }
}
