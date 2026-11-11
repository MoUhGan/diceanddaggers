# CHANGELOG.md — Custom D&D Virtual Tabletop

> **Document version:** 1.0  
> **Prepared:** 2026-11-09  
> **Status:** Planning/documentation history only  
> **Maintainer:** Project owner, with Claude / Claude Code during implementation  
> **Deployment:** Local development first; remote Git push and Railway deployments only after separate owner approvals  
> **Database:** Docker PostgreSQL locally; **Railway PostgreSQL** in approved staging and production  
> **No Supabase**

## 1. Purpose

This changelog records **changes to project documents, decisions, and eventually verified code releases** for the private, friends-only D&D-style Virtual Tabletop (VTT).

As of the date above, the project is in **planning**. Writing a specification does **not** mean the described feature has been implemented, tested, committed, pushed, or deployed.

Use this file with:

- [`DECISIONS.md`](./DECISIONS.md) — *why* decisions were made and which choices remain open.
- [`PHASES.md`](./PHASES.md) — authoritative phase sequence and exit gates.
- [`TASKS.md`](./TASKS.md) — task IDs and **evidence-backed** completion state.
- [`MASTER_PLAN.md`](./MASTER_PLAN.md) — full product scope and player journey.
- [`CLAUDE.md`](./CLAUDE.md) — rules Claude follows while working.
- Domain specifications such as `CHARACTER_SHEETS.md`, `GAME_RULES.md`, and `REALTIME_PROTOCOL.md` for detailed contracts.

**Interpretation:** Unless a change is explicitly marked **Implemented** with evidence, it is **Documented / Planned** only.

## 2. Change-entry conventions

Use these categories for future entries:

| Category | What it means |
|---|---|
| **Added — documentation** | A new design/specification file was created. |
| **Changed — documentation** | A previously written document was revised. |
| **Decision** | An owner-approved or baseline choice is recorded in `DECISIONS.md`. |
| **Implemented** | Actual code or migrations were created and reviewed. Cite specific task IDs and commits. |
| **Verified** | Tests, migrations, restore checks, or acceptance criteria genuinely ran and passed. Include evidence. |
| **Fixed** | An observed defect was repaired; name the failing and passing tests. |
| **Released** | A real, approved Git/Railway promotion occurred. Include environment and commit SHA. |
| **Deprecated / Removed** | Functionality or a document was intentionally retired; link the approval. |

Rules:

1. Keep an **Unreleased** section at the top for pending future work.
2. Add dated sections when work is actually completed, rather than presenting a future task as history.
3. Include a related `TASKS.md` ID for implementation entries and evidence of actual tests; use `PHASES.md` work-package IDs where applicable.
4. Give the affected Markdown filenames and versions for documentation changes.
5. Never write “deployed,” “tested,” “integrated,” or “working” unless verifiable evidence exists.
6. Never invent commit hashes, Git remotes, Railway service IDs, dates, approval, or test results.
7. Track pending choices in `DECISIONS.md`; do not turn a proposal into an accepted decision inside the changelog.
8. The owner's one-file-at-a-time documentation workflow takes precedence: update another document only when asked.

---

## 3. Unreleased — implementation and rollout

**Current checkpoint:** **Phase 0 / `P0-01` — planned starting point.** The supplied documents do **not** establish that the application has been created or that any code test has passed.

### Planned, not yet verified

- **Phases 0–7:** Build and test locally using Next.js/React, Fastify/Socket.IO, PixiJS, Docker PostgreSQL, local private S3-compatible object storage (e.g. MinIO), and other integrations as needed.
- **Phase 1:** Accounts, campaign memberships, invites and role-aware dashboards.
- **Phase 2:** First persistent/shared map **plus player character creation, draft saving, readiness checks, and eligible-character selection before live play**.
- **Phase 3:** Full editable digital character sheet and foundational dice/combat/fog interfaces.
- **Phase 4:** Journals, quests, handouts, chat and voice/video integration.
- **Phase 5:** Advanced grids, scene geometry, walls/doors, vision and dynamic lighting.
- **Phase 6:** Dungeon editor, worldbuilding, compendium, progression, party loot/shop, and optional guided character-creation wizard.
- **Phase 7:** Weather/visual effects, animated dice and the optional human-DM-controlled AI prep assistant.
- **Phase 8 Gate A:** Real, documented **local** full game-night rehearsal and release-candidate checks.
- **Phase 8 Gate B:** **After explicit approval**, push reviewed code to a Git remote.
- **Phase 8 Gate C:** **After separate approval**, deploy Railway **staging** with its own PostgreSQL database and private bucket.
- **Phase 8 Gate D:** **After separate approval**, deploy Railway **production** with separately isolated PostgreSQL and private storage.

**Deployment state:** No Git remote push, Railway staging, or Railway production deployment is claimed here. No application, hosted database, bucket, backup restoration, playable session, test suite result, or paid integration is claimed to exist.

### 2026-11-11 — T2.38: live-command rate limits

**Status:** Implemented and verified (LOCAL). T2.38 is complete.
**Files changed:**
- New: `apps/game-api/src/realtime/rate-limits.ts`, `rate-limits.test.ts`, `rate-limits.int.test.ts`.
- Edited: `apps/game-api/src/realtime/{live-rooms,socket-server}.ts`, `apps/game-api/src/test-support/live-harness.ts`.
- Docs: `REALTIME_PROTOCOL.md` §11.2, `TASKS.md`.

**Migrations:** none.
**Verification:** format, lint and typecheck exit 0. Unit 242, integration 284, E2E 49 — all passed. Three mutation checks were each caught.
**Git commit:** local only; not pushed.

### 2026-11-11 — T2.37: presence (and a T2.36 reconnect-timing fix)

**Status:** Implemented and verified (LOCAL). T2.37 is complete.
**Files changed:**
- New:
  - `apps/game-api/src/live/{presence,presence.test,last-seen}.ts`, `apps/game-api/src/realtime/presence.int.test.ts`.
  - `apps/web/src/app/campaigns/[id]/play/party.tsx`, `apps/web/src/features/live/reconnect-timing.ts`, `tests/e2e/presence.spec.ts`.
- Edited:
  - `packages/shared/src/realtime.ts`.
  - `apps/game-api/src/realtime/{live-rooms,socket-server}.ts`, `apps/game-api/src/server.ts`, `apps/game-api/src/test-support/live-harness.ts`.
  - `apps/web/src/features/live/{use-campaign-live,reliable-command,reliable-command.test}.ts`, `apps/web/src/lib/game-socket.ts`, `apps/web/src/app/campaigns/[id]/play/live-table.tsx`, `apps/web/src/app/globals.css`.
- Docs: `REALTIME_PROTOCOL.md` §10.2 and §10.4, `TASKS.md`.

**Fix:** a move made while offline could be dropped with "Lost connection" although the connection came back. A hanging connect attempt (20 s default) outlasted the 20 s hold. The connect timeout is now 8 s and the hold 45 s.
**Migrations:** none (uses the existing `campaign_members.last_seen_at`).
**Verification:** format, lint and typecheck exit 0. Unit 234, integration 277, E2E 49 — all passed. The reconnect E2E passed 6 of 6 under repetition after the fix (3 of 6 failed before it).
**Git commit:** local only; not pushed.

### 2026-11-11 — T2.36: reconnect and restart

**Status:** Implemented and verified (LOCAL). T2.36 is complete.
**Files changed:**
- New: `apps/web/src/features/live/reliable-command{,.test}.ts`, `apps/game-api/src/realtime/reconnect.int.test.ts`, `apps/game-api/src/test-support/live-restart.int.test.ts`, `tests/e2e/reconnect.spec.ts`.
- Edited:
  - `apps/web/src/features/live/use-campaign-live.ts`, `apps/web/src/app/campaigns/[id]/play/live-table.tsx`.
  - `apps/game-api/src/test-support/{scenario,persistence-drill}.ts`.
- Docs: `REALTIME_PROTOCOL.md` §10.2, `TASKS.md`.

**Migrations:** none.
**Verification:** format, lint and typecheck exit 0. Unit 220, integration 269, E2E 48 — all passed. The PostgreSQL restart drill (run `85958f1c`) passed with 30/30 views identical after a real service restart.
**Git commit:** local only; not pushed.

### 2026-11-11 — T2.35 part 2: map objects and layer locks on the live table (UI)

**Status:** Implemented and verified (LOCAL). T2.35 is complete.
**Files changed:**
- New: `apps/web/src/app/campaigns/[id]/play/map-objects.tsx` and `tests/e2e/layers.spec.ts`.
- Edited:
  - `packages/map-renderer/src/{renderer,tokens,tokens.test}.ts`.
  - `apps/web/src/features/{map/map-board.tsx,live/use-campaign-live.ts}`.
  - `apps/web/src/app/campaigns/[id]/play/live-table.tsx`.
