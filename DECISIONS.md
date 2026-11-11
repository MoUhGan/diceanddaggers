# D&D Virtual Tabletop — Decision Register

> **File:** `DECISIONS.md`  
> **Version:** 1.0  
> **Prepared:** 2026-11-09  
> **Project:** Private, persistent, multiplayer D&D-style virtual tabletop built with Claude / Claude Code  
> **State:** Planning record, not an implementation report  
> **Development sequence:** **Local build and testing → explicit owner approval → Git remote push → separately approved Railway staging → separately approved Railway production**

## 1. Purpose

This is the team's **decision record**, not a replacement for the build specifications. It helps Claude avoid reopening settled choices, inventing unstated requirements, switching providers, or treating a proposal as an owner-approved decision. It also lists the choices still requiring the owner's input.

Use it alongside the latest repository versions of:

- `CLAUDE.md` — daily working rules and approval gates.
- `MASTER_PLAN.md` — product scope, feature inventory and primary user journeys.
- `PHASES.md` — authoritative phase order and phase-exit criteria.
- `TASKS.md` — actionable task IDs and verified completion status.
- `DATABASE_SCHEMA.md` — database table definitions and relationships.
- `ARCHITECTURE.md` — service and dependency boundaries.
- `RAILWAY_DEPLOYMENT.md` — approved Git → Railway release procedure.
- `AUTH_AND_PERMISSIONS.md`, `REALTIME_PROTOCOL.md`, `API_CONTRACTS.md` — detailed behavior contracts.
- `MAP_ENGINE.md`, `GAME_RULES.md`, `CHARACTER_SHEETS.md`, `UI_UX_SPEC.md` — gameplay and interface contracts.
- `TEST_PLAN.md`, `ASSET_STORAGE.md`, `AI_DM_SPEC.md` — tests, private media, and optional AI.
- `CHANGELOG.md` — to be created separately; records file/code changes, not the justification for a decision.

**Document authority:** Product scope and owner preferences come from `MASTER_PLAN.md` and the explicit owner decisions in this register; `PHASES.md` controls execution order; specialized specifications control their domains. If two documents disagree, **do not resolve the conflict by silently modifying code or declaring one file obsolete**. Identify the conflict, propose the smallest documented correction, ask for owner approval if it changes scope or behavior, and update only the file authorized for that work step.

## 2. Status vocabulary and change control

| Status | Meaning | May Claude implement it? |
|---|---|---|
| **Accepted — owner** | Explicit preference or direction given by the project owner. | Yes, within the phase plan and permissions. |
| **Accepted — baseline** | Documented technical baseline of the existing project specifications, not necessarily a separately debated owner choice. | Yes; do not replace without a reviewed change. |
| **Proposed** | Sensible documented default or implementation suggestion, not yet explicitly ratified. | Use only when a task legitimately requires it and no owner decision is needed; flag material choices. |
| **Pending — owner** | A product decision the owner has not made. | Do not invent an answer; use edition-neutral, reversible defaults where allowed. |
| **Superseded** | Replaced by a later decision, retained for context. | No. Follow its replacement. |

**New decision template (append; do not overwrite history):**

```markdown
### ADR-XXX — Short title
- **Date:** YYYY-MM-DD
- **Status:** Accepted — owner | Accepted — baseline | Proposed | Pending — owner | Superseded
- **Context:** What problem or conflict prompted the decision?
- **Decision:** The precise choice and its boundaries.
- **Why:** Reasoning and tradeoffs.
- **Consequences:** How code, docs, data, testing, or phases change.
- **Alternatives considered:** What was not selected, and why.
- **Related files:** Relative Markdown paths.
- **Supersedes / superseded by:** ADR IDs, if applicable.
- **Owner approval:** Recorded approval, or 'not requested / pending'.
```

Rules for Claude:

1. Never change an **Accepted — owner** choice because another provider or framework looks easier.
2. Record a new entry when a meaningful architectural, scope, or data-behavior choice is approved. Preserve old entries and mark them superseded with a reference.
3. Distinguish **proposals**, **future work**, and **verified implementation**. Nothing in this document means a feature or deployment already exists.
4. Do not change phase order, incur hosted costs, push code, deploy, loosen DM-data privacy, or omit an owner-selected feature without explicit permission.
5. During the one-file-at-a-time documentation process, edit **only the file explicitly requested**. Cross-document sync items belong in Section 5, not silent edits to other files.

---

## 3. Accepted decisions

### ADR-001 — Private friends-only VTT
- **Date:** 2026-11-09
- **Status:** **Accepted — owner**
- **Decision:** Make a persistent online tabletop primarily for the owner's friends, with a Dungeon Master and approximately 4–5 players. Keep multiple campaigns, player accounts, invited participants, and separate campaign roles.
- **Why:** The goal is recurring game nights, not a public VTT marketplace.
- **Consequences:** No public discovery, billing system, subscriptions, or marketplace in the first release. Invitations and membership protect private campaigns; players can return weeks later.
- **Alternatives considered:** Open public SaaS registration and public campaign browsing — not selected.
- **Related files:** `MASTER_PLAN.md`, `PHASES.md`, `AUTH_AND_PERMISSIONS.md`.

### ADR-002 — Claude Code builds against human-readable project specifications
- **Date:** 2026-11-09
- **Status:** **Accepted — owner**
- **Decision:** Maintain a series of focused Markdown specifications and have Claude implement them phase by phase. Keep `MASTER_PLAN.md`, `PHASES.md`, `TASKS.md` and `CLAUDE.md` authoritative for their stated purposes.
- **Why:** Prevent scope drift across many development sessions and simplify handoff.
- **Consequences:** Work in small verified packages; update task status only after tests run. Create/change one documentation file per user request; package the agreed docs into a ZIP when requested.
- **Related files:** `CLAUDE.md`, `TASKS.md`, `PHASES.md`.

