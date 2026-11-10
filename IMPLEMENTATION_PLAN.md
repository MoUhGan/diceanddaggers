# IMPLEMENTATION_PLAN.md â€” Custom D&D Virtual Tabletop

> **Version:** 1.0 â€” **APPROVED by owner 2026-11-10** (ADR-024). Defaults OPEN-003, NEW-A, NEW-B accepted. Docker removed (ADR-023).
> **Prepared:** 2026-11-10 by Claude (lead engineer / architect)
> **Status:** Planning only. **No code has been written. No phase, task or test is complete.** Nothing in this file is evidence of working software.
> **Sources reviewed (all 19):** `CLAUDE.md`, `MASTER_PLAN.md`, `PHASES.md`, `TASKS.md`, `DATABASE_SCHEMA.md`, `RAILWAY_DEPLOYMENT.md`, `ARCHITECTURE.md`, `AUTH_AND_PERMISSIONS.md`, `REALTIME_PROTOCOL.md`, `API_CONTRACTS.md`, `MAP_ENGINE.md`, `GAME_RULES.md`, `CHARACTER_SHEETS.md`, `UI_UX_SPEC.md`, `TEST_PLAN.md`, `ASSET_STORAGE.md`, `AI_DM_SPEC.md`, `DECISIONS.md`, `CHANGELOG.md` (from `Custom_DnD_VTT_Claude_Planning_19_Files.zip`).
> **Hard constraints:** Local-first (**native Windows PostgreSQL + native MinIO â€” no Docker**, per owner instruction 2026-11-10) â†’ owner-approved Git push â†’ owner-approved Railway staging â†’ owner-approved Railway production. **No Supabase anywhere.**
>
> **Owner change (2026-11-10): "no docker".** Every spec says "Docker PostgreSQL"; this plan replaces that with natively installed PostgreSQL and MinIO running on localhost. The app, migrations, S3 adapter and tests don't change. Only how the two services are installed and started changes. See C-15.

---

## Table of contents