- Docs: `MAP_ENGINE.md` §12, `TASKS.md`.

**Migrations:** none.
**Verification:** format, lint and typecheck exit 0. Unit 214, integration 264, E2E 47 (1 new) — all passed.
**Git commit:** local only; not pushed.

### 2026-11-11 — T2.35 part 1: scene objects, DM-only layer secrecy, layer locks (server)

**Status:** Implemented and verified (LOCAL). T2.35 is still open: the UI is part 2.
**Files changed:**
- New:
  - `packages/shared/src/objects{,.test}.ts`.
  - `apps/game-api/src/live/object-commands.ts`.
  - `apps/game-api/src/realtime/layers.int.test.ts`.
  - `apps/game-api/src/test-support/live-harness.ts`.
- Edited:
  - `packages/shared/src/{snapshot,index}.ts`.
  - `apps/game-api/src/live/{projection,projection.test,snapshot-store,token-commands}.ts`.
  - `apps/game-api/src/realtime/commands.ts`.
- Docs: `TASKS.md` progress note.

**Migrations:** none (uses the existing `scene_objects` and `scene_layers.is_locked`).
**Verification:** format, lint and typecheck exit 0. Unit 213 (6 new), integration 264 (8 new), E2E 46 — all passed. Three mutation checks passed.
**Git commit:** local only; not pushed.

### 2026-11-11 — T2.34 part 2: tokens on the live table (UI), actor picker

**Status:** Implemented and verified (LOCAL). T2.34 is complete.
**Files changed:**
- New:
  - `packages/map-renderer/src/tokens{,.test}.ts`.
  - `packages/shared/src/actors.ts`.
  - `apps/game-api/src/actors/{actor-routes,actors.int.test}.ts`.
  - `tests/e2e/tokens.spec.ts`.
- Edited:
  - `packages/map-renderer/src/{renderer,index}.ts`.
  - `packages/shared/src/index.ts`.
  - `apps/game-api/src/app.ts`.
  - `apps/game-api/src/security/{policy.test,authorization-matrix.int.test}.ts` (27 routes).
  - `apps/web/src/features/{map/map-board.tsx,live/use-campaign-live.ts}`.
  - `apps/web/src/app/campaigns/[id]/play/live-table.tsx`.
  - `apps/web/src/app/globals.css`.
- Docs: `TASKS.md`.

**Migrations:** none.
**Verification:** format, lint and typecheck exit 0. Unit 207 (4 new), integration 256 (2 new), E2E 46 (1 new) — all passed.
**Git commit:** local only; not pushed.

### 2026-11-11 — T2.34 part 1: token commands, per-viewer token fan-out, drag preview (server)

**Status:** Implemented and verified (LOCAL). T2.34 is still open: the UI is part 2.
**Files changed:**
- New:
  - `packages/shared/src/tokens.ts`.
  - `apps/game-api/src/live/token-commands.ts`.
  - `apps/game-api/src/realtime/{commands,tokens.int.test}.ts`.
- Edited:
  - `packages/shared/src/index.ts`.
  - `apps/game-api/src/live/{projection,command-pipeline}.ts` (per-token projection helpers; audit of resource-level FORBIDDEN).
  - `apps/game-api/src/realtime/{live-rooms,socket-server,live-rooms.int.test}.ts` (registry moved; drag preview).
  - `apps/game-api/src/server.ts`.
  - `apps/game-api/package.json` + `pnpm-lock.yaml` (workspace link to `@vtt/game-engine`).
- Docs: `TASKS.md` progress note.

**Migrations:** none.
**Verification:** format, lint and typecheck exit 0. Unit 203, integration 254 (15 new), E2E 45 — all passed. Six mutation checks passed. One real ordering bug was found by a full-suite run and fixed (see `TASKS.md`).
**Git commit:** local only; not pushed.

### 2026-11-11 — T2.33 durable command pipeline

**Status:** Implemented and verified (LOCAL)
**Files changed:**
- New: `apps/game-api/src/live/command-pipeline{,.int.test}.ts`.
- Edited:
  - `apps/game-api/src/live/scene-commands.ts` (now a pipeline spec).
  - `apps/game-api/src/live/snapshot-store.ts` (returns access).
  - `apps/game-api/src/realtime/{live-rooms,socket-server}.ts` (command registry, generic per-viewer `publish`, ordered output chain).
  - `apps/game-api/src/realtime/live-rooms.int.test.ts` (+4 fan-out tests).
  - `apps/game-api/src/server.ts`.
  - `packages/shared/src/realtime.ts` (`GameAck.resourceVersion`).
- Docs: `REALTIME_PROTOCOL.md` §9.1, `TASKS.md`.

**Migrations:** none.
**Verification:** format, lint and typecheck exit 0. Unit 203, integration 239 (15 new), E2E 45 — all passed. Three mutation checks passed.
**Git commit:** local only; not pushed.

### 2026-11-11 — T2.32 socket rooms and live scene switching

**Status:** Implemented and verified (LOCAL)
**Files changed:**
- New:
  - `packages/shared/src/realtime.ts`.
  - `apps/game-api/src/realtime/live-rooms{,.int.test}.ts` and `apps/game-api/src/live/scene-commands.ts`.
  - `apps/web/src/features/live/use-campaign-live.ts` and `apps/web/src/app/campaigns/[id]/play/{page,live-table}.tsx`.
  - `tests/e2e/live-table.spec.ts`.
- Edited:
  - `packages/shared/src/index.ts`.
  - `apps/game-api/src/realtime/socket-server.ts` (`live` option, allowed events).
  - `apps/game-api/src/live/snapshot-store.ts` (returns the internal version for dedupe).
  - `apps/game-api/src/server.ts` (one shared snapshot store).
  - `apps/web/src/app/campaigns/[id]/campaign-home.tsx` ("Table" link).
- Docs: `REALTIME_PROTOCOL.md` §8.1, `TASKS.md`.

**Migrations:** none.
**Verification:** format, lint and typecheck exit 0. Unit 203, integration 224 (15 new), E2E 45 (1 new) — all passed. Two mutation checks passed.
**Git commit:** local only; not pushed.

### 2026-11-11 — T2.31 per-viewer projection and snapshot

**Status:** Implemented and verified (LOCAL)
**Files changed:**
- New: `packages/shared/src/snapshot.ts`; `apps/game-api/src/live/{projection,snapshot-store,snapshot-routes,view-cursor}.ts` with `projection.test.ts`, `view-cursor.test.ts`, `snapshot.int.test.ts`; `apps/game-api/src/test-support/secret-canary{,.test}.ts`.
- Edited: `packages/shared/src/index.ts`; `apps/game-api/src/{app,server}.ts`; `apps/game-api/src/scenes/scene-store.ts` (row helpers exported); `apps/game-api/src/test-support/full-app.ts`; `apps/game-api/src/security/{policy.test,authorization-matrix.int.test}.ts` (26 routes).
- Docs: `API_CONTRACTS.md` §6.1, `TASKS.md`.

**Migrations:** none.
**Verification:** format, lint and typecheck exit 0. Unit 203 (17 new), integration 209 (13 new), E2E 44 — all passed. Two mutation checks passed.
**Git commit:** local only; not pushed.

### 2026-11-11 — Decision: SRD 5.2.1 as the default rules pack (ADR-052)

**Status:** Recorded; owner decision. Docs only — no code.
**Files changed:**
- `DECISIONS.md`: ADR-052 added; ADR-015 marked superseded; OPEN-001 resolved; OPEN-010 narrowed.
- `PHASES.md`:
  - New P3-10 (SRD content pack, first in Phase 3), P4-08 (story structure and world state) and P6-10 (original starter campaign).
  - Scope notes on P3-01 and P6-04; Phase 3 exit criterion and instruction 10 updated.
- `TASKS.md`: future-phase rows, T2.04 note and the content-rights item.
- `GAME_RULES.md`: header edition line.

**Git commit:** local only; not pushed.

### 2026-11-11 — T2.30 PixiJS map renderer (`@vtt/map-renderer`)

**Status:** Implemented and verified (LOCAL)
**Files changed:**
- New package: `packages/map-renderer/{package.json,tsconfig.json,src/index.ts,src/browser.ts,src/camera.ts,src/grid-lines.ts,src/renderer.ts,src/camera.test.ts}`. New dependency `pixi.js` 8.22.0; see `pnpm-lock.yaml`.
- New web files: `apps/web/src/features/map/map-board.tsx` and `apps/web/src/app/campaigns/[id]/scenes/[sceneId]/{page,scene-map-view}.tsx`.
- Edited web files: `apps/web/src/app/campaigns/[id]/scenes/scene-library.tsx` (map view link), `apps/web/src/app/globals.css`, `apps/web/package.json`, `apps/web/next.config.ts`.
- Tests: `tests/e2e/map-view.spec.ts` (new) and `tests/e2e/fixtures/png.ts` (adds a PNG reader).
- Docs: `MAP_ENGINE.md` §4 note, `TASKS.md`.