### ADR-003 — All development and the game-night rehearsal happen locally first
- **Date:** 2026-11-09
- **Status:** **Accepted — owner**
- **Decision:** Build and test the complete selected feature set locally before remote Git pushes or Railway provisioning. Phases **0–7 and Phase 8 Gate A** are local-only.
- **Why:** Make the game playable and testable without paying for or debugging hosted infrastructure during early development.
- **Consequences:** Local web/API servers, Docker PostgreSQL, and local S3-compatible storage; local automated tests, database restores, and multi-browser game-night rehearsal. Local Git initialization and commits are allowed.
- **Alternatives considered:** Hosting a database and app on Railway in Phase 0 — **superseded** by this decision.
- **Related files:** `PHASES.md` v1.2, `TASKS.md` v1.2, `MASTER_PLAN.md` v1.2, `RAILWAY_DEPLOYMENT.md`.

### ADR-004 — Railway is the *final* deployment platform, not a development prerequisite
- **Date:** 2026-11-09
- **Status:** **Accepted — owner**
- **Decision:** After the local release passes and the owner approves, push reviewed code to Git; deploy to **Railway staging** following its own approval, then **Railway production** after separate approval.
- **Why:** A controlled path from working local builds to a persistent hosted game.
- **Consequences:** Deploy independent `web` and `game-api` services with isolated staging/production PostgreSQL databases and private asset buckets. Reuse migrations and storage adapters. **Do not automatically deploy on commit.** Follow Phase 8 Gate A → B → C → D.
- **Related files:** `RAILWAY_DEPLOYMENT.md`, `PHASES.md`, `MASTER_PLAN.md`.