1. [How this plan fits the existing documents](#1-how-this-plan-fits-the-existing-documents)
2. [Current state of this machine](#2-current-state-of-this-machine)
3. [Ground rules for every phase](#3-ground-rules-for-every-phase)
4. [Owner decisions needed (and when)](#4-owner-decisions-needed-and-when)
5. [Conflicts and gaps found in the documentation](#5-conflicts-and-gaps-found-in-the-documentation)
6. [Phase overview](#6-phase-overview)
7. [Phase 0 â€” Local foundation](#phase-0--local-repository-infrastructure-and-quality-foundation)
8. [Phase 1 â€” Accounts, campaigns, roles, invitations](#phase-1--accounts-campaigns-roles-invitations)
9. [Phase 2 â€” Live maps, persistence, character onboarding](#phase-2--live-maps-realtime-persistence-and-character-onboarding)
10. [Phase 3 â€” Full sheets, dice, combat, fog, rules engine](#phase-3--full-character-sheets-dice-combat-fog-rules-engine-baseline)
11. [Phase 4 â€” Chat, journals, quests, handouts, voice/video](#phase-4--chat-sessions-journals-quests-handouts-voicevideo)
12. [Phase 5 â€” Hex, walls, line of sight, lighting](#phase-5--hex-grids-walls-doors-line-of-sight-lighting-templates)
13. [Phase 6 â€” Editors, wizard, advancement, compendium, loot](#phase-6--dungeon-editor-wizard-advancement-compendium-companions-loot--shops)
14. [Phase 7 â€” Effects, weather, optional AI, polish](#phase-7--animated-dice-weather-optional-ai-assistant-accessibility-polish)
15. [Phase 8 â€” Release gates A â†’ B â†’ C â†’ D](#phase-8--local-release-candidate-git-promotion-railway-staging-railway-production)
16. [Cross-cutting testing strategy](#16-cross-cutting-testing-strategy)
17. [Feature coverage matrix (all 55 features)](#17-feature-coverage-matrix-all-55-selected-features)
18. [Risk register](#18-risk-register)
19. [What I need from you to start](#19-what-i-need-from-you-to-start)

---

## 1. How this plan fits the existing documents

This file is the **execution roadmap** that ties the 19 specifications together. It does **not** replace them:

| Concern | Authority (unchanged) | What this plan adds |
|---|---|---|
| Phase order & exit gates | `PHASES.md` v1.2 | Dependency-ordered dev tasks, sub-milestones, owner checkpoints |
| Task IDs & evidence | `TASKS.md` v1.2 | Task groupings; new T-IDs are assigned in `TASKS.md` when a phase activates |
| Feature scope (55 features) | `MASTER_PLAN.md` v1.2 | Traceability table (Â§17) |
| Data model | `DATABASE_SCHEMA.md` v1.1 | Per-phase migration list + **proposed** schema amendments (Â§5) |
| Contracts | `API_CONTRACTS.md`, `REALTIME_PROTOCOL.md`, `AUTH_AND_PERMISSIONS.md` | Contract amendments required *before* the phase that needs them |
| Release | `RAILWAY_DEPLOYMENT.md` | Gate checklists mapped to Phase 8 |

**If this plan disagrees with an authoritative document, the authoritative document wins** until you approve the change. Every proposed change in Â§5 needs your approval and is then recorded as an ADR in `DECISIONS.md` and a `CHANGELOG.md` entry.

**Working cadence you asked for:** one phase at a time â†’ I build it in small work packages with tests â†’ I demo it to you and report evidence â†’ **you approve** â†’ next phase. I will not start Phase N+1 without your sign-off on Phase N.

---

## 2. Current state of this machine

Inspected on 2026-11-10 (read-only):

| Item | Finding | Impact |
|---|---|---|
| Working folder `C:\Users\Morga\downloads\DD_Game` | Contains only `Character-Sheet.pdf` and the specs ZIP | Repo does not exist yet (expected; `T0.01`) |
| Git repository | **None** | Created locally in `P0-01` |
| Node.js / pnpm / Corepack | **Not installed** | **Blocks Phase 0** |
| Docker | Not installed â€” **not used** (owner decision) | Native PostgreSQL + MinIO instead |
| PostgreSQL | **Not installed** (no service) | **Blocks Phase 0** |
| Git | **Not installed** | **Blocks Phase 0** (local commits; GitHub account not needed until Gate B) |
| winget | Available (v1.29) | Used for installs |
| OS | Windows 11 Home | Native Windows services; no WSL/Docker needed |

### 2.1 Prerequisite installs (owner action, before Phase 0 starts) â€” `P0-00`

1. **Node.js â€” current LTS** (`winget install OpenJS.NodeJS.LTS`); exact version pinned in `.node-version`.
2. **pnpm** via Corepack (`corepack enable` + `corepack prepare pnpm@latest --activate`).
3. **Git for Windows** (`winget install Git.Git`). Local Git only; a **GitHub account isn't needed until Gate B**.
4. **PostgreSQL** (EDB Windows installer via winget). Pick the major version that matches Railway's current default (G-10), runs as a Windows service on `127.0.0.1:5432`.
5. **MinIO server** (`minio.exe`) + `mc` client, run as a localhost process (or service) with a data folder outside the repo, e.g. `C:\vtt-data\minio`. *Verify at install time that MinIO still publishes Windows binaries. If not, use another S3-compatible local server with Windows builds (e.g. SeaweedFS). The S3 adapter is the same either way.*
6. A second browser or browser profile for multi-user testing.

Steps 1â€“3 come first (needed for P0-01/P0-02). Steps 4â€“5 are needed by P0-03. Afterwards I verify versions and record them as `T0.01` evidence.

### 2.2 Housekeeping in `P0-01` (with your OK)

- Extract the 19 Markdown specs into the repo root (where `CLAUDE.md` says they belong).
- Keep `Character-Sheet.pdf` and the ZIP **out of Git**. Per ADR-013 the PDF is a field reference only, and we must not redistribute it. I'll put both under an ignored `reference/` folder.

---

## 3. Ground rules for every phase

These rules come from `CLAUDE.md`, `PHASES.md` and the ADRs. They apply to every work package:

1. **Server-authoritative.** The browser sends intents. The `game-api` validates, authorizes, **commits to PostgreSQL, then broadcasts**. Sockets and memory are caches, never the record.
2. **Deny by default, check on every path.** That means REST, every socket command (not just the handshake), snapshots, event replay, asset URLs, media tokens and AI routes. Membership and role come from the database, never from the client or JWT claims.
3. **Hidden means absent.** Unauthorized viewers get per-viewer projected DTOs, so DM-only data is never sent to them. CSS or a `visible:false` flag doesn't count as hiding.
4. **Idempotent, versioned mutations.** Every live command carries a `commandId`. Conflicts are checked against per-resource `version`s. The domain write, `campaign_state.state_version`, one `game_events` row and the `command_receipts` row all go in a single transaction.
5. **Migrations only.** Every schema change is a versioned Drizzle migration, tested on a **clean** database and on a **populated** local test database. No `drizzle-kit push` and no destructive resets of valued data.
6. **Edition-neutral.** No 2014/2024 mechanics are assumed. `ruleset_id` may be NULL and Freeform is the default. Only SRD (CC BY 4.0), original or owner-supplied content is used.
7. **Local only through Phase 8 Gate A.** No remote push, no Railway resources and no hosted credentials. The working database and MinIO data folder are never dropped or deleted without explicit approval. Destructive resets are only allowed on the `_test` database and test bucket.
8. **Honest evidence.** A checkbox is ticked only after a test actually ran and passed. Every session ends with the `CLAUDE.md` Â§12 handoff.
9. **Contract-first.** If a phase needs an endpoint, event, table or column that the specs don't define, I propose it, wait for your approval, update the owning spec, and only then implement it.

---

## 4. Owner decisions needed (and when)

Each decision has a recommended default so it doesn't stall work. **Bold** = needed before the phase listed.

| ID | Decision | Recommended default | Needed by |
|---|---|---|---|
| OPEN-001 | Rules edition / content source | Freeform + `manual-core@1` now; add an **SRD 5.2.1** pack (CC BY 4.0, 2024-style, matches your PDF) in Phase 6 if you want automation | **Phase 3** (scope of automated checks), **Phase 6** (wizard/compendium) |
| OPEN-002 | DM approval of new PCs mandatory? | Per-campaign setting, **default OFF** | **Phase 2** |
| OPEN-003 | Co-DM default grants | All sensitive grants **OFF**; owner delegates explicitly | **Phase 1** |
| OPEN-004 | Wizard ability-generation methods | Manual entry only until a pack is chosen; then standard array + point buy + roll | Phase 6 |
| OPEN-005 | Rule changes during active combat | Preview + confirm; "defer until encounter ends" only if implemented | Phase 3 |
| OPEN-006 | Voice/video provider for testing | Local **LiveKit dev server** (native `livekit-server --dev` Windows binary, free, no account); LiveKit Cloud decided at Gate C | **Phase 4** |
| OPEN-007 | Git host / repo / visibility | Private GitHub repo (Railway integrates natively) | Gate B |
| OPEN-008 | Railway project, domains, budget | Decided at Gate C with a cost estimate | Gate C |
| OPEN-009 | AI provider, budget, data policy | Disabled + deterministic mock; real provider only if you opt in | Phase 7 |
| OPEN-010 | How much 2024 sheet content to mirror | Functional fields only, original UI (already decided by ADR-013) | Phase 3 |
| NEW-A | **Local email for password reset/verification** | **Mailpit** native binary (local inbox, no external service) | **Phase 1** |
| NEW-B | **Email verification required to redeem invites?** | Required when email is configured (always true locally with Mailpit) | **Phase 1** |
| NEW-C | **Token anchor convention** (MAP_ENGINE Â§5.3) | Center anchor in grid units (`positionAnchorVersion=1`) | **Phase 2** |
| NEW-D | **Map-secrecy threat model** for fogged backgrounds | Phase 2â€“3: visual fog over a player-safe image. A full image file can be inspected, so you'd upload spoiler-safe art for secret rooms. Tiled secrecy deferred | **Phase 2** |
| NEW-E | Can players see other players' sheets? | Published summary only (name, portrait, visible HP band); full sheet = owner + DM | **Phase 2** |
| NEW-F | Can the DM see players' `self_only` rolls/whispers? | **No** (sender/recipient only); safe metadata logged | **Phase 3** |
| NEW-G | Data retention (soft-deleted campaigns, event logs, chat) | 30-day campaign recovery; events â‰¥ 90 days; chat kept unless deleted | Phase 4 |
| NEW-H | Product name / visual theme | Placeholder name "Tabletop", dark theme | Any time |

---

## 5. Conflicts and gaps found in the documentation

I cross-checked all 19 files. None of the issues below blocks Phase 0, but several **must be resolved before Phase 1 or Phase 2 coding**. Severity: ðŸ”´ must fix before the affected phase Â· ðŸŸ¡ should fix Â· âšª cosmetic.

### 5.1 Conflicts (documents disagree)

| # | Sev | Conflict | Where | Proposed resolution |
|---|---|---|---|---|
| C-01 | ðŸ”´ | **Two different token-exchange endpoints.** `REALTIME_PROTOCOL.md` Â§4.1 and `MASTER_PLAN.md` Â§7 use `POST /api/campaigns/:id/socket-token` (and a separate `/media-token` path family); `API_CONTRACTS.md` Â§1.1 says `POST /api/game-access` on **web** is the single canonical issuer. | REALTIME Â§4.1, MASTER_PLAN Â§7 | One issuer: **`POST /api/game-access` on web**, campaign-agnostic JWT; membership checked by game-api per request. Update REALTIME/MASTER_PLAN examples. |
| C-02 | ðŸ”´ | **Version semantics for commands.** `MASTER_PLAN.md` Â§6.1 and `ARCHITECTURE.md` Â§6.3 use a per-**campaign** `expectedStateVersion`; `REALTIME_PROTOCOL.md` Â§6.1 (the wire-contract authority) uses per-**resource** `expectedVersion` (tokens.version, actors.version, encounters.version). | MASTER_PLAN, ARCHITECTURE | Follow REALTIME: **per-resource versions**. The global `state_version` is commit order only, and players get an opaque view cursor instead of the raw number. |
| C-03 | ðŸ”´ | **Actor REST routes are scheduled for Phase 3** in `API_CONTRACTS.md` Â§3, but `PHASES.md` v1.2 requires PC create/edit/autosave in **Phase 2**. The readiness endpoints (`submit`, `review`, `select`, `character-readiness`, `bypass`) exist only as "proposed" in `CHARACTER_SHEETS.md` Â§7. | API_CONTRACTS, CHARACTER_SHEETS | Amend `API_CONTRACTS.md` before P2-10: move `GET/POST/PATCH actors` to Phase 2 (PC-only field allowlist), add the five readiness routes. |
| C-04 | ðŸ”´ | **Better Auth URL / location.** `RAILWAY_DEPLOYMENT.md` Â§2.3 sets `BETTER_AUTH_URL=http://localhost:4000` (game-api), but `ARCHITECTURE.md`, `AUTH_AND_PERMISSIONS.md` and `API_CONTRACTS.md` place Better Auth on **web** (`:3000/api/auth/[...all]`). | RAILWAY_DEPLOYMENT Â§2.3 | `BETTER_AUTH_URL` = **web origin** (`http://localhost:3000`). |
| C-05 | ðŸŸ¡ | **Which services get `DATABASE_URL`.** `RAILWAY_DEPLOYMENT.md` Â§5.3 lists only game-api and the migrator, but Better Auth on **web** needs the database too (`ARCHITECTURE.md` Â§4.1). | RAILWAY_DEPLOYMENT Â§5.3 | `web` also gets a server-only `DATABASE_URL` (used by Better Auth only; gameplay writes stay in game-api). |
| C-06 | ðŸŸ¡ | **Combat command names differ.** ARCHITECTURE Â§10.3 uses `combat.advanceTurn`, `encounter.start/pause/resume`, `combat.setCondition`, `attack.request`, `save.request`; the REALTIME registry has `combat.start/end/nextTurn/applyDamage/applyHealing/setInitiative` only. | ARCHITECTURE Â§10.3 | REALTIME names are canonical; add the missing commands to the registry in Phase 3 (see G-07). |
| C-07 | ðŸŸ¡ | **Drawings vs. table timing.** MAP_ENGINE / REALTIME persist Phase-3 drawings (and Phase-2 "objects layer" items) in `scene_objects`, but `DATABASE_SCHEMA.md` Â§11 introduces `scene_objects` in **M5**. | DATABASE_SCHEMA Â§11 | Create `scene_objects` in **Phase 2** (simple objects), extend in Phase 5. |
| C-08 | ðŸŸ¡ | **`game_sessions` timing.** It's scheduled for M4, but Phase 2 `game_events.game_session_id` and Phase 3 `dice_rolls.game_session_id` reference it, and the Â§9 reference DDL creates it with M0â€“M2. | DATABASE_SCHEMA Â§9/Â§11 | Create the `game_sessions` **table** in Phase 2 (nullable FKs); session UI/workflow stays Phase 4. |
| C-09 | ðŸŸ¡ | **Character state names differ.** CHARACTER_SHEETS: `draft/ready/approved/changes_requested/rejected/retired`; TEST_PLAN FX-08 adds `submitted`; UI shows "Awaiting Approval". With approval ON, `ready` is ambiguous. | CHARACTER_SHEETS, TEST_PLAN, UI_UX | Canonical enum: `draft`, `ready`, `pending_review`, `approved`, `changes_requested`, `rejected`, `retired`. Approval OFF: draftâ†’ready. Approval ON: draftâ†’pending_reviewâ†’approved. |
| C-10 | ðŸŸ¡ | **SECURITY.md.** `PHASES.md` Â§6 and `CLAUDE.md` Â§2 list it as a planned doc; ADR-011 says don't create it. | PHASES Â§6, CLAUDE Â§2 | Follow ADR-011 (no SECURITY.md); remove the stale references. |
| C-11 | âšª | **Stale version/timing notes.** `CLAUDE.md` is v1.1 and calls PHASES/TASKS v1.1 (they're v1.2). `RAILWAY_DEPLOYMENT.md` Â§0/Â§12 and the `PHASES.md` Â§4 checkpoint say PHASES still has Railway in P0-03/07/08, which PHASES v1.2 already fixed. `CLAUDE.md` Â§2 warns MASTER_PLAN/DATABASE_SCHEMA may still have Railway-in-Phase-0 text; they don't. | Several | One doc-sync pass. Treat the notes as stale; no behavior change. |
| C-12 | âšª | **Roll-mode labels.** UI says Public/Private/DM-only; the DB/protocol uses `public/self_only/dm_only/whisper`. | UI_UX Â§7.3 | UI "Private" = `self_only`; add "Whisper toâ€¦" as the fourth option. |
| C-13 | âšª | **Health route names.** PHASES says `/health`; API_CONTRACTS says `/health/live` + `/health/ready`. | PHASES P0-02 | Implement `/health/live` and `/health/ready`. |
| C-15 | ðŸ”´ | **"No Docker" vs. every spec.** The owner instruction (2026-11-10) conflicts with "Docker PostgreSQL" / "Docker Compose" in CLAUDE, PHASES (P0-03), TASKS (T0.12â€“T0.16), DATABASE_SCHEMA, ARCHITECTURE, RAILWAY_DEPLOYMENT, TEST_PLAN and ASSET_STORAGE. | All infra sections | New ADR: **native localhost PostgreSQL + native MinIO**. Same isolation rules (separate dev/test DB and buckets, localhost-only binding, persistent data folders, backup/restore drill). `docker-compose.yml` replaced by `scripts/dev-services` (start/stop/status) + `scripts/bootstrap-local` (create DBs, buckets, roles). The later explicit instruction wins (CLAUDE Â§2), so the docs get updated in the sync pass. |
| C-14 | âšª | **Test ID collision.** TEST_PLAN uses `T0-01` style; TASKS uses `T0.01`. They look alike but mean different things. | TEST_PLAN | Prefix test-plan scenarios as `TP-0-01` in code and evidence tables. |

### 5.2 Gaps (something required but not specified)

| # | Sev | Gap | Proposed resolution (needs your approval â†’ ADR + schema/contract amendment) | Before |
|---|---|---|---|---|
| G-01 | ðŸ”´ | **Character readiness persistence is unsafe as specified.** `CHARACTER_SHEETS.md` Â§3.3 suggests storing status/approval inside `actors.sheet_data.creation` (JSON the player edits via PATCH). That makes forging `approved` a matter of filtering JSON paths correctly forever. There's also no storage at all for **selected PC** or **waivers**. | Normalized, server-only storage: `actors.creation_status` (CHECK enum per C-09) + `actors.creation_profile`; table **`character_reviews`** (actor, revision, decision, reviewer, notes, at); table **`character_waivers`** (campaign, profile, actor NULL, reason, issued_by, expires_at, revoked_at); column **`campaign_members.selected_actor_id`** (composite FK to same-campaign actor). Player PATCH can never write these. | **Phase 2** |
| G-02 | ðŸ”´ | **No HTTP idempotency storage.** API_CONTRACTS requires `Idempotency-Key` on campaign create, invites, redeem, upload-intent and session create, but there's no table (`command_receipts` is for socket commands). | Table **`http_idempotency_keys`** (profile, route_key, key, request_hash, status, response_json â€” never secrets like invite codes, expires_at). | **Phase 1** |
| G-03 | ðŸ”´ | **No optimistic-version columns** for `campaigns`, `campaign_members`, `game_sessions`, `journal_entries`, `homebrew_entries`, `ai_drafts`, `encounters` (has it), etc. API_CONTRACTS requires `If-Match` ETags. | Add `version bigint` columns in the phase each table becomes editable (campaigns + members: Phase 1). | Phase 1+ |
| G-04 | ðŸ”´ | **No upload-intent storage.** API_CONTRACTS leaves it open; ASSET_STORAGE recommends a table. | Table **`asset_upload_intents`** per ASSET_STORAGE Â§7.3. | **Phase 2** |
| G-05 | ðŸŸ¡ | **No soft-delete columns** on `journal_entries`, `homebrew_entries`, `ai_drafts`, `chat_channels`. | Add `deleted_at` where DELETE routes exist, in their phase. | Phase 4/6/7 |
| G-06 | ðŸŸ¡ | **Game-access JWT key config missing** from `.env.example` (private key, public key/JWKS, `kid`, issuer, audience). | Add `GAME_ACCESS_JWT_PRIVATE_KEY`, `GAME_ACCESS_JWT_PUBLIC_KEYS`, `GAME_ACCESS_JWT_KID`, `GAME_ACCESS_JWT_ISSUER`, `GAME_ACCESS_JWT_AUDIENCE` + a local key-generation script. | **Phase 1** |
| G-08 | ðŸŸ¡ | **Profile creation on sign-up** isn't specified (Better Auth owns `user`; who inserts `profiles`?). | Better Auth `databaseHooks.user.create.after` inserts the profile in the same flow; a backfill check runs at token issuance. | Phase 1 |
| G-07 | ðŸŸ¡ | **Realtime registry gaps.** Missing commands/events: `session.start/end`, `combat.pause/resume`, `combat.setCondition`/`removeCondition`, `actor.update` for live HP/resources, `encounter` combatant add/remove, `character.readinessChanged` (member-safe), `campaign.rulesUpdated`, `membership.changed`, Phase 5 `wall.*`/`door.toggle`/`light.*`/`effect.*`, Phase 6 `shop.purchase`/`item.transfer`, Phase 4 `handout.share`. | Add each to `REALTIME_PROTOCOL.md` in the phase that needs it (contract-first). | Per phase |
| G-09 | ðŸŸ¡ | **Actor currency for transactional shops.** CHARACTER_SHEETS puts coins in `sheet_data.currency` JSON; Phase 6 purchases need row-lockable integer balances (`DATABASE_SCHEMA` money convention). | Add `actors.currency_cp`, `currency_sp`, `currency_ep`, `currency_gp`, `currency_pp` (`bigint â‰¥ 0`) in **Phase 3**, so Phase 6 needs no data migration. | Phase 3 |
| G-10 | ðŸŸ¡ | **Postgres major-version parity** with Railway isn't pinned. | During Phase 0, read Railway's current docs (no account needed) and pin the **same major** in Docker; re-verify at Gate C. | Phase 0 |
| G-11 | ðŸŸ¡ | **Audit trail table.** AUTH Â§12 wants security audit records (invites, membership, GM overrides, waivers) but says a new table needs review. | Use `game_events` for gameplay audits; add a small **`audit_log`** table for account/membership/security events in Phase 1. | Phase 1 |
| G-12 | âšª | **Monorepo package naming.** Docs use both `@vtt/*` and unnamed packages; ASSET_STORAGE allows `packages/storage` or an in-API module. | Packages `@vtt/web`, `@vtt/game-api`, `@vtt/db`, `@vtt/shared`; add `@vtt/game-engine` (Phase 2), `@vtt/map-renderer` (Phase 2), `@vtt/ui` (when shared components appear). Storage adapter lives in `apps/game-api/src/assets/`. | Phase 0 |
| G-13 | âšª | **Item weight** for encumbrance has no column (`actor_items.metadata` only). | Store `weight` in validated `metadata` (with unit); promote to a column only if queries need it. | Phase 6 |

**Recommended approach:** before Phase 1 I produce one consolidated **"Contract Amendment Set 1"** (C-01â€¦C-05, C-10, C-11, G-02, G-03, G-06, G-08, G-10, G-11) for you to approve. Before Phase 2 I produce **Set 2** (C-03, C-07, C-08, C-09, G-01, G-04, NEW-C/D/E). Each approved set becomes ADR entries plus one-file-at-a-time doc edits, which is how `CLAUDE.md` asks for doc changes.

---

## 6. Phase overview

| Phase | Name | Depends on | Relative size | Owner checkpoint at end |
|---|---|---|---|---|
| 0 | Local foundation (repo, native PG + MinIO, auth schema, quality gates, backup drill) | Toolchain installed | M | Approve foundation |
| 1 | Accounts, campaigns, roles, invitations, JWT bridge | 0 + Amendment Set 1 | M | Approve auth/permissions |
| 2 | Live maps, realtime, persistence **+ character onboarding gate** | 1 + Amendment Set 2 | **XL** (4 sub-milestones) | **First multiplayer demo** |
| 3 | Full sheets, dice, combat, fog, ruler/draw, rules-engine baseline | 2 | XL | **First game night (local)** |
| 4 | Chat/whispers, sessions, journals, quests, handouts, voice/video | 3 | L | Approve storytelling tools |
| 5 | Hex, walls/doors, LOS, dynamic lighting, props, spell templates | 4 | L | Approve advanced maps |
| 6 | Dungeon editor, wizard, advancement, compendium, companions, estimator, loot/shop | 5 (+ OPEN-001) | XL | Approve content tools |
| 7 | Animated dice, weather, optional AI assistant, accessibility polish | 6 | M | Approve polish |
| 8 | Gate A local RC â†’ Gate B Git â†’ Gate C Railway staging â†’ Gate D production | 0â€“7 | L | **4 separate approvals** |

Sizes are relative effort, not calendar time. Each phase ends with a demo, the evidence report and **your explicit approval**.

---

## Phase 0 â€” Local repository, infrastructure and quality foundation

**Goal:** A clean checkout starts web + API + native PostgreSQL + MinIO locally, with real migrations, tests, CI files and a proven backup/restore drill. No Railway, no remote.

**Dependencies:** `P0-00` toolchain installed (Â§2.1).

**Database migrations:** Better Auth generated schema (`user`, `session`, `account`, `verification`), `profiles`, `rulesets` (+ seed `manual-core@1`). Resolve the Better Auth user-ID type and add the `profiles.auth_user_id` FK once confirmed.

### Work packages and development tasks (IDs from `TASKS.md`)

| WP | Tasks | Development work |
|---|---|---|
| **P0-01** Repo structure | T0.01â€“T0.06 | Verify toolchain versions. `git init`. Extract specs to root, PDF/ZIP to ignored `reference/`. Root `package.json` (`packageManager`, `engines`), `pnpm-workspace.yaml`, `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`), `.gitattributes` (LF), `.editorconfig`, `.node-version`. Create `apps/web`, `apps/game-api`, `packages/db`, `packages/shared`, `docs/`. ESLint (flat config, import cycles banned, no `any`) + Prettier. README "Local setup" section. First local commit. |
| **P0-02** Base apps | T0.07â€“T0.11 | Next.js (App Router, TS) placeholder home + error boundary + server-side env validation. Fastify 5 with `/health/live`, `/health/ready` (DB + S3 checks), structured JSON errors per API envelope, graceful shutdown (stop intake â†’ drain â†’ close). `@vtt/shared` Zod `HealthResponse` + error envelope. CORS locked to `WEB_ORIGIN`. |
| **P0-03** Local infra (native, no Docker) | T0.12â€“T0.16 | Native PostgreSQL service (pinned major per G-10, `listen_addresses=localhost`, app role with least privilege, databases `vtt_dev` + disposable `vtt_test`). Native MinIO bound to `127.0.0.1:9000` (console `:9001`), data folder outside the repo, private `vtt-local-dev` + `vtt-local-test` buckets created by `scripts/bootstrap-local.ps1` via `mc`. `scripts/dev-services.ps1 start/stop/status` with health checks. Mailpit (native binary) decided in Phase 1. Documented reset policy: only `vtt_test` / test bucket may be wiped. |
| **P0-04** Env safety | T0.17â€“T0.21 | `.env.example` (placeholders only, fixes C-04/C-05/G-06 names). `.gitignore` (`.env*` except example, dumps, uploads, `reference/`, volumes, `.next`, coverage, Playwright artifacts). One typed Zod env parser per app that fails fast with clear messages and never logs values. A guard that refuses to start if `DATABASE_URL` host isn't localhost in development (mitigates the "dev points at prod" threat). |
| **P0-05** DB foundation | T0.22â€“T0.27 | Drizzle config (dev vs test URLs). Generate the Better Auth schema with its CLI/adapter (never hand-written). `profiles` + `rulesets` migrations. `pnpm db:migrate` (serialized with an advisory lock, single runner). `pnpm db:generate`. Seed script for `manual-core@1`. Test against a clean DB and a populated DB (fixture â†’ migrate â†’ assert rows intact). |
| **P0-06** Quality gates | T0.28â€“T0.32 | Scripts: `lint`, `typecheck`, `test` (Vitest), `test:integration` (real local PG, `vtt_test`), `test:e2e` (Playwright smoke), `build`. Real assertions: schema test, health API test via `fastify.inject`, browser smoke. Pino logging with request IDs and redaction paths (authorization, cookie, tokens, URLs with signatures). `.github/workflows/ci.yml` written but **not run remotely** (T0.30 â†’ T8.03). |
| **P0-07** Data protection | T0.33â€“T0.37 | `scripts/backup-local.ps1` (+ `.sh`): `pg_dump` custom format + MinIO bucket mirror + manifest (asset key, size, SHA-256). `scripts/restore-local` into **disposable** `vtt_restore` DB + `vtt-restore` bucket. Reconciliation report script. Document recovery targets. |
| **P0-08** Startup verification | T0.38â€“T0.43 | Full clean-start rehearsal. Socket.IO handshake stub (clearly labeled, no auth yet). S3 adapter put/head/get/delete round-trip with a dummy map file (adapter in `apps/game-api/src/assets/`). Stop/restart everything **without** `-v` and confirm rows and objects survive. Phase 0 exit audit. |

### Testing requirements

- Unit: env parser rejects missing/malformed values. Error envelope shape.
- Integration (local PG `vtt_test`): migrations on clean + populated DB. Read/write round-trip. Test DB isolation (test runner refuses a non-`_test` DB name).
- Storage: AS-01, AS-02, AS-20 (bucket not public), AS-29.
- E2E: home page loads; API health is reachable from the browser via CORS.
- Recovery: TP-0-09 backup â†’ restore into isolated targets â†’ counts + checksums match; working data untouched.
- Secret hygiene: `git status`/`git ls-files` scan shows no `.env`, dumps or PDF.

### Completion criteria (from `PHASES.md` Phase 0 exit)

- [ ] Clean checkout â†’ documented commands start web, API, PG and MinIO with **no Railway account**.
- [ ] Migrations pass on fresh and populated local DBs; IDs recorded.
- [ ] Dummy map file round-trips through the private S3 adapter; anonymous GET to MinIO fails.
- [ ] Restart preserves DB rows and objects; backup/restore drill passes on disposable targets.
- [ ] Env validated; no secrets tracked; PostgreSQL and MinIO bound to 127.0.0.1 only.
- [ ] `lint`, `typecheck`, `test`, `test:integration`, `test:e2e`, `build` all run locally with real assertions.
- [ ] Local Git history exists; **no remote, no Railway**.

**Owner checkpoint:** I demo a clean start, health checks, the backup/restore drill and test output. You approve Phase 0 and Amendment Set 1.

---

## Phase 1 â€” Accounts, campaigns, roles, invitations

**Goal:** A DM registers, creates multiple campaigns and safely invites players, co-DMs and spectators. Every request is authorized server-side.

**Dependencies:** Phase 0 verified; **Amendment Set 1 approved** (C-01, C-04, C-05, G-02, G-03, G-06, G-08, G-11); decisions OPEN-003, NEW-A, NEW-B.

**Database migrations:** `campaigns` (+ `version`), `campaign_members` (+ `version`, `selected_actor_id` placeholder deferred to Phase 2), `campaign_invites`, `campaign_state` (pointers nullable, FKs added later), `http_idempotency_keys`, `audit_log`. Composite unique `(id, campaign_id)` on parents from the start.

### Work packages and development tasks

| WP | Development work |
|---|---|
| **P1-01** Accounts | Better Auth email/password on web: register, login, logout, password reset and email verification via **Mailpit** locally. HttpOnly, SameSite=Lax cookies; trusted origins; disable cookie caching for token issuance. Profile auto-created on sign-up (G-08). Protected route middleware that validates the session server-side. Pages: `/login`, `/register`, `/forgot-password`, `/profile`. |
| **P1-01b** Game-access JWT bridge | Local key-gen script (EdDSA or ES256 via `jose`). `POST /api/game-access` on web (fresh session check, 10/min rate limit). JWT with `iss/aud/sub/sid/jti/iat/nbf/exp/kid`, 5-minute TTL. game-api verifier: allowed alg, `kid` lookup with current + previous key, 30 s skew, DB check that `sid` is active. Browser token client: memory only, refresh at T-60 s, never in localStorage or URLs. Key rotation test. |
| **P1-02** Dashboards | App shell, `CampaignSwitcher`, `RoleAwareNav`, campaign cards per role, empty/loading/error states (UI_UX Â§5.2). `GET/PATCH /api/me`. |
| **P1-03** Campaign lifecycle | `GET/POST/PATCH/DELETE /api/campaigns`, `POST â€¦/restore`. Create = campaign + owner `dm` membership + `campaign_state` in one transaction with an Idempotency-Key. `If-Match` on `campaigns.version`. Archive and soft-delete/restore with a 30-day window. `ruleset_id` NULL allowed. Settings validated by a strict versioned Zod schema (character-readiness placeholders included: `characterRequiredBeforePlay=true`, `characterApprovalRequired=false`). |
| **P1-04** Memberships | `GET/PATCH/DELETE â€¦/members/:profileId`. Typed capability grants in `campaign_members.permissions` (AUTH Â§5.3 allowlist, unknown keys rejected). Owner protection invariants (can't be removed, demoted or leave). Co-DM limited management rules. Deactivate, never delete. |
| **P1-05** Invitations | `GET/POST/DELETE â€¦/invites`, `POST /api/invites/redeem`. 256-bit random code, SHA-256 hash stored, code returned once (`codeUnavailable` on idempotent replay). Defaults: 7 days, 1 use, role `player`. Redemption in one transaction with `SELECT â€¦ FOR UPDATE`; already-active members don't consume a use and can't escalate. Rate limits by account + IP. Signed-out invite link â†’ login â†’ resume redemption. |
| **P1-06** Server authorization | One policy library `apps/game-api/src/security/` (`requireCampaignAccess`, capability evaluator, resource-ancestry resolver) used by every route. 401/403/404 rules per AUTH Â§7. Socket.IO handshake now verifies the JWT. Revocation hooks: membership change â†’ evict sockets (room plumbing lands in Phase 2). Periodic 15 s session revalidation scaffold. `audit_log` writes. |
| **P1-07** Security tests | Alice/Bob/Carmen/Drew/Erin fixture (AUTH Â§13.1) built from fixture builders. The full matrix below. |

### Testing requirements

- AUTH Â§13.2 checklist (identity, roles, invitations): every JWT failure mode, key rotation, logout â†’ no new token, revoked session â†’ API denied.
- API-002â€¦API-009, API-026, API-027, API-029. TEST_PLAN TP-1-01â€¦TP-1-08. UX-01â€¦UX-05.
- Concurrency: 10 parallel redemptions of a `max_uses=3` invite â†’ exactly 3 memberships.
- Negative: player/spectator PATCH/DELETE campaign; co-DM self-promotion; Campaign B IDs from a Campaign A member â†’ 404 with no data.
- Persistence: campaigns and memberships survive API restart and a PostgreSQL service restart.

### Completion criteria (from `PHASES.md` Phase 1 exit)

- [ ] One account owns two independent campaigns and sees only its own.
- [ ] Separate player and co-DM join via valid invites; revoked/expired/exhausted fail safely.
- [ ] Player/spectator cannot change owner-only settings via direct API.
- [ ] Revoked membership and logout deny subsequent privileged operations.
- [ ] Changes persist after refresh, sign-out and local restart.

**Owner checkpoint:** I demo two browsers (DM + invited player), invite edge cases and denied direct-API attempts. You approve Phase 1 and **Amendment Set 2**.

---

## Phase 2 â€” Live maps, realtime, persistence, and character onboarding

**Goal:** The first playable multiplayer map. A player must log in, create/select a ready (or approved) PC, then join a live map that synchronizes across 5â€“6 browsers and survives restarts and multi-week gaps.

**Dependencies:** Phase 1 verified; **Amendment Set 2 approved** (C-03, C-07, C-08, C-09, G-01, G-04); decisions OPEN-002, NEW-C, NEW-D, NEW-E.

**Database migrations:** `assets`, `asset_upload_intents`, `scenes`, `scene_layers`, `scene_objects` (basic), `game_sessions` (table only), `actors` (minimal + `creation_status`, `creation_profile`), `character_reviews`, `character_waivers`, `campaign_members.selected_actor_id`, `tokens`, `game_events`, `command_receipts`, `game_snapshots`. Composite campaign FKs (tokenâ†”scene/actor/layer/asset; `campaign_state` pointers).

Phase 2 is the largest phase, so I'll deliver it as **four sub-milestones**, each demoable:

### 2A â€” Assets and scenes (P2-01, P2-02)

- Asset service: `upload-intent` â†’ direct presigned PUT to MinIO (verify CORS; fall back to a streaming proxy) â†’ `confirm`. Confirm does a trusted HEAD, content sniffing and image decode with dimension/megapixel guards (e.g. `sharp`), then creates exactly one `assets` row. Opaque server-generated keys (ASSET_STORAGE Â§6), 60 s read URLs, expired-intent cleanup job (dry-run by default).
- Linked-resource authorization for `/assets/:id/access`: a map is readable only if its scene is visible to the viewer. Never by campaign membership alone.
- Scene REST: `GET/POST/PATCH/DELETE â€¦/scenes` with `If-Match`, grid metadata (square now; hex columns present but rejected until Phase 5), default layers created per scene, archive instead of delete.

### 2B â€” PixiJS map and authoritative realtime (P2-03 â€¦ P2-08)

- `@vtt/map-renderer`: PixiJS 8 client-only mount/teardown, camera (pan/zoom/fit/fullscreen), square-grid overlay, coordinate transforms (screen â†” world â†” grid) in **pure shared functions** in `@vtt/game-engine` used by both client preview and server canonicalization. Token anchor per NEW-C.
- Tokens: place, select, drag with ghost preview, snap, rotate, label, assign to actor/player.
- Layers: background, objects, tokens, `gm`. The **per-viewer projection module** (`mapProjection.ts`) is the only path from DB rows to client DTOs. Separate Zod DTOs for DM, player and spectator.
- Socket.IO: JWT handshake â†’ `campaign.join` (membership + scene visibility) â†’ race-free join (buffer events during snapshot) â†’ `scene.view`, `scene.activate`, `scene.patch`, `token.create/move/update/delete`, `token.dragPreview` (volatile, throttled).
- Durable command pipeline (`applyDurableCommand`): Zod â†’ session + membership + capability â†’ transaction (receipt-first dedupe with a unique constraint, row locks in deterministic order, per-resource version check, domain write, `state_version++`, one aggregate `game_events` row, receipt) â†’ ACK â†’ per-viewer fanout.
- Reconnect state machine: re-auth â†’ full projected snapshot (delta replay deferred, per REALTIME Â§10.3). `GET /api/campaigns/:id/snapshot` with an opaque `viewCursor` for players.
- Presence: heartbeat ~15 s, away at ~45 s, multi-tab aggregation, low-rate `last_seen_at`.
- Rate limits per REALTIME Â§11.2.

### 2C â€” Character onboarding and the live-play gate (P2-10 â€¦ P2-12; TASKS T2.01â€“T2.17)

- Contracts first (T2.02): the amended actor routes + `submit`, `review`, `select`, `character-readiness`, `waivers`, with field allowlists. Status, reviewer and waiver fields are **never** writable through PATCH.
- Routes `/campaigns/[id]/characters`, `/characters/new`, `/characters/[actorId]`, `/lobby`, `/play` (UI_UX Â§3).
- Minimum sheet (T2.04): name, class/role, species, background, level, six abilities (profile-dependent), HP current/max, AC, speed, optional portrait (private upload via 2A).
- Autosave (T2.06): debounced PATCH with `If-Match: actors.version`. Status shows Saving/Saved/Failed/Conflict only from server responses. A conflict dialog appears instead of last-write-wins. Drafts survive sign-out, browser close and API/PG restart.
- Completeness profiles `tabletop-basic-v1` (default) and `freeform-minimal-v1` in `@vtt/game-engine`, versioned and pure.
- Transitions (T2.08â€“T2.12): submit flushes pending saves and validates the stored revision. Approval OFF â†’ `ready`; ON â†’ `pending_review` â†’ DM/co-DM `approve` / `request changes` / `reject`, each written to `character_reviews`. One selected PC per player per campaign. Scoped, expiring, revocable `character_waivers` with an audit entry.
- **Live-play gate (T2.14â€“T2.17):** one server function `assertLivePlayEligible(principal, campaignId)` is called by the `/play` route loader, `campaign.join` for players, **every** player gameplay command, and reconnect. DM/co-DM facilitators and spectators are exempt from the PC requirement but keep their role limits. Readiness broadcasts carry member-safe aggregates only.
- Player and DM readiness views (T2.13): status chips, review queue, roster, waiver controls.

### 2D â€” Multi-user hardening (P2-09, P2-13; T2.18â€“T2.23)

- Playwright multi-context harness (1 DM + 5 players + spectator), a fake clock for the "one-week resume" test, and a network-throttling profile.
- Full onboarding and bypass suites, then the Phase 2 evidence report.

### Testing requirements

- TEST_PLAN TP-2-01â€¦TP-2-22. RT-001â€¦RT-010, RT-012, RT-014, RT-019, RT-020, RT-021, RT-026. API-010â€¦API-015. AS-01â€¦AS-24 (Phase 2-relevant). UX-06â€¦UX-13. CHARACTER_SHEETS Â§11.1 and Â§11.3.
- **Secret-canary test (new technique):** hidden fixtures (GM token, hidden scene, DM layer object) carry unique canary strings. A test helper captures **every** REST body, socket frame and snapshot sent to a player/spectator and fails if any canary or forbidden key (`object_key`, `sheet_data` of others, `dm_private_notes`) appears. Every later phase reuses this helper.
- Concurrency: same-token race (exactly one wins); lost-ACK retry with the same `commandId` (exactly one move); commit-then-crash before fanout (clients converge on reconnect).
- Persistence: kill game-api mid-session; stop PostgreSQL + MinIO services (data kept); advance the clock; restart; state is identical.

### Completion criteria (from `PHASES.md` Phase 2 exit)

- [ ] DM and players see consistent map/token positions after each accepted action.
- [ ] Only assigned/authorized tokens move; spectators cannot alter scenes.
- [ ] Hidden-layer records never appear in unauthorized responses, events or replay (canary suite green).
- [ ] Refresh, disconnect and API restart â†’ same last-committed state; multi-week resume reopens the exact scene.
- [ ] Expired asset URLs are renewed for authorized users and denied to others.
- [ ] A new player creates/resumes a minimal sheet with server-acknowledged saves that survive API + PG restart.
- [ ] Incomplete or unapproved PCs are blocked from live play via **URL, REST, Socket.IO and reconnect**; approval ON/OFF and waivers behave as specified and are audited.
- [ ] Eligible players move only their own token; spectators and facilitator co-DMs aren't forced into PC creation; private sheets don't leak.

**Owner checkpoint (first multiplayer demo):** You and I (or friends) run a 2â€“6 browser session locally: invite, create characters, approve, join the map, move tokens, restart the server, resume.

---

## Phase 3 â€” Full character sheets, dice, combat, fog, rules-engine baseline

**Goal:** The first complete local **game night**: full two-page-equivalent sheets, server dice, initiative/combat, manual fog, ruler/ping/drawing, and DM-configurable rules (Freeform/Custom baseline).

**Dependencies:** Phase 2 verified; decisions OPEN-005, NEW-F; OPEN-001 sets how much automation goes beyond manual/advisory. REALTIME registry amendment for combat (G-07); G-09 currency columns.

**Database migrations:** detailed `actors` fields + `currency_*` columns, `actor_conditions`, `actor_items`, `actor_spells`, `actor_spell_slots`, `actor_abilities`, `encounters`, `encounter_combatants`, `dice_rolls`, `fog_regions`. Add the `campaign_state.active_encounter_id` FK.

### Work packages and development tasks

| WP | Development work |
|---|---|
| **P3-01 / T3.01â€“T3.07** Full sheet | Seven-tab original UI (Overview Â· Abilities & Skills Â· Combat Â· Features Â· Spells Â· Inventory Â· Story) covering every field category in CHARACTER_SHEETS Â§2.1â€“2.2. All 6 abilities, 6 saves and 18 skills store source + proficiency + override, not just a flat number. Normalized `actor_items` / `actor_spells` / `actor_spell_slots` are canonical; JSON never duplicates them. Spell section is conditional for noncasters. Compact in-game drawer. Each value shows `computed` / `manual` / `override` provenance. |
| **P3-02** NPCs/monsters | DM-created NPC/monster actors (separate actor per independently damaged monster), stat-block editor with original/SRD content only, condition/status icon management, published-summary vs. full DTO. |
| **P3-03** Dice | `@vtt/game-engine` bounded dice grammar (d4â€“d100, NdX, modifiers, keep-high/low for adv/dis). Server `crypto.randomInt`. `roll.request` â†’ `dice_rolls` (faces, terms, total, mode) â†’ audience-projected `roll.recorded`. Modes: public / self_only / dm_only / whisper. `GET â€¦/dice-rolls` filtered history. Sheet roll buttons (skill/save/attack). |
| **P3-04 / P3-05** Combat and encounters | Encounter templates via REST (status `template`). `combat.start` clones a template into a live instance. Initiative, round counter, active turn, `combat.nextTurn` (encounter version), `applyDamage` / `applyHealing` (actor version, temp-HP handling as a manual or rule module), conditions, movement-used tracking, pause/resume, end. DM override commands with an audit reason. HP lives on `actors` only. |
| **P3-06** Fog | `fog.reveal` / `fog.hide` with versioned geometry schema, deterministic effective-fog computation, per-viewer projection recompute, and a fresh snapshot on visibility change. Visual fog over player-safe art per NEW-D. |
| **P3-07** Tabletop tools | Ruler (scene units, configurable diagonal policy), `ping.emit` (ephemeral, throttled), `drawing.create/delete` persisted in `scene_objects` (GM-layer drawings never broadcast). |
| **Rules engine baseline** (GAME_RULES Â§13 Phase 3) | `@vtt/game-engine/rules`: registry, resolver (precedence platform â†’ ruleset â†’ campaign â†’ encounter â†’ default), presets, validation. Implement the M3 rule keys as **OFF / advisory / enforced** where edition-neutral (`combat.turnOrderEnforcement`, `combat.movementAllowance`, `spells.slotTracking`, `combat.initiativeOrder`, `dice.advantage` as manual adv/dis). Anything edition-specific reports `UNSUPPORTED_RULE` until a pack exists. Settings live in `campaigns.settings.rulesEngine` via `PATCH /api/campaigns/:id` with `If-Match`. Settings â†’ Game Rules UI with preview/confirm. Player Rules Summary. `campaign.rulesUpdated` event (after the G-07 amendment). |
| **P3-08 / P3-09 / T3.08â€“T3.10** Tests | Below. |

### Testing requirements

- TP-3-01â€¦TP-3-17. RT-011, RT-015, RT-016, RT-024, RT-025, RT-027. API-016â€¦API-018. UX-14â€¦UX-19. GAME_RULES T01â€“T14, T16â€“T22, T26, T27, T33, T35. CHARACTER_SHEETS Â§11.2.
- Dice: distribution smoke test (chi-square within bounds, not exact values), grammar fuzzing, a client-sent `total` field is rejected.
- Privacy: `dm_only`, `self_only` and `whisper` rolls are absent from other players' events, history, snapshots and logs (canary suite).
- Concurrency: simultaneous damage against one actor â†’ no lost update. Two co-DMs advancing a turn â†’ exactly one advance.
- Persistence: close all browsers mid-combat, restart API + PG, resume with the same round, turn, HP, conditions and slots.

### Completion criteria (from `PHASES.md` Phase 3 exit)

- [ ] 4â€“5 PCs complete a sample encounter against multiple monsters.
- [ ] All browsers agree on round, active combatant, HP, conditions and published rolls.
- [ ] The server rejects client-authored roll results.
- [ ] Private rolls and fogged entities are absent from unauthorized APIs, snapshots and sockets.
- [ ] Encounter and character changes survive closing every browser and restarting the API.
- [ ] Rules stay edition-configurable with DM overrides; every PDF field category exists in the original UI.
- [ ] Sheet and combat changes resolve to one authoritative actor state; the readiness gate still works with combat enabled.

**Owner checkpoint â€” first local game night:** We run a real session with you as DM and 4â€“5 browsers (friends or simulated).

---

## Phase 4 â€” Chat, sessions, journals, quests, handouts, voice/video

**Goal:** Long-running campaign storytelling and communication with strict recipient privacy. Voice/video is optional and never blocks play.

**Dependencies:** Phase 3 verified; OPEN-006 (local LiveKit), NEW-G (retention); REALTIME amendments for `session.start/end`, `handout.share`.

**Database migrations:** `chat_channels` (+ `deleted_at`), `chat_channel_members`, `chat_messages`, `journal_entries` (+ `deleted_at`), `journal_grants`, `quests`, `quest_objectives`, `media_rooms`, `game_sessions.version`.

| WP | Development work |
|---|---|
| **P4-01** Chat | Default party channel per campaign, DM channel, whisper channels with exact members. `chat.send/edit/delete` (durable, idempotent, rate-limited, 4 KiB cap), REST history with cursor pagination and **membership rechecked on every page**. Tombstones for deleted messages. Sanitized rendering. Recipient indicator before sending. |
| **P4-02** Sessions | `GET/POST/PATCH â€¦/sessions`. `session.start/end` realtime commands set `campaign_state.active_game_session_id`. Dated history, public recap vs. `dm_private_notes`. |
| **P4-03** Wiki/journals | Journal kinds (lore, location, npc_note, session_note, handout, dm_note). Rich text stored as structured JSON and sanitized on render. Visibility `dm/party/owner/custom` + `journal_grants`. `journal.publish` live command. Search over authorized rows only (no counts leak). |
| **P4-04** Quests | Quests + objectives, DM-hidden objectives, `quest.update` command, player quest log. |
| **P4-05** Handouts | Handout uploads (PNG/JPEG/WebP/PDF, 15 MiB). Recipient-specific sharing via journal visibility. PDFs as checked downloads. Access authorized through the **journal's** visibility, not the asset's campaign. |
| **P4-06** Voice/video | Native `livekit-server --dev` (optional, started by `dev-services media`). `POST â€¦/media-token`: single-room, opaque identity, â‰¤10-minute TTL, role-scoped grants (spectators denied by default). LiveKit client panel (join/leave, mute, camera, participants). On revocation, server-side participant removal where supported (verified, not assumed). App works with media disabled (`503` â†’ friendly fallback). |
| **P4-07** Communication security | Below. |

**Testing:** TP-4-01â€¦TP-4-08. RT-017, RT-018. API-019â€¦API-021. AS-25. UX-20â€¦UX-22. Canary suite extended to whispers, DM journals and handouts. Revoked recipient + saved cursor â†’ denied. Media disabled â†’ full game still playable (E2E).

**Completion criteria (from `PHASES.md` Phase 4 exit):** DM publishes a handout to selected players only. Guessing links/IDs fails. Chat and recaps persist "next month" (fake clock). Group vs. private messages reach the correct people only. Authorized members join AV and revoked users get no new credentials. AV failure doesn't stop play.

**Owner checkpoint:** Demo chat/whispers, publishing a secret handout to one player, AV join/leave, and AV-down fallback.

---

## Phase 5 â€” Hex grids, walls, doors, line of sight, lighting, templates

**Goal:** High-quality exploration with **server-authorized** visibility, so lighting and LOS never leak hidden data.

**Dependencies:** Phase 4 verified; REALTIME amendments for `wall.*`, `door.toggle`, `light.*`, `effect.*`; MAP_ENGINE open decisions 2 (hex `cellPixels` = radius), 4 (visible-polygon fidelity), 5 (diagonal/terrain rules), 7 (performance budget).

**Database migrations:** `scene_walls`, `scene_lights`, `scene_effects`; extend `scene_objects`; hex metadata enablement; `door_state` CHECK.

| WP | Development work |
|---|---|
| **P5-01** Hex | Pointy/flat axial/cube math, cube rounding with a deterministic tie-break, hex distance, server-derived `grid_q/grid_r`, per-scene switching, golden fixtures. |
| **P5-02** Walls/doors | Segment editor (DM), `blocks_vision/light/movement`, door states (closed/open/locked), footprint-aware collision (no tunneling), `movement.collisionBlocking` rule toggle. |
| **P5-03** Line of sight | Server visibility engine (ray-cast visibility polygon + spatial index). Per-viewer visible-entity filtering is the **access-control** decision. The client renders only a safe visible polygon. Cache keyed by (scene version, occluder version, vision profile). |
| **P5-04** Lighting | `scene_lights`, token-linked torches, bright/dim radii, darkvision as a configurable vision trait (not edition-assumed), cosmetic flicker only, reduced-effects mode. |
| **P5-05** Objects/terrain | Typed object kinds (furniture, terrain, blockers), locked layers enforced server-side, reusable object templates, licensed asset packs only. |
| **P5-06** Spell templates | Circle/cone/line (+ rectangle) geometry, grid-aware, preview vs. persisted `scene_effects`. Affected-target preview is non-authoritative; damage still goes through combat commands. |
| **P5-07 / P5-08** Performance and security | Reference fixture (2048Â² map, 100 tokens, 200 objects, 100 walls). Record FPS (median/p95) and command latency. Culling, batching and texture cleanup. Leak tests for hidden walls, lights and tokens through visibility changes. |

**Testing:** TP-5-01â€¦TP-5-06. API-022. UX-23. MAP_ENGINE Â§20.1 geometry suite (grazing rays, corners, doors, overlapping walls). AS-24. Canary suite: hidden token behind a wall never sent; door opens â†’ only newly visible entities arrive.

**Completion criteria (from `PHASES.md` Phase 5 exit):** Square and hex measure/snap consistently. Walls and doors affect movement/vision as configured. Hidden content never reaches unauthorized observers through lighting or fog changes. Templates, props and torches persist. Performance targets are documented with measurements, and a reduced-effects mode exists.

**Owner checkpoint:** Demo a dark dungeon with torches, doors and darkvision across two player viewpoints.

---

## Phase 6 â€” Dungeon editor, wizard, advancement, compendium, companions, loot & shops

**Goal:** Grow characters, author content in-app, and run a transactional party economy, using only lawful content.

**Dependencies:** Phase 5 verified; **OPEN-001 decided** (which pack, if any, e.g. SRD 5.2.1 with attribution); OPEN-004; REALTIME amendments for `shop.purchase`, `item.transfer`, `loot.distribute`.

**Database migrations:** `actor_level_history`, `compendium_sources`, `compendium_entries` (+ GIN full-text), `homebrew_entries` (+ `version`, `deleted_at`), `party_stashes`, `party_stash_items`, `shops`, `shop_items`, `item_transfer_events`, ruleset/wizard definition metadata.

| WP | Development work |
|---|---|
| **P6-01** Dungeon editor | DM editor workspace (Assets Â· Layers Â· Geometry Â· Lighting Â· Grid Â· Preview Â· Publish). Floors/rooms/corridors, walls/doors, props, lights, spawn points. Local undo/redo vs. committed compensating commands. Offline REST geometry batches with `If-Match`; live edits via commands. **Player preview uses the real server projection.** Save, duplicate and reuse templates. |
| **P6-02 / T6.01â€“T6.04** Guided wizard | Optional ruleset-aware wizard over the **same** actor storage. Steps per CHARACTER_SHEETS Â§4.3. Back/Save/Resume. Identical readiness/review/waiver gate (no "wizard complete" shortcut). Manual/freeform path remains. |
| **P6-03 / T6.05** Advancement | XP and milestones, level-up preview, HP/resources/features update, `actor_level_history`, DM corrections as new entries (never destructive). |
| **P6-04** Compendium | Importer for licensed sources (source, publisher, license URL, attribution). Searchable `/api/compendium`. Campaign homebrew separate and visibility-scoped. Attribution shown in the UI. **No unlicensed content seeded.** |
| **P6-05** Companions | `kind=companion` with `parent_actor_id`, explicit owner-control policy, controllable tokens. |
| **P6-06** Difficulty estimator | Pack-specific estimator only where the pack supports it. Assumptions displayed. "Not available for this ruleset" otherwise. Never blocks the DM. |
| **P6-07** Loot & shops | Party stash, shops (DM-controlled visibility/stock), purchase/transfer in **one transaction** (row locks in deterministic order, integer coin columns from G-09, unique `command_id` in `item_transfer_events`, no negative stock/currency). Encumbrance/attunement rule modules where the pack supports them. |
| **P6-08** Content tests | Below. |

**Testing:** TP-6-01â€¦TP-6-08. API-023, API-024. T6.06 wizard regression. GAME_RULES T09, T11, T15, T34, T36. Concurrency: 20 parallel purchases against 5 stock â†’ exactly 5 succeed, balances exact. Retried `commandId` â†’ one transfer. Existing Phase 2/3 PCs remain valid after pack install.

**Completion criteria (from `PHASES.md` Phase 6 exit):** DM builds and saves a dungeon in-app. Optional wizard works for a licensed pack while manual creation still produces ready PCs. Leveling history is auditable. Compendium entries carry source/license. Concurrent purchases keep stock and currency consistent.

**Owner checkpoint:** Demo building a dungeon, levelling a character, a shop trip with two players buying simultaneously, and a compendium search.

---

## Phase 7 â€” Animated dice, weather, optional AI assistant, accessibility polish

**Goal:** Optional immersion and DM prep that can be fully disabled without changing mechanics.

**Dependencies:** Phase 6 verified; OPEN-009 (AI provider or mock-only).

**Database migrations:** `ai_drafts` (+ `version`, `deleted_at` per G-03/G-05), effect-settings metadata.

| WP | Development work |
|---|---|
| **P7-01** Dice visuals | Optional 3D dice that **replay the committed server result** (seeded animation toward known faces). Combat hit/heal effects. Reduced-motion â†’ static result. |
| **P7-02** Weather | Rain/snow/fog/smoke/clouds as cosmetic `scene_effects` presets with quality levels. Never alters visibility or leaks hidden areas. |
| **P7-03 / AI-01â€¦AI-04** AI assistant | Per AI_DM_SPEC: off by default per campaign. `DisabledAiAdapter`, `DeterministicMockAiAdapter`, optional `ExternalAiAdapter` (only after your approval; if Claude is chosen, default to the latest Claude model). Context selector with a disclosure preview. Structured, schema-validated drafts. Review/edit/approve/discard. Publishing **only** through existing journal/quest/actor services. No socket command for AI. |
| **P7-04 / AI-05** AI security | Server-only keys, budget cap checked before calls, rate limits, idempotent `requestId`, prompt-injection-safe handling, provenance labels, no private chat/whispers ever included. |
| **P7-05** Accessibility & polish | WCAG 2.2 AA target for DOM UI. Keyboard token movement. ARIA live announcements for turns/rolls. Contrast and color-independent status. 200% zoom. Loading/empty/error/offline/conflict states on every major view (UI_UX Â§13). |
| **P7-06** Regression | Below. |

**Testing:** TP-7-01â€¦TP-7-07. AI-T01â€¦AI-T28. API-025. UX-24â€¦UX-34. GAME_RULES T37. Automated axe-core checks in Playwright plus a manual keyboard/screen-reader smoke test. Full Phase 0â€“6 regression suite re-run.

**Completion criteria (from `PHASES.md` Phase 7 exit):** Animations and weather can be disabled without losing mechanics. AI produces editable DM-only drafts and never auto-publishes. No secrets in frontend code or telemetry. Core game-night regression passes.

**Owner checkpoint:** Demo the AI prep flow with the mock (and a real provider only if you opted in), the effects toggles and the accessibility pass.

---

## Phase 8 â€” Local release candidate, Git promotion, Railway staging, Railway production

Each gate requires **its own explicit approval from you**. Passing one never implies the next.

### Gate A â€” Local release candidate (P8-01 â€¦ P8-08; T8.01â€“T8.02) â€” still 100% local

- **P8-01** Threat-model review: auth, invites, role escalation, sockets, XSS/CSRF, uploads, signed URLs, DM secrecy. Close all BLOCKER/HIGH items.
- **P8-02** Automated isolation audit across every REST route, socket command, snapshot, history, file and media-token path (role Ã— resource matrix, TEST_PLAN Â§15.3).
- **P8-03** Data reliability: migration upgrade on populated data, DB + asset backup/restore with reconciliation, restart/resume.
- **P8-04** Deployment readiness: reproducible clean install/build, config inventory, a single-migrator strategy, a written rollback/run-forward plan, and **Railway build/start commands drafted (not executed)**.
- **P8-05** Load/reconnect: DM + 4â€“5 players, throttled network, large maps, API restart mid-combat, AV fallback. Measurements recorded.
- **P8-06** Operational visibility: log redaction audit, rate-limit and audit records, alert plan.
- **P8-07** Docs: README, DM and player quickstarts, troubleshooting, release notes, `CHANGELOG.md` entries.
- **P8-08** **Full local game-night rehearsal** (TEST_PLAN Â§16, all 12 steps), including a restore into a separate local DB + bucket.
- Secret scan of the working tree **and full Git history**.
- ðŸ“‹ **You approve Gate A** after reviewing the evidence, known limitations, deferrals and the proposed release commit SHA.

### Gate B â€” Git promotion (P8-09, P8-10; T8.03â€“T8.04)

- You choose the provider, repo, visibility and branch names (OPEN-007).
- Re-scan for secrets, dumps, uploads, volumes and the reference PDF. Push **only the approved SHA**. Enable branch protection. **Disable any auto-deploy.**
- Clean-checkout build + tests + migrations. First remote CI run (deferred from T0.30).
- ðŸ“‹ **You approve Gate C** after reviewing the Railway plan and cost estimate.

### Gate C â€” Railway staging (P8-11 â€¦ P8-13; T8.05â€“T8.16)

- Re-read the current Railway docs (Postgres, Buckets, private networking, pre-deploy commands, PITR).
- Provision staging only: `web`, `game-api` (1 replica), Railway PostgreSQL (major version matches local), private Bucket (`BUCKET` variable â†’ `S3_BUCKET`; verify addressing style). Variable references. Server-only secrets, unique per environment.
- One designated migrator (pre-deploy command on `game-api`) runs migrations exactly once; IDs recorded.
- HTTPS/WSS, cookies/trusted origins, CORS, bucket CORS and presign behavior, LiveKit Cloud tokens (if approved), restart/resume, full onboarding â†’ game-entry gate â†’ combat â†’ restart flow, using synthetic data.
- **Recovery drill:** PITR/backup restore into a **new isolated** DB plus a separate asset export/restore with reconciliation. Evidence recorded.
- ðŸ“‹ **You approve Gate D** after reviewing staging evidence, costs and the production SHA.

### Gate D â€” Railway production (P8-14 â€¦ P8-16; T8.17â€“T8.20)

- Separate production services, DB, bucket, secrets and domains. Deploy the **staging-tested SHA**. Migrate once.
- Non-destructive smoke tests: health, TLS/WSS, login, invite, character gate, token sync, dice/chat, DM secrecy, file access, saved-campaign reload.
- Backup/PITR policy enabled and verified, asset export schedule, alerts, incident runbook, handoff document.
- ðŸ“‹ **You give final launch sign-off.** SHA, migration IDs, domains and date are recorded in `CHANGELOG.md`.

**Note:** Local campaign data is **not** copied to Railway by default. If you want your local test campaign in production, that's a separate, approved export/import task.

---

## 16. Cross-cutting testing strategy

| Layer | Tooling | Runs |
|---|---|---|
| Lint / format / types | ESLint, Prettier, `tsc --noEmit` | Every change |
| Unit (pure logic) | Vitest: grid/hex math, dice grammar, rules resolver, completeness profiles, projections | Every change |
| DB integration | Vitest + disposable local PG database (`vtt_test`), migrations from zero each run | Every schema/logic change |
| REST integration | `fastify.inject` with real JWTs from a test issuer | Every route change |
| Socket integration | Real `socket.io-client` instances against a running game-api | Every realtime change |
| Browser E2E | Playwright multi-context (DM / players / spectator), traces on failure | Every user-facing WP |
| Privacy | **Secret-canary harness** (Phase 2 onward) + role Ã— resource matrix | Every phase exit |
| Recovery | Backup â†’ restore â†’ reconcile scripts | Phase 0, 2, 3 exits, Gate A, Gate C |
| Performance | Reference scene fixture, FPS and latency capture | Phase 5, Gate A |
| Accessibility | axe-core in Playwright + manual keyboard/screen reader | Phase 2+, focus in Phase 7 |

**Fixtures:** builders that grow phase by phase. FX-01â€¦FX-15 from `TEST_PLAN.md` Â§5 plus the Alice/Bob/Carmen/Drew/Erin identities from `AUTH_AND_PERMISSIONS.md` Â§13.1. All synthetic, isolated by run ID, original or SRD art only.

**Evidence:** each work package records exact commands, PASS/FAIL/NOT RUN/BLOCKED, migration IDs, commit SHA and artifact paths in `TASKS.md`. Phase exits use the `TEST_PLAN.md` Â§19 verification report. Flaky tests count as failures until fixed.

**Definition of done for any task** (`CLAUDE.md` Â§10): behavior matches the spec; server-side authorization has negative tests; persistence survives refresh, reconnect and restart; migrations pass on clean and populated DBs; tests actually ran; manual browser smoke test done; errors don't leak secrets; docs and checkboxes match reality.

---

## 17. Feature coverage matrix (all 55 selected features)

Every feature from `MASTER_PLAN.md` Â§4 is assigned. Nothing is dropped.

| Phase | Features delivered (first deliverable) |
|---|---|
| **0** | Automatic saves & backups â€” *local recovery baseline* |
| **1** | DM login & private dashboard Â· Player accounts & login Â· Private invitation code/link Â· DM/player/co-DM/spectator permissions Â· Create/rename/archive/delete campaigns Â· Multiple campaigns per DM |
| **2** | Live multiplayer map sync Â· Online status & reconnect Â· Save & resume across weeks Â· Automatic saves (*autosave/resume*) Â· Upload battle maps Â· Adjustable square grids & alignment Â· Zoom/pan/fullscreen Â· Drag-and-drop & snapping Â· Multiple maps/scene switching Â· Background/token/object/DM-only layers (*baseline*) Â· Editable character sheets (*minimum + readiness gate*) Â· Abilities/AC/speed/HP (*basic*) Â· Portrait & custom token upload |
| **3** | Manual fog & reveal Â· Drawing/ruler/ping/measurement Â· Editable character sheets (*complete*) Â· Full skills & derived/manual controls Â· Inventory/gold/equipment/treasure (*baseline*) Â· Spells, slots & abilities Â· NPC & monster stat blocks Â· Conditions/status icons/effects Â· Polyhedral dice incl. d100 Â· Public/private/DM-only rolls Â· Initiative & rounds Â· Current turn & movement Â· Damage/healing/HP Â· Attack & save buttons Â· Advantage/disadvantage/modifiers Â· Saved/reusable encounters |
| **4** | Text chat & private DM messages Â· Voice & video chat Â· Session history/summaries/notes Â· World lore/locations/NPCs/quests Â· DM notes & player journals Â· Images/letters/secret handouts Â· Quest tracker/objective checklist |
| **5** | Hex grids Â· Layers (*advanced*) Â· Walls/doors/line of sight Â· Dynamic lighting/darkvision/torches Â· Terrain/furniture/props Â· Cone/circle/line spell templates |
| **6** | Built-in dungeon/map editor Â· Leveling/XP/milestones Â· Guided character creation wizard Â· Searchable rules/creature library Â· Familiars/pets/companions Â· Encounter difficulty estimator Â· Party loot & shop system (incl. inventory shop integration) |
| **7** | Weather/environmental effects Â· Animated 3D dice/combat effects Â· Optional AI-assisted DM prep |
| **8** | Automatic saves & backups â€” *hosted recovery verification* |

---

## 18. Risk register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Hidden-data leak through a new code path | Medium | High | One projection module per domain; canary harness required at every phase exit; response DTO schema validation in dev/test |
| Phase 2 scope (map + realtime + onboarding) is very large | High | Medium | Four sub-milestones (2Aâ€“2D), each demoable; onboarding contracts approved up front |
| Contract drift between 19 docs during build | Medium | Medium | Contract-first rule; amendment sets; ADR + CHANGELOG for each change |
| Better Auth / Next.js / PixiJS API changes vs. doc examples | Medium | Low | Pin versions in Phase 0; read installed-version docs; examples treated as illustrative |
| Windows-native service friction (service setup, ports, line endings) | Medium | Low | `.gitattributes` LF, `dev-services` scripts with health checks, documented install steps |
| MinIO Windows binaries unavailable or license change | Medium | Low | Provider-neutral S3 adapter; swap to another S3-compatible local server with Windows builds; Railway Bucket is the real target anyway |
| No Docker â†’ local env differs more from Railway | Medium | Low | Same PG major and same S3 adapter; Gate C re-tests everything hosted |
| Fogged map image inspectable by players | Certain (by design) | Medium | NEW-D decision: spoiler-safe art now; tiled secrecy as a later approved feature |
| Rules edition undecided blocks automation | Medium | Medium | Freeform/manual first; edition-specific modules report `UNSUPPORTED_RULE`; decide OPEN-001 before Phase 6 |
| Postgres/S3 behavior differs on Railway | Medium | Medium | Match PG major (G-10); re-test presign/CORS/addressing at Gate C; proxy fallback for uploads |
| Accidental cost (LiveKit/AI/Railway) | Low | Medium | Local LiveKit + AI mock; no paid calls without approval and budget caps; Railway only at Gate C |
| Data loss on the dev machine | Low | High | Data folders outside the repo, no drops/wipes of `vtt_dev` or the dev bucket, backup scripts from Phase 0 |

---

## 19. What I need from you to start

1. **Review and approve (or edit) this plan.**
2. **Install the prerequisites** in Â§2.1 (Node LTS + pnpm and Git first, then PostgreSQL + MinIO). No Docker. GitHub can wait until Gate B. I'll help with each step and verify it.
3. **Confirm the housekeeping** in Â§2.2 (specs â†’ repo root, PDF/ZIP â†’ ignored `reference/`).
4. **Decide or accept defaults** for the items marked as needed before Phase 1: OPEN-003 (co-DM grants off), NEW-A (Mailpit), NEW-B (email verification).
5. **Approve Contract Amendment Set 1** (Â§5, end), or ask me to draft the exact document edits for review first. I recommend drafting them first.

Once you approve, I begin **Phase 0 / P0-01 / T0.01** locally and report back with the `CLAUDE.md` handoff after each work package. **No Git push, no Railway and no Supabase** until the Phase 8 gates you approve.

---

*End of IMPLEMENTATION_PLAN.md v1.0 (draft). This is a plan, not evidence of implementation. Nothing has been built, tested, pushed or deployed.*
