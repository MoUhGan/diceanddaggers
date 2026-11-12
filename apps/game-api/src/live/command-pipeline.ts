import { createHash } from 'node:crypto';
import type { LiveErrorCode } from '@vtt/shared';
import type pg from 'pg';
import { canonicalJson } from '../campaigns/campaign-routes.js';
import { loadCampaignAccess } from '../security/campaign-access.js';
import { playRefusal } from '../security/play-gate.js';
import type { CampaignAccess } from '../security/capabilities.js';

/**
 * The durable live-command pipeline (REALTIME_PROTOCOL.md §6.5, §9.1; ARCHITECTURE.md
 * §"command flow") — T2.33. Every durable socket command runs through `run`:
 *
 *   BEGIN
 *   1. access: campaign row FOR SHARE + current membership (never JWT claims)
 *      → not a member: NOT_FOUND · lacks permission: FORBIDDEN (+ audit) · archived: READ_ONLY
 *   2. lock campaign_state FOR UPDATE   ← first lock; serializes a campaign's commands
 *   3. receipt lookup (campaign, person, commandId)
 *      → same command again: stored result, `wasDuplicate` · same id, other body: INVALID_PAYLOAD
 *   4. spec.execute: lock its rows via `lockRows` (sorted by id), check resource
 *      versions, write — or reject (everything rolls back)
 *   5. state_version++ · ONE game_events row · ONE applied command_receipts row
 *   COMMIT → caller ACKs → caller fans out per viewer
 *
 * Lock order is always: campaigns (share) → campaign_state → resource rows by ascending id.
 * A receipt unique-violation (a concurrent twin that slipped past step 3) resolves as a
 * duplicate. Serialization failures and deadlocks are retried a bounded number of times;
 * nothing else is retried, so a game effect can never be applied twice.
 */

export type BaseCommand = {
  commandId: string;
  campaignId: string;
  expectedVersion?: string | undefined;
  payload: unknown;
};

export type CommandEvent = {
  sceneId: string | null;
  audience?: 'party' | 'dm' | 'owner' | 'custom';
  /** Canonical, may contain secrets: stored, never sent raw. */
  payload: Record<string, unknown>;
};

export type ExecuteOk<D> = {
  event: CommandEvent;
  /** Stored in the receipt and returned on duplicates; must be JSON. */
  data: D;
  /** The new version of the main resource, when there is one. */
  resourceVersion?: number;
};
export type Rejection = { reject: LiveErrorCode; message: string };

export type ExecuteContext<C> = {
  tx: pg.PoolClient;
  cmd: C;
  access: CampaignAccess;
  /** `campaign_state` as locked in step 2 (before this commit). */
  state: { stateVersion: number; activeSceneId: string | null };
};

export type CommandSpec<C extends BaseCommand, D> = {
  /** Command type, e.g. `token.move`. */
  type: string;
  /** Stored event type, e.g. `token.moved`. */
  eventType: string;
  /** May this person issue this command at all? (Resource-level rules go in `execute`.) */
  allowed(access: CampaignAccess): boolean;
  /** Message for FORBIDDEN, plus the audited target. */
  denied: { message: string; targetType: string; targetId(cmd: C): string | null };
  execute(ctx: ExecuteContext<C>): Promise<ExecuteOk<D> | Rejection>;
};

export type CommandOutcome<D> =
  | {
      kind: 'applied';
      committedVersion: number;
      resourceVersion: number | null;
      wasDuplicate: boolean;
      data: D;
      access: CampaignAccess;
    }
  | { kind: 'rejected'; code: LiveErrorCode; message: string };

export interface CommandPipeline {
  run<C extends BaseCommand, D>(
    spec: CommandSpec<C, D>,
    profileId: string,
    cmd: C,
  ): Promise<CommandOutcome<D>>;
}

/** Tables a command may lock through `lockRows`. */
const LOCKABLE = new Set(['tokens', 'actors', 'scenes', 'scene_layers', 'scene_objects']);

/**
 * Lock rows of ONE campaign in ascending id order (deadlock-free with any other command
 * doing the same) and return them by id. Missing or foreign ids are simply absent.
 */