### ADR-005 — No Supabase products or SDKs
- **Date:** 2026-11-09
- **Status:** **Accepted — owner**
- **Decision:** Do **not** use Supabase for authentication, PostgreSQL, storage, or real-time messaging. During development use local PostgreSQL; in production use Railway PostgreSQL.
- **Why:** Explicit owner preference for the Railway hosting/database stack.
- **Consequences:** Auth lives in the application/PostgreSQL, Socket.IO handles game messaging, and storage uses an S3-compatible adapter. Avoid introducing Supabase environment variables or packages.
- **Related files:** `MASTER_PLAN.md`, `ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `RAILWAY_DEPLOYMENT.md`.

### ADR-006 — Persistent PostgreSQL is the source of truth
- **Date:** 2026-11-09
- **Status:** **Accepted — baseline**
- **Decision:** Use Docker PostgreSQL locally and Railway PostgreSQL when deployed, with Drizzle ORM/Kit migrations. Persist campaign, character, map, inventory, rules, chat, and committed gameplay state.
- **Why:** A campaign must resume correctly after a week, disconnect, browser refresh, or server restart.
- **Consequences:** Authoritative transactional mutations and schema migrations; no client-only save source. Database backups and restore verification are required. Store file bytes separately in private object storage.
- **Related files:** `DATABASE_SCHEMA.md`, `REALTIME_PROTOCOL.md`, `TEST_PLAN.md`.

### ADR-007 — Technology baseline: TypeScript monorepo and two app services
- **Date:** 2026-11-09
- **Status:** **Accepted — baseline**
- **Decision:** Use pnpm workspaces, TypeScript, Next.js/React for `web`, Node.js/Fastify for `game-api`, PixiJS for the map, and shared type/validation packages.
- **Why:** Shared typed contracts, a responsive browser UI, and a distinct authoritative multiplayer service.
- **Consequences:** Keep game logic on the server, maps and graphical interaction in the client, and REST/socket contracts consistent across both.
- **Related files:** `ARCHITECTURE.md`, `MASTER_PLAN.md`, `CLAUDE.md`, `MAP_ENGINE.md`.

### ADR-008 — Socket.IO for realtime, PostgreSQL for durability
- **Date:** 2026-11-09
- **Status:** **Accepted — owner** (Socket.IO use agreed); **Accepted — baseline** (transaction/sync design)
- **Decision:** Use Socket.IO for room membership, live moves, dice, combat, chat, scene changes, acknowledgements, and reconnect. The authoritative game server validates and **commits** durable commands to PostgreSQL before notifying eligible viewers.
- **Why:** Everyone must see the same board without refreshing, and accepted moves cannot vanish after a crash.
- **Consequences:** Event IDs, idempotency, canonical snapshots/deltas, and permission-filtered broadcasts. Socket.IO itself is **not** the campaign database.
- **Related files:** `REALTIME_PROTOCOL.md`, `ARCHITECTURE.md`, `API_CONTRACTS.md`.

### ADR-009 — REST for management; Socket.IO for live gameplay
- **Date:** 2026-11-09
- **Status:** **Accepted — baseline**
- **Decision:** Use REST for campaign management, invitations, saved actors, map metadata, journals, private assets, history and account-adjacent operations. Keep accepted live game actions (movement, initiative, rolls, combat effects, chat) on the agreed Socket.IO command channel.
- **Why:** Avoid competing mutation paths and inconsistent board state.
- **Consequences:** Maintain shared validation and authority across transports; do not invent undocumented socket events or duplicate writes in REST handlers.
- **Related files:** `API_CONTRACTS.md`, `REALTIME_PROTOCOL.md`.

### ADR-010 — Four campaign roles and private DM data remain protected
- **Date:** 2026-11-09
- **Status:** **Accepted — owner**
- **Decision:** Support Dungeon Master, co-DM, player, and spectator roles with campaign-scoped permissions. Hidden notes, unrevealed monsters, secret rolls, unshared handouts and private chat must never be sent to unauthorized clients.
- **Why:** Hidden information is essential to mystery, exploration, and gameplay, even among friends.
- **Consequences:** Enforce authorization in the server, asset reads, REST, socket commands, joins, and reconnect snapshots. Co-DM gets specifically granted powers; spectator remains view-only by default.
- **Related files:** `AUTH_AND_PERMISSIONS.md`, `REALTIME_PROTOCOL.md`, `ASSET_STORAGE.md`.

### ADR-011 — No standalone SECURITY.md; keep essential safeguards
- **Date:** 2026-11-09
- **Status:** **Accepted — owner**
- **Decision:** Do not create a separate `SECURITY.md` document for this friends-only project.
- **Why:** Minimize unnecessary documentation and complexity for a hobby project.
- **Consequences:** **This does not remove** login protections, secure password handling, campaign isolation, DM secrets, asset authorization, or secret management; those are already required in `AUTH_AND_PERMISSIONS.md`, `CLAUDE.md`, and `TEST_PLAN.md`.
- **Related files:** `AUTH_AND_PERMISSIONS.md`, `TEST_PLAN.md`, `CLAUDE.md`.

### ADR-012 — Players create/select a character before live play
- **Date:** 2026-11-09
- **Status:** **Accepted — owner**
- **Decision:** After login and campaign invitation, a player fills out a character sheet, saves drafts, selects an eligible PC, and only then joins the live game. DM approval can be configured; only an authorized, auditable DM waiver may bypass incomplete readiness.
- **Why:** Players should arrive at the table with usable, persistent characters.
- **Consequences:** Basic onboarding/readiness **Phase 2**, complete editable sheet **Phase 3**, optional guided wizard **Phase 6**. Validate eligibility server-side for live joins and reconnects, not just by hiding a button.
- **Related files:** `CHARACTER_SHEETS.md`, `PHASES.md` v1.2, `TASKS.md` v1.2, `MASTER_PLAN.md` v1.2.

### ADR-013 — Use the supplied two-page 2024 character-sheet PDF as a field reference
- **Date:** 2026-11-09
- **Status:** **Accepted — owner**
- **Decision:** Use the owner's uploaded `Character-Sheet.pdf` / `Character-Sheet(1).pdf` to identify fields such as abilities, saving throws, skills, attacks, feats, spell slots, equipment, currency, appearance, and backstory.
- **Why:** Preserve a familiar, practical character creation workflow.
- **Consequences:** Build an **original digital UI**, not a reproduction of the copyrighted PDF layout, logos or illustrations. The existence of a 2024 sheet **does not settle the campaign's rules edition**.
- **Related files:** `CHARACTER_SHEETS.md`, `UI_UX_SPEC.md`, `GAME_RULES.md`.

### ADR-014 — Gameplay rules are optional and configurable per campaign
- **Date:** 2026-11-09
- **Status:** **Accepted — owner**
- **Decision:** Give DMs per-campaign rules presets (Freeform, Rules-Light, Standard, Strict, Custom) and individual ON/OFF or advisory/enforced controls **for supported gameplay mechanics**.
- **Why:** Different groups prefer different amounts of automation and house rules.
- **Consequences:** Version, validate, and persist rule configuration. Unsupported mechanics must show as unsupported, not be faked. Changing a gameplay toggle **never** bypasses authentication, character ownership/readiness, hidden-data access, or server authority.
- **Related files:** `GAME_RULES.md`, `UI_UX_SPEC.md`, `MASTER_PLAN.md`.

### ADR-015 — Rules edition remains unselected
- **Date:** 2026-11-09
- **Status:** **Superseded by ADR-052** (2026-11-11: owner chose SRD 5.2.1). The flexible ruleset-pack design and Freeform mode remain.
- **Decision:** Do **not** assume 2014 or 2024 D&D rules solely from the supplied PDF. Keep ruleset packs/versioning flexible and begin with lawful edition-neutral primitives and manual/advisory modes.
- **Why:** Avoid incorrectly automating spells, classes, proficiency, leveling, or encounter math for an unchosen edition.
- **Consequences:** Owner must select an edition/rules source before edition-specific enforced calculations are implemented. See pending item `OPEN-001`.
- **Related files:** `GAME_RULES.md`, `DATABASE_SCHEMA.md`, `CHARACTER_SHEETS.md`.

### ADR-016 — Original 2D map engine, including advanced maps in later phases
- **Date:** 2026-11-09
- **Status:** **Accepted — owner** (feature scope); **Accepted — baseline** (PixiJS engine)
- **Decision:** Implement customizable square/hex grids, token drag/snap, layered scenes, fog/reveal, ruler and drawing, walls/doors, vision/lighting, props, spell templates, a dungeon editor, and weather/effects in dependency order.
- **Why:** The selected VTT should support exploration and battle maps, not only static pictures.
- **Consequences:** Basic maps in Phase 2, fog and measurement in Phase 3, geometry/lighting/hex in Phase 5, map editor in Phase 6, weather/effects in Phase 7; protect unrevealed DM content in rendered and transferred state.
- **Related files:** `MAP_ENGINE.md`, `PHASES.md`, `UI_UX_SPEC.md`.

### ADR-017 — S3-compatible private file storage with local MinIO first
- **Date:** 2026-11-09
- **Status:** **Accepted — baseline**
- **Decision:** Store uploaded map images, tokens, portraits, props, and handouts in private S3-compatible object storage, using MinIO locally and Railway private buckets after approved deployment.
- **Why:** Files should not bloat PostgreSQL or rely on an ephemeral app filesystem.
- **Consequences:** File bytes and metadata are separate; use authorized access, short-lived signed URLs or validated streaming, and independent asset backup/restore tests. Never assume hosted bucket versioning or recovery behavior without verifying the deployment.
- **Related files:** `ASSET_STORAGE.md`, `RAILWAY_DEPLOYMENT.md`, `DATABASE_SCHEMA.md`.

### ADR-018 — Authentication uses the app database, not an external Supabase service
- **Date:** 2026-11-09
- **Status:** **Accepted — baseline**
- **Decision:** Use Better Auth with PostgreSQL-backed sessions for account registration/login, plus tightly scoped short-lived access to the authoritative game service and voice/video rooms.
- **Why:** Keep local development and Railway hosting consistent while separating account and game permissions.
- **Consequences:** No Supabase Auth; server-side checks on every game endpoint/socket path. Confirm auth schema/migrations in the relevant domain documents.
- **Related files:** `AUTH_AND_PERMISSIONS.md`, `ARCHITECTURE.md`, `DATABASE_SCHEMA.md`.

### ADR-019 — Voice/video is selected, but optional for local developer boot
- **Date:** 2026-11-09
- **Status:** **Accepted — owner** (feature); **Accepted — baseline** (integration choice)
- **Decision:** Include voice and video chat, with LiveKit as the planned media integration. Local app/tests must work with mocks or explicitly approved media test credentials; live voice/video may require a separately hosted LiveKit service.
- **Why:** Friends should communicate during sessions; development should not depend on paid services or hosted credentials.
- **Consequences:** Server issues role- and room-scoped media tokens; no assumed voice/video recording; do not claim LiveKit itself is hosted by Railway.
- **Related files:** `ARCHITECTURE.md`, `AUTH_AND_PERMISSIONS.md`, `PHASES.md`.

### ADR-020 — AI helps the DM, but never runs the game
- **Date:** 2026-11-09
- **Status:** **Accepted — owner** (optional feature); **Accepted — baseline** (safety/implementation boundary)
- **Decision:** AI can suggest NPCs, quests, puzzles, encounters and recaps as **private, editable DM drafts**. Only the human DM approves and publishes material. AI is off by default and gameplay continues if no provider is configured.
- **Why:** Helpful preparation without replacing the human DM or silently changing campaign canon.
- **Consequences:** AI must not mutate authoritative state, trigger bills without a user action, reveal DM secrets, or provide undocumented rules certainty. Implement in Phase 7 after the core game works.
- **Related files:** `AI_DM_SPEC.md`, `PHASES.md`, `TEST_PLAN.md`.

### ADR-021 — Phase 0 starts at P0-01; no completion claimed
- **Date:** 2026-11-09
- **Status:** **Accepted — baseline**
- **Decision:** The current **planned** starting work is Phase 0 / `P0-01`; the documents are specifications, not evidence of a functioning app.
- **Why:** Prevent Claude from skipping setup or mistaking a written checklist for tested implementation.
- **Consequences:** Report actual commands/results, tests, blockers, and current task IDs; check off work only when verified.
- **Related files:** `TASKS.md`, `PHASES.md`, `TEST_PLAN.md`.

### ADR-022 — Preserve all selected features; phase milestones control priority
- **Date:** 2026-11-09
- **Status:** **Accepted — owner**
- **Decision:** Keep the full owner-selected scope documented in `MASTER_PLAN.md`, including maps, combat, journals, campaigns, avatars, advanced lighting, asset uploads, party loot/shop, voice/video, and optional AI. Reorder delivery by dependencies, not by deleting selected features.
- **Why:** Make a small playable release without losing the larger goal.
- **Consequences:** Phase 2 brings playable maps and onboarding; later phases add sophisticated systems. Every deferral must remain traceable to a milestone and acceptance test.
- **Related files:** `MASTER_PLAN.md`, `PHASES.md`, `TASKS.md`.

### ADR-023 — No Docker: native local PostgreSQL and MinIO
- **Date:** 2026-11-10
- **Status:** **Accepted — owner**
- **Context:** All specifications assumed Docker Compose for local PostgreSQL and S3-compatible storage. The owner instructed "no docker".
- **Decision:** Run PostgreSQL and MinIO (or another S3-compatible server with Windows builds) **natively on localhost** during Phases 0–7 and Gate A. Keep separate `vtt_dev` / disposable `vtt_test` databases and dev/test buckets, localhost-only binding, persistent data folders outside the repo, and the backup/restore drills.
- **Why:** Owner preference; avoids WSL 2/Docker Desktop on Windows 11 Home.
- **Consequences:** `docker-compose.yml` is replaced by local service scripts; same Drizzle migrations and S3 adapter; Railway targets unchanged. Spec text saying "Docker PostgreSQL" is read as "local PostgreSQL" (sync pass pending — `IMPLEMENTATION_PLAN.md` C-15).
- **Alternatives considered:** Docker Compose (rejected by owner).
- **Related files:** `IMPLEMENTATION_PLAN.md`, `PHASES.md` P0-03, `TASKS.md` T0.12–T0.16, `RAILWAY_DEPLOYMENT.md` §2.2.
- **Owner approval:** Given in conversation, 2026-11-10.

### ADR-024 — Implementation plan approved; Phase 1 defaults chosen
- **Date:** 2026-11-10
- **Status:** **Accepted — owner** (owner approved the plan and asked Claude to set the defaults)
- **Decision:** `IMPLEMENTATION_PLAN.md` v1.0 approved as the roadmap. Defaults: **OPEN-003** co-DMs receive no sensitive grants until the owner delegates them; **NEW-A** Mailpit (native binary) is the local email inbox; **NEW-B** email verification is required before redeeming an invitation. Contract Amendment Sets 1 and 2 still require owner review before Phase 1 / Phase 2 coding.
- **Related files:** `IMPLEMENTATION_PLAN.md` §4–§5, `AUTH_AND_PERMISSIONS.md` §3.2, §5.3.
- **Owner approval:** Given in conversation, 2026-11-10.

### ADR-025 — TypeScript pinned to 6.0.x
- **Date:** 2026-11-10
- **Status:** **Accepted — baseline** (reversible tooling choice)
- **Context:** `pnpm add typescript` resolved 7.0.2; typescript-eslint 8.72 requires TypeScript `>=4.8.4 <6.1.0`.
- **Decision:** Pin `typescript@~6.0` (6.0.3). Revisit when typescript-eslint and Next.js support 7.x.
- **Related files:** root `package.json`.

### ADR-026 — Local PostgreSQL 17 and SeaweedFS (MinIO unavailable)
- **Date:** 2026-11-10
- **Status:** **Accepted — owner**
- **Context:** MinIO prebuilt binaries are no longer distributed (winget and dl.min.io return HTTP 410). Railway's docs don't state the default PostgreSQL major.
- **Decision:** Local object store = **SeaweedFS 4.52** (Apache-2.0, official Windows build, S3 API), installed at `C:\vtt-data\bin\seaweedfs`, data in `C:\vtt-data\seaweedfs`, bound to 127.0.0.1 (S3 on :8333). Local DB = **PostgreSQL 17.11** Windows service, `listen_addresses='localhost'`. Superuser secret stored outside the repo at `C:\vtt-data\secrets\`.
- **Why:** SeaweedFS was the planned fallback; the S3 adapter stays provider-neutral. PG 17 is the conservative choice (forward-compatible if Railway runs 18); re-verify at Gate C.
- **Consequences:** "MinIO" in specs means "local S3-compatible store (SeaweedFS)". P0-03 must configure SeaweedFS S3 identities — it currently allows **anonymous** access, which must be denied (AS-20) before any asset code.
- **Owner approval:** Given in conversation, 2026-11-10.

### ADR-027 — Better Auth 1.7 schema workflow and auth user IDs
- **Date:** 2026-11-10
- **Status:** **Accepted — baseline** (reversible tooling choice, P0-05)
- **Context:** T0.23 requires Better Auth's own supported schema generation. The old `@better-auth/cli` package stopped at 1.4; the CLI for 1.7 ships as the npm package `auth` from the same repository.
- **Decision:** Pin `better-auth@1.7.16` and `auth@1.7.16` exactly (lockstep). `apps/web/src/lib/auth.ts` is the single Better Auth config; `pnpm auth:generate` writes `packages/db/src/schema/auth.ts`, then `pnpm db:generate` creates the Drizzle migration. Generated files are excluded from Prettier so they stay byte-for-byte as generated. Better Auth user IDs are **text**, so `profiles.auth_user_id` is `text` with an FK to `"user"(id)` (ON DELETE RESTRICT).
- **Consequences:** Any Better Auth option that changes tables (plugins, additional fields) must be followed by `auth:generate` + `db:generate`. Better Auth's generated timestamps are `timestamp` (without time zone); both databases run with `timezone=UTC` and all writes go through Drizzle (ISO/UTC), so values are UTC. Domain tables use `timestamptz`.
- **Related files:** `DATABASE_SCHEMA.md` §3.1, `AUTH_AND_PERMISSIONS.md` §3.1, `packages/db`.

### ADR-028 … ADR-039 — Contract Amendment Set 1 (pre-Phase 1)
- **Date:** 2026-11-10
- **Status:** **Accepted — owner** ("Approve all", in conversation, 2026-11-10)
- **Source:** `docs/CONTRACT_AMENDMENT_SET_1.md` (full reasoning, DDL and alternatives).

| ADR | Item | Decision |
|---|---|---|
| ADR-028 | A-01 (C-01) | `POST /api/game-access` on **web** is the only game-access token issuer; `/api/campaigns/:id/socket-token` is removed from the specs. Media tokens (`/media-token`, Phase 4) are unaffected. |
| ADR-029 | A-02 (C-02) | Live commands carry a **per-resource** `expectedVersion` (`tokens/actors/encounters.version`); `campaign_state.state_version` is commit order only; players see an opaque `viewCursor`. |
| ADR-030 | A-03 (C-04) | `BETTER_AUTH_URL` is the **web** origin (local `http://localhost:3000`). |
| ADR-031 | A-04 (C-05) | web also receives a server-only `DATABASE_URL`, used only by Better Auth; gameplay writes stay in game-api. |
| ADR-032 | A-05 (G-06) | Game-access JWT: `jose`, **EdDSA/Ed25519 only**, claims `iss aud sub sid jti iat nbf exp` (no roles), 300 s, refresh T-60 s, ±30 s skew; env `GAME_ACCESS_JWT_PRIVATE_KEY`, `GAME_ACCESS_JWT_KID` (web), `GAME_ACCESS_JWT_PUBLIC_KEYS` (game-api, JWKS current + previous), `GAME_ACCESS_JWT_ISSUER`, `GAME_ACCESS_JWT_AUDIENCE` (both); keys generated locally by bootstrap; `sid` re-checked per sensitive request and every 15 s on idle sockets. |
| ADR-033 | A-06 (G-08) | Profiles are created by a Better Auth `databaseHooks.user.create.after` hook (idempotent upsert on `auth_user_id`), with the same upsert as a safety net in `POST /api/game-access`. |
| ADR-034 | A-07 (G-02) | New table `http_idempotency_keys` (profile + route + key unique; request hash; stored response without secrets; 24 h expiry; key reuse with a different body → 422). |
| ADR-035 | A-08 (G-03) | `campaigns.version` and `campaign_members.version` (`bigint`, incremented on every update); `If-Match` mismatch → 412. Later editable tables add `version` in their own phases. |
| ADR-036 | A-09 (G-11) | New append-only table `audit_log` for account, membership and security events (never codes, tokens or bodies); gameplay history stays in `game_events`. Retention proposal 1 year (confirm with NEW-G). |
| ADR-037 | A-10 (C-10) | All `SECURITY.md` references removed (ADR-011). |
| ADR-038 | A-11 (C-11, C-15) | Specs reworded for the native local stack (PostgreSQL 17 service, SeaweedFS, `pnpm services:*`) and corrected version/timing notes. Railway text unchanged. |
| ADR-039 | A-12 (G-10) | PostgreSQL major version = 17 (ADR-026), re-verified against Railway at Gate C. |

