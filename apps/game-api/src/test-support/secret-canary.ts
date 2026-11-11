import { randomUUID } from 'node:crypto';

/**
 * Secret canaries (TEST_PLAN.md §2 "each role gets a safe view", T2-07) — T2.31. TEST-ONLY.
 *
 * Plant unique marker strings in secret data (a hidden token's label, a DM-only note) and
 * register the ids of secret rows. Then scan ANY payload a viewer receives — REST bodies,
 * socket events, ACKs, replays, log lines — for any of them. Matching is on the serialized
 * text, case-insensitive, so a secret is caught wherever it hides: nested values, object
 * keys, arrays, error messages.
 *
 * Always pair `assertAbsent` (member view) with `assertPresent` on the privileged view of
 * the same state: that proves the canaries were really planted and the absence test is not
 * passing vacuously.
 *
 *   const canary = createCanaries();
 *   const label = canary.text('hidden goblin label');
 *   canary.id('hidden goblin token', tokenId);
 *   canary.assertAbsent(playerBody, 'player snapshot');
 *   canary.assertPresent(dmBody, 'DM snapshot');
 */

export type Canaries = {
  /** A fresh unique marker to store inside secret data. */
  text(label: string): string;
  /** Register an existing secret value (e.g. a hidden row's id); returns it. */
  id(label: string, value: string): string;
  /** Every registered canary, for diagnostics. */
  readonly all: ReadonlyArray<{ label: string; value: string }>;
  /** Labels of the canaries found in `payload`. */
  found(payload: unknown): string[];
  /** Fail listing every canary present in `payload`. */
  assertAbsent(payload: unknown, where: string): void;
  /** Fail unless every canary (or the named ones) is present in `payload`. */
  assertPresent(payload: unknown, where: string, labels?: string[]): void;
};

/** Serialize anything a client could receive into one searchable string. */
export function serializeForScan(payload: unknown): string {
  if (typeof payload === 'string') return payload;
  if (Buffer.isBuffer(payload)) return payload.toString('utf8');
  if (payload instanceof Error)
    return `${payload.name}: ${payload.message}\n${payload.stack ?? ''}`;
  try {
    return JSON.stringify(payload, (_k, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v instanceof Map ? Object.fromEntries(v) : v,
    );
  } catch {
    return String(payload);
  }
}

export function createCanaries(prefix = 'CANARY'): Canaries {
  const run = randomUUID().slice(0, 8);
  const entries: { label: string; value: string }[] = [];
  let n = 0;

  const found = (payload: unknown) => {
    const hay = serializeForScan(payload).toLowerCase();
    return entries.filter((e) => hay.includes(e.value.toLowerCase())).map((e) => e.label);
  };

  return {
    text(label) {
      n += 1;
      const value = `${prefix}-${run}-${n}`;
      entries.push({ label, value });
      return value;
    },
    id(label, value) {
      if (value.length < 8) throw new Error(`canary "${label}" is too short to be unique`);
      entries.push({ label, value });
      return value;
    },
    get all() {
      return entries;
    },
    found,
    assertAbsent(payload, where) {
      const leaked = found(payload);
      if (leaked.length > 0) {
        throw new Error(`secret leak in ${where}: ${leaked.join(', ')}`);
      }
    },
    assertPresent(payload, where, labels) {
      const want = labels ?? entries.map((e) => e.label);
      if (want.length === 0) throw new Error('no canaries planted');
      const have = new Set(found(payload));
      const missing = want.filter((l) => !have.has(l));
      if (missing.length > 0) {
        throw new Error(`${where} is missing canaries (not planted?): ${missing.join(', ')}`);
      }
    },
  };
}