export async function lockRows<R extends { id: string }>(
  tx: pg.PoolClient,
  table: string,
  campaignId: string,
  ids: readonly string[],
  columns = '*',
): Promise<Map<string, R>> {
  if (!LOCKABLE.has(table)) throw new Error(`lockRows: ${table} is not lockable`);
  const unique = [...new Set(ids.map((i) => i.toLowerCase()))].sort();
  if (unique.length === 0) return new Map();
  const r = await tx.query<R>(
    `SELECT ${columns} FROM ${table} WHERE campaign_id = $1 AND id = ANY($2::uuid[])
      ORDER BY id FOR UPDATE`,
    [campaignId, unique],
  );
  return new Map(r.rows.map((row) => [row.id, row]));
}

/** Per-resource optimistic check (ADR-029): `expected` is a decimal string, or undefined. */
export function versionMatches(current: number | string, expected: string | undefined): boolean {
  return expected === undefined || String(current) === expected;
}

const RETRYABLE = new Set(['40001', '40P01']); // serialization_failure, deadlock_detected
const MAX_ATTEMPTS = 3;

const reject = (code: LiveErrorCode, message: string) =>
  ({ kind: 'rejected', code, message }) as const;

export function commandHash(type: string, cmd: BaseCommand): string {
  return createHash('sha256')
    .update(
      canonicalJson({ type, expectedVersion: cmd.expectedVersion ?? null, payload: cmd.payload }),
    )
    .digest('hex');
}

type Receipt = {
  command_type: string;
  result_payload: { requestHash?: string; data?: unknown; resourceVersion?: number | null };
  committed_state_version: string | null;
};

export type PipelineOptions = {
  /** Observability: called before each retry of a serialization failure or deadlock. */
  onRetry?: (info: { type: string; code: string; attempt: number }) => void;
};