- **Consequences:** Owning documents are edited to match (see `CHANGELOG.md`); the new tables and columns are created by Phase 1 migrations, not before.

### ADR-040 … ADR-050 — Contract Amendment Set 2 (pre-Phase 2)
- **Date:** 2026-11-11
- **Status:** **Accepted — owner** ("Approve all", in conversation, 2026-11-11)
- **Source:** `docs/CONTRACT_AMENDMENT_SET_2.md` (full reasoning).

| ADR | Item | Decision |
|---|---|---|
| ADR-040 | B-01 (C-03) | Actor REST for PCs moves to **Phase 2** (`GET/POST/PATCH …/actors`, `GET …/actors/:actorId`) with sheet-field allowlists, plus `submit`, `review`, `select`, `GET …/character-readiness`, `POST/DELETE …/waivers`. "Bypass" is renamed **waiver**. New allowlisted grant `characters.review` (default off) lets a co-DM review. |
| ADR-041 | B-02 (C-09) | Canonical character lifecycle: `draft`, `ready`, `pending_review`, `approved`, `changes_requested`, `rejected`, `retired`. Review OFF: draft → ready (eligible). Review ON: draft → pending_review → approved (eligible) / changes_requested / rejected. UI "Awaiting Approval" = `pending_review`. |
| ADR-042 | B-03 (G-01) | Readiness is server-only data: `actors.creation_status`, `actors.creation_profile`, `actors.submitted_revision`; append-only `character_reviews`; `character_waivers` (scoped, expiring, revocable); `campaign_members.selected_actor_id` with a same-campaign composite FK. Never writable through PATCH or socket payloads. |
| ADR-043 | B-04 (G-04) | New table `asset_upload_intents` (ASSET_STORAGE §7.3): intent → private direct upload → server-verified confirm creating exactly one `assets` row; report-first cleanup of expired intents. |
| ADR-044 | B-05 (C-07) | A simple `scene_objects` table is created in Phase 2 (M2) and extended in Phase 5 (M5). |
| ADR-045 | B-06 (C-08) | The `game_sessions` **table** is created in Phase 2 (M2) so `game_events.game_session_id` can reference it (nullable); session workflow/UI stays Phase 4. |
| ADR-046 | D-1 (OPEN-002) | DM approval of new PCs is a per-campaign switch, **default OFF** (the existing `settings.characters.approvalRequired`). |
| ADR-047 | D-2 (NEW-C) | Token positions are stored as the **center** in grid units, `positionAnchorVersion = 1` (1×1 in cell (2,3) → (2.5, 3.5); 2×2 over cells 2–3 × 3–4 → (3, 4)); the same pure shared functions snap/convert in browser and server. |
| ADR-048 | D-3 (NEW-D) | Phases 2–3: fog is drawn over a player-safe map image; truly secret areas need spoiler-safe art or a separate scene (stated in the DM upload UI). Hidden tokens/objects are never sent to unauthorized viewers. Tiled/server-masked secrecy deferred (revisit Phase 5). |
| ADR-049 | D-4 (NEW-E) | Other players and spectators see a **published summary** of a PC (name, portrait, health band — never exact numbers); the full sheet is visible to its owner, the DM and a co-DM with `actor.manage_all`. |
| ADR-050 | L-1 | Add `pixi.js` 8.x (map canvas, play page only) and `sharp` (server-side image verification on upload); versions pinned in the lockfile. |