**Migrations:** none.
**Verification:** format, lint and typecheck exit 0. Unit 186 (12 new), integration 196, E2E 44 (2 new) — all passed. Mutation check passed.
**Git commit:** local only; not pushed.

### 2026-11-11 — T2.29 Phase 2 schema part 2 (actors, tokens, live tables)

**Status:** Implemented and verified (LOCAL)
**Files changed:**
- New: `packages/db/src/schema/{characters,membership,live}.ts`, `packages/db/drizzle/0005_phase2_actors_tokens_live.sql` with `meta/0005_snapshot.json`, `packages/db/src/phase2b-schema.int.test.ts`.
- Edited: `packages/db/src/schema/{campaigns,index}.ts`, `packages/db/drizzle/meta/_journal.json`, `packages/db/src/migrations.int.test.ts`, `apps/game-api/src/test-support/world.ts` (cleanup now also covers the new tables).
- Docs: `DATABASE_SCHEMA.md` §4.4a, `TASKS.md`.

**Migrations:** `0005_phase2_actors_tokens_live` applied to the disposable test DB and to local `vtt_dev` (after `pnpm backup`). A re-run applied nothing.
**Verification:** format, lint and typecheck exit 0. Unit 174, integration 196 (db 37, of which 12 are new: 11 schema-rule tests and 1 populated 0004→0005 upgrade; web 9; game-api 150), E2E 42 — all passed.

**Fix:** `DATABASE_SCHEMA.md` contained a 223-line duplicated copy of its own beginning, introduced by a script error in the T2.24 commit (a98e5cd).
- Removed it.
- The result differs from the pre-T2.24 version only by the added §4.3a/§4.4a notes.
- Other `.md`/`.ts` files were scanned and are unaffected.

**Git commit:** local only; not pushed.

### 2026-11-11 — T2.28 shared grid math (`@vtt/game-engine`)

**Status:** Implemented and verified (LOCAL)
**Files changed:** `packages/game-engine/{package.json,tsconfig.json,src/index.ts,src/grid.ts,src/grid.test.ts}` (new; no new dependencies), `MAP_ENGINE.md` §5.3 note, `TASKS.md`.
**Migrations:** none.
**Verification:** lint/format/typecheck exit 0; unit 174 (12 new); mutation check passed. Integration/E2E not rerun (no app code changed).
**Git commit:** local only; not pushed.

### 2026-11-11 — Decision: campaign templates and guided builder (ADR-051)

**Status:** Recorded; owner-approved deferral — no code.
**Files changed:** `DECISIONS.md` (ADR-051), `PHASES.md` (new P6-09; P7-03 scope note), `TASKS.md` (Phase 6 checkpoint row).
**Git commit:** local only; not pushed.

### 2026-11-11 — T2.27 DM scene library page (milestone 2A complete)

**Status:** Implemented and verified (LOCAL); milestone 2A (assets and scenes) complete — owner demo available
**Files changed:** `apps/web/src/lib/upload.ts` (new), `apps/web/src/app/campaigns/[id]/scenes/{page,scene-library,map-preview}.tsx` (new), `apps/web/src/app/campaigns/[id]/campaign-home.tsx` (Scenes link), `apps/web/src/app/globals.css`, `packages/shared/src/campaigns.ts` + `apps/game-api/src/campaigns/campaign-routes.ts` (`canManageScenes`), `tests/e2e/{scenes.spec,fixtures/png}.ts` (new), `TASKS.md`.
**Migrations:** none.
**Verification:** lint/format/typecheck exit 0; unit 162; integration 184; E2E 42.
**Git commit:** local only; not pushed.

### 2026-11-11 — T2.26 scene REST (create, list, edit, archive)

**Status:** Implemented and verified (LOCAL)
**Files changed:** `packages/shared/src/{scenes,index}.ts`, `apps/game-api/src/scenes/{scene-store,scene-routes,scenes.int.test}.ts` (new), `apps/game-api/src/security/{capabilities,policy.test,authorization-matrix.int.test}.ts`, `apps/game-api/src/{app,server}.ts`, `apps/game-api/src/test-support/{full-app,world}.ts`, `API_CONTRACTS.md` §6 note, `TASKS.md`.
**Migrations:** none (uses 0004).
**Verification:** lint/format/typecheck exit 0; unit 162; integration 184; E2E 39.
**Git commit:** local only; not pushed.

### 2026-11-11 — T2.25 private uploads (intent → direct upload → verified confirm) and reads

**Status:** Implemented and verified (LOCAL)
**Files changed:** `packages/shared/src/{assets,index}.ts`, `apps/game-api/src/assets/{asset-service,asset-routes,verify-upload,verify-upload.test,assets.int.test}.ts` (new), `apps/game-api/src/security/{capabilities,policy.test,authorization-matrix.int.test}.ts`, `apps/game-api/src/{app,server}.ts`, `apps/game-api/src/test-support/full-app.ts`, `apps/game-api/src/ops/cli.ts` (`uploads-cleanup`), `apps/game-api/package.json` (+`sharp`), root `package.json` (`uploads:cleanup`), `API_CONTRACTS.md` §7 note, `ASSET_STORAGE.md` (CORS finding), `README.md`, `TASKS.md`.
**Migrations:** none (uses 0004).
**Verification:** lint/format/typecheck exit 0; unit 181; integration 174; E2E 39.
**Git commit:** local only; not pushed.

### 2026-11-11 — T2.24 Phase 2 schema part 1 (assets, uploads, scenes, layers, objects, sessions)

**Status:** Implemented and verified (LOCAL)
**Files changed:** `packages/db/src/schema/{scenes,state,campaigns,index}.ts`, `packages/db/drizzle/0004_phase2_assets_scenes.sql` + meta, `packages/db/src/{phase2-schema.int.test,migrations.int.test}.ts`, `DATABASE_SCHEMA.md` §4.3a, `TASKS.md`.
**Migrations:** `0004_phase2_assets_scenes` — test DB (fresh + populated upgrade) and **dev DB** (after a backup); re-run is a no-op.
**Verification:** lint/format/typecheck exit 0; unit 156; integration 159; E2E 39.
**Git commit:** local only; not pushed.

### 2026-11-11 — Contract Amendment Set 2 approved; Phase 2 planned

**Status:** Owner approved Set 2 ("Approve all") — ADR-040…ADR-050 recorded in `DECISIONS.md`.
**Files changed:** `docs/CONTRACT_AMENDMENT_SET_2.md` (approved), `DECISIONS.md` (ADRs; OPEN-002 resolved), Amendment Set 2 notes in `API_CONTRACTS.md`, `CHARACTER_SHEETS.md` (×2), `DATABASE_SCHEMA.md` (M2/M4/M5), `ASSET_STORAGE.md`, `MAP_ENGINE.md`, `AUTH_AND_PERMISSIONS.md` (×2), `TEST_PLAN.md` (FX-08), `UI_UX_SPEC.md`; `TASKS.md` §4B (Phase 2 active, T2.24–T2.39 added, T2.01–T2.23 activated).
**Code:** none.
**Git commit:** local only; not pushed.

### 2026-11-11 — Phase 1 VERIFIED (owner approved)

**Status:** Owner ran the two-browser demo locally and approved Phase 1; Phase 2 authorized (local only).
**Files changed:** `docs/PHASE1_GATE.md` (approval), `PHASES.md` (Phase 1 VERIFIED, current phase 2), `TASKS.md` (T1.21 checked).
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.21 Phase 1 gate prepared (awaiting owner approval)

**Status:** Evidence prepared; owner demo and approval pending
**Files changed:** `docs/PHASE1_GATE.md` (new), `PHASES.md` (Phase 1 items ticked, status IN PROGRESS awaiting approval), `TASKS.md`.
**Checks:** dev smoke (`pnpm dev` → API ready, web 200), dev DB migrations current.
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.20 concurrency and persistence

**Status:** Implemented and verified (LOCAL)
**Files changed:** `apps/game-api/src/test-support/{scenario,server-process,persistence.int.test,persistence-drill}.ts` (new), `apps/game-api/src/test-support/world.ts` (`save`/`restoreWorld`/`newSession`), `apps/game-api/package.json` + root `package.json` (`drill:persistence`), `README.md`, `TASKS.md`.
**Drill result:** PostgreSQL restarted (start time moved), 25/25 views identical — PASS.
**Migrations:** none.
**Verification:** lint/format/typecheck exit 0; unit 156; integration 146; E2E 39 (includes production build).
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.19 Phase 1 authorization matrix

