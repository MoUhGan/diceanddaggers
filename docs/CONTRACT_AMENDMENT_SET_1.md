# Contract Amendment Set 1 — before Phase 1 coding

> **Status:** **APPROVED by the owner 2026-11-10 ("Approve all")** — recorded as ADR-028…ADR-039 and applied to the owning specs. The new tables and columns are created by Phase 1 migrations.
> **Prepared:** 2026-11-10 by Claude
> **Why now:** `IMPLEMENTATION_PLAN.md` §5 requires these conflicts and gaps to be settled before Phase 1 (accounts, campaigns, roles, invitations). Phase 1 code depends on every item below.
> **How to approve:** reply with "approve Set 1" (everything as recommended), or name items to change (e.g. "approve all except A-07, use HS256"). After approval I record each as an ADR, edit the owning documents **one file at a time**, and only then start Phase 1.

## Summary

| ID | Topic | Recommendation | Owning document(s) to edit |
|---|---|---|---|
| A-01 (C-01) | One game-token issuer | `POST /api/game-access` on **web** is the only issuer; drop `/socket-token` | `MASTER_PLAN.md` §7, `REALTIME_PROTOCOL.md` §4.1 |
| A-02 (C-02) | Version semantics for commands | **Per-resource** `expectedVersion`; global `state_version` = commit order only | `ARCHITECTURE.md` §6.3 |
| A-03 (C-04) | Where Better Auth lives | `BETTER_AUTH_URL` = **web** origin | `RAILWAY_DEPLOYMENT.md` §2.3 |
| A-04 (C-05) | Who gets `DATABASE_URL` | web (auth tables only) + game-api + migrator | `RAILWAY_DEPLOYMENT.md` §5.3 |
| A-05 (G-06) | Game-access JWT keys | EdDSA (Ed25519) via `jose`; 5 env names; local key script | `AUTH_AND_PERMISSIONS.md` §4.2, `.env.example` |
| A-06 (G-08) | Profile on sign-up | Better Auth `user.create.after` hook + idempotent backfill at token issuance | `AUTH_AND_PERMISSIONS.md` §3.1 |
| A-07 (G-02) | HTTP idempotency storage | New table `http_idempotency_keys` | `DATABASE_SCHEMA.md` §3, `API_CONTRACTS.md` §2.5 |
| A-08 (G-03) | Optimistic versions for Phase 1 tables | `campaigns.version`, `campaign_members.version` | `DATABASE_SCHEMA.md` §3.3–3.4 |
| A-09 (G-11) | Security audit trail | New table `audit_log` | `DATABASE_SCHEMA.md` §3, `AUTH_AND_PERMISSIONS.md` §12 |
| A-10 (C-10) | `SECURITY.md` references | Remove; ADR-011 already says no such file | `CLAUDE.md` §2, `PHASES.md` §6 |
| A-11 (C-11, C-15) | Stale text sync | Docker → native local services, MinIO → SeaweedFS, version notes | 9 docs, wording only |
| A-12 (G-10) | PostgreSQL major version | **Already decided** (ADR-026: 17); just reference it | `DATABASE_SCHEMA.md` §0.1 |

Items in **Set 2** (C-03, C-07, C-08, C-09, G-01, G-04, NEW-C/D/E) are Phase 2 concerns and are deliberately not included.

---

## A-01 — One game-access token issuer (C-01)

**Conflict.** `API_CONTRACTS.md` §1.1/§4.2 makes `POST /api/game-access` on **web** the single issuer of the short-lived JWT used for both game-api REST and Socket.IO. `MASTER_PLAN.md` §7 and `REALTIME_PROTOCOL.md` §4.1 still show `POST /api/campaigns/:campaignId/socket-token`.

**Recommendation.** Keep the single, campaign-agnostic issuer `POST /api/game-access` on web. Campaign membership is checked by game-api on every request and socket command (never encoded in the token). Edit the two examples to point at `/api/game-access`.

**Not affected.** `POST /api/campaigns/:campaignId/media-token` (LiveKit, game-api, Phase 4) is a different credential and stays as specified.

## A-02 — Per-resource versions (C-02)

**Conflict.** `ARCHITECTURE.md` §6.3 sends `expectedStateVersion` (one per campaign). `REALTIME_PROTOCOL.md` §6.1 — the wire-contract authority — uses per-resource `expectedVersion` (`tokens.version`, `actors.version`, `encounters.version`).

**Recommendation.** Follow `REALTIME_PROTOCOL.md`. `campaign_state.state_version` remains the monotonic commit order (events, receipts, snapshots); players see an opaque `viewCursor`, not the raw counter. Update the §6.3 example and acknowledgement fields to match §6.1/§6.2. Practical benefit: a private chat message no longer makes everyone's token move "stale".

## A-03 — Better Auth URL is the web origin (C-04)