- **Consequences:** Owning documents carry an "Amendment Set 2" note; the new tables and columns are created by Phase 2 migrations, not before. `TASKS.md` gains `T2.24+` for P2-01…P2-09; existing `T2.01`…`T2.23` keep their IDs.


### ADR-051 — Campaign templates and a guided campaign builder (deferred to Phase 6)
- **Date:** 2026-11-11
- **Status:** **Accepted — owner** ("record it and move forward", in conversation, 2026-11-11)
- **Context:** The owner wants to create campaigns from a filled-out template, upload new campaigns, and possibly get AI help building them. Today a campaign holds only its name, description, settings, members, invitations, scenes and maps; NPCs, encounters, lore, quests, handouts and items arrive in Phases 3–6.
- **Decision:**
  - **Guided form, in the app:** the owner chose a guided, in-app campaign builder (not an uploaded text document).
  - **Campaign package:** one versioned file (manifest + images) used for "Import campaign", "Export / Save as template" and "New from template". The package grows with each content type.
  - **Placement:** builder, templates and import/export are delivered in **Phase 6** (P6-09), when all content types exist and alongside the planned guided character wizard and reusable templates.
  - **AI:** the optional AI campaign-building helper builds on the same form in **Phase 7** (P7-03 scope), opt-in and DM-private as AI_DM_SPEC requires.
  - **Import safety:** an import always creates a new campaign owned by the importer; content starts hidden/DM-only; images pass the same verification as uploads; nothing in a file can grant permissions or reference other campaigns. Templates hold the owner's own or openly licensed material only.