**Status:** Implemented and verified (LOCAL)
**Files changed:** `apps/game-api/src/security/authorization-matrix.int.test.ts` (new), `AUTH_AND_PERMISSIONS.md` §13.2 (16 verified items ticked with evidence), `TASKS.md`.
**Migrations:** none.
**Verification:** lint/format/typecheck exit 0; unit 156; integration 144 (24 new); mutation check confirms the matrix detects a broken rule.
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.18 standard fixture identities

**Status:** Implemented and verified (LOCAL)
**Files changed:** `apps/game-api/src/test-support/{world,full-app,world.int.test}.ts` (new), `eslint.config.mjs` (test-support import ban), `TASKS.md`.
**Migrations:** none.
**Verification:** lint/format/typecheck exit 0; unit 156; integration 120; build exit 0 (fixtures absent from bundle). E2E not rerun (no runtime change).
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.17 revocation and account audit

**Status:** Implemented and verified (LOCAL)
**Files changed:** `apps/game-api/src/realtime/{revocation-hub,socket-server,revocation.test,revocation.int.test}.ts`, `apps/game-api/src/security/session-lookup.ts`, `apps/game-api/src/campaigns/{campaign-routes,member-routes,redeem-routes}.ts`, `apps/game-api/src/{app,server}.ts`, `apps/web/src/lib/{account-audit,account-audit.test,account-audit.int.test,auth,game-socket}.ts`, `apps/web/src/app/realtime-status.tsx`, `apps/web/src/lib/{auth,email}.int.test.ts` (cleanup order), `tests/e2e/revocation.spec.ts` (new), `AUTH_AND_PERMISSIONS.md` §7.2, `TASKS.md`.
**Migrations:** none.
**Verification:** lint/format/typecheck exit 0; unit 154; integration 114; E2E 39 (includes production build).
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.16 shared authorization policy library

**Status:** Implemented and verified (LOCAL)
**Files changed:** `apps/game-api/src/security/{capabilities,campaign-access,resource-ancestry,route-access,policy.test}.ts` (new), `apps/game-api/src/http/params.ts` (new), `apps/game-api/src/app.ts`, `apps/game-api/src/server.ts`, `apps/game-api/src/campaigns/{campaign-routes,campaign-store,member-policy,member-store,member-routes,invite-policy,invite-store,invite-routes,redeem-routes}.ts`, `apps/game-api/src/profile/me-routes.ts`, integration/unit test setup (`accessDb`, route declarations), `AUTH_AND_PERMISSIONS.md` §7.1, `TASKS.md`.
**Behavior change:** refused (403) attempts on owner/manager routes are now always written to `audit_log` as `denied`.
**Migrations:** none.
**Verification:** lint/format/typecheck exit 0; unit 147; integration 109; E2E 38 (includes production build).
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.15 joining with an invitation

**Status:** Implemented and verified (LOCAL)
**Files changed:** `packages/shared/src/invites.ts`, `apps/game-api/src/campaigns/{redeem-routes,redeem-store,redeem.int.test}.ts` (new), `apps/game-api/src/security/attempt-limiter{,.test}.ts` (new), `apps/game-api/src/{app,server}.ts`, `apps/web/src/app/join/{page,join-flow}.tsx`, `apps/web/src/lib/pending-invite{,.test}.ts` (new), `apps/web/src/app/register/{page,register-form}.tsx` (`?next=`), `apps/web/src/app/profile/account-actions.tsx` (resend `callbackURL`), `apps/web/src/app/_components/sign-out-button.tsx`, `tests/e2e/join.spec.ts` (new), `API_CONTRACTS.md` §5.10 note, `TASKS.md`.
**Migrations:** none.
**Verification:** lint/format/typecheck exit 0; unit 133; integration 109; E2E 38 (includes production build).
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.14 invitations: create, list, revoke

**Status:** Implemented and verified (LOCAL)
**Files changed:** `packages/shared/src/{invites,index,campaigns}.ts`, `apps/game-api/src/campaigns/{invite-policy,invite-store,invite-routes}.ts` (+ `invite-policy.test.ts`, `invites.int.test.ts`, new), `apps/game-api/src/campaigns/{campaign-store,campaign-routes}.ts` (`canInvite`), `apps/game-api/src/{app,server}.ts` (routes, log redaction), `apps/web/src/app/campaigns/[id]/{invite-panel,campaign-home}.tsx`, `apps/web/src/app/join/page.tsx` (placeholder), `apps/web/src/app/globals.css`, `tests/e2e/invites.spec.ts` (new), `API_CONTRACTS.md` §5.9 note, `TASKS.md`.
**Migrations:** none.
**Verification:** lint/format/typecheck exit 0; unit 127; integration 98; E2E 35 (includes production build).
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.13 campaign members: roster, roles, grants, deactivate/leave

**Status:** Implemented and verified (LOCAL)
**Files changed:** `packages/shared/src/{members,index,campaigns}.ts`, `apps/game-api/src/campaigns/{member-policy,member-store,member-routes}.ts` (+ `member-policy.test.ts`, `members.int.test.ts`, new), `apps/game-api/src/campaigns/campaign-routes.ts` (comment), `apps/game-api/src/{app,server}.ts`, `apps/web/src/app/campaigns/[id]/{member-panel,campaign-home}.tsx`, `apps/web/src/app/globals.css`, `tests/e2e/members.spec.ts` (new), `API_CONTRACTS.md` §5.1/§5.5/§5.6–§5.8 notes, `TASKS.md`.
**Migrations:** none.
**Verification:** lint/format/typecheck exit 0; unit 124; integration 86; E2E 33 (includes production build).
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.12 campaign lifecycle REST and pages

**Status:** Implemented and verified (LOCAL)
**Files changed:** `packages/shared/src/{campaigns,campaigns.test,text,me,http}.ts`, `apps/game-api/src/campaigns/{campaign-routes,campaign-store,campaign-routes.test,campaign-lifecycle.int.test}.ts`, `apps/game-api/src/http/{api-error,validation}.ts`, `apps/game-api/src/profile/me-routes.ts` (shared validation helper), `apps/web/src/lib/{game-api,campaign-labels,campaign-labels.test}.ts`, `apps/web/src/app/campaigns/{page,campaign-dashboard,campaign-card}.tsx`, `apps/web/src/app/campaigns/new/*`, `apps/web/src/app/campaigns/[id]/*`, `apps/web/src/app/globals.css`, `tests/e2e/{campaign-dashboard,campaign-lifecycle}.spec.ts`, `API_CONTRACTS.md` §5.2–§5.5 notes, `TASKS.md`.
**Migrations:** none (Phase 1 tables from `0003_phase1_campaigns`).
**Verification:** lint/format/typecheck exit 0; unit 115; integration 71; E2E 31 (includes production build).
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.11 app shell and campaign dashboard

**Status:** Implemented and verified (LOCAL)
**Files changed:** `packages/shared/src/{campaigns,index}.ts` (roles moved into `campaigns.ts`), `apps/game-api/src/campaigns/{campaign-routes,campaign-store}.ts` (+ unit and integration tests, new), `apps/game-api/src/{app,server}.ts`, `apps/game-api/src/http/api-error.ts` (400), `apps/web/src/app/layout.tsx`, `apps/web/src/app/_components/{app-shell,sign-out-button}.tsx` (new), `apps/web/src/app/campaigns/{page,campaign-dashboard,campaign-card}.tsx` (new), `apps/web/src/lib/campaign-labels.ts` (+ test), `apps/web/src/app/profile/{page,account-actions}.tsx` (sign-out moved to the shell), `apps/web/src/app/globals.css`, `tests/e2e/campaign-dashboard.spec.ts` + `tests/e2e/fixtures/db.ts` (test-DB-only seeding, guarded), `eslint.config.mjs`, root `package.json` (+`pg`, `@types/pg` dev), `packages/shared/src/me.ts` (lint fix, see below), `API_CONTRACTS.md` §5.1, `TASKS.md`.
**Correction:** the T1.10 commit (cb7f680) left one lint error (an `eslint-disable` comment displaced by Prettier, which ran after lint); fixed here.
**Migrations:** none.
**Verification:** lint/format/typecheck exit 0; unit 110; integration 57; E2E 28 (includes production build).
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.10 own profile: GET/PATCH /api/me