export function createCommandPipeline(pool: pg.Pool, opts: PipelineOptions = {}): CommandPipeline {
  async function attempt<C extends BaseCommand, D>(
    spec: CommandSpec<C, D>,
    profileId: string,
    cmd: C,
    requestHash: string,
  ): Promise<CommandOutcome<D>> {
    const tx = await pool.connect();
    const fromReceipt = (r: Receipt, access: CampaignAccess): CommandOutcome<D> =>
      r.command_type !== spec.type || r.result_payload.requestHash !== requestHash
        ? reject('INVALID_PAYLOAD', 'This command id was already used for something else.')
        : {
            kind: 'applied',
            committedVersion: Number(r.committed_state_version),
            resourceVersion: r.result_payload.resourceVersion ?? null,
            wasDuplicate: true,
            data: r.result_payload.data as D,
            access,
          };
    const findReceipt = async () =>
      (
        await tx.query<Receipt>(
          `SELECT command_type, result_payload, committed_state_version::text
             FROM command_receipts
            WHERE campaign_id = $1 AND submitted_by_profile_id = $2 AND command_id = $3`,
          [cmd.campaignId, profileId, cmd.commandId],
        )
      ).rows[0];
    try {
      await tx.query('BEGIN');
      const access = await loadCampaignAccess(tx, cmd.campaignId, profileId, 'share');
      if (!access) {
        await tx.query('ROLLBACK');
        return reject('NOT_FOUND', 'Not found.');
      }
      if (!spec.allowed(access)) {
        await tx.query(
          `INSERT INTO audit_log (actor_profile_id, campaign_id, action, target_type, target_id, outcome, request_id, metadata)
           VALUES ($1, $2, $3, $4, $5, 'denied', $6, '{}')`,
          [
            profileId,
            cmd.campaignId,
            spec.type,
            spec.denied.targetType,
            spec.denied.targetId(cmd),
            cmd.commandId,
          ],
        );
        await tx.query('COMMIT');
        return reject('FORBIDDEN', spec.denied.message);
      }
      if (access.status === 'archived') {
        await tx.query('ROLLBACK');
        return reject('READ_ONLY', 'This campaign is archived and read-only.');
      }
      // The play gate (T2.15, §8.0 F): a player plays only with an eligible character. Read
      // inside this transaction, so a revoked waiver or a new review stops the next command.
      if (await playRefusal(tx, access)) {
        await tx.query('ROLLBACK');
        return reject(
          'CHARACTER_REQUIRED',
          'Your character is not ready for play yet. Open the lobby to see what is missing.',
        );
      }

      const st = (
        await tx.query<{ state_version: string; active_scene_id: string | null }>(
          `SELECT state_version::text, active_scene_id FROM campaign_state
            WHERE campaign_id = $1 FOR UPDATE`,
          [cmd.campaignId],
        )
      ).rows[0];
      if (!st) {
        await tx.query('ROLLBACK');
        return reject('NOT_FOUND', 'Not found.');
      }

      const prior = await findReceipt();
      if (prior) {
        await tx.query('ROLLBACK');
        return fromReceipt(prior, access);
      }

      const out = await spec.execute({
        tx,
        cmd,
        access,
        state: { stateVersion: Number(st.state_version), activeSceneId: st.active_scene_id },
      });
      if ('reject' in out) {
        await tx.query('ROLLBACK');
        // A resource-level refusal (e.g. "not your token") is audited like a role refusal;
        // the transaction is gone, so the row is written on its own.
        if (out.reject === 'FORBIDDEN') {
          await pool.query(
            `INSERT INTO audit_log (actor_profile_id, campaign_id, action, target_type, target_id, outcome, request_id, metadata)
             VALUES ($1, $2, $3, $4, $5, 'denied', $6, '{}')`,
            [
              profileId,
              cmd.campaignId,
              spec.type,
              spec.denied.targetType,
              spec.denied.targetId(cmd),
              cmd.commandId,
            ],
          );
        }
        return reject(out.reject, out.message);
      }

      const version = Number(
        (
          await tx.query<{ v: string }>(
            `UPDATE campaign_state SET state_version = state_version + 1, updated_at = now()
              WHERE campaign_id = $1 RETURNING state_version::text AS v`,
            [cmd.campaignId],
          )
        ).rows[0]?.v,
      );
      await tx.query(
        `INSERT INTO game_events (campaign_id, state_version, scene_id, actor_profile_id, event_type, audience, payload)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          cmd.campaignId,
          version,
          out.event.sceneId,
          profileId,
          spec.eventType,
          out.event.audience ?? 'party',
          JSON.stringify({ schemaVersion: 1, ...out.event.payload }),
        ],
      );
      try {
        await tx.query(
          `INSERT INTO command_receipts (campaign_id, submitted_by_profile_id, command_id, command_type, result_status, result_payload, committed_state_version)
           VALUES ($1, $2, $3, $4, 'applied', $5, $6)`,
          [
            cmd.campaignId,
            profileId,
            cmd.commandId,
            spec.type,
            JSON.stringify({
              requestHash,
              data: out.data,
              resourceVersion: out.resourceVersion ?? null,
            }),
            version,
          ],
        );
      } catch (e: unknown) {
        // A concurrent twin committed first: undo our effect and answer as a duplicate.
        if ((e as { code?: string }).code !== '23505') throw e;
        await tx.query('ROLLBACK');
        const again = await pool.query<Receipt>(
          `SELECT command_type, result_payload, committed_state_version::text FROM command_receipts
            WHERE campaign_id = $1 AND submitted_by_profile_id = $2 AND command_id = $3`,
          [cmd.campaignId, profileId, cmd.commandId],
        );
        const r = again.rows[0];
        if (!r) throw e;
        return fromReceipt(r, access);
      }
      await tx.query('COMMIT');
      return {
        kind: 'applied',
        committedVersion: version,
        resourceVersion: out.resourceVersion ?? null,
        wasDuplicate: false,
        data: out.data,
        access,
      };
    } catch (e) {
      await tx.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      tx.release();
    }
  }

  return {
    async run(spec, profileId, cmd) {
      const requestHash = commandHash(spec.type, cmd);
      for (let i = 1; ; i += 1) {
        try {
          return await attempt(spec, profileId, cmd, requestHash);
        } catch (e: unknown) {
          const code = (e as { code?: string }).code;
          if (i >= MAX_ATTEMPTS || !code || !RETRYABLE.has(code)) throw e;
          opts.onRetry?.({ type: spec.type, code, attempt: i });
        }
      }
    },
  };
}