- **Consequences:**
  - No code now; Phase 2 continues as planned.
  - Phases 2–6 keep all content campaign-scoped (already the rule), so export/import slots in without schema rework.
  - A short `CAMPAIGN_TEMPLATES.md` spec (package format, versioning, builder flow) is written at the start of P6-09 for owner approval.

### ADR-052 — SRD 5.2.1 is the default rules pack (resolves OPEN-001)
- **Date:** 2026-11-11
- **Status:** **Accepted — owner.** The owner's SRD integration brief (in conversation, 2026-11-11) states: "I want to use the official D&D System Reference Document (SRD 5.2.1) as the foundation for our game." The owner then chose to schedule the brief into the existing phases rather than change direction ("lets continue").
- **Context:**
  - ADR-015 / OPEN-001 left the rules edition unselected. The architecture already reserves an `srd-5.2.1` pack (`GAME_RULES.md` §6, §12) and licensed-content tables (`DATABASE_SCHEMA.md` §5.2 `compendium_sources` / `compendium_entries`).
  - SRD 5.2.1 (the 2024 core rules) is published by Wizards of the Coast under **Creative Commons Attribution 4.0**.
- **Decision:**
  - **Default pack:** new campaigns default to the `srd-5.2.1` rules pack. Freeform (`manual-core`, `ruleset_id` NULL) stays selectable. Existing campaigns stay as they are until their DM chooses.
  - **Source:** only the SRD 5.2.1 document itself, from the official SRD page.
    - Nothing from the D&D Beyond Basic Rules, other books, app/web content, art, logos or trade dress.
    - Where the SRD is a subset (for example one subclass per class, or a limited set of species and backgrounds), the app offers exactly that subset and does not invent the rest.
  - **Attribution:** the CC-BY-4.0 attribution statement, copied verbatim from the SRD document at import time, appears:
    - on an in-app "Credits & licenses" screen;
    - on every compendium source view;
    - in campaign exports;
    - in `README.md`.
  - **Content as data:**
    - SRD content is imported by a repeatable, reviewed pipeline into structured, schema-validated entries.
    - Each entry records its kind, its source section/page reference and the pack version.
    - The data is stored in `compendium_sources` / `compendium_entries`, separate from campaign content.
    - Pack versions are immutable; campaign copies of an entry ("snapshots") survive pack updates.
  - **Engine vs. content:**
    - The mechanics live in `@vtt/game-engine` as generic primitives (dice, modifiers, resources, turns, conditions) plus an `srd-5.2.1` module, so other rulesets can be added later.
    - Unsupported rules return "unsupported"; they are never improvised. The DM can always override, and overrides are audited.
  - **Automated vs. DM-decided:**
    - **Calculated by the server:** ability modifiers, proficiency bonus, checks/saves/attack rolls, spell save DC and attack bonus, spell slots by class level, HP on level-up, initiative order, death saves, rests, condition tracking.
    - **Advisory, with the DM deciding:** condition effects, cover, situational advantage and similar rulings.
    - Anything requiring judgement stays a DM decision with tooling to support it.
  - **Character creation:** choosing an SRD species, class and background, with derived stats, is part of the Phase 3 sheet. The full step-by-step wizard stays optional in P6-02.
  - **Starter campaign:** one **original** starter campaign built on SRD content (no published adventures), shipped as a campaign package (P6-10). A small seeded version may be used earlier as a test fixture.
  - **Order of work:** the brief's items are scheduled into the phases (P3-10, P4-08, P6-10 plus scope notes) and **not** built ahead of the current phase. CLAUDE.md phase gating still applies.