**Status:** Implemented and verified (LOCAL)
**Files changed:** `packages/shared/src/{me,me.test,index,http}.ts`, `apps/game-api/src/profile/{me-routes,profile-store}.ts` (+ unit and integration tests, new), `apps/game-api/src/{app,server}.ts`, `apps/game-api/src/http/api-error.ts` (safe field details), `apps/web/src/app/profile/{page,profile-settings}.tsx`, `apps/web/src/app/globals.css`, `apps/web/src/lib/profile.ts` (shared name sanitizer at sign-up), `tests/e2e/table-profile.spec.ts` (new), `API_CONTRACTS.md` §4.3, `TASKS.md`.
**Migrations:** none.
**Verification:** lint/format/typecheck exit 0; unit 103; integration 50; E2E 24.
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.09 browser token client and key rotation

**Status:** Implemented and verified (LOCAL)
**Files changed:** `apps/web/src/lib/{game-access-client,game-socket}.ts` (+ test, new), `src/app/realtime-status.tsx` (new), `src/app/{page.tsx,profile/account-actions.tsx}`, `apps/web/package.json` (+`socket.io-client`), `scripts/local/rotate-game-access-key.{mjs,d.mts}` (new), `apps/game-api/src/security/key-rotation.test.ts` (new), `tests/e2e/realtime.spec.ts` (new), `tests/tsconfig.json` (DOM lib), `eslint.config.mjs` (Node globals for scripts), root `package.json` (`keys:rotate`, `keys:retire`), `README.md`, `TASKS.md`.
**Key change (local):** signing key rotated to `local-2026-11-11-33241e29`; previous key retired after the drill.
**Verification:** lint/format/typecheck exit 0; unit 86; integration 45; E2E 21.
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.08 game-api token verification (REST + Socket.IO)

**Status:** Implemented and verified (LOCAL)
**Files changed:** `apps/game-api/src/security/{game-access,session-lookup,test-tokens}.ts` (+ tests, new), `src/http/api-error.ts` (new), `src/app.ts` (auth hook, ApiError handling), `src/realtime/socket-server.ts` (renamed from `handshake-stub.ts`; authenticated), `src/server.ts`, `apps/game-api/package.json` (+`jose`), root `package.json` (+`socket.io-client`), `tests/e2e/game-access-bridge.spec.ts` (new), `TASKS.md`.
**Verification:** lint/format/typecheck exit 0; unit 77; integration 45; E2E 20.
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.07 POST /api/game-access

**Status:** Implemented and verified (LOCAL)
**Files changed:** `apps/web/src/app/api/game-access/route.ts` (new), `src/lib/game-access.ts` (+ test, new), `src/lib/auth.ts` (exports validated env), `apps/web/package.json` (+`jose`), `tests/e2e/game-access.spec.ts` (new), `TASKS.md`.
**Verification:** lint/format/typecheck exit 0; unit 66; integration 42; E2E 19.
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.06 game-access signing keys

**Status:** Implemented and verified (LOCAL)
**Files changed:** `scripts/local/gen-game-access-key.mjs` (new), `scripts/local/bootstrap.ps1`, `scripts/ci/setup-services.sh`, `apps/game-api/src/{env,test-env,env.test,env-example.test}.ts`, `apps/web/src/lib/{server-env,server-env.test}.ts`, `apps/web/vitest.integration.config.ts`, `playwright.config.ts`, `.env.example`, `TASKS.md`.
**Verification:** lint/format/typecheck exit 0; unit 60; integration 42; E2E 15; key round-trip (sign on web / verify on game-api) and real dev start checked.
**Secrets:** private key only in `C:\vtt-data\secrets` and the git-ignored `apps/web/.env.local`; tracked-file scan 0 hits.
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.04/T1.05 account pages and protected routes

**Status:** Implemented and verified (LOCAL)
**Files changed:** `apps/web/src/app/{register,login,forgot-password,reset-password,profile,_components}/**` (new), `src/app/{layout.tsx,globals.css}`, `src/lib/{auth-client,safe-next,session,server-env,auth}.ts`, web tests (`safe-next.test.ts`, `rate-limit.int.test.ts` new), `tests/e2e/{account.spec,mailpit}.ts` (new), `playwright.config.ts`, `apps/game-api/src/ops/backup.ts`, `TASKS.md`.
**Fixed:** local backups now count rows and dump inside one exported REPEATABLE READ snapshot (`pg_dump --snapshot`); before, writes between the two steps could make a manifest disagree with its dump (surfaced by parallel integration runs).
**Verification:** lint/format/typecheck exit 0; unit 54; integration 42 (three consecutive passing runs); E2E 15.
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.03 local email (Mailpit): verification and password reset

**Status:** Implemented and verified (LOCAL)
**Files changed:** `scripts/local/{common,services,bootstrap}.ps1` (Mailpit service), `scripts/ci/setup-services.sh`, `apps/web/src/lib/{auth,mailer,server-env}.ts`, web tests (`email.int.test.ts` new), `apps/web/package.json` (+`nodemailer`), `.env.example`, `README.md`, `TASKS.md`.
**Owner-side install:** Mailpit 1.33.0 via `winget install axllent.mailpit` (user scope).
**Verification:** lint/format/typecheck exit 0; unit 51; integration 41; E2E 8.
**Git commit:** local only; not pushed.

### 2026-11-11 — T1.02 Better Auth route and profile hook

**Status:** Implemented and verified (LOCAL)
**Files changed:** `apps/web/src/app/api/auth/[...all]/route.ts` (new), `src/lib/{auth,profile,session}.ts`, web tests, `playwright.config.ts` + `tests/e2e/{global-setup,auth.spec}.ts` (E2E now on the test environment), `packages/db/src/**` (extensionless imports for Turbopack), `eslint.config.mjs`, root `package.json` (`@vtt/db` dev dependency), `TASKS.md`.
**Verification:** lint/format/typecheck exit 0; unit 49; integration 38; E2E 8 (3 new auth flows); dev DB untouched by tests.
**Git commit:** local only; not pushed.

### 2026-11-10 — Phase 1 started: task breakdown and schema (T1.01)

**Status:** Implemented and verified (LOCAL)
**Task IDs:** T1.01 (new Phase 1 task list T1.01–T1.21 in `TASKS.md` §4A)
**Files changed:** `packages/db/src/schema/campaigns.ts` (new), `src/schema/index.ts`, `drizzle/0003_phase1_campaigns.sql` + meta, `src/phase1-schema.int.test.ts` (new), `src/migrations.int.test.ts`, `apps/game-api/src/ops/recovery-drill.int.test.ts`, `DATABASE_SCHEMA.md` (§3.7a implemented constraints), `TASKS.md`.
**Data/migrations:** `0003_phase1_campaigns` — `campaigns`, `campaign_members`, `campaign_invites`, `campaign_state`, `http_idempotency_keys`, `audit_log`; applied to vtt_test (fresh + populated) and vtt_dev (applied 1, re-run 0).
**Verification:** lint/format/typecheck exit 0; unit 48; integration 38; E2E 5.
**Git commit:** local only; not pushed.

### 2026-11-10 — Phase 0 VERIFIED (LOCAL)

**Status:** Verified (LOCAL)
**Task IDs:** T0.16, T0.42, T0.43 closed — all T0.01–T0.43 now checked with evidence.
**Verification:** PostgreSQL service restarted with owner-approved elevation (start time 20:10:10 → 23:13:38 UTC); restart marker row and dev data (3 migrations, 1 ruleset) intact; `services:status` HEALTHY; API `/health/ready` 200 (database, schema, storage) without manual intervention.
**Trackers:** `PHASES.md` P0-01…P0-08 and all Phase 0 exit criteria checked; Phase 0 → VERIFIED; current phase → 1.
**Git commit:** local only; not pushed. **Railway:** none.

### 2026-11-10 — Contract Amendment Set 1 approved and applied

**Decision:** Owner approved all 12 items ("Approve all") → ADR-028…ADR-039 in `DECISIONS.md`.
**Changed — documentation:**
- A-01: `MASTER_PLAN.md` §7, `REALTIME_PROTOCOL.md` §4.1 — single issuer `POST /api/game-access` on web.
- A-02: `ARCHITECTURE.md` §6.3 (per-resource `expectedVersion`, ACK/rejection shapes aligned with `REALTIME_PROTOCOL.md` §6.2); `DATABASE_SCHEMA.md` §10.1 token-move example.
- A-03/A-04/A-05: `RAILWAY_DEPLOYMENT.md` §2.3 and §5.3 (web `BETTER_AUTH_URL`, web `DATABASE_URL` for auth only, game-access JWT variables).
- A-05/A-06/A-09: `AUTH_AND_PERMISSIONS.md` §3.1 (profile creation), §4.2 (EdDSA/`jose`, variable names, local keys), §12 (`audit_log`).
- A-07/A-08/A-09/A-12: `DATABASE_SCHEMA.md` §0.1 (PostgreSQL 17), §3.3–3.4 (`version` columns), new §3.8 `http_idempotency_keys`, §3.9 `audit_log`, §11 M1 row; `API_CONTRACTS.md` §2.5, §5.4, §5.7.
- A-10: `CLAUDE.md` §2, `PHASES.md` §6 — `SECURITY.md` references removed.
- A-11: 16 specs + `TASKS.md` — Docker/MinIO wording replaced with the native local stack (PostgreSQL 17 service, SeaweedFS, `pnpm services:*`); `CLAUDE.md` version notes v1.2. Historical records (DECISIONS, CHANGELOG, IMPLEMENTATION_PLAN, task evidence) unchanged.
- `.env.example`: game-access issuer/audience names on web; `docs/CONTRACT_AMENDMENT_SET_1.md` marked APPROVED.
**Implementation status:** none yet — the new tables/columns and the JWT bridge are Phase 1 work.