**Conflict.** `RAILWAY_DEPLOYMENT.md` §2.3 shows `BETTER_AUTH_URL=http://localhost:4000` (game-api). Every other document — and the code built in P0-05 — mounts Better Auth on **web**.

**Recommendation.** `BETTER_AUTH_URL=http://localhost:3000` locally; the hosted **web** https origin at Gate C/D. Already reflected in `.env.example` and `apps/web/src/lib/server-env.ts`; only the runbook text changes.

## A-04 — `DATABASE_URL` for web (C-05)

**Conflict.** `RAILWAY_DEPLOYMENT.md` §5.3 gives `DATABASE_URL` only to game-api and the migrator, but Better Auth on web needs the database.

**Recommendation.** web also receives a server-only `DATABASE_URL`, used **only** by Better Auth (users, sessions, accounts, verification). All gameplay writes stay in game-api (`ARCHITECTURE.md` §4.1). Add the row to the §5.3 table. A separate least-privilege auth role can be considered at Gate C; locally both apps use `vtt_dev_app`.

## A-05 — Game-access JWT profile (G-06)

**Gap.** `AUTH_AND_PERMISSIONS.md` §4.2 requires an asymmetric, `kid`-identified, 5-minute JWT with key rotation, but no key format, algorithm or variable names are specified.

**Recommendation.**