- **Consequences:**
  - **OPEN-001 is resolved.**
  - **OPEN-010 is narrowed** to "SRD 5.2.1 content only".
  - **OPEN-004 stays open:** the SRD offers several ability-score methods, and a per-campaign default is still needed before P6-02.
  - **New work packages:**
    - **P3-10:** SRD 5.2.1 content pack (pipeline, validation, provenance, attribution, read API).
    - **P4-08:** story structure and world state (chapters/arcs, branching choices and consequences, connected locations, NPC relationships, secrets and traps, campaign world-state flags).
    - **P6-10:** original starter campaign.
  - Phase 3 exit criteria now name the SRD pack instead of "pending a chosen ruleset".
  - `GAME_RULES.md`, `DATABASE_SCHEMA.md` (story/world-state tables) and `CHARACTER_SHEETS.md` are updated when their work packages start, one file at a time.
  - **Verify at import:** the exact attribution wording and the SRD version/date.

---

## 4. Pending owner decisions — do not invent answers

| ID | Question | Current safe default / treatment | Needed before |
|---|---|---|---|
| ~~OPEN-001~~ **Resolved — ADR-052 (SRD 5.2.1)** | Which ruleset/edition should be the default: 2014, 2024, SRD-compatible custom, or edition-neutral? | Versioned rule packs; edition-neutral manual entry; no edition-specific automation assumed. | Implementing edition-bound character calculations, spells, advancement or challenge ratings. |
| ~~OPEN-002~~ **Resolved — ADR-046** | Is DM approval mandatory for every new PC, or configurable per campaign? | Configurable, default **not requiring review** unless enabled by DM; completed and selected PC still required. | Shipping Phase 2 onboarding UI/settings. |
| **OPEN-003** | May co-DMs edit rules and approve PCs by default? | **No** broad default grants; owner DM explicitly delegates. | Phase 1/2 permissions and rule admin UI. |
| **OPEN-004** | Which playable character creation methods should be the guided wizard's default (standard array, point buy, roll, manual)? | Allow basic **manual entry** first; defer mechanical point-buy/generation until selected ruleset. | Phase 6 guided builder and edition-specific checks. |
| **OPEN-005** | Which gameplay settings can change while a combat encounter is active? | Preview, confirmation, and postponement of high-risk changes. | Advanced settings/turn enforcement. |
| **OPEN-006** | Which real-time voice/video provider account and service tier will the owner use? | Mock or opt-in test configuration locally; do not provision/bill automatically. | Live AV validation and approved Railway release. |
| **OPEN-007** | Which Git host/repository URL and visibility should be used? | Local-only Git, no remote push or credentials yet. | Phase 8 Gate B after approval. |
| **OPEN-008** | Specific Railway project, team, custom domains, environment budgets and secret values? | No Railway resources, paid services or production credentials during local work. | Phase 8 Gates C/D with separate approvals. |
| **OPEN-009** | Optional AI provider, model, price ceiling and data-sharing policy? | Disabled/local deterministic mock only. | Optional real provider during Phase 7, if owner opts in. |
| **OPEN-010** (narrowed by ADR-052: SRD 5.2.1 content only) | How much of the advanced 2024 character-sheet content may be mirrored through available rule licenses? | Implement **functional data fields** with an original interface; require lawful source content. | Official rules/compendium packaging and publishing. |