### 2026-11-10 — Contract Amendment Set 1 proposed

**Status:** Added — documentation (PROPOSED, awaiting owner review; nothing applied)
**File:** `docs/CONTRACT_AMENDMENT_SET_1.md` — 12 items (C-01, C-02, C-04, C-05, C-10, C-11/C-15, G-02, G-03, G-06, G-08, G-10, G-11) that must be settled before Phase 1, each with a recommendation, the exact owning document to edit, and proposed DDL for `http_idempotency_keys`, `audit_log` and the `version` columns.

### 2026-11-10 — P0-08 local startup verification and Phase 0 exit audit

**Status:** Implemented; verified LOCAL except the PostgreSQL service restart (owner action, admin shell)
**Phase/work package:** P0-08 (+ T0.30 closed)
**Task IDs:** T0.30, T0.38–T0.41 verified; T0.42 partial; T0.43 audit recorded, phase not yet marked complete
**Files changed:** `apps/game-api/src/realtime/handshake-stub.ts` (+ test), `src/assets/private-asset-store.ts` (+ unit and integration tests), `src/infra/{database,storage}.ts` (schema readiness probe; S3 checksum mode), `src/server.ts`, `packages/db/src/status.ts` (+ export, migration test additions), `apps/web/src/lib/{auth.int.test,server-env.test}.ts`, `apps/web/vitest*.config.ts`, `apps/web/package.json`, `eslint.config.mjs`, tsconfigs (`resolveJsonModule`), `TASKS.md` (§4 evidence table, checkpoint), `PHASES.md` (verified work packages and exit criteria only; Phase 0 IN PROGRESS).
**Summary:** Fresh-clone rehearsal passes end to end; readiness covers database, schema version and storage; labeled Socket.IO handshake stub; Better Auth local login proven on the test DB; `PrivateAssetStore` adapter with server-generated keys and capped presigned URLs.
**Fixed:** (1) the asset adapter required by the Phase 0 exit criterion was missing — built and tested; (2) AWS SDK default request checksums made presigned uploads fail (BadDigest) — set to `WHEN_REQUIRED`.
**Verification:** lint/format/typecheck exit 0; unit 48; integration 30; E2E 5; build; fresh clone: install → bootstrap → status → migrate → checks → run → health/ready/handshake all pass.
**Data/migrations:** none new.
**Open:** PostgreSQL service restart check (T0.16/T0.42) — then Phase 0 can be marked VERIFIED.
**Git commit:** local only; not pushed.
**Deployment environment:** none (local).

### 2026-11-10 — P0-07 local data protection

**Status:** Implemented and verified (LOCAL)
**Phase/work package:** P0-07
**Task IDs:** T0.33–T0.37
**Files changed:** `apps/game-api/src/ops/{common,object-store,backup,restore,reconcile,cli}.ts`, `src/ops/recovery-drill.int.test.ts`, `apps/game-api/package.json` (`ops`), root `package.json` (`backup`, `backup:test`, `backups:list`, `restore`, `restore:latest`), `scripts/local/{common,bootstrap,services}.ps1` (restore environment, restricted data folders, SeaweedFS restart on identity change, `-volume.max=0`), `scripts/ci/setup-services.sh` + `.github/workflows/ci.yml` (restore env, PostgreSQL 17 client), `docs/LOCAL_RECOVERY.md` (new), `README.md`, `TASKS.md`.
**Summary:** Two-part backups (pg_dump + object export) with checksummed manifests; restore only into an isolated `vtt_restore`/`vtt-local-restore` target with pre-restore integrity checks; report-only reconciliation; proposed recovery targets documented.
**Fixed:** SeaweedFS's default 8-volume cap prevented writes to any newly created bucket (found by the drill; would have affected the dev bucket in Phase 2).
**Verification:** drill 6/6 (backup, restore, confinement, missing/mismatched/orphan detection, guard refusals, corrupted-backup refusal); real dev backup → restore with identical counts and dev unchanged; lint/format/typecheck/test/test:integration (22)/test:e2e (5) exit 0.
**Data/migrations:** none new. New local database `vtt_restore` and bucket `vtt-local-restore` (disposable).
**Git commit:** local only; not pushed.
**Deployment environment:** none (local).

### 2026-11-10 — P0-06 quality gates

**Status:** Implemented; verified locally (remote CI pending Gate B)
**Phase/work package:** P0-06 (also closes T0.11 from P0-02)
**Task IDs:** T0.28, T0.29, T0.31, T0.32 verified; T0.30 partial (CI written, not run remotely); T0.11 verified
**Files changed:** `playwright.config.ts`, `tests/e2e/smoke.spec.ts`, `tests/tsconfig.json`, `eslint.config.mjs` (import cycles, server-only DB imports), `.github/workflows/ci.yml`, `scripts/ci/setup-services.sh`, `apps/game-api/src/app.ts` (log serializer + redaction, log stream hook), `src/server.ts` (IPC shutdown request), `src/logging.test.ts`, `src/shutdown.int.test.ts`, root `package.json` (+`@playwright/test`, `eslint-plugin-import-x`, `eslint-import-resolver-typescript`; `test:e2e`, typecheck of `tests/`), `README.md`, `TASKS.md`.
**Summary:** Real browser smoke tests, real-process graceful-shutdown test, secret-safe structured logging, import-cycle and DB-import lint rules, CI workflow mirroring the local stack.
**Verification:** install/lint/format/typecheck/test (36)/db:migrate/test:integration (16)/test:e2e (5) all exit 0; deliberate cycle and deliberate web→DB import both rejected by lint.
**Data/migrations:** none new.
**Git commit:** local only; not pushed.
**Deployment environment:** none (local).

### 2026-11-10 — P0-05 database foundation

**Status:** Implemented and verified (LOCAL)
**Phase/work package:** P0-05
**Task IDs:** T0.22–T0.27
**Files changed:** `packages/db/*` (package, `drizzle.config.ts`, `src/index.ts`, `src/schema/{auth,core,index}.ts`, `src/migrate.ts`, `src/migrate-cli.ts`, tests, vitest configs, `drizzle/0000–0002` + meta), `apps/web/src/lib/{auth,server-env}.ts`, `apps/web/package.json` (+`better-auth`, `auth` CLI, `@vtt/db`), `apps/web/next.config.ts`, `apps/game-api` (`@vtt/db`, `infra/database.ts`, `infra/db-access.int.test.ts`), `scripts/local/{common,bootstrap}.ps1` (Better Auth secret, `apps/web/.env.local`), root `package.json` (`db:*`, `auth:generate`), `.prettierignore`, `README.md`, `DECISIONS.md` (ADR-027), `TASKS.md`.
**Summary:** Drizzle + Better Auth 1.7.16 (generated auth schema), `profiles` and `rulesets` tables, `manual-core@1` seed, serialized forward-only migration runner.
**Data/migrations:** `0000_better_auth`, `0001_profiles_rulesets`, `0002_seed_manual_core_ruleset` — applied to local `vtt_dev` (3 applied, re-run 0) and repeatedly to disposable `vtt_test` (fresh + populated-upgrade tests). No hosted database.
**Verification:** typecheck/lint/format/build exit 0; unit 32; integration 15 (migrations 4, infra 8, DB access 3); live `/health/ready` 200; browser bundle 0 secret hits.
**Git commit:** local only; not pushed.
**Deployment environment:** none (local).

### 2026-11-10 — P0-04 environment safety