| Item | Choice |
|---|---|
| Library | `jose` (standards-compliant, no native deps) |
| Algorithm | **EdDSA / Ed25519** only (verifier rejects every other `alg`, including `none`) |
| Claims | `iss`, `aud`, `sub` (Better Auth user ID), `sid` (session ID), `jti`, `iat`, `nbf`, `exp`; no roles |
| Lifetime / skew | 300 s; refresh at T-60 s; ±30 s clock skew |
| web variables (server-only) | `GAME_ACCESS_JWT_PRIVATE_KEY` (PKCS#8 PEM), `GAME_ACCESS_JWT_KID` |
| game-api variables | `GAME_ACCESS_JWT_PUBLIC_KEYS` (JWKS JSON: current + optional previous key) |
| Both | `GAME_ACCESS_JWT_ISSUER` (= web origin), `GAME_ACCESS_JWT_AUDIENCE` (= `dnd-vtt-game-api`) |
| Local keys | `pnpm services:bootstrap` generates an Ed25519 pair into `C:\vtt-data\secrets` and writes the git-ignored env files; never committed |
| Rotation | New `kid` signs; previous public key stays in the JWKS until all old tokens have expired (≥ 5 min); tested |
| Revocation | game-api checks that `sid` is an active, unexpired session on every sensitive request/command (indexed lookup) and re-checks idle sockets every 15 s |

**Alternative considered:** Better Auth's JWT plugin — rejected for now because its tokens serve a different audience/purpose; §4.2 already prefers a thin, auditable issuer.

## A-06 — Profile creation on sign-up (G-08)

**Gap.** Better Auth owns `user`; nothing says who inserts the matching `profiles` row.

**Recommendation.** A Better Auth `databaseHooks.user.create.after` hook on web inserts `profiles (auth_user_id, display_name)` using `INSERT … ON CONFLICT (auth_user_id) DO NOTHING`. As a safety net, `POST /api/game-access` performs the same idempotent upsert before issuing a token, so a profile can never be missing at game time. Display name defaults to the sign-up name (trimmed to 80 characters). Tests: sign-up creates exactly one profile; replays create none; a hook failure is repaired at token issuance.

## A-07 — HTTP idempotency storage (G-02)

**Gap.** `API_CONTRACTS.md` requires `Idempotency-Key` on campaign create, invite create/redeem, upload-intent and session create, but no table exists. `command_receipts` is reserved for realtime commands (§2.5 says so).

**Recommendation — new table, Phase 1 migration:**

```sql
CREATE TABLE http_idempotency_keys (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id       uuid NOT NULL REFERENCES profiles(id),
  route_key        text NOT NULL,          -- e.g. 'POST /api/campaigns'
  idempotency_key  uuid NOT NULL,
  request_hash     text NOT NULL,          -- SHA-256 of the canonical request body
  status           text NOT NULL CHECK (status IN ('in_progress', 'completed', 'failed')),
  response_status  int,
  response_json    jsonb,                  -- NEVER secrets (e.g. no one-time invite codes)
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,   -- default now() + 24 h
  UNIQUE (profile_id, route_key, idempotency_key)
);
CREATE INDEX http_idempotency_keys_expiry_idx ON http_idempotency_keys (expires_at);
```

Rules: same key + same body → replay the stored response; same key + different body → `422 IDEMPOTENCY_KEY_REUSED`; concurrent duplicates serialize on the unique constraint. For invite creation the replay returns metadata with `codeUnavailable: true` (`API_CONTRACTS.md` §5.9). Expired rows are purged by a dry-run-by-default cleanup task.

## A-08 — Optimistic versions for Phase 1 tables (G-03)

**Gap.** `API_CONTRACTS.md` §5.4/§5.7 use `If-Match` on campaigns and memberships; `DATABASE_SCHEMA.md` has no version columns for them (the contract itself says "do not pretend this column exists").

**Recommendation.** Add `version bigint NOT NULL DEFAULT 0` to `campaigns` and `campaign_members` in their Phase 1 creation migration; every successful update increments it in the same statement (`… SET …, version = version + 1 WHERE id = $1 AND version = $2`). ETag = `"<version>"`; mismatch → `412 PRECONDITION_FAILED`. Later tables (`game_sessions`, `journal_entries`, `homebrew_entries`, `ai_drafts`) get the same column in their own phases.

## A-09 — Security audit trail (G-11)

**Gap.** `AUTH_AND_PERMISSIONS.md` §12 requires audit records for sign-ins, invites, membership changes, archival and overrides, but says a new table needs review.

**Recommendation — new table, Phase 1 migration:**

```sql
CREATE TABLE audit_log (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at       timestamptz NOT NULL DEFAULT now(),
  actor_profile_id  uuid REFERENCES profiles(id),     -- NULL for anonymous/failed attempts
  campaign_id       uuid,                             -- FK added with campaigns (same migration)
  action            text NOT NULL,                    -- e.g. 'invite.create', 'member.role_change'
  target_type       text,
  target_id         text,
  outcome           text NOT NULL CHECK (outcome IN ('success', 'denied', 'error')),
  request_id        uuid,
  metadata          jsonb NOT NULL DEFAULT '{}'::jsonb  -- safe facts only; never codes, tokens, bodies
);
CREATE INDEX audit_log_campaign_idx ON audit_log (campaign_id, occurred_at DESC);
CREATE INDEX audit_log_actor_idx ON audit_log (actor_profile_id, occurred_at DESC);
```

Gameplay history stays in `game_events`; `audit_log` is for account, membership and security events. Append-only from the application (no UPDATE/DELETE paths). Visible to the owning DM for their campaign only; retention proposal 1 year (owner to confirm with NEW-G).

## A-10 — Remove `SECURITY.md` references (C-10)

`CLAUDE.md` §2 item 7 and `PHASES.md` §6 item 14 still list a planned `SECURITY.md`; ADR-011 (owner) decided not to create one. Remove both references and point to `AUTH_AND_PERMISSIONS.md` / `TEST_PLAN.md`, which already hold the security requirements.

## A-11 — Documentation sync (C-11, C-15)

Wording-only edits; no behaviour change:

1. **No Docker (ADR-023/026).** 78 references across `CLAUDE.md`, `PHASES.md`, `TASKS.md`, `MASTER_PLAN.md`, `DATABASE_SCHEMA.md`, `ARCHITECTURE.md`, `RAILWAY_DEPLOYMENT.md`, `TEST_PLAN.md`, `ASSET_STORAGE.md` say "Docker PostgreSQL / Docker Compose / named volumes / MinIO". Replace with "local PostgreSQL 17 service / local SeaweedFS (S3-compatible) / data folders under `C:\vtt-data`", and `docker compose up/down` with `pnpm services:start|stop|status`. Railway text is untouched.
2. **Version notes.** `CLAUDE.md` calls `PHASES.md`/`TASKS.md` v1.1 (they are v1.2); `RAILWAY_DEPLOYMENT.md` §0/§12 and `PHASES.md` §4 describe Railway work in P0-03/07/08 that v1.2 already moved. Correct the notes.
3. **Implemented facts.** Mention the third disposable `restore` environment (P0-07), `/health/live` + `/health/ready` (C-13), and the README commands.

## A-12 — PostgreSQL major version (G-10)

Already settled by ADR-026 (local PostgreSQL 17, re-verify against Railway at Gate C). Add a one-line reference in `DATABASE_SCHEMA.md` §0.1; no decision needed.

---

## Owner decisions still open that Phase 1 needs (already defaulted by ADR-024)

| ID | Default in force | Change? |
|---|---|---|
| OPEN-003 | Co-DMs get no sensitive grants until you delegate them | — |
| NEW-A | Mailpit (local inbox) for verification/reset emails | — |
| NEW-B | Email verification required before redeeming an invite | — |

## After approval — order of work

1. Record ADR-028…ADR-036 in `DECISIONS.md` (one per approved item).
2. Edit the owning documents one file at a time as listed in the summary table, with a `CHANGELOG.md` entry each.
3. Start Phase 1 at `P1-01` (expand `TASKS.md` with Phase 1 task IDs first), beginning with the migrations for A-07/A-08/A-09 and the JWT bridge (A-05/A-06).