**Do not interrupt Phase 0** for these pending choices unless a current task genuinely depends on one. For that task, surface the specific question and document any approved response as a new decision.

## 5. Cross-document follow-ups (not automatically authorized edits)

This section records known alignment items. **Nothing here instructs Claude to modify another file without an owner request.**

1. **Character onboarding:** `MASTER_PLAN.md` v1.2, `PHASES.md` v1.2, `TASKS.md` v1.2, and `CHARACTER_SHEETS.md` already incorporate the Phase 2/3/6 split. During future API/schema/realtime implementation, verify that new readiness/approval/selection/waiver persistence and endpoints are formally reconciled with `DATABASE_SCHEMA.md`, `API_CONTRACTS.md`, `AUTH_AND_PERMISSIONS.md`, and `REALTIME_PROTOCOL.md` before adding hidden columns/events.
2. **Configurable rules:** `GAME_RULES.md` describes proposed nested campaign settings and future publication events; do not claim the proposal is an existing database column or socket event. Changes require approved contract revisions.
3. **Local-first deployment:** The authoritative current direction is **local work first**, not Railway provisioning in Phase 0. If any old text suggests early hosted setup, treat it as stale and propose one-file-at-a-time correction.
4. **No standalone security doc:** Keep necessary permissions/security acceptance tests in existing documents. Do not create `SECURITY.md` as part of the final planned ZIP.
5. **Character-sheet PDF:** Retain the supplied PDF as a *design/input reference*, not an automatically distributable project source or permission to copy branded sheet artwork.
6. **Final documentation inventory:** After this `DECISIONS.md`, only `CHANGELOG.md` remains of the currently planned **19 Markdown specification files**. Count only distinct latest-version Markdown filenames; revised files do not add to the count. Package files into a ZIP **only when the owner asks**; do not include stale duplicate versions, secrets, private user-content uploads or large reference PDFs by default.

## 6. Decision review procedure for Claude

Use this checklist when a development task encounters an ambiguity:

1. Identify the current `PHASES.md` phase and `TASKS.md` task ID.
2. Consult the *specific* owning domain spec before implementing.
3. Search this register for an existing ADR; distinguish accepted vs proposed vs open.
4. If there is a genuine conflict, describe the exact mismatch and likely consequences.
5. If the change affects owner preferences, money, hosting, permissions, data loss, or feature scope, obtain explicit owner approval before implementation.
6. Record any approved decision as a new ADR and link it in the relevant specification at the owner's requested documentation step.
7. Test the actual implementation; document test evidence separately from decision approval.
8. Keep `TASKS.md` checkboxes unchecked for unverified work and record version/file changes in `CHANGELOG.md` once that document exists.

## 7. Current checkpoint

- **Planning:** `DECISIONS.md` drafted. No product code, database schema, local tests, Git remote, Railway resources, or deployments are claimed complete by this file.
- **Next implementation starting point:** Phase 0 / `P0-01`, following the owner's instruction and the active `TASKS.md` checklist.
- **Next planned Markdown file:** `CHANGELOG.md` (a separate future task).
- **Release gates:** Owner approval required individually before Git remote push, Railway staging and Railway production.

---

*End of `DECISIONS.md`. This register records the project's documented choices as of 2026-11-09; it does not imply that any specified component has been built.*