**Status:** Implemented and verified (LOCAL)
**Phase/work package:** P0-04
**Task IDs:** T0.17–T0.21
**Files changed:** `.env.example` (new), `.gitignore`, `apps/game-api/src/env.ts` (WEB_ORIGIN loopback/https guard, exported key lists), `src/app.ts` (nosniff + private/no-store), `src/env.test.ts`, `src/env-example.test.ts` (new), `src/app.test.ts`, `apps/web/next.config.ts` (security headers), `README.md`, `TASKS.md`.
**Summary:** Placeholder-only env template kept in sync by tests; canonical local origin `http://localhost:3000`; startup refuses missing, malformed or non-local config naming variables only; baseline security headers on web and API; cookie/session and later HTTPS defaults documented. Decisions C-04/C-05 (Better Auth on web) reflected in the template.
**Verification:** lint/typecheck/test (30)/format/build/test:integration (8) exit 0; live failure runs; live header/CORS checks; browser-bundle and full-history secret scans with 0 real hits.
**Data/migrations:** none.
**Git commit:** local only; not pushed.
**Deployment environment:** none (local).

### 2026-11-10 — P0-03 local infrastructure (no Docker)

**Status:** Implemented; mostly verified (LOCAL)
**Phase/work package:** P0-03
**Task IDs:** T0.12–T0.15 verified; T0.16 partial (PostgreSQL service restart needs an elevated shell)
**Files changed:** `scripts/local/common.ps1`, `bootstrap.ps1`, `services.ps1`, `reset-test.ps1` (stand-ins for the planned `docker-compose.yml` / `scripts/dev-services` + `bootstrap-local`, ADR-023/026); root `package.json` (`services:*`, `test:integration`); `apps/game-api`: `src/env.ts` (DB/S3 config + loopback guard), `src/infra/database.ts`, `src/infra/storage.ts`, `src/server.ts` (readiness probes), `src/env.test.ts`, `src/test-env.ts`, `src/test-integration-guard.ts`, `src/infra/local-infra.int.test.ts`, `vitest.config.ts`, `vitest.integration.config.ts`, `package.json` (+`pg`, `@aws-sdk/client-s3`, `@types/pg`); `README.md`; `TASKS.md`.
**Summary:** Least-privilege `vtt_dev_app`/`vtt_test_app` roles each confined to their own database; private `vtt-local-dev`/`vtt-local-test` buckets with per-bucket S3 keys, no anonymous identity, JWT-protected filer/volume ports; loopback-only binding; guarded test-only reset; API readiness checks DB + storage.
**Verification:** unit 15/15, integration 8/8 (AS-01, AS-02, AS-20, DB isolation), typecheck/lint/format/build exit 0; live `/health/ready` 200 (503 with store stopped); SeaweedFS restart preserved object + row.
**Data/migrations:** none (no schema yet; P0-05).
**Git commit:** local only; not pushed.
**Deployment environment:** none (local).

### 2026-11-10 — P0-02 base web app and game API

**Status:** Implemented; mostly verified (LOCAL)
**Phase/work package:** P0-02
**Task IDs:** T0.07–T0.10 verified; T0.11 partial (real-signal shutdown + browser render pending P0-06)
**Files changed:** `apps/web/*` (Next.js app), `apps/game-api/*` (Fastify app, env, server, tests, tsup), `packages/shared/src/http.ts` (+tests), root `dev` script, `pnpm-workspace.yaml` (`allowBuilds: esbuild`), `.gitignore`/`.prettierignore` (`next-env.d.ts`).
**Verification:** lint 0, typecheck 0 (web via `next typegen` from clean state), test 0 (18/18), build 0 (web + game-api), format:check 0; live run of built apps against localhost.
**Data/migrations:** none.
**Git commit:** local only; not pushed.
**Deployment environment:** none (local).

### 2026-11-10 — Local services installed

**Status:** Documentation of environment (LOCAL) — PostgreSQL 17.11 service (localhost only), SeaweedFS 4.52 (MinIO unavailable). See ADR-026.

### 2026-11-10 — P0-01 repository structure

**Status:** Verified (LOCAL)
**Phase/work package:** P0-01
**Task IDs:** T0.01–T0.06
**Files changed:** root workspace config (`package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `tsconfig.base.json`, `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore`, `.gitignore`, `.gitattributes`, `.editorconfig`, `.node-version`), `README.md`, `packages/shared/*`, placeholder manifests for `apps/web`, `apps/game-api`, `packages/db`, `docs/README.md`; `IMPLEMENTATION_PLAN.md` added; `DECISIONS.md` ADR-023–025; `TASKS.md` T0.01–T0.06.
**Summary:** pnpm monorepo with strict TypeScript, ESLint, Prettier, Vitest; specs moved to repo root; owner reference PDF/ZIP git-ignored.
**Verification:** install (frozen lockfile), lint, typecheck, test (3/3), format:check all exit 0; negative lint/typecheck check fails as expected.
**Data/migrations:** none.
**Owner approval:** Plan approved; no-Docker decision (ADR-023).
**Git commit:** local only, `main`; not pushed.
**Deployment environment:** none (local).

---

## 4. 2026-11-09 — Planning and documentation milestones

The following is the **order of major design/documentation changes reflected in the planning conversation**. They are not software release events. All entries are **documentation only**, except owner decisions expressly labeled as such.

### 4.1 Initial product plan and persistent campaign foundation

**Added — documentation:**

- `MASTER_PLAN.md` — Selected feature scope, implementation milestones, private multiplayer campaigns, DM/player experiences, maps, characters, dice, combat and optional extras.
- `DATABASE_SCHEMA.md` — Proposed PostgreSQL persistence for campaigns, users/roles, actors, sessions, scenes/maps, tokens, gameplay records, and related content.
- `PHASES.md` — Phase-oriented, gated development sequence.
- `CLAUDE.md` — Claude Code execution guardrails, sources of authority, tests and handoff practices.
- `TASKS.md` — Work-package checklist and task tracking; checkbox status requires real evidence.

**Decision:** The platform is a **private, recurring game for friends**, with a Dungeon Master and invited players, not a public SaaS marketplace. The owner-selected features stay in scope even when delivered in later phases. See `DECISIONS.md` ADR-001, ADR-002 and ADR-022.

**Implementation status:** No app or database implementation implied by these planning files.

### 4.2 Hosting decision revised: local-first development; Railway at release

**Decision / supersession:** The early idea to configure Railway while setting up Phase 0 was replaced by the owner's explicit instruction to **build and test everything locally first**, then seek approval for remote Git push and subsequent Railway deployment. Supabase is excluded altogether. See `DECISIONS.md` ADR-003, ADR-004 and ADR-005.

**Added — documentation:**

- `RAILWAY_DEPLOYMENT.md` **v1.0** — Local development, controlled Git promotion, Railway staging/production deployment, PostgreSQL, private buckets, migrations and operational recovery guidance.

**Changed — documentation:**

- `PHASES.md` **v1.1** — Moved hosted provisioning to Phase 8 and introduced local-first gates.
- `TASKS.md` **v1.1** — Replaced early hosted setup tasks with local infrastructure equivalents; retained traceability for moved work.
- `CLAUDE.md` **v1.1** — Required local tests and owner approvals before Git/Railway actions.
- `MASTER_PLAN.md` **v1.1** — Aligned overall plan with local-first release sequence.
- `DATABASE_SCHEMA.md` **v1.1** — Documented Docker PostgreSQL locally and Railway PostgreSQL at the approved release stages, preserving the conceptual schema.

**Current technical boundary:** Docker PostgreSQL and local S3-compatible storage (MinIO proposed) during development; **Railway PostgreSQL and private Railway Buckets** only for approved hosted environments. Drizzle migrations are proposed to run consistently across environments.

**Implementation status:** Documentation alignment only; no hosted resources or actual migrations claimed.

### 4.3 Detailed application, permissions and communication contracts

**Added — documentation (v1.0 each):**

- `ARCHITECTURE.md` — Next.js `web`, Fastify `game-api`, TypeScript/shared packages, authoritative state and persistence boundaries.
- `AUTH_AND_PERMISSIONS.md` — Better Auth, campaign roles (DM, co-DM, player, spectator), invites, character ownership and private DM information.
- `REALTIME_PROTOCOL.md` — Socket.IO messages, acknowledgments, live state changes, reconnect/resynchronization and permission-scoped broadcasts.
- `API_CONTRACTS.md` — HTTP/REST operations for accounts, campaigns, characters, maps, assets, journals and saved data, separate from live Socket.IO commands.
- `MAP_ENGINE.md` — PixiJS rendering, square/hex grids, tokens, fog, layers, walls, vision, lighting, geometry and map editor specifications.

**Decision:** PostgreSQL is the persistent source of truth; live server-authoritative commands and player-safe projections protect consistency and hidden information. See `DECISIONS.md` ADR-006 through ADR-009, ADR-016 and ADR-018.

**Implementation status:** These documents describe contracts; they do not prove the corresponding server, API, UI or tests exist.

### 4.4 DM-configurable gameplay rules

**Added — documentation:**

- `GAME_RULES.md` **v1.0** — Rules engine with Freeform, Rules-Light, Standard, Strict and Custom presets, and supported mechanics that can be off, advisory, or enforced.

**Decision:** A DM can control supported **gameplay** rules per campaign. Authentication, ownership, hidden information and server authority are **not** optional toggles. See `DECISIONS.md` ADR-014.

**Still open:** No exact D&D edition was selected. The later-uploaded 2024 PDF is a **character-sheet reference**, not automatic permission to assume 2024 rules. See ADR-015 and `OPEN-001`.

**Implementation status:** Rule toggles and automation are specified but not implemented.

### 4.5 Pre-game character creation based on the supplied sheet

**Owner input:** A two-page `Character-Sheet.pdf` / `Character-Sheet(1).pdf` was supplied as a **field-level reference**. The planned app will use an original digital layout, not copy the source artwork/branding. See `DECISIONS.md` ADR-012 and ADR-013.

**Added — documentation:**

- `CHARACTER_SHEETS.md` **v1.0** — Player login/invite → new or saved character → autosaved draft → readiness check and optional DM review → character selection → permitted live entry. Covers abilities, skills, combat, weapons, spells, features, inventory, currency, appearance and backstory.

**Changed — documentation:**

- `PHASES.md` **v1.2** — Basic character creation and readiness gate in **Phase 2**; complete interactive sheet in **Phase 3**; optional guided builder in **Phase 6**.
- `TASKS.md` **v1.2** — Added corresponding planned character workflow and verification tasks while preserving earlier task IDs.
- `MASTER_PLAN.md` **v1.2** — Updated player journey, phases and acceptance expectations to require a ready/selected character before ordinary live play (with an authorized DM waiver where specified).

**Implementation status:** Character UI, autosave, approval and gate enforcement remain planned, not completed.

### 4.6 UI, verification, storage and optional AI details

**Added — documentation (v1.0 each):**

- `UI_UX_SPEC.md` — DM/player dashboards, character workflow, original sheet UI, tabletop screen, responsive behavior, settings and rule-toggle controls.
- `TEST_PLAN.md` — Local test strategy, phase acceptance checks, multiplayer/reconnect coverage, DM privacy and game-night rehearsal, plus release gates.
- `ASSET_STORAGE.md` — Local MinIO/private S3-compatible storage first, hosted private Railway buckets later; upload, access, backup and recovery requirements.
- `AI_DM_SPEC.md` — Optional private DM preparation assistant producing **editable drafts** for NPCs, scenes, encounters, quests and recaps; no autonomous gameplay changes or publication.

**Decision:** No standalone `SECURITY.md` is needed for this friends-only project. Essential authentication, authorization and DM data protections remain within existing specifications and test plans. See `DECISIONS.md` ADR-011.

**Implementation status:** No UI, media storage adapter, tests, or AI integration is claimed to be running.

### 4.7 Decision register and changelog completed as documentation

**Added — documentation:**

- `DECISIONS.md` **v1.0** — Accepted owner preferences, technical baselines, pending owner choices and cross-document follow-ups.
- `CHANGELOG.md` **v1.0** — **This file**; historical planning record and template for future verified implementation entries.

**Documentation inventory after this entry:** **19 distinct Markdown files**, counting latest filenames, not earlier versions of revised files.

**Implementation status:** No phase, task, code release, test run or deployment is marked complete by adding these documents.

---

## 5. Current Markdown documentation inventory

The inventory below is the **intended latest-version bundle** for the owner's future ZIP. Versions reflect the latest available specifications; **document version is not software version**.

| # | Filename | Planning document version | Purpose |
|---:|---|---|---|
| 1 | `MASTER_PLAN.md` | 1.2 | Product scope and end-to-end plan |
| 2 | `DATABASE_SCHEMA.md` | 1.1 | PostgreSQL schema and migrations |
| 3 | `PHASES.md` | 1.2 | Phase sequencing and acceptance gates |
| 4 | `CLAUDE.md` | 1.1 | Claude Code operating instructions |
| 5 | `TASKS.md` | 1.2 | Live implementation checklist (initially unchecked) |
| 6 | `RAILWAY_DEPLOYMENT.md` | 1.0 | Local → Git → Railway release runbook |
| 7 | `ARCHITECTURE.md` | 1.0 | System components and data flows |
| 8 | `AUTH_AND_PERMISSIONS.md` | 1.0 | Accounts, roles and privacy boundaries |
| 9 | `REALTIME_PROTOCOL.md` | 1.0 | Socket.IO command and event contracts |
| 10 | `API_CONTRACTS.md` | 1.0 | HTTP API contracts |
| 11 | `MAP_ENGINE.md` | 1.0 | PixiJS virtual tabletop rendering |
| 12 | `GAME_RULES.md` | 1.0 | Optional/enforced rules and game mechanics |
| 13 | `CHARACTER_SHEETS.md` | 1.0 | Pre-game character setup and full sheets |
| 14 | `UI_UX_SPEC.md` | 1.0 | Screen designs, navigation and interactions |
| 15 | `TEST_PLAN.md` | 1.0 | Local testing and release verification |
| 16 | `ASSET_STORAGE.md` | 1.0 | Private uploads and object storage |
| 17 | `AI_DM_SPEC.md` | 1.0 | Optional AI prep assistant |
| 18 | `DECISIONS.md` | 1.0 | Accepted and open decisions |
| 19 | `CHANGELOG.md` | 1.0 | This record of changes |

**Not part of the 19 Markdown files:** The owner's uploaded reference `Character-Sheet.pdf` / `Character-Sheet(1).pdf`; these are input materials and should not be bundled or redistributed by default. There is intentionally **no** `SECURITY.md`.

## 6. Known documentation follow-ups — not completed changes

Before Claude implements affected contracts, confirm alignment where the newer character/rules requirements meet older schema/API/socket specifications. These are **review items**, not instructions to quietly edit other files now:

1. Reconcile character draft/readiness/approval/waiver data with `DATABASE_SCHEMA.md`, `AUTH_AND_PERMISSIONS.md`, `API_CONTRACTS.md`, and `REALTIME_PROTOCOL.md`.
2. Reconcile rules-setting schema, versioning and publication events with `DATABASE_SCHEMA.md`, `API_CONTRACTS.md`, and `REALTIME_PROTOCOL.md` before implementation.
3. Check all remaining old hosting references against the controlling **local-first** decision; avoid any Phase 0 Railway provisioning.
4. Select a rules edition/rules content source before implementing edition-bound automation; review licensing for any compendium data or character-sheet-derived content.
5. Confirm unresolved product/provider choices in `DECISIONS.md` only when the relevant phase genuinely depends on them.
6. Audit the 19 latest Markdown files for broken links, contradictory defaults, stale statuses and missing acceptance criteria **before creating the requested final ZIP**.

These items do **not** imply current defects in working software: no working software has been verified by this planning record.

## 7. Future implementation entry template

Copy the following block **only when real work occurs**; replace placeholders with actual facts:

```markdown
### YYYY-MM-DD — [Brief real change title]

**Status:** Implemented | Verified | Fixed | Released | Documentation only  
**Phase/work package:** P?-??  
**Task IDs:** T?.??  
**Files changed:** `path/to/file`  
**Summary:** What actually changed, not what was merely proposed.  
**Verification:** Commands run, observed outcomes, test names/counts, or evidence link.  
**Data/migrations:** Migration name or `none`.  
**Owner approval:** Required/obtained/not required, with evidence if applicable.  
**Git commit:** Actual SHA or `not pushed/committed`.  
**Deployment environment:** `none (local)` | `Railway staging` | `Railway production`.  
**Known issues/next steps:** Specific unresolved items.
```

For a pure document update, the entry may be shorter: record filename, new document version, the exact scope changed and whether linked documents need later synchronization.

## 8. Present status and next action

- **Documentation:** This file completes the **planned set of 19 Markdown files** for review and future bundling. Their creation is planning progress, not game-development progress.
- **Code:** No implementation verified by these documents.
- **Tests:** No execution or passing status verified by these documents.
- **Local infrastructure:** Not verified as installed or running.
- **Git remote:** No push claimed or authorized here.
- **Railway:** No staging or production provisioning/deployment claimed or authorized here.
- **Current intended starting task:** `PHASES.md` **Phase 0 / `P0-01`**, guided by `TASKS.md`.
- **Next documentation step:** Owner may request a consistency audit and then a **single ZIP of the 19 latest Markdown files**. **Do not create the ZIP or include source PDFs unless explicitly requested.**

---

*This changelog deliberately distinguishes design decisions from finished software. Keep it evidence-based as Claude builds the project.*
