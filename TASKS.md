# TASKS.md — Claude Code Development Backlog

> **Project:** Custom D&D Virtual Tabletop (VTT)  
> **Document version:** 1.2 — character-before-game alignment with `PHASES.md` v1.2  
> **Updated:** 2026-11-09  
> **Status:** Planning only; no implementation, tests, Git remote push, or Railway deployment have been verified  
> **Current phase:** **Phase 0 — Local repository, development infrastructure, quality foundation**  
> **Active work package:** **P0-01 — Repository structure**  
> **Next task:** **T0.01 — Inspect repository and establish package manager baseline**  
> **Development database:** **Local PostgreSQL 17 service**  
> **Final hosted database:** **Railway PostgreSQL**, introduced **only at the Phase 8 Railway staging/production gates**  
> **Local asset storage:** Local S3-compatible emulator (SeaweedFS locally, ADR-026)  
> **Final hosted assets:** Railway private S3-compatible Buckets  
> **Hosting:** Railway **after** the entire application has been built and tested locally, and after an owner-approved Git remote push  
> **Forbidden substitution:** **No Supabase** for database, auth, hosting, storage, or realtime

## 1. Purpose, authority, and progress policy

This is Claude Code's **working task tracker**. It expands the current phase into small, testable tasks; later phases appear as checkpoints until activated. **It does not claim any task has been completed.**

Read the project files in this order:

1. [`CLAUDE.md`](./CLAUDE.md) — operating rules, security expectations, and handoffs.
2. [`PHASES.md`](./PHASES.md) — **authoritative phase IDs, phase sequence, exit criteria, and promotion gates**.
3. [`RAILWAY_DEPLOYMENT.md`](./RAILWAY_DEPLOYMENT.md) — **authoritative local → Git → Railway staging → Railway production workflow**.
4. [`MASTER_PLAN.md`](./MASTER_PLAN.md) — selected features, architectural intent, long-term milestones.
5. [`DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md) — PostgreSQL schema, migration order, isolation requirements.
6. [`CHARACTER_SHEETS.md`](./CHARACTER_SHEETS.md) — owner-provided two-page character-sheet field reference, character lifecycle, eligibility and pre-game gate.
7. [`GAME_RULES.md`](./GAME_RULES.md) — configurable gameplay-rule presets and OFF/WARN/ENFORCE behavior, subject to server-side security.
8. **This file** — active work, checkboxes, evidence, blockers, and next task.

**Conflict handling:** `PHASES.md` v1.2 defines the phase boundaries, including Phase 2 minimum character onboarding, Phase 3 complete editable sheets, and Phase 6 optional guided creation. `CHARACTER_SHEETS.md` defines sheet fields and character readiness. `RAILWAY_DEPLOYMENT.md` controls all local → Git → Railway approval timing. If older specifications do not yet contain a proposed new endpoint or database field, log it as a follow-up contract/schema decision instead of inventing or changing it here. This task updates `TASKS.md` only.

**Non-negotiable promotion order:**

`Local build and verification (Phases 0–7 and Phase 8 Gate A) → owner approval → remote Git push (Gate B) → owner approval → Railway staging (Gate C) → owner approval → Railway production (Gate D)`.

Local `git init` and **local commits** are allowed throughout development. **No remote push and no Railway provisioning/deployment** before the appropriate Gate A/B approvals. Do not connect the local dev app to a Railway database or load hosted secrets during local development. Hosted credentials must never be exposed to browsers.

**Checkbox policy:**

- `[ ]` means **not verified**, including pending, in-progress, or blocked tasks. Explain blockers in notes.
- `[x]` means **verified**, with observed commands/results or inspectable evidence recorded in the evidence table/handoff.
- `[!]` is an optional prose marker for blocked work, **not** a checked box.
- One active phase at a time; prefer one work package at a time. Mark no phase complete merely because files were created.
- Keep original `T0.01`–`T0.43` and existing `T8.01`–`T8.20` IDs stable. Items whose **previous hosted intent** moved to Phase 8 are tracked explicitly in the **relocation ledger** (Section 6). Newly introduced future work uses `T2.*`, `T3.*` and `T6.*` IDs; no duplicate or renumbered IDs.
- Update `TASKS.md` every coding session. Update `PHASES.md` statuses only after its matching criteria actually pass. Never fabricate a deploy, test, backup, Git push, or user approval.
- The owner is collecting Markdown plans **one file at a time**. Do **not** create the final ZIP until explicitly requested.

## 2. Fixed technology and environment boundaries

| Area | LOCAL phases (0–7, 8A) | FINAL release phases (8B–8D) |
|---|---|---|
| Repository | pnpm/TypeScript monorepo; local Git commits | Owner-approved private remote and reviewed commit SHA |
| Web | Next.js + React at localhost | Railway `web` service |
| API/game server | Node.js + Fastify + Socket.IO at localhost | Railway `game-api` service; authoritative server |
| Database | **local PostgreSQL 17 service** | **Railway PostgreSQL**, independent staging and production instances |
| ORM/migrations | Drizzle + Drizzle Kit, committed versioned migrations | Same migrations executed **once by designated migrator** |
| Authentication | Better Auth backed by local PostgreSQL | Same app auth backed by isolated Railway PostgreSQL |
| Assets | Private local S3-compatible emulator | Private Railway S3-compatible Buckets, separate per environment |
| Rendering | PixiJS | Same client build deployed to Railway |
| Voice/video | Local/test media adapter; LiveKit sandbox only if approved | LiveKit Cloud with server-issued scoped tokens (separate service) |
| Rules/content | Versioned rulesets, optional gameplay-rule toggles and legally sourced content; character-before-game authorization is **not** toggleable except audited DM waiver | Same licensed content and server-side character eligibility checks; default pack SRD 5.2.1 (ADR-052) |
| Secrets | Ignored local `.env` files, never committed | Railway service/environment variables, never browser-exposed |

**Persist authoritative gameplay in PostgreSQL**, not browser local storage or transient Socket.IO memory. Store upload metadata and object keys in the database, binaries in object storage. Test DM-only data isolation server-side on HTTP, socket, asset, snapshot, and replay paths.

## 3. Phase 0 — detailed, local-only tasks (VERIFIED 2026-11-10)

The `P0-xx` headings below match the **revised** `PHASES.md`. Each original task ID `T0.01` through `T0.43` is retained. If an original hosted activity no longer belongs in Phase 0, its hosted responsibility is **also** listed in the Phase 8 relocation ledger, not silently dropped.

### P0-01 — Repository structure

**Outcome:** Clean, reproducible workspace and local Git history, without an online repository or deployment.

- [x] **T0.01 — Inspect repository.** Identify existing files, package scripts, lockfiles, git status and Node/pnpm versions. Do not overwrite existing work; if the repo does not yet exist, record that fact. *Evidence 2026-11-10: no repo existed (only PDF + spec ZIP); Node/pnpm/Git/Docker absent. Installed Node 26.13.0, npm 11.20.0, pnpm 12.18.0, Git 2.56.0 via winget/npm. Docker not used (ADR-023).*
- [x] **T0.02 — Create workspace baseline.** Add `package.json`, `pnpm-workspace.yaml`, pinned package manager metadata, lockfile, root TypeScript configuration, and useful root scripts. *Evidence: `packageManager: pnpm@12.18.0`, `engines`, `.node-version`, `pnpm-lock.yaml`, strict `tsconfig.base.json`, `minimumReleaseAge` supply-chain guard; `pnpm install --frozen-lockfile` → exit 0.*
- [x] **T0.03 — Establish folder layout.** Create `apps/web`, `apps/game-api`, `packages/db`, `packages/shared`, and `docs`; add package manifests as needed and keep project Markdown docs discoverable at the repository root. *Evidence: `pnpm -r ls --depth -1` lists @vtt/web, @vtt/game-api, @vtt/db, @vtt/shared; 19 specs at root; PDF/ZIP in git-ignored `reference/`.*
- [x] **T0.04 — Shared TypeScript standards.** Strict TypeScript, lint/format conventions, naming/import rules; avoid circular dependencies and unexplained aliases. *Evidence: strict + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes`; ESLint flat config (typescript-eslint strict, `no-explicit-any`, `consistent-type-imports`); Prettier; `.editorconfig`, `.gitattributes` (LF). TypeScript pinned 6.0.3 (ADR-025). Import-cycle lint rule to be added with the first cross-package import (P0-02).*
- [x] **T0.05 — Document local setup.** Create/update `README.md`: prerequisites, install, ~~Docker-based~~ **local PostgreSQL** and object store, local app commands, test commands, and eventual Railway boundary. *Evidence: README.md created; PostgreSQL/SeaweedFS rows marked "added in P0-03" (native, ADR-023).*
- [x] **T0.06 — Verify P0-01.** Execute install, workspace listing and real validation scripts; record actual results. Stub or empty scripts do not count as passing checks. Initialize Git and make local commits only when appropriate; do not push. *Evidence 2026-11-10 (LOCAL): `pnpm install --frozen-lockfile` 0; `pnpm lint` 0; `pnpm typecheck` 0; `pnpm test` 0 (3/3 Vitest tests in @vtt/shared); `pnpm format:check` 0. Negative check: a file with `any` + a type error made lint exit 1 and typecheck exit 1 (file removed). Local Git initialized on `main`; first local commit recorded in handoff. No remote, no push.*

**Package gate:** Fresh local checkout/install works and workspace layout is correct; no remote access is required.

### P0-02 — Base web app and game API

- [x] **T0.07 — Bootstrap web.** Working Next.js app with placeholder homepage, error handling, and safe local/server-side environment validation. *Evidence 2026-11-10: Next.js 16.4.5 / React 19.3; `/` (homepage + browser API-status widget), `error.tsx`, `not-found.tsx`, `/api/health/live`; public config validated by Zod (2 tests); `X-Powered-By` disabled; `next build` exit 0.*
- [x] **T0.08 — Bootstrap API.** Fastify server with liveness/readiness endpoints, graceful shutdown, and structured JSON errors. *Evidence: Fastify 5.12; `/health/live`, `/health/ready` (pluggable probes, 503 + no error leakage on failure, 503 during shutdown); standard error envelope (404/400/500 generic); request IDs; auth/cookie log redaction; env validation reports names only; SIGINT/SIGTERM drain with 10 s timeout. 10 Vitest tests via `fastify.inject`; `tsup` build exit 0.*
- [x] **T0.09 — Shared contracts.** Add `packages/shared` with Zod schemas/types (e.g., health response) and establish a shared validation approach. *Evidence: `ErrorResponse` (strict — rejects leaked `stack`), `LivenessResponse`, `ReadinessResponse`, `ERROR_CODES`; 6 tests. `@vtt/shared` uses bundler resolution (consumed via Next.js/tsup/Vitest).*
- [x] **T0.10 — Local integration.** Configure localhost web/API URLs and CORS; document later Railway HTTPS/WSS requirements **without creating hosted domains or resources**. *Evidence: web 127.0.0.1:3000, API 127.0.0.1:4000 (`NEXT_PUBLIC_GAME_API_URL`, `WEB_ORIGIN`); CORS allows only `WEB_ORIGIN` (test + live check); API honours Railway `PORT` (test). HTTPS/WSS remains a Gate C item (RAILWAY_DEPLOYMENT.md §8).*
- [x] **T0.11 — Verify P0-02.** Run both apps locally and observe webpage, API health response, and graceful shutdown; record test evidence. *Partial 2026-11-10 (LOCAL): built apps started; observed web `/` 200 with title + status widget, web `/api/health/live` 200, API `/health/live` 200, `/health/ready` 200, CORS header for web origin, both bound to 127.0.0.1 only, JSON logs with request IDs. **NOT RUN:** real-signal graceful shutdown (cannot send Ctrl+C to a background process on Windows; code path unit-tested) and in-browser "Connected" render (needs Playwright, P0-06). Will close both in P0-06/P0-08.* **Closed 2026-11-10 (P0-06):** browser render verified by Playwright (`api-status` shows "Connected" via CORS from `http://localhost:3000`); graceful shutdown verified on the real server process by `shutdown.int.test.ts` (liveness → shutdown request → "shutdown complete", exit 0, port freed). On Windows the request uses the IPC `shutdown` message (Windows cannot deliver SIGTERM to another process; same `shutdown()` path); the SIGTERM branch of the same test runs on Linux in CI after Gate B.

**Package gate:** Real localhost web/API start and health checks pass.

### P0-03 — Local infrastructure (REPLACES former Railway-provisioning package)

- [x] **T0.12 — Provision local local service scripts (`pnpm services:*`) infrastructure.** Set up a Compose project with a **local PostgreSQL** container and a **local private S3-compatible emulator** (SeaweedFS locally, ADR-026); document non-secret container/service names and prerequisites. **Original Railway project provisioning is deferred to Phase 8 Gate C (`T8.05`).** *Evidence 2026-11-10 (LOCAL, adapted per ADR-023/026 — no Docker): native PostgreSQL 17.11 service + SeaweedFS 4.52 process. `scripts/local/{bootstrap,services,reset-test}.ps1` replace Compose; `pnpm services:bootstrap|start|stop|status|reset-test`. Bootstrap run twice — second run changed nothing (idempotent). Names: service `postgresql-x64-17`, roles `vtt_dev_app`/`vtt_test_app`, DBs `vtt_dev`/`vtt_test`, buckets `vtt-local-dev`/`vtt-local-test`; documented in README.*
- [x] **T0.13 — Isolate local databases and storage.** Separate development and disposable test databases/buckets/volumes; make destructive test resets safe. **Former staging/production environment provisioning is deferred to `T8.06` and `T8.17`.** *Evidence: integration tests — test role gets SQLSTATE 42501 connecting to `vtt_dev` and `postgres`; test S3 key gets 403 on HeadBucket/List/Put/Get of `vtt-local-dev` (AS-02). `reset-test.ps1` has no target parameter, runs as `vtt_test_app` and re-checks `current_database()`; ran it: test schema emptied (0 tables), test bucket recreated, dev bucket still present. Integration runner refuses a non-`_test` DB (negative run: "guard refused to run").*
- [x] **T0.14 — Add persistence and health checks.** Use persistent data folders, health checks, secure local credentials, and localhost-bound published ports. Test S3-compatible endpoint and private test bucket. **Former hosted service provisioning is deferred to `T8.07` and `T8.18`.** *Evidence: data in `C:\vtt-data\seaweedfs` + PG data dir (outside repo); secrets generated into `C:\vtt-data\secrets` (owner/Admins/SYSTEM ACL). `services:status`: 10 listeners, all loopback-only; anonymous S3 → 403, filer → 401. Integration: AS-01 put/head/get/delete round-trip PASS; AS-20 anonymous GET/list → 403, filer-port bypass → 401 (JWT signing keys), forged key → 403. Iceberg/Lance ports disabled. Health check = `services:status` (no Compose healthchecks without Docker).*
- [x] **T0.15 — Connect applications to local services.** Use server-only local `DATABASE_URL` and local object-store variables; ensure the frontend never receives credentials. **Former Railway private-network wiring is deferred to `T8.08` and production gate.** *Evidence: game-api env schema requires `DATABASE_URL` + `S3_*` (server-only; loopback-only guard outside production — 7 env unit tests). `pg` pool + `@aws-sdk/client-s3`; `/health/ready` probes database + storage. Live built API vs dev services: `200 {database: ok, storage: ok}`; with SeaweedFS stopped → 503. Secret scan of API logs: 0 hits. Web app reads none of these variables.*
- [x] **T0.16 — Verify P0-03 locally.** Inspect actual containers, health, local environment isolation, data and object persistence after stop/restart; record commands and observations. **Former Railway inventory verification is deferred to `T8.09` and `T8.19`.** *Partial 2026-11-10 (LOCAL): SeaweedFS stop → start (piped invocation) preserved the test object (content match) and PG marker row; status healthy after restart. Found + fixed: piped `services:start` hung because weed inherited the shell pipe — now launched without redirection, logs via `-logdir`. **NOT RUN:** PostgreSQL service restart (needs an elevated shell — "Cannot open postgresql-x64-17 service"). Marker row in `vtt_test.p003_persistence` awaits that check.* **Closed 2026-11-10 23:13 UTC:** PostgreSQL service restarted via an owner-approved elevated `Restart-Service postgresql-x64-17` (start time 20:10:10 → 23:13:38 UTC). Marker row in `vtt_test.p003_persistence` intact (1 row), dev DB intact (3 migrations, 1 ruleset), `services:status` HEALTHY, API `/health/ready` 200 (database, schema, storage ok) with no manual reconnect.

**Package gate:** Both local dependencies operate with preserved data and controlled access; **no Railway account/service has been used**.

### P0-04 — Local environment and secret safety

- [x] **T0.17 — Safe environment template.** Create `.env.example` with placeholders for localhost origins, **local** PostgreSQL, Better Auth, local S3 endpoints, and later hosted variable names. Explain server/client scope. *Evidence 2026-11-10 (LOCAL): root `.env.example` — placeholders only, per-variable `[server]`/`[public]`/`[future]` scope, which app/file reads it, local-origin rule, hosted values only in Railway at Gate C/D. Includes future Better Auth (on web, `BETTER_AUTH_URL`=web origin, web `DATABASE_URL` — C-04/C-05) and game-access JWT names (G-06). `env-example.test.ts` (5 tests): documents every key game-api reads, secrets are `<placeholders>`, no real-looking credential, filled template validates, only `NEXT_PUBLIC_GAME_API_URL` is public. Node's own env parser reads it correctly.*
- [x] **T0.18 — Git exclusions.** Ignore `.env`, `.env.local`, dumps, logs, uploads, build outputs, and local service data; inspect tracked changes for exposed secrets. Preserve `.env.example`. *Evidence: `.gitignore` adds `*.pem *.key *.pfx *.p12 secrets/ local-services.json *.sql.bak *.backup *.pgdump`; `git check-ignore` confirmed for both app `.env.local` files, `.env.test.local`, `.env`, keys, dumps; `.env.example` still tracked. No `.env*` other than the example is tracked. Full-history scan (4 commits, 97 blobs) for every generated local secret, the PG superuser password, private-key headers, credentialed postgres URLs and AWS-style keys: 0 real hits (2 matches are documentation placeholders).*
- [x] **T0.19 — Validate configuration.** Fail local startup with clear errors for missing required config; never log sensitive values. *Evidence: live `node dist/server.js` — no env → exit 1 listing the 6 missing names; malformed `GAME_API_PORT`/`DATABASE_URL` with secret-looking values → exit 1, names only, values not printed; hosted `DATABASE_URL` in development → exit 1 "must point to 127.0.0.1/localhost". Web build with malformed `NEXT_PUBLIC_GAME_API_URL` fails naming the variable. Unit: 9 env tests.*
- [x] **T0.20 — Auth/CORS boundaries.** Restrict localhost origins; define safe development cookie/session defaults and document later HTTPS/proxy settings without enabling Railway. *Evidence: canonical local origin `http://localhost:3000`; `WEB_ORIGIN` must be loopback outside production and https in production (tests). Live: API returns `Access-Control-Allow-Origin: http://localhost:3000`, nothing for `http://127.0.0.1:3000`, no credentialed CORS. Web headers live: nosniff, `X-Frame-Options: DENY`, strict referrer, permissions policy, no `X-Powered-By`; API: nosniff + `private, no-store` (incl. 404s). Cookie/session defaults and later HTTPS/WSS/trustProxy/CSP settings documented in README (Better Auth itself arrives in P0-05/Phase 1). No Railway enabled.*
- [x] **T0.21 — Verify P0-04.** Exercise missing/malformed local environment settings and inspect local Git changes for accidental secrets. *Evidence: missing/malformed/remote settings exercised live on API and web build (see T0.19/T0.20); browser bundle (`.next/static`, 11 files) scanned for local secret values and server variable names: 0 hits; working tree + full history scan: 0 real secrets. lint/typecheck/test/format/build/test:integration all exit 0.*

**Package gate:** Secret boundaries and local configuration are genuinely exercised.

### P0-05 — Local PostgreSQL foundation and migrations

- [x] **T0.22 — Initialize DB package.** Configure Drizzle for **local PostgreSQL** during local development; use environment-specific configuration so final Railway connection variables are not used locally. *Evidence 2026-11-10 (LOCAL; local PostgreSQL per ADR-023/026): `packages/db` with drizzle-orm 0.45.4 / drizzle-kit 0.31.11, `drizzle.config.ts` (generate only, no DB access), shared `createPool`/`createDb`. Connection URLs come only from git-ignored local env files (`db:migrate` → `vtt_dev`, `db:migrate:test` → `vtt_test`); runner refuses non-local URLs outside `NODE_ENV=production` (test). No Railway variables used.*
- [x] **T0.23 — Generate Better Auth tables.** Follow the supported Better Auth PostgreSQL/Drizzle adapter workflow; do not invent contradictory authentication table schemas. *Evidence: Better Auth 1.7.16 config in `apps/web/src/lib/auth.ts` (email/password, cookie cache off, host-only cookies, telemetry off); schema generated by the official CLI (`auth@1.7.16`, ADR-027) into `packages/db/src/schema/auth.ts` → `user`, `session`, `account`, `verification`; migration `0000_better_auth` from drizzle-kit. Regeneration reproduces it and `db:generate` reports "No schema changes". Generated files excluded from Prettier.*
- [x] **T0.24 — Foundational app tables only.** Add migrations for `profiles` and `rulesets` consistent with `DATABASE_SCHEMA.md`, resolving the generated auth user ID/FK types. *Evidence: `0001_profiles_rulesets` — `profiles` (uuid PK, `auth_user_id text UNIQUE` FK → `"user".id` ON DELETE RESTRICT, display-name 1–80 CHECK, jsonb preferences, timestamptz) and `rulesets` per DATABASE_SCHEMA.md §9; auth ID type resolved = text (ADR-027). `0002_seed_manual_core_ruleset` seeds edition-neutral `manual-core@1` idempotently. `profiles.avatar_asset_id` deferred to the Phase 2 `assets` migration (its FK target).*
- [x] **T0.25 — Safe migration runner.** Commit versioned migrations and implement serialized/one-owner migration logic for the later deployment phase; do not use unsafe resets or `drizzle push` as a production shortcut. *Evidence: `packages/db/src/migrate.ts` — PostgreSQL advisory lock serializes runners; Drizzle migration history; returns applied tags; no push/reset script exists. Tests: two concurrent runs apply each migration exactly once; folder test checks one SQL file per journal entry in order and no DROP TABLE/SCHEMA/TRUNCATE. Hosted single-migrator use stays a Gate C task (T8.11).*
- [x] **T0.26 — Verify local migration path.** Apply migrations to a fresh disposable **local** PostgreSQL DB and to a previously initialized/populated local test DB; record migration IDs and observed results. **Original staging migration step moves to Phase 8 Gate C (`T8.11`).** *Evidence: integration (vtt_test) — fresh DB: applied `0000_better_auth`, `0001_profiles_rulesets`, `0002_seed_manual_core_ruleset`, re-run applied 0; populated upgrade: DB at `0000` with 2 users/1 session/1 account → upgraded to 0002, rows intact, FK 23503 / CHECK 23514 / UNIQUE 23505 / RESTRICT 23503 enforced. Dev DB: `pnpm db:migrate` → `vtt_dev: applied 3 (0000_better_auth, 0001_profiles_rulesets, 0002_seed_manual_core_ruleset)`; second run applied 0.*
- [x] **T0.27 — Verify local DB access.** Read/write a non-production record from the local backend and verify the browser cannot obtain credentials or unrestricted database access. *Evidence: game-api uses `@vtt/db`; integration test writes user+profile in one transaction and reads them back via a join, a failing write rolls back the whole transaction, seeded ruleset readable. Live built API vs migrated `vtt_dev`: `/health/ready` 200 (database ok, storage ok). Browser bundle (12 files) scanned for DB/S3/auth secrets and server variable names: 0 hits; no DB route exists in web.*

**Package gate:** Both clean and populated **local** databases migrate without data loss; no hosted database is required.

### P0-06 — Local quality, CI configuration, logs and tests

- [x] **T0.28 — Runnable quality scripts.** Implement meaningful `lint`, `typecheck`, `test`, `test:e2e`, and `build` scripts. *Evidence 2026-11-10 (LOCAL): root scripts `lint` (ESLint + new `import-x/no-cycle` and a rule blocking `@vtt/db`/`pg` imports outside server code — both proven to fire on deliberate violations), `format:check`, `typecheck` (all packages + `tests/`), `test`, `test:integration`, `test:e2e` (build + Playwright 1.64.1 Chromium), `build`, `db:migrate`. All exit 0; none are stubs.*
- [x] **T0.29 — Tests with real assertions.** Add a unit/schema test, API health test, and browser smoke test; no placeholder passing scripts. *Evidence: unit/schema tests (36 across shared/db/web/game-api, incl. env + `.env.example` sync), API health via `fastify.inject` and live, 5 Playwright browser tests (page renders, "Connected" through CORS, friendly unreachable state, "Check again" recovery, security headers, no server config in HTML). No placeholder tests.*
- [x] **T0.30 — CI workflow files.** Prepare CI to install from lockfile and run lint/typecheck/tests/build **without cloud secrets**. Verify equivalent steps locally. Remote CI execution happens **only after Git promotion (Gate B, `T8.03`)**. *Partial 2026-11-10: `.github/workflows/ci.yml` (no repository secrets; throwaway credentials; same PostgreSQL 17 + SeaweedFS 4.52 setup via `scripts/ci/setup-services.sh`; lint → format → typecheck → unit → services → migrate → integration → build+E2E; report artifact on failure). Verified locally: every CI command passes in the same order (see T0.32); script passes `bash -n`, LF endings; YAML parses. **NOT RUN remotely** — no remote exists until Gate B (`T8.03`); the Linux service script itself has not executed yet.* **Closed 2026-11-10:** the task's local scope is met — workflow prepared with no cloud secrets and every equivalent step verified locally (T0.32, T0.43). Remote execution is deferred by design to Gate B (`T8.03`).
- [x] **T0.31 — Observability baseline.** Structured API logs, request IDs, predictable errors; redact tokens, credentials, password data and private game content. *Evidence: pino JSON logs with request ID on every line; request serializer allowlist (method, path, `hasQuery`, remote address) — no headers, no query strings, no bodies; redaction of authorization/cookie/set-cookie and secret-named fields (`password`, `token`, `secret`, `inviteCode`, `databaseUrl`, …); 500s logged with reqId but generic to clients. `logging.test.ts` (4 tests) captures real log output and asserts none of the injected bearer/cookie/query/invite secrets appear.*
- [x] **T0.32 — Verify P0-06.** Run all applicable local quality checks, including E2E smoke tests; record passes, failures, and skips distinctly. *Evidence 2026-11-10 (LOCAL) — `pnpm install --frozen-lockfile` PASS; `lint` PASS; `format:check` PASS; `typecheck` PASS; `test` PASS (36: shared 6, db 2, web 2, game-api 26); `db:migrate` PASS (vtt_dev, 0 pending); `test:integration` PASS (16: db 4, game-api 12); `test:e2e` PASS (build + 5 Chromium tests). SKIPPED/NOT RUN: remote CI (Gate B). Playwright left no servers listening on 3000/4000.*

**Package gate:** Real local checks run and fail usefully; CI configuration exists but no remote is needed.

### P0-07 — Local data protection and recovery

- [x] **T0.33 — Define recovery targets.** Document local backup frequency, volume persistence, retention, restore responsibility, and proposed recovery objectives; record hosted backup/PITR questions for **Phase 8**, not as current services. *Evidence 2026-11-10 (LOCAL): `docs/LOCAL_RECOVERY.md` — what holds data and whether it survives restart, backup layout, commands, **proposed** targets for owner review (backup before every migration + weekly; RPO ≤ 1 week; RTO ≤ 15 min to a verified copy; keep newest 10 + pre-migration; manual pruning; off-machine copy before game nights; monthly owner drill), owner-only manual procedure for replacing dev data, known limits, and Phase 8 Railway backup/PITR/bucket questions (not current services).*
- [x] **T0.34 — Configure local PostgreSQL backup.** Make a safe **local** `pg_dump` or equivalent reproducible backup of disposable/test data and validate its output. **Original Railway PostgreSQL backup configuration moves to Gate C (`T8.14`) and Gate D (`T8.20`).** *Evidence: `pnpm backup` (pg_dump custom format, no owner/privileges; archive re-read with `pg_restore --list`; per-table row counts; SHA-256) — real dev run: `2026-11-10T22-35-30-688Z-vtt_dev`, dump 14107 bytes, sha256 `20fab368…e36fa`, 7 tables (3 migrations, 1 ruleset), 0 objects, 556 ms. Backups in `C:\vtt-data\backups`, folder restricted to owner/Admins/SYSTEM. Drill test backs up seeded synthetic test data (users, profiles, 3 objects).*
- [x] **T0.35 — Document and test asset recovery separately.** Export/backup local S3 test objects; reconcile their object keys against local DB records. Plan a separate Railway-bucket recovery strategy later. *Evidence: object export alongside every dump (files stored as `objects/NNNNNN.bin`, keys only in the manifest — a key cannot choose a disk path), manifest with key/size/SHA-256. Reconciliation (report-only) against DB references: drill detects exactly 1 missing, 1 checksum-mismatched and 1 orphaned object and leaves the orphan in place (AS-23). Real `assets` table plugs in at Phase 2; Railway bucket strategy recorded as a Phase 8 question.*
- [x] **T0.36 — Perform safe local restore drill.** Restore the local DB and asset backup into **separate disposable local destinations**; verify records, object access and permissions without touching working data. *Evidence: new isolated restore environment (`vtt_restore_app` / `vtt_restore` / `vtt-local-restore`, own S3 key) — role cannot connect to `vtt_dev`/`vtt_test` (42501), key cannot list dev/test buckets (AccessDenied). Drill: restore of test backup → table counts match, 3/3 objects with matching checksums, profiles readable, FK constraint present, reconciliation clean. Restore refuses dev/test targets and refuses a corrupted backup before touching the target (target unchanged). Real dev backup restored: counts identical; dev counts identical before/after (read-only).*
- [x] **T0.37 — Verify P0-07.** Record local backup names/times (non-sensitive), restore commands, checksums/counts, results, and limits. A written guide alone is not a successful test. *Evidence: backup `2026-11-10T22-35-30-688Z-vtt_dev` (22:35:30Z); commands `pnpm backup` → `pnpm restore:latest`; checksums verified pre-restore; counts dev = restored = `__drizzle_migrations 3, rulesets 1, others 0`; objects 0/0; result PASS. Automated drill (6 tests) runs in every `pnpm test:integration` — PASS. Limits recorded in docs/LOCAL_RECOVERY.md §5 (same-disk backups, in-memory object copy ≤ 25 MiB, no assets table yet). Found + fixed during the drill: SeaweedFS default cap of 8 volumes blocked writes to any new bucket (would also have broken the dev bucket) → `-volume.max=0`.*

**Package gate:** Local DB **and files** can be restored from real backups into isolated local targets.

### P0-08 — Local startup and end-to-end foundation (REPLACES former staging deployment package)

- [x] **T0.38 — Start local web/API stack.** From a clean local setup, start web, game API, PostgreSQL and object store; confirm the documented commands work. **Original Railway staging deployment moves to Gate C (`T8.10`).** *Evidence 2026-11-10 (LOCAL): fresh `git clone` of `39b90c7` into a temp folder → `pnpm install --frozen-lockfile` (15 s) → `pnpm services:bootstrap` wrote all 4 git-ignored env files → `pnpm services:status` HEALTHY → `pnpm db:migrate` (0 pending) → lint/typecheck/test/build all exit 0 → built web + API started. No Railway account or hosted value used.*
- [x] **T0.39 — Check local health.** Observe actual localhost web response, API health endpoint, database readiness and startup logs; later hosted HTTPS checks are in `T8.12`. *Evidence (from the fresh clone): web `/` 200 with title, web `/api/health/live` 200, API `/health/live` 200, `/health/ready` 200 with `database`, `schema`, `storage` all ok; structured JSON startup logs ("Server listening at http://127.0.0.1:4000", request lines with reqId, path only). Readiness → 503 when storage is down (P0-03) and `schema` fails on a DB behind the code (integration test).*
- [x] **T0.40 — Check local runtime DB access.** Verify backend → **local PostgreSQL**, selected migration version, and a test read/write; later Railway DB connectivity is in `T8.13`. *Evidence: new `schema` readiness probe compares applied migrations with the build's inlined journal (`@vtt/db` `migrationStatus`): DB at `0000` → `upToDate:false`, latest `0000_better_auth`; fully migrated → `upToDate:true`, latest `0002_seed_manual_core_ruleset`. Backend read/write through `@vtt/db` (T0.27). Better Auth local login against vtt_test: sign-up stores only a hash, sign-in cookie HttpOnly + SameSite=Lax + host-only, session resolves, wrong password 401, sign-out invalidates (4 tests).*
- [x] **T0.41 — Check local Socket.IO ingress.** Exercise a real authenticated or clearly labeled stub handshake over localhost; later hosted WSS verification is in `T8.13`. *Evidence: clearly labeled Phase 0 Socket.IO stub (`realtime/handshake-stub.ts`) — no auth yet (Phase 1), no data, no rooms; only `handshake.hello` with validated payload, any other event disconnects, foreign origin refused, 16 KiB message cap, clients dropped before graceful close (5 tests). Live from the fresh clone: `{ok:true, protocolVersion:1, stub:true}`.*
- [x] **T0.42 — Test local stop/restart and persistence.** Restart app processes and Compose services **without deleting data folders**; confirm DB records and test objects remain intact. Later hosted deployment/restart checks are in `T8.15`. *Partial 2026-11-10 (LOCAL): app processes restarted repeatedly (built API/web, Playwright, clone run) — readiness ok each time; SeaweedFS stop → start preserved the test object marker (`object marker intact after restart: true`) and all buckets; named data folders never deleted. **NOT RUN:** PostgreSQL service restart (needs an elevated shell); the DB marker row is in `vtt_test.p003_persistence` waiting for that check (same blocker as T0.16).* **Closed 2026-11-10 23:13 UTC:** PostgreSQL service restarted via an owner-approved elevated `Restart-Service postgresql-x64-17` (start time 20:10:10 → 23:13:38 UTC). Marker row in `vtt_test.p003_persistence` intact (1 row), dev DB intact (3 migrations, 1 ruleset), `services:status` HEALTHY, API `/health/ready` 200 (database, schema, storage ok) with no manual reconnect.
- [x] **T0.43 — Phase 0 local exit audit.** Verify **all revised Phase 0** criteria in `PHASES.md`, logs, migrations, local secret isolation, backup/restore, local upload and health evidence; mark the phase complete only when proven. **Original hosted Phase 0 exit audit is relocated to Gate C (`T8.16`).** *Audit 2026-11-10 (LOCAL): see the evidence table in §4. All Phase 0 exit criteria are met **except** the PostgreSQL service-restart half of "local restart preserves DB rows" (T0.16/T0.42). Gap found + fixed during the audit: the `PrivateAssetStore` adapter (ASSET_STORAGE §4) did not exist yet — now built; a dummy PNG map round-trips (put/head/stream/copy/list/delete), presigned PUT/GET work from a plain HTTP client, a signature cannot be reused for another object, expired URLs are refused, lifetimes are capped, unsigned access is refused (4 integration + 3 key tests). Also fixed: AWS SDK default request checksums broke presigned uploads (BadDigest) → `WHEN_REQUIRED`. Phase 0 is **not** marked complete until the owner runs the PostgreSQL restart and the marker check passes.* **Closed 2026-11-10:** all Phase 0 exit criteria now verified (PostgreSQL restart evidence above); `PHASES.md` Phase 0 → VERIFIED.

**Package gate:** Local test stack is reproducible, recovery is demonstrated, and all Phase 0 criteria pass; **Railway resources are not part of this gate**.

## 4. Phase 0 verification evidence and advance gate

**All evidence below is presently unverified.** Replace placeholders only with observations from the actual project. Do not invent repository state, URLs, container IDs, test results or restore success.

| Evidence required | Actual observation / evidence pointer | State |
|---|---|---|
| pnpm workspace installs from lockfile; local Git initialized | `pnpm install --frozen-lockfile` exit 0 (repo + fresh clone); local Git on `main`, 10+ commits | VERIFIED |
| Next.js local startup + visible home page | Built web 200 with title (clone run); Playwright sees "Tabletop" + "Connected" | VERIFIED |
| Fastify localhost `/health` and graceful shutdown | `/health/live` + `/health/ready` (database, schema, storage); real-process shutdown test exit 0 (IPC on Windows, SIGTERM in CI) | VERIFIED |
| Local PostgreSQL healthy; persistent local volume | Native PostgreSQL 17.11 service (ADR-023/026), localhost-only, `pg_isready` ok; data persisted across a real service restart (2026-11-10 23:13 UTC) | VERIFIED |
| Local S3-compatible store healthy; private test bucket | SeaweedFS 4.52, loopback-only, anonymous 403 / filer 401, per-bucket keys; dev/test/restore buckets | VERIFIED |
| Fresh and populated **local** PostgreSQL migrations | `0000_better_auth`, `0001_profiles_rulesets`, `0002_seed_manual_core_ruleset` on fresh + populated vtt_test; applied to vtt_dev | VERIFIED |
| Local backend read/write; browser cannot access DB credentials | Drizzle read/write + rollback tests; browser bundle and page HTML scanned: 0 secrets; lint blocks DB imports in web | VERIFIED |
| Local private S3 upload/download and allowed access tested | `PrivateAssetStore` dummy PNG round-trip, presigned PUT/GET, expiry + cross-object refusal, unsigned 403 | VERIFIED |
| Local secret/port/CORS boundaries checked; `.gitignore` clean | Env guards, single CORS origin, loopback binds (10 listeners), full-history secret scan 0 hits | VERIFIED |
| Local lint, typecheck, unit/API/E2E smoke tests, build | lint, format, typecheck, unit 48, integration 30, E2E 5, build — all exit 0 | VERIFIED |
| Locally equivalent CI steps execute without hosted secrets | Same command sequence run locally; `ci.yml` uses no secrets (remote run at Gate B) | VERIFIED (local) |
| Local DB **and asset** backup restored to isolated targets | `pnpm backup` → `pnpm restore:latest` into vtt_restore/vtt-local-restore; drill 6/6 incl. fault injection | VERIFIED |
| Local Socket.IO handshake (working or honest stub) | Labeled Phase 0 stub, handshake ok from fresh clone; 5 tests | VERIFIED |
| Local stop/restart preserves records and objects | App + SeaweedFS restarts preserve objects/rows; PostgreSQL service restart verified (marker + dev data intact, API ready) | VERIFIED |
| **No remote push or Railway service provisioning performed** | `git remote -v` empty; no Railway account, CLI or variables used | VERIFIED |

**Phase 0 advance rule:** Verify **P0-01 through P0-08** and all local Phase 0 exit criteria in `PHASES.md` before starting Phase 1. **Do not gate Phase 1 on a Railway account, hosted database, deployment, or remote CI run.**

## 4A. ACTIVE: Phase 1 — accounts, campaigns, roles, invitations (local only)

**Authority:** `PHASES.md` P1-01…P1-07 and exit criteria; `IMPLEMENTATION_PLAN.md` Phase 1; Contract Amendment Set 1 (ADR-028…ADR-039); `AUTH_AND_PERMISSIONS.md`; `API_CONTRACTS.md` §4–§5. Defaults in force: OPEN-003 (co-DM sensitive grants off), NEW-A (Mailpit), NEW-B (verified email before invite redemption). Task IDs are stable; unchecked = not verified.

### P1-00 — Phase 1 schema

- [x] **T1.01 — Phase 1 migrations.** `campaigns` (+`version`), `campaign_members` (+`version`, one owner DM per campaign), `campaign_invites` (hashed token, bounded uses), `campaign_state` (pointers nullable, FKs added when targets exist), `http_idempotency_keys` (ADR-034), `audit_log` (ADR-036). Verify on fresh and populated `vtt_test`, constraints by negative tests, then `vtt_dev`. *Evidence 2026-11-10 (LOCAL): migration `0003_phase1_campaigns` (Drizzle-generated, reviewed). vtt_test: fresh chain 0000→0003 and populated upgrade from 0000 PASS; 8 constraint tests prove each rule by its SQLSTATE (one DM per campaign 23505, invalid role/status/name 23514, hash-only invites + use bounds 23514, duplicate hash 23505, one state row 23505, idempotency scope 23505 + 24 h default, audit outcome/action format 23514, RESTRICT deletes 23503). vtt_dev (populated): applied 1 (`0003_phase1_campaigns`), re-run 0. Full suite: unit 48, integration 38, E2E 5 — all pass.*

### P1-01 — Accounts

- [x] **T1.02 — Mount Better Auth on web.** `/api/auth/[...all]` route; trusted origins; sign-up profile hook (ADR-033); server-validated session helper for protected pages. *Evidence 2026-11-11 (LOCAL): `/api/auth/[...all]` mounted (Node runtime, dynamic); trusted origin = web origin; passwords 10–128; built-in rate limit 30/min; sign-up hook `ensureProfile` (idempotent upsert, name trimmed/collapsed, email fallback, 80-char cap). Tests: integration — sign-up creates exactly 1 profile, re-running the upsert keeps 1; E2E (real route, test DB) — sign-up → HttpOnly SameSite=Lax cookie → session → sign-out → session null → sign-in; wrong password 401 without leaking; 6-char password 400; cross-origin POST 403. E2E now runs only against vtt_test/vtt-local-test (guarded; dev DB confirmed 0 users after the run). Fixed: Turbopack could not resolve `.js` specifiers in @vtt/db → extensionless imports.*
- [x] **T1.03 — Local email (Mailpit).** Install/run Mailpit on 127.0.0.1 (owner install step), `services:*` integration, verification and password-reset emails; links point at the web origin; nothing logged. *Evidence 2026-11-11 (LOCAL): Mailpit 1.33.0 installed via winget (user scope, no admin); managed by `pnpm services:start|stop|status` on 127.0.0.1 only (SMTP 1025, inbox 8025), Host-header allowlist (foreign Host → 403), 7-day retention, data in restricted `C:\vtt-data\mailpit`; status shows 12 listeners all loopback-only. Better Auth: verification email on sign-up (login does not require it; invites will, NEW-B), 1 h password reset that revokes other sessions; emails sent in the background so timing does not reveal accounts; links never logged; local web origin refuses a non-local SMTP host. Integration (real emails read from Mailpit API): verify link on the web origin marks the address verified; reset link → token → new password works, old password 401, old session gone, token single-use; unknown address gets the same 200 and no email. Unit: HTML escaping of names, SMTP guard. CI installs the same Mailpit version.*
- [x] **T1.04 — Account pages.** `/register`, `/login`, `/forgot-password`, `/reset-password`, `/profile`; generic errors; accessible forms; Playwright flows. *Evidence 2026-11-11 (LOCAL): pages `/register`, `/login`, `/forgot-password`, `/reset-password` (no-referrer, token never leaked), `/profile`; labeled fields, autocomplete hints, `role=alert` errors, `role=status` notices. Playwright (real browser, test DB, real Mailpit emails): register → unconfirmed → email link → confirmed; wrong password and unknown account show the same message; crafted `?next=//evil.example` lands on `/profile`; forgot → email → reset page → old password refused, new one works; unknown address gets the same reply; invalid link explains and offers a new one. Rate limiting stays on (Better Auth: 3 sign-ins / 10 s per IP — integration proves the 4th gets 429); `AUTH_RATE_LIMIT=off` exists only for a local *_test database (refused otherwise, unit-tested) and is used by the E2E suite.*
- [x] **T1.05 — Protected routes.** Server-side session check on every protected page/route (no client-only redirects); sign-out clears the session. *Evidence: `requireSession()` validates against the database on the server (cookie cache off) and redirects to `/login?next=…` before any private data renders; `/profile` is per-request (`force-dynamic`, never prerendered); Playwright: signed-out visit → login redirect with nothing private on the page → sign in → back to `/profile`; sign-out clears the session. Every future protected page/route uses the same helper.*

### P1-01b — Game-access token bridge (ADR-028, ADR-032)

- [x] **T1.06 — Local Ed25519 keys.** Bootstrap generates the key pair into `C:\vtt-data\secrets` and writes `GAME_ACCESS_JWT_*` into git-ignored env files; env validation on web and game-api. *Evidence 2026-11-11 (LOCAL): `scripts/local/gen-game-access-key.mjs` (Node crypto Ed25519) called once by bootstrap → stored in `C:\vtt-data\secrets` (kid `local-2026-11-11-…`); bootstrap appends only missing lines (re-run: no change): private key + kid on web only, public JWKS on all game-api env files. Verified: web key signs, game-api JWKS verifies, kid matches, no private key in game-api env. Validation — game-api: strict public Ed25519 JWKS (1–4 keys; `d`, RSA, Ed448, empty, duplicate kids, bad JSON rejected), issuer local outside production / https in production; web: key must load as Ed25519, issuer must equal the web origin, errors never echo key material (13 new unit tests). Integration and E2E use throwaway per-run key pairs; CI generates its own. Built apps start with the real dev env files (ready 200, auth route 200). Tracked-file secret scan incl. the private key: 0 hits.*
- [x] **T1.07 — `POST /api/game-access` (web).** Fresh session check, profile upsert safety net, rate limit 10/min/account, 300 s EdDSA JWT with `iss aud sub sid jti iat nbf exp kid`. *Evidence 2026-11-11 (LOCAL): `apps/web/src/app/api/game-access/route.ts` + `lib/game-access.ts` (jose). Order: Origin must equal the web origin (403 otherwise, before any session lookup) → database-checked session (401 otherwise) → 10 tokens/min/account (429 + Retry-After) → `ensureProfile` safety net → EdDSA JWT, header `{alg: EdDSA, kid, typ: JWT}`, claims exactly `iss aud sub sid jti iat nbf exp` (no roles), 300 s; body overrides (audience/sub/role) ignored; `Cache-Control: no-store`; token never logged. Unit (6): verifies with the matching public key, exact claims, unique jti, tampered/other-key/expired rejected, limiter window. E2E (4, real route, test DB): 401 signed out, 200 own `sub`, 403 foreign origin, 11th request 429.* *Changed 2026-12-17: 30 tokens/min/account (every full page load takes one; 10 blocked quick clicking); the E2E now checks the 31st is refused.*
- [x] **T1.08 — game-api verifier.** EdDSA-only, issuer/audience/time/kid checks, ±30 s skew, current + previous key, active-session (`sid`) check; principal resolution to `profiles.id`; REST + Socket.IO handshake use it (replaces the Phase 0 stub). *Evidence 2026-11-11 (LOCAL): `security/game-access.ts` (jose `createLocalJWKSet` over configured public keys only, `algorithms: [EdDSA]`, exact iss/aud, required claims, ±30 s tolerance, 4 KiB cap) + `security/session-lookup.ts` (active, unexpired session of the same user joined to the profile → `Principal{profileId, authUserId, sessionId, tokenId, expiresAt}`). REST: every `/api/*` request authenticated in an `onRequest` hook (deny by default, also for unknown routes; fails closed without a verifier), 401 envelope + `WWW-Authenticate: Bearer`, health public. Socket.IO: Phase 0 open stub replaced — token required in handshake `auth`, one generic `UNAUTHENTICATED` error, socket disconnected at token expiry (`session.expired`). Unit (18 new): previous-key rotation accepted, retired key / same-kid-wrong-key / alg=none / HS256-with-public-key / wrong iss/aud / missing sid/jti / skew edges / revoked session / malformed headers rejected; socket auth matrix, expiry disconnect, origin refusal. Integration (3): real session rows — active ok; expired, other user’s, profile-less refused; deleting the session (logout) makes an unexpired token fail. E2E bridge: web-issued token accepted by game-api REST and Socket.IO, refused on both after sign-out.*
- [x] **T1.09 — Browser token client.** Memory-only token, refresh at T-60 s, never localStorage/URL; key-rotation test. *Evidence 2026-11-11 (LOCAL): `apps/web/src/lib/game-access-client.ts` (memory-only token, single-flight, refresh at T-60 s, `clear()` on sign-out ignores in-flight results, `apiFetch` adds the bearer and retries once on TOKEN_EXPIRED for GET/HEAD only, `credentials: omit` to game-api) + `lib/game-socket.ts` (token via handshake `auth` callback on every (re)connect, one refresh on UNAUTHENTICATED, reconnect after `session.expired`); home page “Live connection” card (asks the session first, so visitors make no token request). Unit (7): caching/single-flight, T-60 s refresh + listeners, <1 min tokens refreshed, 401 vs 5xx, sign-out during refresh, GET-only retry, source check for storage/URL use. E2E: signed out → “Sign in to connect.”; signed in → “Connected”; no web-storage entries, no JWT in cookies or URL; sign-out → disconnected. Key rotation: `pnpm keys:rotate` / `pnpm keys:retire` (`scripts/local/rotate-game-access-key.mjs`, typed helpers); unit test — old + new tokens verify after rotate, only new after retire, old private key discarded, only managed env lines rewritten. Live drill on the real local key: rotated d153049b → 33241e29 (web signs with new, game-api trusted both, API started ready 200), retired d153049b (game-api trusts only 33241e29). Secret scan 0 hits.*

### P1-02 — Dashboards

- [x] **T1.10 — `GET/PATCH /api/me`.** Own profile only; allowlisted fields; display-name rules. *Evidence 2026-11-11 (LOCAL): game-api `src/profile/{me-routes,profile-store}.ts`; contracts `packages/shared/src/me.ts`. Identity only from the verified token (no id parameter; `?profileId=` / headers ignored). GET returns the strict allowlisted `Me` (profileId, displayName, email, emailVerified, sanitized preferences v1, updatedAt) + ETag, `private, no-store`. PATCH: strict allowlist (profileId/authUserId/email/role/unknown → 422 with client-field-only details, nothing written); display name NFC + trim + collapse, 1–80 code points, control/bidi/zero-width rejected (sign-up uses the same sanitizer, stripping instead); preferences partial merge in one atomic SQL statement; `If-Match` → 412 on stale/malformed. Unit: shared 9 new, routes 8. Integration (real PostgreSQL + real verifier/session lookup, 5): own row only, other user untouched, ETag bumps, stale 412, 5 concurrent preference PATCHes all kept, junk stored JSON sanitized then repaired, deleted session → 401 for GET and PATCH. E2E (3): edit + reload persists, empty name refused with message, stale second tab refused and reloaded. No migration. API_CONTRACTS.md §4.3 records the implemented shape. Secret scan 0 hits.*
- [x] **T1.11 — App shell and campaign dashboard.** Role-aware navigation, campaign cards per role, empty/loading/error states (`UI_UX_SPEC.md` §5.2). *Evidence 2026-11-11 (LOCAL): Shell `apps/web/src/app/_components/app-shell.tsx` (server-validated session decides links: signed in → Campaigns / Account / Sign out; signed out → Sign in / Create account). Dashboard `/campaigns` (`campaign-dashboard.tsx`, `campaign-card.tsx`, `lib/campaign-labels.ts`): cards per role (Owner DM → Manage Campaign, Co-DM → Open Campaign, Player → Enter Lobby, Spectator → View Campaign), Draft/Archived chips, archived section, most-recent highlight, Show more paging, loading / error-with-retry / empty-guidance states. Unbuilt destinations (campaign pages, create, invite entry) are not linked: card actions are visibly disabled with an explanation (UI_UX_SPEC §3). Data: read-only game-api `GET /api/campaigns` (owner or ACTIVE membership, no soft-deleted, strict query, unsigned cursor re-scoped every page — API_CONTRACTS §5.1 note); create/edit/delete stay in T1.12. Tests: game-api unit 5 + integration 7 (owner/player/spectator/co-DM/inactive/non-member views, deleted hidden, status filter, 3-page cursor walk, forged cursor stays in scope, 7 bad queries → 400, 401 without token); web unit 2; E2E 4 (signed-out shell + redirect, empty state with no fake Create button, seeded role cards + archived + non-member campaign absent, 503 → error → retry). In-campaign role navigation arrives with campaign pages (T1.12+). Invitation-pending state waits for invitations (T1.14/T1.15).*

### P1-03 — Campaign lifecycle

- [x] **T1.12 — Campaign REST.** `GET/POST /api/campaigns`, `GET/PATCH/DELETE /api/campaigns/:id`, `POST …/restore`; create = campaign + owner DM membership + `campaign_state` in one transaction with `Idempotency-Key`; `If-Match`/412; archive; soft delete with 30-day restore; strict versioned settings schema (character-readiness placeholders). *Evidence 2026-11-11 (LOCAL): game-api `src/campaigns/{campaign-routes,campaign-store}.ts`, contracts `packages/shared/src/campaigns.ts` (+ `text.ts`). All seven routes; create = campaign + owner `dm` membership + `campaign_state` + audit + idempotency record in ONE transaction; `If-Match`/412 (428 when missing, only after visibility/owner checks); status machine draft→active↔archived, archived read-only, ruleset change only in draft; soft delete 204, owner-only restore within 30 days, `?view=deleted` trash list; strict versioned settings v1 (seven character-readiness switches + grid unit); `audit_log` rows with field names only, denied attempts recorded. Integration (real PostgreSQL, 14): atomic create incl. membership/state/audit, ruleset known/unknown, 400/422 with zero writes, replay + key reuse 422 + per-user key scope, **10 concurrent duplicate creates → exactly 1 campaign**, member/outsider/lapsed/bad-id visibility (identical 404 bodies), owner edit + ETag + settings merge, 428 vs 403/404 ordering, co-DM 403 + denied audit, stale/weak/malformed If-Match 412 and **5 concurrent edits → exactly 1 wins**, full status lifecycle + audit actions, identity fields 422, delete/trash/restore/restore-again, 31-day window → 409. Shared unit 5. E2E (3 new, real browsers): create via UI (double click → one campaign), activate, edit + persist after reload, archive read-only, unarchive; delete confirm/cancel, player loses access, owner restores, player regains access; outsider URL → not found. Web: `/campaigns/new`, `/campaigns/[id]` (overview for all, owner controls), dashboard Create Campaign + working card links + Recently deleted/Restore. Socket eviction on delete deferred to T1.17 (no campaign rooms yet).*

### P1-04 — Memberships

- [x] **T1.13 — Member REST.** `GET/PATCH/DELETE …/members/:profileId`; allowlisted typed grants (AUTH §5.3); owner cannot be removed/demoted/leave; co-DM limited management; deactivate, never delete. *Evidence 2026-11-11 (LOCAL): contracts `packages/shared/src/members.ts` (12 allowlisted grants, role applicability, effective-permission re-filtering on read); pure policy `apps/game-api/src/campaigns/member-policy.ts`; `member-store.ts` (one transaction, campaign row shared-locked, actor + target rows locked together in id order); routes `member-routes.ts` (GET/PATCH/DELETE; DELETE = deactivate, on self = leave). Owner membership never changed/demoted/deactivated/left; co-DM with `members.manage_limited` limited to players/spectators and spectator grants; no self-changes; role change resets grants; `If-Match` 428/412; archived 409 except leave; audit rows (names only, denied attempts recorded). Unit 9 (policy matrix). Integration 15 (real PostgreSQL): roster projection (no emails/grants/inactive for players), admin view for owner/manager, outsider/inactive 404, promotion + normalized storage + audit + ETag, owner protection by owner and manager, limited co-DM escalation attempts all refused with DB unchanged, player/grant-less co-DM 403 + denied audit, 422 cases (dm role, wildcard, wrong schemaVersion, misapplied grant, identity field, empty), 428/412 + 5 concurrent → 1 wins, cross-campaign ids 404, grant revocation effective on next request, deactivate → no campaign/roster/dashboard access with row kept + idempotent + reactivation, player leave + cannot self-reactivate, archived freeze but leave allowed. E2E 2 (two browsers): read-only roster for player, owner role/grant change visible to player, removal → player "not found", reactivation restores, player leaves after confirmation. Socket room eviction deferred to T1.17.*

### P1-05 — Invitations

- [x] **T1.14 — Invite create/list/revoke.** 256-bit code, SHA-256 hash stored, code shown once (`codeUnavailable` on replay), defaults 7 days / 1 use / `player`, role limits by inviter, rate limits. *Evidence 2026-11-11 (LOCAL): contracts `packages/shared/src/invites.ts`; `apps/game-api/src/campaigns/{invite-policy,invite-store,invite-routes}.ts`. 32-byte base64url code, only SHA-256 stored; code returned once in a `no-store` 201, link `<web>/join#<code>` (fragment never reaches servers); idempotent replay returns metadata + `codeUnavailable: true`; defaults player / 7 days / 1 use, bounds 1–720 h and 1–20 uses; owner invites any role, co-DM with `invites.manage_limited` players/spectators only (sees/revokes only those); per-person 20/hour (429 + Retry-After) and per-campaign 25-open limits enforced inside the create transaction under an advisory lock; archived → 409; revoke idempotent, campaign-scoped; audit for create/revoke/denied, metadata only; log redaction for `inviteUrl`/`code`. Unit 3. Integration 12 (real PostgreSQL): hash-only storage and **code absent from invites/idempotency/audit tables and logs**, unique codes, replay without code + key reuse 422, bounds/role/extra-field 422, role limits + denied audit, archived 409, rate limit 429 with nothing written, **10 concurrent creates with 15 used → exactly 5**, open cap with revoked not counted, list projection per role without codes/hashes, revoke rules incl. cross-campaign 404, `canInvite` per role. E2E 2: create spectator link shown once (gone after reload, not in page HTML), listed, revoked, `/join` page exists; players get no Invitations panel. Redemption is T1.15.*
- [x] **T1.15 — Invite redemption.** One transaction with `SELECT … FOR UPDATE`; verified email required (NEW-B); already-active members consume nothing and cannot escalate; generic failures; signed-out link → login → resume. *Evidence 2026-11-11 (LOCAL): `apps/game-api/src/campaigns/redeem-{routes,store}.ts`, `src/security/attempt-limiter.ts`, contracts in `packages/shared/src/invites.ts`; web `/join` (`join-flow.tsx`, `lib/pending-invite.ts`), register `?next=`, confirmation email returns to `/join`, sign-out clears the pending code. One transaction with invite `SELECT … FOR UPDATE` and membership `FOR UPDATE`; NEW-B verified email checked before the code is looked at; owner/active member → `joined:false`, nothing consumed, role unchanged; former member rejoins with invited role and no grants; one generic 404 for every unusable code; per-account and per-IP attempt limits (429 + Retry-After). Integration 11 (real PostgreSQL): join + no grants + audit + code not stored, already-joined on used-up link + same-key replay, no escalation via co-DM invite + owner no-op, former-member rejoin drops grants, unverified 403 for valid and garbage codes alike, 9 kinds of unusable code → identical 404 bodies, **10 users vs 3-use invite → exactly 3**, **same user 5 parallel → 1 join, 1 use**, request-shape 400/422/401, account and IP limiters. Unit: limiter 2, pending-invite 4. E2E 3 (real browsers + Mailpit): signed-out link → create account → confirm email → back to /join → join → campaign opens, owner sees the member, **code seen only in the redeem POST body**, storage cleared; re-opening as member → "already a member"; revoked link → generic message, campaign name never shown; `/join` without a link. Found and fixed: re-opening a link while on /join (fragment-only navigation) now restarts the flow with a fresh idempotency key.*

### P1-06 — Server authorization

- [x] **T1.16 — Policy library.** `apps/game-api/src/security/`: `requireCampaignAccess`, capability evaluator, resource-ancestry resolver; 401/403/404 rules (AUTH §7); used by every route. *Evidence 2026-11-11 (LOCAL): `apps/game-api/src/security/{capabilities,campaign-access,resource-ancestry,route-access}.ts` + `src/http/params.ts`. `requireCampaignAccess` (401 → 404 → 403, default deny), single capability evaluator `can()` (9 capabilities, no wildcard, grants re-filtered per role), resource-ancestry resolver (allowlisted kinds `invite`, `member`; always scoped by campaign id), and mandatory per-route `config.access` declarations enforced at startup and before every handler. Campaign, member and invite stores now resolve standing through the shared resolver and decide through `can()`; member/invite policies delegate to it; duplicated route helpers removed. Unit: capability matrix (every capability × 7 standings incl. forged grants on a player), `accessFromRow` rules, undeclared route refuses startup, campaign declaration needs `:campaignId` + access DB, reviewed table of all 15 routes. Regression: all integration (89) and E2E (38) suites pass unchanged except one deliberate audit change (refused invite revokes are now recorded as `denied`). AUTH_AND_PERMISSIONS.md §7.1 documents the implementation.*
- [x] **T1.17 — Revocation and audit.** Membership/role change and logout → future requests denied, sockets evicted; 15 s idle-socket revalidation scaffold; `audit_log` writes for account/invite/membership events. *Evidence 2026-11-11 (LOCAL): game-api `src/realtime/{revocation-hub,socket-server}.ts`, `src/security/session-lookup.ts` (`createActiveSessionsQuery`); web `src/lib/{account-audit,auth,game-socket}.ts`, `src/app/realtime-status.tsx`. Sockets join `profile:`/`session:` rooms; 15 s batched session revalidation → `session.revoked` + disconnect; post-commit eviction from `campaign:<id>`/`:dm` rooms + `campaign.access_changed` on member change/removal/leave and campaign archive/delete; REST denial on the next request. Account audit via Better Auth hooks: create, sign-in (method), sign-out/session end, email verified, password reset (`onPasswordReset`), password change (success-only after-hook) — no email/token/password in rows; invite/membership/campaign events already audited. Unit: revalidation + hub (4), audit mapping (3). Integration: real-PostgreSQL revocation (4: removal → eviction + 404, leave + delete eviction, archive notice, session row deleted → socket revoked < 1 s at 100 ms interval + REST 401 + reconnect refused); Better Auth audit flow (sign-up, verification link, sign-in, sign-out, reset link, failed and successful password change, no secrets in rows). E2E: sign-out in a second tab ends the first tab’s live connection in ~6 s with no reload. Campaign rooms themselves are joined from Phase 2 (`campaign.join`).*

### P1-07 — Security tests and phase gate

- [x] **T1.18 — Fixture identities.** Alice/Bob/Carmen/Drew/Erin builders (AUTH §13.1), isolated by run ID. *Evidence 2026-11-11 (LOCAL): `apps/game-api/src/test-support/world.ts` (`createWorld`: Alice owner A / player B, Bob player A / owner B, Carmen co-DM A with no grants, Drew spectator A, Erin player B only; real users with verified email, profiles, sessions and token signers; both campaigns share one name so only ids differ; open 5-use player invite per campaign with a known code; `as()` request helper, `grant()`, run-scoped `cleanup()`; refuses non-`*_test` databases) and `full-app.ts` (API wired exactly like `server.ts`). ESLint forbids importing `test-support` from application code (verified with a probe file); production bundle contains no fixture code (build exit 0, 0 matches). Integration 6: every identity sees exactly its §13.1 campaigns/roles via the real API, Carmen has no grants and `grant()` changes only what it names, two worlds built in parallel are disjoint (cross-world GET → 404), fixture invites redeem, cleanup removes all of a run’s rows (incl. rows created through the API) and nothing else, non-test DB refused. Phase 2+ seed objects (scenes, tokens, notes, rolls, handouts) are added in their phases.*
- [x] **T1.19 — Authorization matrix.** AUTH §13.2 identity/roles/invitation checklist; API-002…API-009, API-026, API-027, API-029; direct-request denials independent of UI. *Evidence 2026-11-11 (LOCAL): `apps/game-api/src/security/authorization-matrix.int.test.ts` — 24 direct-request tests (no UI) on the §13.1 world against the API wired exactly like the server: API-002 (all 15 routes 401, no data), API-003 (expired / not-yet-valid / wrong issuer / audience / kid / signature / missing sid / other user’s session, logged-out and expired sessions), role spillover A↔B both directions, per-identity detail flags, Carmen with no grants vs one grant (no unrelated powers), Drew read-only, API-008 (7 owner-protection / co-DM escalation attempts all 403 + audited as denied, DB unchanged), API-005, API-006 (outsider 404 bodies identical to random ids; cross-campaign ids through another campaign’s URL; malformed ids), API-009 (removal and demotion effective next request), API-007 (revoked / expired / wrong-length codes one generic answer; 2-vs-1-use race; repeat redemption no extra use or role change; no disclosure), API-026 (unknown field, wrong type, too long → 422; malformed / non-JSON → 400; >1 MiB → 413; no internals; nothing written), API-004 / API-027 (concurrent campaign retries → 1 campaign / 1 owner membership / 1 state row; invite replay `codeUnavailable`). API-029 covered by `packages/db` `migrations.int.test.ts` (fresh + populated). **Mutation check:** temporarily letting co-DMs edit campaigns made 3 matrix tests fail; restored (no diff). AUTH §13.2: 16 identity/role/invitation items ticked with test references; items needing later-phase features left open.*
- [x] **T1.20 — Concurrency and persistence.** 10 parallel redemptions of a 3-use invite → exactly 3 memberships; duplicate creates → one campaign; data survives refresh, sign-out, API and PostgreSQL restart. *Evidence 2026-11-11 (LOCAL): **Concurrency:** 10 parallel redemptions of a 3-use invite → exactly 3 memberships and uses_count 3 (`redeem.int`); one user ×5 parallel → 1 join (`redeem.int`); 10 concurrent duplicate campaign creates → 1 campaign (`campaign-lifecycle.int`); concurrent campaign/member edits → exactly one wins (`campaign-lifecycle.int`, `members.int`); invite-creation rate limit under 10 concurrent requests exact (`invites.int`); matrix races (`authorization-matrix.int`). **Persistence:** `test-support/persistence.int.test.ts` runs a full scenario (create + activate + settings, three invitations, four joins, a grant, a removal, a profile change) over HTTP against the REAL server process, stops it (exit 0), starts a new process → all 25 identity views identical; sign-out → 401, sign in again → identical lists and profile. **PostgreSQL restart drill** (`pnpm drill:persistence`, test DB only): seed 25 views → control verify reported “INCONCLUSIVE (no restart)” → `Restart-Service postgresql-x64-17` (elevated, approved) → verify: PostgreSQL start time 2026-11-10T23:13:38Z → 2026-11-11T12:25:17Z, 25/25 views identical, RESULT PASS (each verify is also a fresh API process) → cleanup removed rows and file; `services:status` HEALTHY afterwards. Browser refresh persistence covered by E2E (`table-profile`, `campaign-lifecycle`, `members`).*
- [x] **T1.21 — Phase 1 gate.** Map evidence to `PHASES.md` Phase 1 exit criteria; two-browser demo (DM + invited player); owner approval before Phase 2. *Progress 2026-11-11 (LOCAL) — evidence map prepared in `docs/PHASE1_GATE.md` (all five exit criteria + release gate → tests that ran); PHASES.md P1-01…P1-07 and exit criteria ticked; dev environment smoke-tested (`pnpm dev`: API ready with database/schema/storage ok, web home 200; stopped by PID, ports freed); dev DB migrations current (4 recorded, none pending). **Owner ran the two-browser demo on the local dev servers and approved on 2026-11-11 (“looks good and works … move on”); recorded in PHASE1_GATE.md §6. Dev servers stopped afterwards (ports 3000/4000 freed).***

## 4B. ACTIVE: Phase 2 — maps, tokens, live rooms, persistence, character onboarding (local only)

**Authority:** `PHASES.md` P2-01…P2-13 and exit criteria; `IMPLEMENTATION_PLAN.md` Phase 2 (milestones 2A–2D); **Contract Amendment Set 2** (ADR-040…ADR-050, approved 2026-11-11); `MAP_ENGINE.md`, `REALTIME_PROTOCOL.md`, `ASSET_STORAGE.md`, `CHARACTER_SHEETS.md`. Everything runs on local PostgreSQL and the local private S3 store. New tasks for P2-01…P2-09 are `T2.24+`; the character tasks `T2.01`…`T2.23` (backlog below) keep their IDs. Each milestone ends with a short owner demo.

**Milestone 2A — Assets and scenes (P2-01, P2-02)**

- [x] **T2.24 — Phase 2 schema, part 1.** Migration for `assets`, `asset_upload_intents` (ADR-043), `scenes`, `scene_layers`, simple `scene_objects` (ADR-044), `game_sessions` table (ADR-045); composite same-campaign FKs; `campaign_state` scene pointer FK. Tested on clean and populated local databases. *Evidence 2026-11-11 (LOCAL): migration `0004_phase2_assets_scenes` (`packages/db/src/schema/{scenes,state}.ts`; additive only — no drops) creating `game_sessions`, `assets`, `asset_upload_intents`, `scenes`, `scene_layers`, `scene_objects` with same-campaign composite FKs (incl. `campaign_state` scene/session pointers), allowlist/format checks, object keys pinned to their own campaign, confirmed⇔asset intents, DM-only `gm` layer, RESTRICT deletes (DATABASE_SCHEMA §4.3a). `phase2-schema.int.test.ts` (10 tests, each rule proven by violating it with the exact SQLSTATE); `migrations.int.test.ts` updated (fresh DB: 5 migrations, 18 tables) + new **populated Phase 1 → Phase 2 upgrade** test (campaign, member, state version 7 preserved; scene creatable and activatable). Dev DB: `pnpm backup` first, then `pnpm db:migrate` → applied 0004 (5 recorded), re-run no-op. Full suite: unit 156, integration 159, E2E 39 — all pass.*
- [x] **T2.25 — Private uploads.** Storage adapter; `upload-intent` → direct private upload → `confirm` (server HEAD + `sharp` verification of type/dimensions/size, exactly one `assets` row); short-lived authorized reads tied to the resource that uses the asset; report-first cleanup of expired intents. *Evidence 2026-11-11 (LOCAL): contracts `packages/shared/src/assets.ts`; `apps/game-api/src/assets/{asset-service,asset-routes,verify-upload}.ts`; capability `assets.manage` (owner, co-DM with scene.manage) in the shared evaluator + matrix; routes declared in the reviewed policy table (20 routes); `sharp` 0.35.5. Intent → presigned PUT straight to private SeaweedFS (CORS verified locally) → confirm reads the real bytes: exact size, SHA-256, magic-byte type = declared, full decode, ≤ 8192 px / 40 MP; failures delete the object and mark the intent failed; exactly one asset per intent (retry returns it). Reads: managers any image; others only the active scene’s background; 60 s URLs; invisible = nonexistent 404. Quotas: 10 pending per person, 1 GiB per campaign. Soft delete refused while in use. `pnpm uploads:cleanup` (report-first, `--apply` to remove). Unit 6 (verification: real PNG/JPEG/WebP, mismatches, HTML/SVG/script/PDF disguises, truncated data, oversize, magic bytes). Integration 15 against real PostgreSQL + SeaweedFS: happy path with sanitized name and no key/bucket/signed URL leaks, idempotent retries, disguised file rejected and deleted, size/checksum/missing/expired, input rules, role matrix with denied audits, creator-only confirm, archived, both quotas, URL serves the exact bytes and expires in ≤ 60 s, player/spectator/co-DM only while it is the active background (list too), cross-campaign 404, in-use delete refused, cleanup report vs apply. API-002 matrix extended to 20 routes. Dev: `pnpm uploads:cleanup` → 0 found.*
- [x] **T2.26 — Scene REST.** List (visible scenes only), create, read, patch with `If-Match`, archive; square grid metadata (hex rejected until Phase 5); default layers per scene; DM / co-DM with `scene.manage` only. *Evidence 2026-11-11 (LOCAL): contracts `packages/shared/src/scenes.ts`; `apps/game-api/src/scenes/{scene-store,scene-routes}.ts`; capability `scenes.manage` (matrix + reviewed policy table now 25 routes; API-002 covers all 25). Create with idempotency (rejected requests release the key), square grid only (hex 422 until Phase 5), background = same-campaign live map asset supplying size, unit from campaign setting, four default layers with DM-only `gm`; PATCH with If-Match + grid merge; archive instead of delete, active scene protected, restore via `archived:false`. Visibility: managers all scenes; players/spectators only the active scene, no `gm` layer, hidden scenes indistinguishable from nonexistent. Integration 10 (real PostgreSQL): defaults/layers/Location/ETag, unit follows campaign, concurrent retry → 1 scene + key reuse 422, 9 validation cases with zero writes, role matrix + denied audits, archived campaign 409, visibility per role before/after activation incl. no-gm layers and identical 404s, cross-campaign 404, PATCH 428/412/merge/background checks, archive rules + includeArchived + restore. Fixture `world.cleanup()` now also removes Phase 2 rows.*
- [x] **T2.27 — DM scene library UI.** Scene list, map upload with progress and the spoiler-safe-art notice (ADR-048), grid size/offset form, switch scenes. *Evidence 2026-11-11 (LOCAL): page `/campaigns/[id]/scenes` (`scene-library.tsx`, `map-preview.tsx`), browser upload helper `apps/web/src/lib/upload.ts` (SHA-256 in browser → intent → XHR PUT with progress straight to private storage → server-verified confirm; one idempotency key per chosen file and per form), `CampaignDetail.canManageScenes` + campaign nav "Scenes" link for managers only. Library: scene cards with private map preview (60 s authorized URL) and an SVG grid overlay that previews edits live, size/grid chips, "In play" marker, Edit grid (PATCH with If-Match, stale → reload notice), Archive (disabled for the scene in play), Archived list with Restore; new-scene form with the spoiler-safe-art notice (ADR-048), upload progress stages, blank-grid option with width/height. Activation stays with the live map (T2.32). E2E 3 (real browser, real SeaweedFS): upload a real PNG → scene with 320×240 size and grid chip, preview image served by a 60 s signed URL, grid edit persists after reload, archive → restore; blank-grid scene; disguised HTML “.png” refused with the server’s message and no scene created; player has no Scenes link and gets the DM-only message. Full suite: unit 162, integration 184, E2E 42.*

**Milestone 2B — Live map (P2-03…P2-08)**

- [x] **T2.28 — `@vtt/game-engine` grid math.** Pure center-anchor (ADR-047) snapping and screen ↔ world ↔ grid transforms shared by browser and server; exhaustive unit tests (1×1, 2×2, borders, zoom). *Evidence 2026-11-11 (LOCAL): new workspace package `@vtt/game-engine` (`packages/game-engine/src/grid.ts`, pure functions, no I/O). Center anchor per ADR-047 for sizes ½/1/2/3/4; snapping (odd → cell centres, even → intersections, tiny → cell centre, ties up), footprint cells, grid ↔ pixel with offset, screen ↔ map with camera, scene bounds, inclusive whole-footprint bounds check, diagonal-as-one distance, and `canonicalTokenPosition` (snap + bounds, refuse otherwise — never clamp). 12 unit tests: MAP_ENGINE worked examples, exhaustive sweeps (parity per size, nearest centre, idempotence, ≤ ½ cell movement), cell coverage counts, exact round trips at several zooms/offsets, full screen-click → cell chain, edge cases, refusal of non-finite/unsupported sizes. **Mutation check:** breaking even-size snapping made 3 tests fail; restored. Repo checks: lint/format/typecheck exit 0; unit 174 (12 new). Integration/E2E not rerun (no app code changed).*
- [x] **T2.29 — Phase 2 schema, part 2.** `actors` minimal + `creation_status`/`creation_profile`/`submitted_revision`, `character_reviews`, `character_waivers`, `campaign_members.selected_actor_id` (ADR-042), `tokens`, `game_events`, `command_receipts`, `game_snapshots`.
  *Evidence 2026-11-11 (LOCAL):*
  - **Migration** `0005_phase2_actors_tokens_live` creates 7 tables and adds `campaign_members.selected_actor_id`, with no DROPs. Applied to the test DB, and to `vtt_dev` after `pnpm backup`; a re-run applied nothing.
  - **Same-campaign composite foreign keys:** actor parent and portrait; review actor; waiver actor and waiver → `campaign_members` (members only); selected actor; token scene, actor and image; token layer → its own scene; event session and scene.
  - **Checks:**
    - PC ⇔ owner plus a status from the 7 ADR-041 values; non-PCs have none.
    - Token sizes {½, 1, 2, 3, 4}, matching the grid engine.
    - Unique event and snapshot per `(campaign, state_version)`; unique receipt per `(campaign, person, command_id)`; applied ⇔ committed version.
  - **Tests:** `phase2b-schema.int.test.ts` has 11 tests that break each rule on purpose and assert the exact SQLSTATE (23514 check, 23503 foreign key, 23505 unique). A new populated 0004 → 0005 upgrade test keeps old members, scenes and layers, and creates an actor, a token and a selection on them.
  - `world.cleanup()` covers the new tables.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 174, integration 196 and E2E 42 all passed.
  - **Also fixed:** a duplicated 223-line block in `DATABASE_SCHEMA.md` from T2.24. §4.4a notes added.
- [x] **T2.30 — `@vtt/map-renderer` (PixiJS 8).** Client-only mount/teardown, background, pan/zoom/fit/fullscreen, responsive sizing, square-grid overlay.
  *Evidence 2026-11-11 (LOCAL):*
  - **Package:** new `@vtt/map-renderer`, using `pixi.js` pinned to 8.22.0 (8.23.0 is under the 7-day release-age rule).
    - Pure `camera.ts`: fit, limits, clamp, pan, zoom about a point, world transform. The camera is local and transient.
    - Pure `grid-lines.ts`: square-grid lines honouring the offset, capped in density.
    - Browser-only `renderer.ts` (`@vtt/map-renderer/browser`, dynamically imported): WebGL app sized to its host; background image loaded via the short-lived authorized URL, which is never stored; grid overlay; drag pan, wheel zoom and a hover cell readout; resize keeps the map point; handles a lost graphics context; `destroy()` frees GPU resources and removes the canvas. A late image from a previous scene is ignored.
  - **Web:**
    - `features/map/map-board.tsx`: toolbar (zoom ± / Fit / Full screen), readout, and keyboard (+ − 0 F, arrows) only while the board has focus. Handles the strict-mode double mount and shows a no-WebGL message.
    - DM-only page `/campaigns/[id]/scenes/[sceneId]` (server-decided `canManageScenes`), plus an "Open map view" link on each scene card. Card thumbnails stay SVG, so there is one WebGL context per page.
  - **Tests:**
    - 12 unit tests: fit and padding, limits, clamp, drag follows the pointer, wheel zoom keeps the anchored point at several anchors and factors and at the limit, Pixi transform equals `mapToScreen`, same cell after resize, grid lines with offset, edges and density cap.
    - **Mutation check:** breaking the zoom anchor made 2 tests fail; restored.
    - E2E `map-view.spec.ts` (real Chromium/WebGL):
      - Screenshot pixels show the red map inside, a grid line at x = 250, and the board colour outside.
      - Hover gives the right cell after fit, toolbar zoom, wheel zoom (anchor fixed within 1 px), drag pan, Fit, keys and a window resize.
      - Full screen enters and exits; leaving the page removes the canvas; no page errors.
      - A player opening the URL gets no board and makes no asset-access request.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 186, integration 196 and E2E 44 all passed.
- [x] **T2.31 — Per-viewer projection + snapshot.** One projection module from rows to DM/player/spectator DTOs; `GET …/snapshot` (opaque `viewCursor` for players); secret-canary test helper reused by every later phase.
  *Evidence 2026-11-11 (LOCAL):*
  - **Contract** `packages/shared/src/snapshot.ts`: two strict shapes chosen by the server. `manager` (owner DM, or a co-DM with `scene.manage`) has every token, the `gm` layer and `stateVersion`. `member` (players, spectators, co-DMs without the grant) has only the active, unarchived scene, the party layers and party tokens. A token's `version` is sent only on a token the viewer controls (their own PC, unlocked). Strict output parsing is the leak guard.
  - **Projection** `apps/game-api/src/live/projection.ts` is the single rows → DTO module; it reuses the scene DTO builder (helpers exported from `scene-store.ts`).
  - **Loader** `live/snapshot-store.ts` reads everything in one `REPEATABLE READ, READ ONLY` transaction and never reads `game_snapshots`/`game_events`.
  - **Route** `live/snapshot-routes.ts`: `GET /api/campaigns/:campaignId/snapshot[?sceneId=]` with `Cache-Control: private, no-store`. Any other query parameter → 400. A member naming a non-active scene gets the same 404 as a nonexistent scene; non-members get 404. Reviewed policy table and API-002 now cover 26 routes.
  - **View cursor** `live/view-cursor.ts`: `v1.` + AES-256-GCM over {view epoch, stateVersion, sceneId}, bound to campaign + profile. The epoch is a digest of role, ownership and grants. The key is random per process, so after a restart the client takes a full snapshot.
  - **Canary helper** `test-support/secret-canary.ts` (`text`/`id`/`assertAbsent`/`assertPresent`): case-insensitive scan of any payload, with a non-vacuous presence check.
  - **Tests:**
    - Unit 17: projection 9, cursor 5, canary 3.
    - Integration 13 (`live/snapshot.int.test.ts`, real PostgreSQL):
      - DM view has every planted canary. Player, spectator and co-DM without grants have none, and no version.
      - Only Bob controls his PC token, and not once it is locked. Granting/removing `scene.manage` switches the view.
      - Non-members and former members get identical 404s. A prepared scene gives the same 404 as a random id; a manager can open it.
      - Cross-campaign scene → 404. Five override/malformed queries → 400.
      - No active scene, and an archived active scene, give an empty member view.
      - The cursor opens only for its viewer and dies on demotion (RT-025).
      - 25 concurrent writes vs 25 reads: version and token rows always agree.
      - A fresh API process returns identical state (API-014).
  - **Mutation checks:**
    - Letting `conditional` tokens through to members → 2 unit + 2 integration failures.
    - READ COMMITTED instead of REPEATABLE READ → the consistency test failed 3/3 runs.
    - Both restored.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 203, integration 209 and E2E 44 all passed.
  - **Docs:** `API_CONTRACTS.md` §6.1 "As implemented".
- [x] **T2.32 — Socket rooms.** `campaign.join`/`leave`, `scene.view`, `scene.activate` through `requireCampaignAccess`; race-free join (buffer during snapshot); eviction (T1.17) applies.
  *Evidence 2026-11-11 (LOCAL):*
  - **Contracts** `packages/shared/src/realtime.ts`: join/leave/view requests, `SceneActivateCommand`, `SnapshotAck`, `LeaveAck`, `GameAck`, `SceneActivatedEvent`, `AccessChangedEvent`, error codes.
  - **Rooms** `apps/game-api/src/realtime/live-rooms.ts`, wired through `attachSocketServer({ live })`. One store shares REST and sockets, so there is one cursor key.
    - Each socket subscribes to one campaign: `campaign:<id>`, plus `:dm` for managers. Room membership is the subscription, so T1.17 eviction stops delivery.
    - Every request checks the session and reloads access. Requests on a socket run in arrival order. Buffering makes the join race-free.
    - A refused `scene.view` keeps the current subscription.
  - **`scene.activate`** `live/scene-commands.ts`, in one transaction: `campaign_state` FOR UPDATE, receipt dedupe, optional `expectedVersion`, same-campaign unarchived scene, pointer + `state_version++`, one `game_events` row, one receipt.
    - Members get `FORBIDDEN`, which is audited; non-members get `NOT_FOUND`.
    - After commit, each subscriber gets a full fresh per-viewer snapshot.
  - **Web:**
    - New page `/campaigns/[id]/play` (`live-table.tsx`) and hook `features/live/use-campaign-live.ts`. The hook joins on every (re)connect and replaces the view on each snapshot. On `access_changed` it drops the view and re-joins.
    - The DM scene picker ("Put in play" / "Clear the table") appears only when the server says `canManageScenes`.
    - "Table" link in the campaign nav.
  - **Tests:**
    - Integration 15 (`live-rooms.int.test.ts`, real Socket.IO + PostgreSQL):
      - Per-role join snapshots with canaries.
      - Refusals: non-member, invalid payload, protocol 2, missing ACK, prepared scene = random id. A signed-out session is refused and disconnected.
      - Activate: exactly one event + receipt + version bump, per-viewer fan-out, campaign B silent.
      - Player, spectator and plain co-DM refused and audited; erin `NOT_FOUND`; a granted co-DM is allowed.
      - Four concurrent same-id retries apply once and fan out once; reused id with another body refused.
      - Stale version, archived and foreign scenes refused with no commit; null clears the table.
      - `scene.view` for manager/member; `NOT_SUBSCRIBED` before join and after leave; switching campaigns leaves the first.
      - The join race with the commit before and after the snapshot read, checked by ordered arrival log.
      - A removed player is evicted and cannot rejoin; a co-DM losing the grant rejoins with the member view.
    - E2E 1 (`tests/e2e/live-table.spec.ts`, two browsers): the player table follows the DM's switches live, the prepared scene name never reaches the player, the scene survives a reload, and clearing the table works.
  - **Mutation checks:**
    - No buffering → both race tests failed.
    - No receipt dedupe → the retry test failed.
    - Both restored.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 203, integration 224 and E2E 45 all passed.
  - **Not yet:**
    - The play page is open to every member. The eligible-PC gate arrives with Milestone 2C (T2.12).
    - A UI retry after an ACK timeout uses a new commandId; this is harmless for `scene.activate`. Lost-ACK retry with the same id is T2.36.
    - Live-command rate limits are T2.38.
  - **Docs:** `REALTIME_PROTOCOL.md` §8.1 "As implemented".
- [x] **T2.33 — Durable command pipeline.** Zod → session/membership/capability → one transaction (receipt-first dedupe, deterministic row locks, per-resource version check, write, `state_version++`, one `game_events` row) → ACK → per-viewer fan-out after commit.
  *Evidence 2026-11-11 (LOCAL):*
  - **Pipeline** `apps/game-api/src/live/command-pipeline.ts`:
    - Steps: access (campaign FOR SHARE; non-member `NOT_FOUND`; no permission `FORBIDDEN` + audit; archived `READ_ONLY`) → `campaign_state` FOR UPDATE → receipt dedupe, after re-authorization → `spec.execute` → `state_version++` + one event + one receipt → COMMIT.
    - `execute` locks only through `lockRows`: whitelisted tables, one campaign, ascending id. Versions are checked with `versionMatches`.
    - A receipt unique-violation resolves as a duplicate. Only `40001`/`40P01` are retried (max 3, observable through `onRetry`).
  - **`scene.activate`** is now a pipeline spec (`live/scene-commands.ts`).
  - **Socket wiring:** `defineLiveCommand` + `LIVE_COMMANDS` registry in `realtime/live-rooms.ts`.
    - The ACK goes out after commit, then `fanout` (skipped for duplicates).
    - `publish(campaignId, version, projector)` projects per subscriber at delivery time, against current access and viewed scene. The result is an event, a fresh snapshot, or nothing.
    - Each socket has an ordered output chain. A resync drains it before reading its snapshot.
  - **`GameAck`** gains an optional `resourceVersion`.
  - **Tests:**
    - Integration 11 (`live/command-pipeline.int.test.ts`, test-only relabel command on real token rows):
      - One commit = one version + event + receipt. 25 concurrent commands get contiguous versions.
      - Six concurrent copies apply once. Reused id with another body/type is refused, and receipts are per person. A removed member's retry → `NOT_FOUND`.
      - Stale version is refused. A throw or rejection after writing rolls back everything.
      - Serialization failure is retried once and applied once; a check violation is not retried.
      - Opposite id orders vs a raw ascending-lock transaction: zero deadlocks or retries.
      - `lockRows` whitelist and campaign scoping; non-member / forbidden (audited ×3) / archived, and `execute` never ran.
    - Integration 4 (`realtime/live-rooms.int.test.ts`, test-only command over real sockets):
      - Per-viewer projection: a hidden-token change reaches managers only, canary-checked.
      - The sender gets its ACK before the event, and a 12-command burst arrives in commit order.
      - A duplicate is not fanned out.
      - A commit during a resync is projected on the NEW view.
  - **Mutation checks:**
    - Reversed lock order → deadlock test failed.
    - No dedupe → 2 tests failed.
    - Projection at publish time → 2 tests failed.
    - All restored.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 203, integration 239 and E2E 45 all passed.
  - **Docs:** `REALTIME_PROTOCOL.md` §9.1 "As implemented".
- [x] **T2.34 — Tokens.** `token.create/move/update/delete` + throttled volatile drag preview; UI to place, select, drag, snap, rotate, label and assign to an actor/player; players move only their own token.
  *Evidence 2026-11-11 (LOCAL) — part 1 (server, commit 2c95cbe):*
  - **Contracts** `packages/shared/src/tokens.ts`: create/move/update/delete commands, drag preview, token events. `expectedVersion` is the token's version and is required for move/update.
  - **Commands** `apps/game-api/src/live/token-commands.ts` on the T2.33 pipeline:
    - Create/delete and privileged update fields: managers only.
    - Move: managers, or the player who owns the token's PC actor while it is unlocked. That player may also change rotation only.
    - A member addressing any token that is not party-visible on the active scene gets NOT_FOUND, identical to a random id. A visible token that is not theirs gets FORBIDDEN; the pipeline now audits resource-level refusals too.
    - Positions are snapped and bounds-checked with `@vtt/game-engine` (new game-api dependency); off-map is refused, never clamped. A size change re-snaps.
  - **Fan-out** `apps/game-api/src/realtime/commands.ts` (registry moved here): each viewer gets `token.created` (placed or revealed), `token.moved`/`updated`, `token.deleted` (removed or hidden from them), or nothing. Projection rules are shared with the snapshot (`projectToken`).
  - **Drag preview** `token.dragPreview`:
    - Throttled to ~15/s per socket. Permission is cached 2 s and cleared on every commit.
    - Sent only to other viewers who may see the token.
    - Each socket's preview packets leave in order. Positions are volatile; the end-of-drag `null` is reliable.
  - **Found and fixed during verification:** a drag's end-of-drag `null` could overtake its first position (slow permission lookup), or be dropped as volatile, leaving a ghost token on other screens. Fixed with a per-socket preview chain plus a reliable `null`. A regression test was added, and both mutations are caught.
  - **Tests:** integration 15 (`realtime/tokens.int.test.ts`):
    - Per-viewer create; hidden and `gm` tokens are invisible to members.
    - Refusals (audited); snapping; prepared-scene privacy.
    - Owner moves; others', hidden (= random id), spectator, locked, stale and off-map moves refused; a simultaneous-move race applies exactly one.
    - REST snapshot persistence after moves.
    - Hide/reveal/`gm`-layer appearance and disappearance; owner rotation only; size re-snap and bounds; delete visibility.
    - Preview audience, hidden-preview isolation, throttle, order under a slow lookup, and lock stops previews.
  - **Mutation checks:**
    - Members reaching hidden tokens, a missing "disappeared" event, a hidden preview leaking, no preview chain, and a volatile `null` were each caught. All restored.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 203, integration 254 and E2E 45 all passed.
  - **Deferred, by decision:** token art (asset-read authorization for token images). Tokens show a label and colour for now.
  *Part 2 (UI):*
  - **Renderer** (`@vtt/map-renderer`):
    - Pure `tokens.ts` (footprint, top-most hit test with a full-cell area for ½ tokens, grab-offset drag target that snaps like the server); unit 4.
    - `renderer.ts`: tokens layer (colour, selected ring, facing tick, label, translucent when hidden from players), and a ghost layer for other people's drags.
    - Press-drag on your token moves it with live snapping; elsewhere drag pans; a click selects. Moves are only drop REQUESTS via callbacks.
  - **Board** `map-board.tsx`: `live` token props. Arrow keys move the selected token you control one square; Escape clears the selection.
  - **Live hook** `use-campaign-live.ts`:
    - Patches the token list from `token.*` events and shows drag ghosts.
    - Generic `command`: STALE_VERSION or no answer re-fetches the view.
    - Throttled `preview`; `patchToken` applies an ACKed move at once.
  - **Table page** `live-table.tsx`:
    - Optimistic move: shown at once, put back with the server's message if refused.
    - Accessible "On the table" list (name, square, yours/hidden).
    - Token panel: turn left/right for owner or DM. The DM also gets rename, size, hidden from players, locked, belongs-to (character picker) and remove.
    - DM "Add token" places a token in the map's centre.
  - **New REST** `GET /api/campaigns/:id/actors` (`apps/game-api/src/actors/actor-routes.ts`, contract `packages/shared/src/actors.ts`):
    - Scene managers only. Returns id/name/kind/owner name, with no sheet or HP, same campaign, retired characters excluded, `no-store`.
    - Policy table and API-002 now cover 27 routes. Integration 2.
  - **E2E** `tests/e2e/tokens.spec.ts`, two browsers:
    - The DM places two tokens, moves the Goblin by keyboard, and assigns Sir Clumsy to the player's character.
    - The player sees "yours" only on Sir Clumsy and has no DM controls.
    - The player moves it by keyboard (the DM sees each square) and by mouse drag.
    - The player cannot move the Goblin.
    - DM hide makes it vanish from the player's page entirely (not in the DOM); reveal brings it back.
    - Lock removes "yours". Positions survive a reload. No page errors.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 207, integration 256 and E2E 46 all passed.
  - **Docs:** CSS for the table layout (`globals.css`).
  - **Deferred:**
    - Token art (above).
    - Free (unsnapped) movement and multi-select, by spec (MAP_ENGINE §6.2).
    - Players placing their own token: their PC must first exist (Milestone 2C).
- [x] **T2.35 — Layers.** Background, objects, tokens and DM-only `gm` layer; hidden records never sent to players or spectators (canary-tested).
  *Evidence 2026-11-11 (LOCAL) — part 1 (server, commit 5a829c0):*
  - **Contracts** `packages/shared/src/objects.ts`:
    - Phase 2 object kinds with typed property whitelists: `pin` {label, colour}, `shape` {label, colour}, `text` {text, colour}. `prop`/`drawing` are refused for now.
    - Transform in grid units; create/update/delete commands; `layer.update` (lock/unlock).
    - Strict member/manager object DTOs; object and layer events.
    - Snapshots now carry `objects`.
    - Unit 3: whitelist, bounds, strict output.
  - **Projection** `live/projection.ts`:
    - `projectObject`: members get only party objects on party layers, without visibility/version.
    - Stored properties are re-validated on the way out; undrawable kinds are left out of every view.
    - Unit 3 added.
  - **Commands** `live/object-commands.ts`:
    - DM only. The whole rectangle must be inside the map; properties are checked against the object's own kind.
    - Each command returns before/after for fan-out.
    - `layer.update` locks/unlocks `objects`/`tokens`/`gm`.
  - **Layer lock** is enforced server-side for EVERY write, DM included: token create/move/update/delete, moves into a locked layer, and object create/update/delete. Refusals answer `READ_ONLY`.
    - A member addressing a hidden token on a locked layer still gets NOT_FOUND, identical to a random id.
  - **Fan-out** `realtime/commands.ts`: objects appear/change/disappear per viewer like tokens. `layer.updated` reaches members only for party layers.
  - **Test harness** `test-support/live-harness.ts` (reusable real server + socket helpers).
  - **Tests:** integration 8 (`realtime/layers.int.test.ts`):
    - Canary sweep over live events, REST snapshot, socket join and reconnect for player, spectator and co-DM without grants, with the DM view proven to contain every canary.
    - An object moved to and from the `gm` layer, including a rename while hidden.
    - Member refusals (9 audited); off-map, unknown kind, injected field, wrong-kind field and stale version refused; hidden delete silent.
    - Locked tokens layer blocks the DM too; `gm` lock is invisible to members and blocks writes; hidden + locked = NOT_FOUND; members cannot lock.
  - **Mutation checks:**
    - No lock check, members seeing DM objects, and members told of `gm` lock changes were each caught. All restored.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 213, integration 264 and E2E 46 all passed.
  *Part 2 (UI):*
  - **Renderer:** an objects layer under the tokens. Areas are translucent coloured rectangles, pins are markers with a label, notes are text. Objects that are DM-only are translucent in the DM's view. `colorNumber` has a unit test.
  - **Live hook:** applies `object.*` and `layer.updated` events.
  - **Table page** `play/map-objects.tsx`:
    - "On the map" list for everyone, holding only what they were sent.
    - DM tools: add a Marker/Area/Note (optionally DM-only); an object panel to move by one square, rename/edit, move on/off the DM layer, and remove; layer lock toggles.
  - **Accessibility fix found by the E2E:** the "Add" form and its select had the same accessible name; the select is now "What to add".
  - **E2E** `tests/e2e/layers.spec.ts`, two browsers:
    - The DM adds a public marker plus a DM-only area and note.
    - The player's list has only the marker, and the secret texts are absent from the player's page HTML.
    - A DM move appears live. Moving the marker to the DM layer removes it for the player; moving it back brings it back.
    - A locked tokens layer refuses the player's move with a readable "locked" message and the token stays put; unlocking lets it move.
    - State survives a reload. No page errors.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 214, integration 264 and E2E 47 all passed.
  - **Docs:** `MAP_ENGINE.md` §12 "Implemented".
  - **Not in Phase 2:** layer reorder, whole-layer visibility changes, image props (art permissions), drawings (Phase 3), and dragging objects on the canvas (move buttons instead).
- [x] **T2.36 — Reconnect and restart.** Client state machine (re-auth → projected snapshot); lost-ACK retry with the same command id applies once; commit-then-crash converges; state identical after API and PostgreSQL restart.
  *Evidence 2026-11-11 (LOCAL):*
  - **Client state machine** `apps/web/src/features/live/use-campaign-live.ts`: `connecting → syncing → live`, `reconnecting` on a dropped transport, then `syncing` again (fresh token → join → projected snapshot replaces local state). The table shows "Catching up…" while syncing.
  - **Reliable commands** `apps/web/src/features/live/reliable-command.ts`: one `commandId` per intent; a lost answer is retried after re-sync with the SAME id and body (max 3 attempts, then an UNKNOWN outcome); explicit refusals are final. Unit 6 (`reliable-command.test.ts`).
  - **Integration** `realtime/reconnect.int.test.ts` (3): committed-then-dropped ACK, retry with the same id applies once; a retry after the token moved on gets the ORIGINAL result, not STALE; changes made while a player was offline arrive in the rejoin snapshot with no hidden leaks.
  - **Integration** `test-support/live-restart.int.test.ts` (2), real API child processes: a graceful restart leaves every projected view identical; SIGKILL right after a commit, then clients converge and the duplicate retry applies once.
  - **E2E** `tests/e2e/reconnect.spec.ts`: the game connection is dropped with `page.routeWebSocket`; "reconnecting" is shown; a move made offline is applied exactly once after reconnect; views converge.
  - **PostgreSQL restart drill** (`pnpm drill:persistence`, now including live scene/tokens/objects/layer-lock state via `playLiveScenario`): run `85958f1c` seeded 19:42:12Z; control verify 30/30 identical, INCONCLUSIVE (no restart); service `postgresql-x64-17` restarted (postmaster start 19:41:19Z → 19:42:24Z); verify **PASS**, 30/30 identical.
    - An earlier seed (run `3e0083ca`) was invalidated because the integration suite reset `vtt_test` (`migrations.int.test.ts` drops all schemas) before the restart. That was not data loss from the restart, and it is now warned about in the drill header.
  - **Mutation check:** `MAX_ATTEMPTS = 1` made the reconnect E2E fail; restored.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 220, integration 269 and E2E 48 all passed.
  - **Docs:** `REALTIME_PROTOCOL.md` §10.2 "As implemented".
- [x] **T2.37 — Presence.** Heartbeat ~15 s, away ~45 s, multi-tab aggregation, low-rate `last_seen_at`.
  *Evidence 2026-11-11 (LOCAL):*
  - **Tracker** `apps/game-api/src/live/presence.ts` (in memory, configurable timing):
    - One entry per person per campaign, counting all their tabs.
    - Online until 45 s pass without a heartbeat, then away. Offline 10 s (grace) after the last tab's transport closes.
    - Offline at once when the last tab leaves the campaign room while connected (leave, campaign switch, access-change eviction via the adapter's `leave-room`).
    - Unit 13 (`presence.test.ts`, fake clock).
  - **Wire** (`packages/shared/src/realtime.ts`): `presence.heartbeat` (no ACK), `presence.state` after a successful join, `presence.updated` only to sockets subscribed AND authorized in that campaign. Only profile ids are sent.
  - **`last_seen_at`** (`live/last-seen.ts`): written on coming online, at most once a minute, and on going offline. `version` is untouched; inactive members are skipped.
  - **Client:**
    - `use-campaign-live.ts`: heartbeat every 15 s only while the tab is visible; presence list cleared on disconnect or an access change.
    - `play/party.tsx`: "At the table" list on the play page, with status written out (not colour only).
  - **Integration** `realtime/presence.int.test.ts` (8, real sockets, short timings):
    - Join sends the full list and "online" to others; `last_seen_at` is set without a version bump.
    - Two tabs count once; closing one changes nothing; closing the last goes offline only after the grace period; a quick reconnect shows no offline.
    - Away, then online again.
    - Isolation: B presence never reaches an A-only member. A non-member's join is refused and its heartbeats are ignored, and it hears nothing. A heartbeat naming another campaign does not count.
    - A removed member goes offline at once and hears nothing more.
  - **E2E** `tests/e2e/presence.spec.ts`: DM and player each see the other online; a second player tab is still one entry; closing one tab keeps "online" past grace plus one sweep; closing the last tab → "Offline" on the DM's page; no page errors.
  - **Mutation checks:**
    - Ignoring `leave-room` failed the removed-member test.
    - Removing the grace period failed the two-tab and quick-reconnect tests.
    - Both were restored.
  - **Test helper:** `inbox()` now leaves out `presence.*` unless asked, so suites that count game events are unaffected (4 layers tests failed before this).
  - **T2.36 defect found and fixed:** the reconnect E2E failed 3 of 6 under repetition.
    - Cause (from the trace): one hanging connection attempt used Socket.IO's 20 s default timeout, so the reconnect took 20.4 s. The held offline move's 20 s wait expired first and showed "Lost connection".
    - Fix (`apps/web/src/features/live/reconnect-timing.ts`): connect timeout 8 s, and the hold raised to 45 s, above the worst case of hanging attempt + 10 s back-off + 10 s join. A unit test pins that relationship.
    - After the fix: 6 of 6 passed.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 234, integration 277 and E2E 49 all passed.
  - **Docs:** `REALTIME_PROTOCOL.md` §10.4 "As implemented" and a §10.2 timing note.
  - **Not in Phase 2:** per-scene participation and coordination across several API replicas.
- [x] **T2.38 — Live-command rate limits.** Per REALTIME_PROTOCOL §11.2 (moves, previews, joins).
  *Evidence 2026-11-11 (LOCAL):*
  - **Limiter** `apps/game-api/src/realtime/rate-limits.ts`: in-memory token buckets.
    - Memory is bounded: refilled buckets are pruned on the 5 s sweep, and a full table refuses new keys instead of growing.
    - Refusals are logged at most once per 10 s per key, with no payloads or tokens.
    - Unit 8 (`rate-limits.test.ts`).
  - **Defaults** (`DEFAULT_LIVE_RATE_LIMITS`, overridable per server):
    - `token.move`: 10/s, burst 20.
    - Every other durable command, DM ones included: 10/s, burst 30.
    - Drag previews: 15/s per person across tabs, dropped; the end-of-drag `null` is never dropped.
    - `campaign.join` + `scene.view`: burst 10, then 1 per 2 s.
    - Heartbeats: 1/s per socket, dropped.
    - At most 32 unanswered requests per socket.
    - Failed socket handshakes: burst 10, then 1 per 6 s per client address. Over the limit, handshakes get the same generic `UNAUTHENTICATED`, unverified.
  - **Keys:** commands and previews are limited per person, not per (person, campaign id from the payload), so invented campaign ids cannot create unlimited keys.
  - **Wiring** `realtime/live-rooms.ts`, `realtime/socket-server.ts`:
    - Limits are checked before queuing and before any database work.
    - Refusals are a `RATE_LIMITED` ACK, retryable. Nothing is committed, so the same commandId applies once later.
  - **Integration** `realtime/rate-limits.int.test.ts` (7, real sockets, tight limits):
    - Move burst: 3 applied, 2 `RATE_LIMITED`. Exactly 3 events committed. The refused commandId later applies once, then answers as a duplicate.
    - The limit is shared across a person's tabs; the DM keeps a separate allowance.
    - A DM `token.create` past the limit is refused, and exactly 3 tokens exist.
    - Join and scene view share the bound.
    - 20 queued requests on one socket: the excess is answered `RATE_LIMITED` at once and the socket still works.
    - Previews from two tabs are limited per person, and the end-of-drag still arrives.
    - After 3 bad tokens, even a valid login from that address is refused, generically.
  - **Mutation checks:** removing the command limit, the queue cap, or the end-of-drag exemption each failed tests (3, 1 and 1). All were restored.
  - **Legitimate use under the defaults:** the full E2E suite (drags, keyboard moves, reconnects, two-tab presence) passed with no refusals.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 242, integration 284 and E2E 49 all passed.
  - **Open for Gate C:** behind Railway's proxy the client address must come from a trusted forwarded header (now `handshake.address`). Limits are per process, which fits the single API replica.
  - **Docs:** `REALTIME_PROTOCOL.md` §11.2 "As implemented".

**Milestone 2C — Characters and the play gate (P2-10…P2-12):** tasks **T2.01…T2.17** below (now active).

**Milestone 2D — Hardening and gate (P2-09, P2-13):** tasks **T2.18…T2.23** below, plus:

- [ ] ~~**T2.39 — Multi-user map E2E.**~~ **Dropped 2026-11-17 (owner MVP fast track, PHASES.md §4):** covered by T2.22 (real server, DM + co-DM + spectator + 5 players, hard restart) plus the existing two-browser E2E specs.

## 4C. ACTIVE: MVP fast track (owner decision 2026-11-17; PHASES.md §4)

- [x] **MVP-1 — Dice.** *Evidence 2026-11-17 (LOCAL):* engine `packages/game-engine/src/dice.ts` (bounded grammar: d4–d100, `kh`/`kl` for advantage/disadvantage, constants; server RNG injected); migration `0006_mvp1_dice_rolls` (faces stored); contracts `packages/shared/src/dice.ts`; `roll.request` → `roll.recorded` via the live pipeline (`live/roll-commands.ts`), modes public / `dm_only` (roller + DM + co-DM with `dm_notes.read`) / `self_only`; spectators refused; one visibility rule `canSeeRoll` for fan-out and `GET /api/campaigns/:id/rolls` (last 50, play-gated); web dice tray + log on the play page (`play/dice.tsx`). Tests: engine unit 4, integration `realtime/dice.int.test.ts` 3 (public, private audiences + log, refusals), E2E `tests/e2e/dice.spec.ts` (live share, private stays private, reload). Dev DB: `pnpm backup` then `pnpm db:migrate` → applied 0006.
- [x] **MVP-2 — Chat.** *2026-11-17 (LOCAL):* migration `0007_mvp2_chat` (`chat_messages`, one campaign channel; `recipient_profile_id` = whisper); `chat.send` → `chat.message` (`live/chat-commands.ts`), whispers only to sender + recipient (DM not included unless one of them), recipient must be an active member, spectators post only with `spectator.chat_public` (UI hides the box for spectators for now); `GET /api/campaigns/:id/chat` (last 100, play-gated); chat panel on the play page (`play/chat.tsx`). Integration `realtime/chat.int.test.ts` (1). Lint, typecheck, unit 284, integration 378 pass. Dev DB backed up, 0007 applied.
- [x] **MVP-3 — Combat lite.** *2026-11-17 (LOCAL):* migration `0008_mvp3_combat` (`combat_encounters` one per campaign, `combatants`); one command `combat.act` (start [+ scene tokens, unseen ones join hidden], add, update, hp, remove, turn with expectedVersion, end) → per-viewer `combat.updated`; capability `combat.manage` (owner, co-DM with combat.manage); PC HP read/written on the actor; players: own initiative, own HP, end own turn; members never get hidden combatants, notes or others' exact HP (health band); `GET /api/campaigns/:id/combat`; tracker panel `play/combat.tsx`. Integration `realtime/combat.int.test.ts` (1). Unit 285, integration 379 pass. Known gap: a sheet HP edit does not push a live tracker update (shows on next combat change or reload).
- [x] **MVP-4 — Fog lite.** *2026-11-17 (LOCAL):* migration `0009_mvp4_fog` (`scenes.fog_enabled`, `fog_reveals` cell rectangles); `fog.update` (enable, reveal, cover, reset; scenes.manage) → managers get `fog.changed`, players on that scene get a fresh filtered view (`fog.refreshed`); token loaders compute `fogged` (FOGGED_SQL: centre outside every reveal) and `clearOfFog` drops fogged tokens for members except their own; drag previews of fogged tokens are not relayed; renderer fog layer (solid for players, see-through for the DM) between objects and tokens; DM tools `play/fog.tsx` (on/off, reveal by clicking two corners, reveal all, cover all, cover an area again). Integration `realtime/fog.int.test.ts` (1). Unit 285, integration 380 pass. Limits: map objects are not hidden by fog (use DM-only visibility); the background image is covered visually only (art is assumed spoiler-safe, ADR-048).
- [x] **MVP-5 — Ruler + ping.** *2026-11-17 (LOCAL):* ruler is browser-only (two clicks, diagonal counts as one cell, × the scene's units per cell); ping `map.ping` is ephemeral (no ACK, not stored), sent to everyone viewing that scene (players: scene in play only), spectators refused, rate-limited (burst 10, then 1 per 2 s); renderer overlay layer for ruler line + ping rings (fade after 3 s); one "Map tools" picker (Ruler, Ping, DM fog) — while a tool is on, clicks on tokens count as map clicks. Integration `realtime/ping.int.test.ts` (1). Unit 285, integration 381 pass. No migration.
- [x] **Extra (owner request 2026-11-17) — Character sheet PDF upload.** Migration `0010_character_sheet_pdf` (`actors.sheet_pdf_asset_id`, same-campaign FK). Upload via the private-upload flow as kind `handout` with intended use `characterSheet` (owner unless retired/rejected, or `characters.manage_all`); server verifies size, checksum, `%PDF-` header and `%%EOF`; replacing retires the old file. Open via `GET …/actors/:actorId/sheet-pdf` (60 s link; owner, manage_all, reviewers — same as the full sheet; no play gate so the lobby works); remove via `DELETE` (same as upload rights). PDFs are excluded from the general asset list/read routes. Upload routes now admit members; map/token uploads still need assets.manage (403 + denied audit). Panel on the character page (`features/characters/sheet-pdf-panel.tsx`). Integration `assets/sheet-pdf.int.test.ts` (1). Unit 285, integration 382 pass.
- [x] **Extra (owner request 2026-11-17) — Level-1 character builder (SRD 5.2.1).** Owner chose: level 1 only, no weight/encumbrance or similar small bookkeeping, build before deploy; SRD 5.2.1 PDF downloaded by Claude to `reference/srd-5.2.1/` (git-ignored; CC-BY-4.0). Data `packages/game-engine/src/srd/data.ts` (12 classes, 4 backgrounds, 9 species, origin feats, fighting styles, armor, weapons; SRD page refs; original short summaries; no D&D Beyond content). Rules `srd/builder.ts`: `checkBuild` (standard array / point buy 27 / rolled 3–18, background +2/+1 or +1/+1/+1, class skills not duplicating background, species/feat/expertise/language choices) and `deriveSheet` (scores, mods, PB, saves, skills incl. expertise, HP incl. Dwarven Toughness, AC from starting armor/shield/Unarmored Defense/Defense style, initiative incl. Alert, passive Perception, speed, darkvision, attacks, spell DC/attack/counts). `POST …/actors/:actorId/build` (If-Match) re-checks + derives on the server and saves via the normal update (owner/manage_all, locks, re-review) with `sheet_data.build`. Web: `characters/[actorId]/build` step wizard with live summary; character page panel (saves, skills, attacks, features, gear, notes) + builder link. Not yet: picking spells, weapon masteries, invocations (listed as notes), leveling. Unit 291 (engine +6), integration 383 (+1 `actors/build.int.test.ts`) pass.
- [x] **Extra (owner request 2026-11-17) — Spell picking in the builder.** `scripts/srd/extract-spells.mjs` generates `packages/game-engine/src/srd/spells.ts` from the SRD spell chapter (pp. 107–175): 84 spells (27 cantrips, 57 level 1) with class lists, casting details and full descriptions. Rules: class cantrips/prepared counts (Thaumaturge/Magician +1 cantrip), Wizard spellbook of 6 with 4 prepared from it, Magic Initiate (Acolyte = Cleric, Sage = Wizard, Human chooses the list) with 2 cantrips not already known + 1 level 1 spell + ability; non-casters pick none. Builder Spells step; character page lists chosen spells with full text (builds made before this show a "pick your spells" prompt). Unit 292, integration 383 pass.
- [x] **Extra (owner request 2026-11-17) — Campaign story builder + AI.** One JSON story per campaign (`campaign_stories`, migration `0012`; shape `StoryDoc` in `packages/shared/src/story.ts`: theme, tone, premise, player intro, levels, recurring NPCs, chapters with goal/hook/summary, locations + encounters, NPCs, items (required flag), secrets, outcomes, current chapter). DM-only: `story.read` = owner or co-DM with dm_notes.read, `story.write` = owner or co-DM with dm_notes.write; never in snapshots/events. `GET/PUT …/story` (If-Match versions), `POST …/story/generate` (AI draft via OpenAI structured output; never auto-saved; 20/campaign/day; `OPENAI_API_KEY` server-only, `OPENAI_MODEL` default gpt-5.4-mini; only the DM's theme/tone/ideas are sent). Web: Story page (Create with AI, Download template with ChatGPT instructions, Upload with preview, Download my story, chapter cards editor) + DM-only Story tab on the table (current chapter, prev/next). Tests: `story/story.int.test.ts`, `story/story-ai.int.test.ts` (fake model). One real model call verified the key + schema (2-chapter draft in 27 s). Unit 294, integration 386 pass.
- [x] **Extras (owner requests 2026-11-17 → 2026-11-18) — Leveling, homebrew, art.** Migrations `0013_milestone_level` (DM grants a level from the chapter milestone button, Story tab or Party tab; the owner levels up one level at a time, HP average or server roll) and `0014_campaign_homebrew` (DM page `/campaigns/[id]/homebrew`: classes with features to 20, spellcasting and subclasses, plus species; usable in the builder and wizard; content in use can't be removed). Level-up wizard for levels 2–20 (SRD class/subclass features `srd/features.ts`, subclass at 3, ASI + Epic Boon, cantrips, prepared spells, Wizard spellbook, Warlock Mystic Arcanum; all 339 SRD spells; server re-checks every choice in `actors/level-routes.ts`). Original Tinkerer class + Forged species (`srd/original.ts`). Class portraits (owner art, `scripts/art/import-class-portraits.mjs`), uploaded character portraits, class shared in the character summary (owner decision), character delete, bring a character from another campaign. Owner browser-tested.
- [x] **Extras (owner requests 2026-11-18 → 2026-11-20) — Combat at the table.** Migrations `0015_condition_rounds` … `0026_fight_end`. Server-rolled initiative; SRD conditions with timed countdowns and their effect on rolls; temp HP; area templates, crits, damage types vs resistances; spell slots, hit dice, short/long rest; encounter difficulty and auto-balance (`0024`); 3D dice (three.js) settling on the server's faces; movement on your own turn only, within speed, server-enforced for players and monsters (`0018`); one action / bonus / reaction per turn (`0019`); one-click action resolution on the server (to-hit vs real AC or the target's save, slot spent); turn panel with a newcomer checklist; DM rule prompts (opportunity attacks, concentration, stabilise); battle log in the chat (`0023`); undo (`0022`); DM roll requests (`0021`). Combat tab redesign phases A–D (setup view, one-line rows, no duplicates of the turn panel). Dying and death: crit at 0 HP = two failures, massive damage kills, dead are skipped; death screen with obituary, Memorial page (`0025`), Revive; fight end on its own (fallen / victory with XP) or by the DM's 🏁 End (`0026`). **Owner has not yet browser-tested the death screen, Memorial and fight end.** Phase E (clean-up pass) not started.
- [x] **Extras (owner requests 2026-11-19 → 2026-11-20) — Layout and look.** Table fills the screen (drag bar, zoom/pan limits, view lock, full screen with a floating side panel); desktop pages fit one screen with no page scroll; one header with a ☰ Menu (sliding pill); Overview, Characters, Scenes and Story rebuilt as one-screen workspaces with pop-ups; no edge stripes or underlines; the game is named **Dice & Daggers**. Owner browser-testing ongoing; the newest pages (Characters, Scenes, Story) not yet confirmed.
- [x] **Extras (owner requests 2026-11-20 → 2026-11-22) — Sheet, backpack and table fixes.** Story page: timeline outline with drag to reorder, calmer chapter header (⋯ menu), Overview as a cover page. Death pop-up: Divine intervention picks a fallen hero to rise with 1 HP, Rescue arrives opens "+ Add to combat", buttons show they are working; a token in the fight opens the Combat tab at its card. **Character sheet after the owner's 2024 PDF** (our own look, no art copied): header band (who, level, AC shield, HP, hit dice), quick-number strip, six ability cards holding their save and skills, tabs Actions / Spells / Backpack / Features / About / ✏️ Edit; the table's Party tab has **📜 My sheet** (the sheet as a pop-up). **Backpack** — migration `0027_backpack` (`actor_items`, `actor_purses`, per DATABASE_SCHEMA.md §5.1; part of T3.05): items by kind with equip, quantity, notes, value; up to 3 attuned; CP/SP/EP/GP/PP that never go negative (one transaction locks the purse); the builder's starting gear and gold copied in once; owner and DM side only (others get 404). **DM 🎁 Give items or gold** (table Party tab and Characters page; `POST /api/campaigns/:id/loot`, DM only): an item and/or coins to one or more characters in one transaction, coins to each or split (leftovers to the first listed); a character from another campaign is refused and nobody gets anything. Tests: `backpack.int.test.ts`, `srd/backpack.test.ts`. **Not yet:** equipped armour does not change AC; no party stash; weight/encumbrance saved for the very end (see below). Owner to browser-test.
- [x] **Extras (owner request 2026-11-22) — Magic items in AI stories (for new campaigns).** Story items can be magic (rarity, attunement, effect, where/how found; old story files still load). The AI campaign builder writes exactly one magic item per player, each found or looted at a story moment; Expand keeps them. The DM chapter view shows them in a highlighted ✨ “Magic items to find · DM only” box with 🎁 Give (the give pop-up opens filled in, nobody picked), and marks their names wherever the DM text mentions them; the chapter editor has the magic fields; the cover shows the count. Tests: `story-magic.test.ts`. Not yet tried with a real AI generation (owner to run one on a new campaign).
- [x] **Extras (owner request 2026-11-22) — Magic item wishes.** All 258 SRD 5.2.1 magic items (`srd/magic-items.ts`, generated by `scripts/srd/extract-magic-items.mjs` from pages 209–253; loaded only when the search opens, via `@vtt/game-engine/magic-items`). Migration `0028_character_wishes`: a player may wish for up to 3 magic items (SRD item or their own idea, with a reason) — optional builder step “Magic wish” and the sheet’s About tab; owner + DM only (others 404). DM marks each ✓ planned / ✗ not this campaign (Story page → 🎁 Players’ wishes, or the character’s sheet); a changed wish goes back to “new”. ✨ Create with AI has “Use the players’ wishes” (sends only each wish, its reason and the class; declined wishes left out). Tests: `wishes.int.test.ts`, `magic-items.test.ts`, `story-magic.test.ts`.
- [x] **Extras (owner request 2026-11-22) — One clear way to start the story.** New campaign asks once: three cards (✨ Create with AI / 📁 Upload a story file / ✎ Write it myself, or skip); AI shows all its settings there (theme, tone, chapters, levels, players, ideas), carried in session storage (not the URL), and the Story page then only shows “Writing your story…” instead of the AI form again. Upload opens Files; Write it myself opens an empty outline. The campaign home shows the same three cards to the owner while there is no story. On the Story page the top ✨/📁 buttons appear only once a story exists. Checked in the browser (upload, blank, home → AI form once); the AI run itself not triggered.
- [x] **Extras (owner request 2026-11-22) — Encounters, enemies and loot per chapter.** Each story encounter has loot (name, amount, dropped by, magic flag, notes; older stories load with none). The AI writes 2–4 encounters per chapter (3–5 in a detailed chapter) with SRD monster names and loot, listing a hero magic item in the loot of the fight that drops it. Chapter view: an ⚔️ Encounters section (open) with “Enemies you’ll need” (each creature once: most at once, total, CR or custom) and each encounter with its place, stat blocks, Run button, tactics and 💰 Loot if defeated (🎁 Give per item; coins excluded); Locations only point to it. Editor: + Loot rows per encounter. Test: story-magic.test.ts. Checked in the browser on Brass Wind (test loot not saved); a real AI run not triggered.
- [x] **Extras (owner request 2026-11-22) — Stand-in stats for invented creatures.** A creature not in the SRD gets a similar SRD creature’s stats (`parseMonsterList(text, partyLevel)` → `standIn`): the one named in brackets (“Clockwork Hound (as Mastiff)”), else one sharing its name (“flying swords” → Animated Flying Sword), else one of the same kind (what it is made of wins: clockwork → Construct, ghost → Undead; a trade → Humanoid) at a challenge rating that fits the party level and group size (`targetCr`). Party level per chapter from the previous milestone or the story’s level range. Also reads notes (“for SRD use bandits”), 2014 names (Thug → Tough, Veteran → Warrior Veteran…), “X or Y” and ranges (“4-6 bandits”); hazards and skill challenges get none. Shown as “stats of …”; Run this encounter adds it under its own name with the stand-in’s stat block (`combat.act add.statBlock`, DM-only in snapshots). The AI is told to add “(as <SRD creature>)” to invented creatures. Tests: monster-lookup.test.ts, combat.int.test.ts.
- [x] **Extras (owner request 2026-11-22) — Home screen.** `/` when signed in: gold serif title and “Welcome back”, a continue card for the most recent open campaign (role, your character if you play; ▶ Join the table / Campaign page; a start card when you have none), and four doors (Your campaigns, Your characters, New campaign, Join with invite) plus Account. Signed out: Sign in / Create account. Sign-in and sign-up now land on `/` (`safeNextPath` fallback). Note: the old E2E specs (smoke, realtime, revocation) still look for the API/realtime status on `/`; not run (lean testing).
- [x] **Extras (owner request 2026-11-22) — Enemy table in the story, enemy tray at the table.** Story chapter: “Enemies you’ll need” is one table (creature, at once, total, CR, AC, HP, which encounters; strongest first; stand-ins noted “as …”); non-creature notes show as plain grey text. Table, Combat tab (DM / co-DM with a scene): 🧌 Enemies to place from the current chapter (party level shown), per encounter, same creature merged, placed/needed count, “hidden from players” (on by default), and “Any other creature”. Drag onto the map (or ＋ for the middle): a fight starts first if none is running (with the scene’s tokens), the token is created, then the fighter is added linked to it with its (stand-in’s) stat block, HP and rolled initiative. Checked in the browser by a simulated drag on Brass Wind; the test Bandit and its token were removed again.
- [x] **Extras (owner request 2026-11-22) — Ability score help in the builder.** `srd/ability-guide.ts`: the SRD 5.2.1 Standard Array by Class table (plus our own Tinkerer line), ability descriptions (SRD one-liners + our words, skills from SKILLS), `abilityPriority`, `suggestedScores` (fits the suggestion to rolled scores). Builder step 4: 💡 “Suggested for a <class>” with ✨ Use this suggestion (standard array and point buy use the table — it is exactly 27 points; rolls are sorted into the same order), a “For a <class>” column (★ Main / Important / Useful / Least needed), and a hover/focus pop-up on each ability name (what it measures, what it is for, its skills, what it means for the class and its saves). Test: ability-guide.test.ts. Checked in the browser (Wizard; nothing saved).
- [x] **Extras (owner request 2026-11-22) — Simpler chapters: one battle, one meeting.** Chapter data gains `meeting` (npc, where, setup, wants, knows, gives, howToGet; empty in older stories). The AI writes exactly ONE battle (one encounter) and ONE meeting per chapter (1-3 places, 1-3 NPCs, 1-3 secrets); each hero’s magic item is won in a battle’s loot or a meeting’s “can give”. Chapter view: goal, hook, summary, ✨ magic items, 🗡 The battle (enemies with stats, Run, tactics, loot; older stories with several show a battle list with the enemy table), 🗣 The meeting, and everything else (scenes, places, other encounters without creatures, NPCs, items, secrets, outcomes) in one closed 📖 More details. Editor: meeting fields. The table tray says “The battle” / “Battle N”. Test: story-magic.test.ts. A real AI run not triggered.
- [x] **Extras (owner request 2026-11-23) — Initiative pop-up for players.** When a fight has a player’s character without initiative (e.g. after Run this encounter or a tray drop), that player gets “⚔ Roll for initiative!”: 🎲 Roll (click-to-roll 3D d20; now a real public roll “Name: Initiative” with the bonus, so everyone sees the dice), 🎯 I’ll roll my own dice (type the d20 face; the server adds the bonus and writes it in the battle log; `rollInitiative.natural`, scope mine only), or Skip (the DM rolls). Test: combat.int.test.ts. Not seen in the browser as a player (no player account in the pane).
- [x] **Extras (owner request 2026-11-23) — Creating a character goes to the builder.** ✚ New character (campaign Characters page) now opens the step-by-step builder after naming, not the sheet. Your characters (/characters, the home screen door) has ⇪ Bring a character and ✚ New character: they ask which campaign (or go straight there with one) and open that campaign’s Characters page with the pop-up already open (`?start=new|bring`). Checked in the browser up to the open pop-up (nothing created).
- [x] **Extras (owner request 2026-11-23) — Characters before joining a table (character library).** Migration `0029_character_library` (backup taken; applied to dev and test): `campaigns.is_library`, one per owner (unique partial index). `POST /api/me/library` finds or makes it (repeat-safe). Hidden from campaign lists; `CampaignDetail.isLibrary` and `MyCharacter.campaign.isLibrary`. Your characters → ✚ New character asks only for a name, then opens the builder; the card says “Not at a table yet” with “🎟 Join a table, then ⇪ bring …”. Bring a character still picks the table (it copies; the library character stays). In the library the menu shows only Your characters; its campaign pages send you to Your characters. Test: library.int.test.ts; full integration run passed (422). Checked in the browser (test character made and deleted).
- [x] **Extras (owner request 2026-11-23) — Species portraits; art folders.** Public art now lives in `apps/web/public/assets/class/` (owner class portraits; the drawn fallbacks in `class/drawn/`) and `assets/species/`. The owner’s ten species paintings (root `Species_Images/`, git-ignored originals) were imported with `scripts/art/import-species-portraits.mjs` (matched by name; 512 px circles, WebP, 739 KB in all): dragonborn, dwarf, elf, gnome, goliath, halfling, human, orc, tiefling, forged. Builder → Species shows them (`SpeciesPortrait`; homebrew species keep the drawn figure). Checked in the browser (all ten species and all thirteen classes load).
- [x] **Extras (owner request 2026-11-23) — Background paintings.** The owner’s four still lifes imported with `scripts/art/import-art.mjs background <folder>` (one importer for species and backgrounds now) into `assets/background/`: acolyte (clerical altar), criminal (thief kit), sage (wizard desk), soldier (knight war gear), kept in their own outline (no circle). Builder → Background shows them (`BackgroundArt`) in a 2×2 grid (`ChoiceGrid columns`). Root originals deleted after import. A one-screen builder layout was tried and reverted at the owner’s request.
- [x] **Extras (owner request 2026-11-23) — Game logo.** The owner’s emblem (root `Logo/`, git-ignored original) saved as `assets/logo/logo.webp` (1200 px, 167 KB) and `logo-small.webp` (320 px, 20 KB). `GameLogo` in three places only: the header (small, grows and glows on hover), the home screen title (signed in and out), and the sign-in / create-account pages. The home screen still fits one screen.
- [x] **Extras (owner requests 2026-11-24 → 2026-12-02) — Story Forge, dice, fights, backpack, party.** Recorded in the commit messages (`git log --since=2026-11-24`): Story Forge with the Keeper of Tales and his voice (0cc25c6, 94d33f8); click-to-roll 3D dice and separate damage rolls; bonus actions; resisted-damage log; "who downed whom" and gift pop-ups; DM accepts or removes characters at the table; icons instead of emoji (4524015); scene map page and AI-painted maps; "What's next?" after a fight (55e029e). Verified then by unit/integration runs and owner play; not re-verified here.
- [x] **Extras (owner requests 2026-12-16) — 3D figures, table feel, Magic Mirror.** 3D GLB token figures (91760e1) with import script licence/size checks (`scripts/art/import-models.mjs`, docs/TOKEN_MODELS.md); monsters get a figure from their name (64f1b28) and heroes from their class, plus hero and enemy start spots per map (65d037a); tokens are picked up, carried and set down with a tock (e4d1fb4, `packages/map-renderer/src/motion.ts`, unit-tested); figures are still miniatures that fetch only their standing pose (fd21eeb); Goblin, Wolf, Spider and Rat figures (89b735e); heroes hold KayKit weapons (bfc0e67); potions are a Bonus Action (6e78caf); Combat tab stops repeating whose turn it is (f24d6ec, first pass of clean-up E); the optional Magic Mirror character guide with its own voice (efba412, `ELEVENLABS_MIRROR_VOICE_ID`). Evidence: `pnpm test` all pass (game-engine 67, db 2, shared 97, map-renderer 28, web 92, game-api 177 + mirror unit 4); integration tests for figures, place-own, mirror and forge voice pass; `tests/e2e/figures.spec.ts` passed with a mouse drag (before the Mirror). **Not yet verified:** the Magic Mirror in a browser with a real AI call. **E2E suite repaired 2026-12-17 (ed62571):** 24 stale specs updated to the current screens; full run 63 passed, 2 skipped, 2 timeouts caused by the computer sleeping mid-run, both passing when rerun. It also found that 10 game tokens a minute was too few for quick clicking, so the limit is now 30 a minute (T1.07).
- [ ] **Saved for the very end (owner decision 2026-11-22) — Carrying weight / encumbrance.** Item weights already have a column (`actor_items.weight_lb`); still to do: weights for SRD gear, total carried vs Strength-based capacity, and what being over it does. Do this last, after everything else.
- [ ] **Saved for the very end (owner decision 2026-11-23) — Offer to bring a character after joining.** When a player accepts an invite and has characters in their library (or other campaigns), ask “Bring one of your characters?” right away; for now they use ⇪ Bring a character on the campaign’s Characters page.
- [ ] **MVP-6 — Release gates A → D** (each needs owner approval).

## 5. Future-phase checkpoints (not active)

When a future phase starts, expand its `P{N}-xx` packages from `PHASES.md` into task-level checkboxes. Keep this tracker as the working board and `PHASES.md` as the phase-level authority. **Everything in Phases 1–7 runs locally**; no Railway DB connection or remote Git push.

| Phase | Work to implement **locally** | Verification checkpoint | Status |
|---|---|---|---|
| **1** | Better Auth; DM/player/co-DM/spectator permissions; campaign dashboard; hashed invitations; multi-campaign persistence | Distinct local browser accounts, invites/revocation, campaign ownership and authorization isolation | VERIFIED 2026-11-11 (owner-approved) |
| **2** | Local S3 map uploads, grids/PixiJS/tokens, scenes/layers, Socket.IO persistence **plus basic owned character draft, autosave, selection, readiness, optional DM review/waiver and pre-game participation gate** | DM + 4–5 browsers sync; new player cannot enter live play without eligible PC or audited waiver; restart/resume and privacy checks pass | IN PROGRESS (§4B) |
| **3** | **SRD 5.2.1 content pack first (P3-10, ADR-052)**; **full digital sheet covering both supplied PDF pages** with SRD species/class/background choice and derived stats; combat/dice/HP/conditions/spells/inventory on SRD rules, fog, rulers, pings | SRD import validated against the source with provenance and attribution; all fields editable/derived correctly and persist; sheet/combat share actor authority; hidden rolls and fog never leak | NOT STARTED |
| **4** | Journals, lore, NPCs, quests, whispers and chat, secret handouts, session notes; **story structure and world state (P4-08, ADR-052)**; local/test LiveKit media adapter | Recipient permissions, campaign notes across sessions, media fallback when external service absent | NOT STARTED |
| **5** | Hex grids, walls/doors, line of sight, dynamic lights, darkvision, terrain, spell templates | Geometry, visibility privacy and rendering performance tested locally | NOT STARTED |
| **6** | Dungeon editor, **optional guided character wizard**, leveling, licensed compendium, pets, loot/shop, encounter difficulty, **campaign templates + guided campaign builder (P6-09, ADR-051)**, **original starter campaign (P6-10, ADR-052)** | Manual sheet path remains; wizard uses same actor data; valid advancement, transactional currency and licensed source review | NOT STARTED |
| **7** | Animated 3D dice, weather, optional opt-in AI DM prep, performance and accessibility polish | Animations do not affect authoritative dice; AI drafts are private; no credential leaks | NOT STARTED |
| **8A** | Local security, load, recovery, multiplayer game-night rehearsal, release candidate | **Owner-approved** local release; no remote Git/Railway | NOT STARTED |
| **8B** | Secret scan, reviewed remote Git push, clean checkout and remote CI | Owner approves Railway **staging** only after remote verification | NOT STARTED |
| **8C** | Railway staging, Railway PostgreSQL, private Bucket, hosted migrations, AV, data recovery **and pre-game character gate regression** | Actual staging integration incl. character create/approve/join/resume + isolated DB/asset recovery; owner approves production | NOT STARTED |
| **8D** | Independent Railway production services/data, tested SHA, character-onboarding smoke tests, recovery and handoff | Stable private group launch incl. eligible PC gameplay gate, production owner signoff | NOT STARTED |

Do not mark these checkpoints complete merely because tests were described. A feature complete locally is **not** equivalent to a feature verified on Railway.

### Phase 2 character-onboarding tasks — milestone 2C/2D (ACTIVE since 2026-11-11; see §4B)

**Phase authority:** `PHASES.md` v1.2, `P2-10`–`P2-13`; **field and lifecycle authority:** `CHARACTER_SHEETS.md`. **Do not start these tasks before Phases 0 and 1, and P2 core dependencies, are verified.** These are detailed future work items, not completed work or permission to skip `P2-01`–`P2-09` map/socket tasks. All DB writes use **local PostgreSQL**; uploads use **local S3-compatible storage**. Use the existing `actors`/`campaign_members`/`rulesets` models and extend schema/contracts only through reviewed, separately scoped implementation migrations—not invented fields in this document.

**P2-10 — Minimum digital sheet and persistent drafts**

- [x] **T2.01 — Confirm owner-sheet field mapping.** Inventory Page 1 identity, abilities, skills and combat essentials and Page 2 spells/equipment/backstory from the owner-supplied 2024 PDF; select only the minimum Phase 2 fields. Keep our sheet's layout, visual assets and explanatory text original. Do not copy copyrighted sheet art or unlicensed rules text.
  *Evidence 2026-11-11 (LOCAL, owner decision):*
  - `reference/Character-Sheet.pdf` (2 blank pages) checked against `CHARACTER_SHEETS.md` §2.1/§2.2: every section is listed, with no gaps.
  - Owner confirmed the Phase 2 field set and the default readiness profile `tabletop-basic-v1`. Recorded in `CHARACTER_SHEETS.md` §4.1.1.
  - Owner added to the minimum: temp HP, size, appearance and backstory. All are optional and do not count toward readiness.
  - Deferred to Phase 3: initiative and passive Perception (calculated then; a manual value now would hide the calculation), and the remaining Page 1 and Page 2 fields.
  - Two doc mismatches were handed to T2.02: readiness lives in the server-only columns (ADR-042), not `sheet_data.creation`; `actors.speed` is JSON.
  - Copyright stance unchanged (§2.3): original layout, field labels only, the PDF is not shipped.
  - No code changed.
- [x] **T2.02 — Define actor/creation state contract.** Map player PC drafts to the existing `actors.kind=pc`, owner profile, campaign, ruleset, version and `sheet_data` contract. Propose any selected-PC/status/reviewer/waiver storage changes for `DATABASE_SCHEMA.md` and matching endpoints for `API_CONTRACTS.md`; require migration and reviewer approval before implementation. Never use client-submitted approval flags as authority.
  *Evidence 2026-11-11 (LOCAL, owner-approved contract; docs only):*
  - Exact Phase 2 PC contract in `API_CONTRACTS.md` §8.0, implementing Amendment Set 2 B-01…B-03, D-1 and D-4:
    - strict editable-field allowlist with bounds and column mapping;
    - full vs summary views;
    - 10 routes with authorization and REST error codes;
    - status transitions, completeness profiles and one play-eligibility rule.
  - Server-only fields (status, profile, revision, review, waiver, owner, selection) are never accepted in a body; tests will send each one.
  - **No migration:** every column and table already exists (T2.29, `0005`).
  - Two additions, both stored as JSON with no migration: campaign setting `characters.completenessProfile` (default `tabletop-basic-v1`) and co-DM grant `characters.review` (default off).
  - Owner decisions:
    - A `ready` PC needs approval if approval is turned on later (owner chose "locked until approved").
    - Drafts may be selected but not played.
    - Waivers need `allowTemporaryIncompleteOverride`, last at most 30 days, and are revocable.
    - Other players see name, portrait and a health band only.
    - Retiring a character waits for Phase 3.
    - Owners cannot edit while a character is awaiting review.
  - `CHARACTER_SHEETS.md` §6.2 corrected: no `sheet_data.creation`; `speed` is JSON.
- [x] **T2.03 — Build login → campaign → character route.** After authenticated campaign selection, show "Your Character" with Create, Continue Draft, Select Existing, and status; route a new player to a fillable form instead of the live map. Allow lobby access before eligibility. Show DM/co-DM and spectator navigation appropriate to role.
  *Partial 2026-11-11 (LOCAL) — not ticked:*
  - **Built:**
    - `/campaigns/[id]/characters` (My Characters): own characters with status and next step; a create form (players when `creationAllowed`, DM; never spectators; respects the one-character rule). The DM and co-DMs with `actor.manage_all` also see every player character in full; other members see summaries.
    - `/campaigns/[id]/characters/[actorId]`: status, DM note, readiness checklist from the shared `missingFields`, and a read-only sheet; others get the summary.
    - Campaign home: a "Your character" card for players (Create your character / Continue character) and a Characters link.
    - After joining by invite, players get a primary "Create your character" link.
    - Code: `apps/web/src/features/characters/` (labels + unit 2, data hook, card).
  - **E2E** `tests/e2e/characters.spec.ts`: a new player is pointed at creation, creates, lands on a Draft with the checklist, and the character survives a reload. The DM sees it in full; a spectator sees only the summary, even at the sheet URL; no page errors.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 248, integration 298 and E2E 50 all passed.
  - **Still open:**
    - ~~"Select Existing"~~ done with T2.09 (2026-11-11): "Play <name>" on the Characters page.
    - ~~Lobby access~~ done with T2.13 (2026-11-11): `/campaigns/[id]/lobby`, reachable before eligibility. **T2.03 complete.**
    - The Table link is still visible to players without a character; the server-side gate is T2.14.
- [x] **T2.04 — Implement minimum sheet editor.** Save character name, class/role, species/ancestry, background, starting level, six ability scores when required by completion profile, current/max HP, AC, speed, and optional portrait placeholder. Accept meaningful manual/freeform values until the SRD 5.2.1 pack is imported (P3-10, ADR-052); P3-01 then adds SRD choices over the same fields. Preserve unrelated existing actor fields.
  - **Owner-confirmed field list (T2.01, 2026-11-11):** `CHARACTER_SHEETS.md` §4.1.1. It adds temp HP, size, appearance and backstory (all optional) to the list above. Initiative and passive Perception wait for Phase 3.
  *Evidence 2026-11-11 (LOCAL):*
  - **Editor** `apps/web/src/features/characters/sheet-editor.tsx` on the character page: every T2.01 field (name, class/role, species, background, level, size, six ability scores, max/current/temp HP, AC, walking speed, appearance, backstory) as labelled inputs grouped like the sheet; a portrait placeholder note (T2.07).
  - **Live ready check:** from what is typed, using the shared `missingFields`.
  - **Per-field messages:** plain words, linked to their inputs with `aria-invalid`/`aria-describedby`.
  - **Read-only** when the sheet is locked for the viewer (awaiting review, rejected, retired, archived campaign); the DM may still edit.
  - **Form model** `sheet-form.ts` (unit 7): string ↔ patch, ranges, empty → null, HP check.
    - Bug caught by these tests: an empty max HP also raised "current above maximum"; fixed.
  - **E2E** `tests/e2e/character-editor.spec.ts`:
    - Fill every required field → ready check empties → reload shows exactly what was typed.
    - A bad value stays local with a message while another field saves (checked in the DB).
    - Two tabs (see T2.06).
    - A sheet awaiting review is disabled for its owner. No page errors.
  - **Visual check:** screenshots at 1280 px and 390 px; field spacing fixed after review.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 263, integration 298 and E2E 51 all passed.
- [x] **T2.05 — Implement draft CRUD + ownership.** Create/list/load/update only the current player's authorized campaign PCs; support multiple drafts, safe selection, and DM/co-DM view by permissions. Reject cross-campaign IDs and unowned character writes even if guessed.
  *Evidence 2026-11-11 (LOCAL; server API — the screens are T2.03/T2.04, selection is T2.09):*
  - **Contracts** `packages/shared/src/characters.ts`:
    - strict `CharacterFields` with the T2.01 field set and §8.0 bounds;
    - create/update requests, `CharacterSheet` and `CharacterSummary` views;
    - shared `missingFields(profile)` and `healthBand`.
    - Unit 3.
  - **Store** `apps/game-api/src/actors/character-store.ts`:
    - The owner is always the caller.
    - Full sheet for the owner and `characters.manage_all` (new capability: owner, or co-DM with `actor.manage_all`); the D-4 summary for other members; retired PCs hidden from others.
    - Idempotent create (ADR-034). `If-Match` versions, with partial ability/speed merges; unrelated `sheet_data` keys are kept.
    - `hpCurrent ≤ hpMax`; portrait must be a same-campaign `portrait` asset.
    - Owner edits are locked in `pending_review`, `rejected` and `retired`.
    - Re-review after a major edit (required fields only).
    - Settings honored: `creationAllowed`, `allowMultiplePlayerCharacters`. Spectators cannot create. Archived campaigns are read-only.
    - Denied writes are audited.
  - **Routes** `apps/game-api/src/actors/actor-routes.ts`: `GET …/actors?kind=pc`, `POST …/actors`, `GET/PATCH …/actors/:actorId`. Plain `GET …/actors` stays the T2.34 picker (managers only). The reviewed route-policy table and capability matrix were updated.
  - **Integration** `actors/characters.int.test.ts` (14, real PostgreSQL):
    - Create round-trip, idempotent replay and key reuse; validation.
    - Server-only fields refused in create and patch (9 + 5 forged keys), with the row unchanged.
    - Settings and roles.
    - Who sees what, canary-checked so summaries never contain the backstory or class.
    - Outsiders and wrong-campaign URLs → 404.
    - Health bands.
    - `If-Match` 428/412 and a second stale tab refused.
    - Only owner/DM/granted co-DM may write (audited).
    - Status locks; re-review; archived campaign.
  - **Mutation checks:** "everyone gets the full sheet" failed 3 tests; "anyone may edit" failed 1; "no re-review" failed 1. All were restored.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 247, integration 298 and E2E 49 all passed.
  - **Not here:** the readiness-profile setting (T2.08) and the `characters.review` grant (T2.11). New PCs use `tabletop-basic-v1` until T2.08.
  - `hpMax` defaults to 1, so it always counts as filled.
  - **Docs:** `API_CONTRACTS.md` §8.0 aligned (422 bodies, response envelope, picker row).
- [x] **T2.06 — Autosave and conflict-safe versions.** Debounce changes, commit to PostgreSQL, display Saved/Saving/Error accurately, and handle stale versions/conflicting tabs without overwriting another device's edits. Keep drafts safe through sign-out, browser closure, API restart and PostgreSQL restart.
  *Evidence 2026-11-11 (LOCAL):*
  - **Built** `apps/web/src/features/characters/sheet-saver.ts` (unit 8, fake server and timers):
    - Debounced patches of changed fields with `If-Match`; one request at a time, and edits made meanwhile are sent next.
    - "All changes saved" only after the server accepts; a failed request retries; a browser warning before leaving unsaved edits.
    - Version conflicts are rebased field by field: my fields nobody else touched are resent; a field changed on both sides keeps the other side and says so.
  - **E2E** `character-editor.spec.ts`: two tabs, where tab 2 is stale.
    - Tab 1's level and appearance and tab 2's temp HP all land.
    - Tab 2 shows "Their appearance was kept"; nothing was silently overwritten (checked in the DB).
  - **Sign-out and browser closure** (`tests/e2e/character-persistence.spec.ts`, passed 3× in a row):
    - Text typed and immediately followed by **Sign out** (before the autosave delay) is there after signing in again.
    - After "saved", the whole browser context is closed; a fresh sign-in shows every value unchanged.
  - **Bug found by that test and fixed:** the last edit before Sign out was lost (the session ended first).
    - Fix: `apps/web/src/lib/pending-saves.ts` (unit 3). Open editors register a flusher; Sign out awaits them (at most 4 s) before ending the session.
    - `SheetSaver.flush()` now waits for a save in flight and then sends edits typed meanwhile (unit 2).
  - **API restart:** the persistence drill now includes character drafts (`playCharacterScenario`: Bob creates and autosaves Wren in 5 patches; the DM keeps a pre-gen) and a per-person `characters` view.
    - Seed and verify run as separate processes, each building a fresh API.
    - Run `36d766f3`: 35/35 views identical — owner and DM full sheets (version 5), co-DM without grant and spectator summaries, removed member 404.
  - **PostgreSQL restart:** service `postgresql-x64-17` restarted (postmaster start 19:42:24Z → after the 22:41:25Z seed). Drill run `36d766f3` verify **PASS**, 35/35 views identical, including the character drafts.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 266, integration 298 and E2E 52 all passed.
- [x] **T2.07 — Protect portrait assets.** If portrait upload is exposed in Phase 2, validate content and size, store privately via local S3 adapter, authorize signed reads, and enforce cleanup/reference ownership. Otherwise show a clear upload placeholder with future work not falsely reported as complete.
  *Evidence 2026-11-11 (LOCAL) — the task's "placeholder" branch:*
  - Portrait upload is **not exposed** to players in Phase 2. The editor shows "Portraits can be added in a later update." (`sheet-editor.tsx`).
  - Nothing claims the feature is done.
  - Defensive server rule already in place (T2.05): `portraitAssetId` is accepted only if it names a live `portrait` asset of the same campaign; otherwise 422.
  - Private storage, signed reads and cleanup for portraits arrive when portrait upload is built (a later phase).

**P2-11 — Readiness, character selection and DM review**

- [x] **T2.08 — Implement configurable completeness profiles.** Default `tabletop-basic-v1` and optional `freeform-minimal-v1`; validate server-side only the fields required by the chosen campaign profile. Honor optional *gameplay* rule toggles but never disable ownership/privacy checks or the eligibility gate solely because automation is OFF.
  *Evidence 2026-11-11 (LOCAL):*
  - **Setting** `characters.completenessProfile` (`tabletop-basic-v1` default | `freeform-minimal-v1`) in `packages/shared/src/campaigns.ts`.
    - Stored in the existing `campaigns.settings` JSON (no migration).
    - Sanitize/merge handle it apart from the on/off toggles (new `CHARACTER_TOGGLES` list); an unknown stored value falls back to the default.
    - Unit 2.
  - **Server:** new characters copy the campaign rule. Submit validates against the campaign's **current** rule and records it on the character, so loosening or tightening the rule applies at the next submit.
  - **UI:**
    - The owner's campaign settings get "What a character needs to be ready" (Tabletop basic / Freeform) with a plain explanation; the overview shows the rule.
    - The editor's ready check and button use the campaign's current rule, matching the server.
  - **Integration** (3 new, 1 updated):
    - The owner sets it through `PATCH /api/campaigns/:id`; co-DM/player 403; unknown value 422; other rules untouched.
    - Loosened after creation → submit passes and records freeform; tightened after creation → 422, unchanged.
    - Freeform creation copies the rule.
  - **Mutation check:** validating against the character's stored rule instead failed 2 tests; restored.
  - **E2E** `tests/e2e/readiness-rule.spec.ts`: Tabletop basic holds back a name-only character; the DM switches to Freeform in settings (overview updates) → the same character passes and is marked ready; switching back holds a new one back. No page errors.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 271, integration 308 and E2E 54 all passed.
  - Gameplay toggles never switch off ownership, privacy or the play gate: the profile only decides which fields are required.
- [x] **T2.09 — Add explicit character selection.** A player may have multiple drafts but only one selected playable PC per campaign at a time; store selection as authoritative, verify owned/campaign/active character and ensure reselecting never duplicates tokens or bypasses review.
  *Evidence 2026-11-11 (LOCAL):*
  - **Server** `POST …/actors/:actorId/select` (`character-store.ts` `select`, `actor-routes.ts`):
    - Owner only, no body; sets `campaign_members.selected_actor_id`, which the existing composite FK keeps in the same campaign.
    - The member row is locked `FOR UPDATE`, so simultaneous choices serialize.
    - Rejected/retired → `409`; archived → `409`; removed member, outsider or wrong campaign → `404`; others → `403` (audited).
    - Re-selecting is a no-op (not re-audited); a change is audited with the previous choice.
    - Selecting never changes status or version, never creates tokens and so cannot bypass review. Eligibility is T2.14.
  - **Integration** (5 new): one selected per player and switching; status/version unchanged; list shows exactly one `isSelected`; no re-audit; rejected/retired refused; owner-only (DM/co-DM/spectator 403, outsider and campaign-B URL 404); three concurrent selects end with one valid choice; archived and removed member.
  - **Mutation check:** dropping the owner check failed a test; restored.
  - **UI:** "Play <name>" on each choosable own character (Characters page); a "Playing" badge there and on the character page; the campaign home card leads with the chosen character.
  - **E2E** `tests/e2e/character-select.spec.ts`: choose, switch, persists after reload (DB checked); a rejected character has no button; choosing leaves the draft a Draft; no page errors.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 271, integration 313 and E2E 55 all passed.
- [x] **T2.10 — Submit/mark ready.** Flush outstanding draft saves, validate the stored revision transactionally, change `draft → ready` (or pending review according to the canonical lifecycle), record timestamps/revision and return actionable missing-field errors. Reject stale resubmissions.
  *Evidence 2026-11-11 (LOCAL):*
  - **Server** `POST …/actors/:actorId/submit` (`character-store.ts` `submit`, `actor-routes.ts`), per API_CONTRACTS §8.0:
    - Owner only; `If-Match` required (428/412).
    - Validates the **stored** row against its `creation_profile`; missing fields → `422` listing each field, with nothing changed.
    - `draft`/`changes_requested` → `ready` (approval OFF) or `pending_review` (approval ON); any other state → `409`.
    - One transaction: version +1, `submitted_revision` = that new version, audit row `character.submit` (success, with from/to/profile). Denials audited too.
    - A forged body cannot pick the status. Archived campaign → `409`.
  - **Integration** (`characters.int.test.ts`, 7 new): incomplete → 422 field list; approval OFF → ready + revision + audit + no double submit; approval ON → pending_review and owner edits locked; changes requested → fix → resubmit; DM/co-DM/spectator 403 (audited ×3), outsider and wrong campaign 404; freeform profile needs only a name; archived.
  - **Mutation checks:** skipping validation and dropping the owner check each failed a test; restored.
  - **Client:** a "Mark ready" / "Submit for DM review" button (label from the campaign approval setting).
    - Owner only, disabled until the ready check is complete.
    - It first saves anything pending (`flush`), then submits the saved version.
    - The editor adopts the result (`SheetSaver.adopt`, unit 1): stays editable when Ready; becomes read-only when Awaiting Approval.
    - Plain messages for 412/422/409.
  - **E2E** `tests/e2e/character-submit.spec.ts`:
    - The button is disabled until complete.
    - The last field typed and clicked at once is saved before validation (DB checked).
    - Approval OFF → Ready, still editable, survives reload.
    - Approval ON → Awaiting Approval, read-only.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 269, integration 305 and E2E 53 all passed.
  - **Not here:** the submit time is the audit entry, as there is no separate `submitted_at` column. The readiness profile setting is T2.08.
- [x] **T2.11 — DM review and correction loop.** Campaign-level approval ON/OFF, DM/co-DM approved-role queue, Approve, Request Changes, Re-submit, and status feedback. Store decision actor/time/revision; prevent a player from setting `approved`, reviewer IDs, or review outcomes via body/Socket.IO payload.
  *Evidence 2026-11-11 (LOCAL):*
  - **Grant and capability:** co-DM grant `characters.review` (default off; shown in the member panel as "Review player characters"), capability `characters.review` (owner, or co-DM with the grant), `CampaignDetail.canReviewCharacters`. Approval ON/OFF is the existing `approvalRequired` setting.
  - **Server** `POST …/actors/:actorId/review` `{decision: approve|request_changes|reject, note?, revision}`:
    - Only in `pending_review` and only for `revision === submittedRevision`; otherwise `409`.
    - Appends `character_reviews` (reviewer, revision, decision, note); sets `approved` / `changes_requested` / `rejected`; version +1; audited.
    - A co-DM cannot review their own character. The actor row is locked, so concurrent reviews land exactly one decision.
    - Players cannot set approval: status, reviewer and outcome exist only on this route, refused in every other body.
    - Reviewers see the full sheet; the note goes only to the owner and reviewers.
  - **Integration** (7 new):
    - Approve against the exact revision, the player sees decision and note, other members see neither.
    - Request changes → fix → resubmit → a review of the old revision is refused → approve; history keeps both.
    - Reject → no edit, no select.
    - Not pending / wrong revision → 409; bad bodies → 422.
    - Player, plain co-DM and spectator 403 (audited ×3); outsider and wrong campaign 404; the grant turns the summary into the full sheet and allows review.
    - A co-DM's own character is refused; a non-reviewer co-DM sees the sheet but not the note.
    - Two reviewers at once → one 200, one 409.
  - **Mutation checks:** dropping the revision check failed 2 tests; allowing co-DM self-review failed 1; both restored.
  - **UI:** "Waiting for your review" on the Characters page; a review panel on the character page (optional note; Approve / Request changes / Reject… with confirmation); the player sees "DM note: …" and the Submit button for changes requested.
  - **E2E** `tests/e2e/character-review.spec.ts` (two browsers): request changes with a note → the player sees it, fixes Strength, resubmits → the DM sees the fix and approves → the queue empties; a second character is rejected with confirmation → read-only for the player. No page errors.
  - **Also:** `members.int.test.ts` now counts `GRANT_NAMES` instead of a hard-coded 12.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 272, integration 320 and E2E 56 all passed.
  - **Docs:** `API_CONTRACTS.md` §8.0 "As implemented (T2.11)"; `AUTH_AND_PERMISSIONS.md` §5.3 grant list.
- [x] **T2.12 — Scoped DM waiver.** If the DM chooses to allow an unfinished PC into a session, issue a narrowly scoped auditable authorization with purpose, actor, campaign and revocation path. Expired/revoked waivers stop future participation. No blanket user-controlled "skip character" flag.
  *Evidence 2026-11-11 (LOCAL):*
  - **Server** `apps/game-api/src/actors/waiver-store.ts`, `waiver-routes.ts`; capability `characters.waive` (owner only):
    - `POST …/waivers` `{profileId, actorId?, reason, expiresAt}`: only when `allowTemporaryIncompleteOverride` is ON (else 409); future and ≤ 30 days; an active player; their own playable PC if given.
    - Writes `character_waivers` with issuer and purpose; audited.
    - `DELETE …/waivers/:id` sets `revoked_at`/`revoked_by` (never deletes), audited; expired or revoked → no-op.
    - `GET …/waivers` (owner) lists them with `active`.
    - No player-controlled flag exists: players and co-DMs get 403 (audited).
  - **Integration** `actors/waivers.int.test.ts` (6):
    - Setting off → 409.
    - Issue → active → revoke keeps the row, revoked by the DM → second revoke no-op; audited once each.
    - A general (no character) waiver.
    - 12 invalid inputs → 422: past, 31 days, empty or long reason, not a date, co-DM/spectator/outsider/DM target, another player's PC, rejected PC, extra field.
    - A co-DM with every grant, a player and a spectator → 403 (audited ×3); outsider 404; a campaign-A waiver via campaign B → 404.
    - Expired shows inactive and its revoke is a no-op; unknown id 404; archived 409.
  - **Mutation checks:** dropping the 30-day limit and allowing non-player targets each failed a test; restored.
  - **UI** `apps/web/src/features/characters/waiver-panel.tsx`: on a player's unfinished character, the owner DM sees the active waiver with Revoke, or a form (reason and 1 day–30 days). With the setting off, it explains how to enable it. Players never see it.
  - **E2E** `tests/e2e/character-waiver.spec.ts`: setting off → explanation; the DM turns the setting on in campaign settings, issues a 1-week waiver (DB: active, 7 days, reason), it persists after reload, revokes it (DB: revoked, row kept); the player never sees the panel.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 273, integration 326 and E2E 57 all passed.
  - **Enforcement** (expired/revoked waivers stop participation) is part of the play gate, T2.14–T2.15.
- [x] **T2.13 — Player and DM readiness views.** Player sees Not Started/Draft/Ready/Awaiting Approval/Approved/Changes Requested and next action. DM sees member roster, selected character, readiness, reviewer actions and waivers. Only publish safe status aggregates; keep other players' sheet details and private review comments inaccessible.
  *Evidence 2026-11-11 (LOCAL):*
  - **Shared eligibility** `apps/game-api/src/actors/eligibility.ts`: `decideEligibility` (pure, unit 7, every branch of §8.0 F, waivers included) and `loadReadiness` (one SQL query). Reused by T2.14/T2.15.
  - **`GET …/character-readiness`**:
    - Managers and reviewers get every player's row (chosen character, status, eligible, blocker, waiver).
    - Others get their own row (waiver details withheld) and only `{displayName, eligible}` for the rest.
  - **Integration** `actors/readiness.int.test.ts` (6):
    - The step sequence no character → not chosen → needs ready → eligible.
    - Approval on: needs approval → approved; rejected → unplayable.
    - Waivers: active covering → eligible via waiver; for another character, expired or revoked → not; never rescues rejected.
    - A player never sees another player's character name or id (canary).
    - Spectator and plain co-DM → member view; the review or manage grant → manager view.
    - Characters not required → all eligible; removed members unlisted; outsider 404.
  - **Mutation check:** counting revoked waivers failed a test; restored.
  - **UI** `/campaigns/[id]/lobby` (new, "Lobby" in the campaign navigation):
    - "You" card: a player's readiness with the one next step and its link. DM/co-DM/spectator are told they need no character.
    - The DM gets a roster table (player, character + status, ready, waiver expiry); others get "Who is ready".
    - Plus "Go to the table".
  - **E2E** `tests/e2e/lobby.spec.ts` (three browsers): the lobby leads the player create → choose → finish (links checked) → "ready to play"; the DM roster follows each step; the spectator sees "<player> — Ready" and never the character name. No page errors.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 280, integration 332 and E2E 58 all passed.

**P2-12 — Server-enforced live-play guard**

- [x] **T2.14 — Gate live-play HTTP/URL routes.** Recheck active campaign membership + player role + selected owned nonretired PC + server-authorized ready/approved or waived status on every relevant game-entry API action; direct route entry and forged requests must fail. Draft editor and lobby must remain accessible.
  *Evidence 2026-11-11 (LOCAL; HTTP API — the Socket.IO path and the play-page refusal screen are T2.15):*
  - **Gate:** `apps/game-api/src/security/play-gate.ts` (`playRefusal`, built on the shared `loadReadiness`).
    - Declared per route with `access.play: true` and enforced in the shared policy layer (`route-access.ts`) after the capability check.
    - Players need an eligible character or active waiver → otherwise `403 CHARACTER_REQUIRED`. DM, co-DM and spectator pass; outsiders 404.
  - **Gated:** snapshot, scene list, single scene, asset list, asset access links. The policy table marks them `+play`.
  - **Open:** campaign, members, lobby/readiness, characters (create, edit, submit, select).
  - **Integration** `security/play-gate.int.test.ts` (5):
    - All 5 gated routes → 403 CHARACTER_REQUIRED for a player without a character, while 4 open reads and character creation still work.
    - DM, co-DM and spectator pass.
    - Per-request re-check: ready in → draft out → approval on out → approved in.
    - A waiver lets a draft in and its revocation shuts it out at once.
    - Characters not required → in; outsiders 404 on every gated route.
  - **Mutation check:** disabling the gate failed 3 tests; restored.
  - **Fixtures:**
    - Map/scene/asset/snapshot/layer suites now state `createWorld(..., { requireCharacters: false })`; character and gate suites keep the default (gate on).
    - The drill scenario gives Bob a real ready, selected character through the API.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 280, integration 337 and E2E 58 all passed.
  - **Docs:** `API_CONTRACTS.md` §8.0 "As implemented (T2.14)".
- [x] **T2.15 — Gate Socket.IO handshake/join/actions.** On scene/campaign join, reconnect and state-changing commands revalidate character eligibility, membership and token ownership. Block gameplay for incomplete/unapproved PCs; revoke room/action rights when approval, waiver or membership is withdrawn.
  *Evidence 2026-11-11 (LOCAL):*
  - **Join/scene.view** (`realtime/live-rooms.ts`): the shared rule (`createPlayable` over `loadReadiness`) is checked before subscribing. A non-eligible player → `CHARACTER_REQUIRED`, no room. `scene.view` re-checks and evicts.
  - **Commands** (`live/command-pipeline.ts`): `playRefusal` inside the transaction after the archived check → `CHARACTER_REQUIRED`, rollback.
  - **Revocation:**
    - New hub method `playChanged` (reason `play_eligibility`), called after commit for review decisions, re-review → draft (`statusChanged`), selection and waiver revocation.
    - A periodic recheck (15 s; 200 ms in tests) evicts subscribed players who lost eligibility without an event (waiver expiry, rule changes).
  - **Client:** `LiveStatus` `not-ready` → the play page shows "Your character is not ready for play yet" with "See what is missing" → lobby.
  - **Integration** `realtime/play-gate.int.test.ts` (6):
    - A player without a character is refused and receives no events while the DM acts; co-DM and spectator join.
    - Ready → move ok; draft → the next move is refused and the token is unchanged in the DB.
    - Selecting a draft → evicted at once, rejoin refused.
    - Waiver revoked → evicted at once.
    - Waiver expired (no event) → evicted by the recheck.
    - `scene.view` after losing eligibility → refused and evicted.
  - **Mutation checks:** no join gate (3 failed), no command gate (1), no recheck (1); restored.
  - **Fixtures:** live-room suites (presence, rate limits, reconnect, tokens) opt out with `requireCharacters: false`. Table E2E specs (layers, live-table, presence, reconnect, tokens) now give the player a ready, chosen character (`makePlayable`).
  - **E2E** `tests/e2e/play-gate.spec.ts`:
    - A player opening `/play` directly sees the not-ready screen and the lobby link, not the table; the DM is live.
    - A DM waiver (issued in the UI) lets the player in.
    - Revoking it closes the player's open table live. No page errors.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 280, integration 343 and E2E 59 all passed.
  - **Docs:** `API_CONTRACTS.md` §8.0, `REALTIME_PROTOCOL.md` §11.2.
- [x] **T2.16 — Keep facilitator/spectator exceptions safe.** DM and co-DM facilitating the game and spectators are not forced to create PCs, but their own role-specific controls are still enforced. A player with a waiver is not magically elevated to DM, granted hidden data, or allowed to control someone else's token.
  *Evidence 2026-11-11 (LOCAL):*
  - **Integration** `security/role-exceptions.int.test.ts` (4, real sockets, gate ON):
    - DM, plain co-DM and spectator own no character, yet get the REST snapshot and the socket join.
    - Their role limits still hold: the co-DM gets FORBIDDEN on `token.create` and `scene.activate`; the spectator gets FORBIDDEN on `token.move` and 403 on creating a character.
    - A player let in by a waiver can move only their own token. Another player's token, an NPC, token creation, scene switching and layer locks are all refused; waiver list/create → 403; readiness is the member view.
    - That player's join snapshot is the member view and is canary-clean (hidden token, its id). The REST snapshot is clean. Live events while the DM adds a hidden token and a `gm` object are clean. The DM's snapshot contains all three canaries (planted).
  - **Mutation check:** gating co-DMs and spectators too failed the first test; restored.
  - **UI fix:** the waiver panel now appears only for players' characters (the owner's roster lists players); a co-DM's own draft offers none. E2E `character-waiver.spec.ts` extended to check this.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 280, integration 347 and E2E 59 all passed.
- [x] **T2.17 — Connect PC to actor/token permissions.** Once eligible, link the selected actor to its playable token without creating duplicates on reconnect; only approved controller movement/edits succeed. Private actor data must not appear in other players' snapshots, deltas, error details, signed assets or logs.
  *Evidence 2026-11-11 (LOCAL):*
  - **Command** `token.place_own` (`live/token-commands.ts` `tokenPlaceOwn`, registered in `realtime/commands.ts`):
    - Players only.
    - Places the member's selected, playable PC on the active scene (label = name, size from the sheet, default the scene centre).
    - At most one token per character per scene, race-free under the pipeline's campaign_state lock.
    - Goes through the full pipeline: play gate, receipts (a retry = duplicate ACK), per-viewer fan-out.
  - **Control:** only the owner moves it (unchanged owner rule plus the T2.15 gate).
  - **Snapshot:**
    - `viewer.character` (own chosen PC) and `MemberToken.actorId` only on the viewer's own tokens. The projection and snapshot tests were tightened to that rule: other members never see the id.
    - The client can tell after a reload or reconnect that the character is already placed.
  - **Found by the database:** command names must be lowercase `snake_case` (`command_receipts_type_format`), so `token.placeOwn` became `token.place_own`.
  - **Integration** `realtime/place-own.int.test.ts` (5):
    - The snapshot names my character; the token is placed at the snapped scene centre with the character's name.
    - Never twice: same-id retry duplicate, second click refused, reconnect snapshot shows mine and refuses again, two racing tabs → exactly one.
    - Another player cannot move it; the owner can.
    - Canaries (class, backstory, actor id) absent from the other player's live events and snapshot. The DM's snapshot has the actor link but never the sheet.
    - Draft → CHARACTER_REQUIRED; nothing chosen → VALIDATION_FAILED; DM and spectator FORBIDDEN.
    - Large → 2×2; no scene in play → NOT_FOUND.
  - **Mutation check:** dropping the "already on the map" guard failed the duplicate test; restored.
  - **UI:** "Place <name> on the map" on the table for a player whose chosen character is not on the scene; hidden once it is.
  - **E2E** `tests/e2e/place-own.spec.ts`: place → the DM sees it live → the player moves it → after a reload no button and exactly one token in the DB. No page errors.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 280, integration 352 and E2E 60 all passed.
  - **Docs:** `API_CONTRACTS.md` §8.0 "As implemented (T2.17)", `REALTIME_PROTOCOL.md` §11.2.

**P2-13 — Acceptance and regression tests (required local evidence)**

- [x] **T2.18 — New-member onboarding E2E.** Fresh invited player signs in, sees character form, autosaves draft, closes browser, returns after local API/PostgreSQL restart, resumes identical data, submits valid sheet, selects PC, joins when review OFF.
  *Evidence 2026-11-11/12 (LOCAL):*
  - **E2E** `tests/e2e/onboarding.spec.ts`, normal run (in every `pnpm test:e2e`):
    - The DM creates an invitation; a fresh person opens the link, creates an account, confirms the email (Mailpit) and joins.
    - "Create your character" leads to the form, not the map. A partial draft (12 fields) autosaves.
    - The whole browser context is closed. Signing in fresh shows the draft identical, still Draft, Armor Class missing.
    - Finish → Mark ready (review OFF) → the lobby says "choose" → Play Wren → "You are ready to play." → Go to the table → live, not gated. No page errors.
  - **Restart drill** (opt-in `ONBOARD_PHASE=seed|resume`; each Playwright run starts fresh API and web processes):
    - Seed at 02:31:05Z (state in `C:\vtt-data\drills\onboarding-e2e.json`, test DB only).
    - Service `postgresql-x64-17` restarted: postmaster start 2026-11-11T22:56:52Z → 2026-11-12T02:31:23Z.
    - Resume **PASS**: identical draft, finished, ready, chosen, at the live table.
  - Found while writing it: the spec must wait for navigation to `/register` after "Create an account"; fixed in the spec (not an app bug).
  - **Repo checks:** format, lint and typecheck exit 0. Unit 280, integration 352 and E2E 61 passed (2 drill-only steps skipped in normal runs).
- [x] **T2.19 — Review and waiver E2E.** With approval ON, pending character is denied game access; DM/co-DM requests changes then approves revision; waiver permits only the scoped exception and revocation denies access again.
  *Evidence 2026-11-12 (LOCAL):*
  - **E2E** `tests/e2e/review-waiver-gate.spec.ts` (three browsers: DM, co-DM with `characters.review`, player; approval ON):
    - A submitted, chosen character is kept out of the table (not-ready screen).
    - The **co-DM** requests changes with a note → still out.
    - The player sees the note, fixes Strength and resubmits; the DM sees the fix and approves → in.
    - A waiver issued for one unfinished character (Sketch): the player choosing another unfinished one (Doodle) is out; choosing Sketch is in.
    - Revoking the waiver closes the player's open table live. No page errors.
    - Passed 3× in a row.
  - **Coverage map:** the server side of the same rules is already proven by `actors/characters.int.test.ts` (review rules), `actors/readiness.int.test.ts` (scoped, expired and revoked waivers), and `security/play-gate.int.test.ts` + `realtime/play-gate.int.test.ts` (HTTP and live gate).
  - **Found while writing it:**
    - The game-token endpoint allows 10 tokens a minute per account (API_CONTRACTS §4.2), and every full page load takes one. The test now navigates by clicking app links like a person, instead of reloading a dozen times a minute.
    - Its navigation helper first waits for the page to settle, because a non-waiting `count()` raced a loading page.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 280, integration 352 and E2E 62 passed (2 drill-only steps skipped).
- [x] **T2.20 — Bypass/role security tests.** Attempt entry by direct URL, REST, Socket.IO, replay/reconnect, stale session and manipulated character JSON; verify all unauthorized paths reject without leaking hidden DM data, another player's sheet or cross-campaign state.
  *Evidence 2026-11-12 (LOCAL):*
  - **Coverage map** (already in place):
    - Direct URL → `tests/e2e/play-gate.spec.ts`.
    - REST game content → `security/play-gate.int.test.ts`.
    - Socket join, scene view, commands and reconnect-after-eviction → `realtime/play-gate.int.test.ts`.
    - Forged server-only fields, cross-campaign 404s and summary canaries → `actors/characters.int.test.ts`.
    - Waiver-player canaries → `security/role-exceptions.int.test.ts`; other players' views → `realtime/place-own.int.test.ts`.
  - **New integration** `security/bypass.int.test.ts` (5, real HTTP + sockets, gate ON):
    - **Replay:** a command accepted while eligible is a duplicate while still eligible, but replaying the same commandId after losing eligibility → `CHARACTER_REQUIRED`, not the stored answer.
    - **Stale session at the table:** session deleted → next socket request `UNAUTHENTICATED`, `session.revoked`, disconnected; REST 401.
    - **Tampered JSON:** `__proto__`/`constructor`/nested `__proto__` keys, string level, array body, `$ne` object, status smuggled beside a real field, broken JSON → 400/422; 2 MB body → 413/422. Row unchanged (version, status, level), no prototype pollution.
    - **Leak-free errors:** another player's 403 refusal carries none of the sheet (canary) or its id; the other player gets only the summary; via campaign B, a campaign-A character id gives a 404 byte-identical to a random id (besides requestId); a live command naming it via campaign B is refused without its name.
    - **Markup in a sheet** is stored and returned as the exact text, as JSON.
  - **Mutation check:** removing the command gate made the replay test fail (the stored "ok" came back); restored.
  - **New E2E** `tests/e2e/bypass.spec.ts`:
    - A player's appearance `<img onerror…><script>` is shown to the DM as the exact text: no global set, no `<img>` element, no dialog.
    - Guessed URLs to another campaign's character (directly, or under the player's own campaign) → "not found", and its name never in the page.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 280, integration 357 and E2E 63 passed (2 drill-only steps skipped).
- [x] **T2.21 — Concurrency and multiple-character tests.** Conflicting tabs/devices, multiple owned drafts, two selected-PC attempts, changed ruleset/completion profile, retired character and revoked membership; prove no lost writes, duplicate actor/token selection or unreviewed approval.
  *Evidence 2026-11-12 (LOCAL):*
  - **Coverage map** (already in place): stale `If-Match` 428/412 and autosave conflicts → `actors/characters.int.test.ts` (update) + `tests/e2e/character-persistence.spec.ts`; two tabs selecting at once → `characters.int.test.ts` (T2.09); two reviewers at once → (T2.11); profile loosened/tightened after creation → (T2.08); duplicate token on retry/reconnect → `realtime/place-own.int.test.ts`; removed member cannot select → (T2.09); member eviction → `realtime/revocation.int.test.ts`. No route changes a campaign's ruleset in Phase 2, so "changed ruleset" is covered by the completion-profile cases.
  - **New integration** `actors/concurrency.int.test.ts` (11, real PostgreSQL): five tabs saving one version → one 200 + four 412, all five changes present after reload; owner vs DM on two devices; edit racing submit (5 rounds) → exactly one applies and a submit always covers the stored row; one-character rule under 6 parallel creates; multiple drafts in parallel incl. a same-key replay → one row per key, edits stay per-character; retiring the chosen PC → `unplayable`, cannot be chosen or edited, hidden from others, frees the one-PC slot; approval turned on after `ready` → `needs_approval`, no self-approval by resubmitting; profile tightened between load and submit → 422 and no change; manager edit during review; approval racing a manager edit (5 rounds); membership removed during a chain of saves → every save landed before removal or got 404, version = accepted saves, roster drops the player.
  - **Two bugs found and fixed** (`character-store.ts`), each first shown failing by the new tests:
    - One-character rule race: 6 parallel creates made **3** PCs (the campaign lock is shared). Create now locks the player's membership row before counting → exactly 1.
    - Unreviewed approval: a co-DM edit during `pending_review` left `submitted_revision` behind, so the DM's approval of the old revision was accepted. A manager edit during review now moves `submitted_revision` with the version; the stale approval → 409. Documented in `API_CONTRACTS.md` §8.0 D.
  - New suite repeated 5× → 11/11 each time.
  - **Repo checks:** format, lint and typecheck exit 0. Unit 280, integration 368 and E2E 63 passed (2 drill-only steps skipped).
- [x] **T2.22 — Multi-client multiplayer and persistence test.** A DM + 4–5 clients with eligible selected PCs (plus optional facilitator/spectator) move tokens and reconnect after server restart; game and sheets are identical and campaign isolation holds.
  *Evidence 2026-11-17 (LOCAL):* `test-support/table-restart.int.test.ts` (6, real game-api process): 5 players create/submit/select PCs via the API with the gate ON → all eligible; DM activates a scene with a hidden monster; all 5 place tokens at once (one each, seen by all 8 clients); three rounds of simultaneous moves converge on every client; others' tokens and spectator moves refused; DM HP edit; **SIGKILL + restart** → every person's REST snapshot, sheet list and readiness identical, socket rejoin views identical, HP kept, a further simultaneous round converges; canaries: no hidden monster, other backstories or campaign B in any member's events/snapshots; non-members of B get 404 / refused join. Passed 6/6. Lint and game-api typecheck exit 0.
- [x] **T2.23 — Verify Phase 2 gate and record evidence.** *Evidence 2026-11-17: docs/PHASE2_GATE.md.* Map actual test commands, DB migration IDs, role/privacy checks and results to `P2-01`–`P2-13` and Phase 2 exit criteria. Update checkbox status only with observed evidence; **do not start Phase 3 before the owner-facing phase gate is satisfied**.

### Phase 3 implementation backlog — full editable two-page sheet (PLANNED, NOT ACTIVE)

**Phase authority:** `P3-01` and `P3-09` in `PHASES.md` v1.2, plus `CHARACTER_SHEETS.md` §§2, 4–7, 9 and 11. Expand full Phase 3 combat packages on activation; these entries reserve the exact character-sheet work without shifting it into Phase 2.

- [ ] **T3.01 — Page 1 identity/ability/proficiency editor.** Character identity, class/subclass/level/XP, six scores and modifiers, saving throws, skills, proficiency/training choices, initiative, speed, size and passive perception; explicit manual fields where edition-dependent.
- [ ] **T3.02 — Page 1 survivability/combat editor.** Armor class, shield, HP current/max/temp, hit dice, death saves, heroic inspiration, weapons/attack bonus/DC/damage/type/notes. Keep optional automation and DM override behavior consistent with `GAME_RULES.md`.
- [ ] **T3.03 — Page 1 narrative/traits editor.** Class features, species traits, feats, equipment training/proficiencies, relevant tools and custom notes. Use an original responsive layout, not the original PDF artwork or branding.
- [ ] **T3.04 — Page 2 spellcasting editor.** Casting ability/modifier, spell save DC/attack bonus, cantrips/prepared spells, casting time/range/ritual/concentration/material/notes and spell-slot capacity/expended across levels 1–9 when applicable. Noncasters should not be required to complete this section.
- [ ] **T3.05 — Page 2 inventory/story editor.** Equipment and magic-item attunement, coin denominations CP/SP/EP/GP/PP, languages, alignment, appearance, backstory and personality; map normalized items/spells to canonical tables to prevent conflicting JSON copies.
- [ ] **T3.06 — Shared authoritative actor integration.** Make HP, conditions, spell slots, inventory and attacks in the sheet and combat screen update the **same** server-owned records and revisions. Test automatic display updates, optimistic UI reconciliation and persistence after refresh.
- [ ] **T3.07 — Ruleset-toggle integration.** OFF/WARN/ENFORCE affects validations and automated calculations without changing permission enforcement; allow explicit, traceable manual/DM overrides and store formula/ruleset versions for stability.
- [ ] **T3.08 — Complete-sheet field coverage tests.** Verify every functional field category from both pages can be edited or correctly derived and persists through browser/API/PostgreSQL restarts; test noncaster, sparse freeform and comprehensive caster examples.
- [ ] **T3.09 — Privacy, ownership and concurrency.** Verify owner and authorized DM/co-DM views, spectator-safe summary, hidden data projection, parallel edits, lost-update rejection, and sheet/game state reconciliation after disconnect/reconnect.
- [ ] **T3.10 — Phase 3 combat acceptance.** With the rest of `P3-02`–`P3-08` implemented, prove a DM + 4–5 players complete a sample encounter, save midcombat, restart and continue with matching initiative, damage, resources and rolls. Recheck Phase 2 eligibility at entry.

### Phase 6 implementation backlog — optional guided character builder (PLANNED, NOT ACTIVE)

**Phase authority:** `P6-02`, `P6-03`, `P6-04`; build **on the same persisted actor model** as Phases 2/3; do not create a second sheet database. Retain manual entry and freeform mode for campaigns without licensed compendium content.

- [ ] **T6.01 — Guided wizard design.** Provide optional step-by-step identity/background/species/class/abilities/skills/gear/spells/summary flow; allow Back, Save and Resume without losing edits.
- [ ] **T6.02 — Ruleset/licensing enforcement.** Only offer choices backed by original, appropriately licensed or user-authorized data; track ruleset/content-pack versions and never imply full official D&D Beyond content is available by default.
- [ ] **T6.03 — Wizard-to-actor mapping.** Commit selections to existing actors/items/spells/skills resources, preserve prior manual drafts and custom fields, and prevent duplicate data sources or conflicting auto-calculation behavior.
- [ ] **T6.04 — Wizard approval and readiness.** Use identical server validation, selection, review, audited waiver and pre-game game-entry gate as manual creation; no "wizard complete" shortcut to unauthorized `approved` state.
- [ ] **T6.05 — Leveling and advancements.** Persist XP/milestones, class features, HP/resources/history with edition/ruleset versions, authorized rollback/corrections and the same actor record.
- [ ] **T6.06 — Character-wizard regression.** Test incomplete wizard resume, edition/pack changes, manual edits after wizard, toggled rules, review/waiver changes, migrated existing Phase 2/3 PCs, persistence, and privacy; verify freeform manual onboarding still works.

**These `T2.*`, `T3.*` and `T6.*` entries are forward planning, not a claim that code, tests, APIs or schema migrations already exist.** `PHASES.md` defines the authoritative package dependencies and exit gates.

---

## 6. Phase 8 deployment backlog and preserved-task relocation ledger

The original version of this file contained cloud actions incorrectly assigned to Phase 0. **No work was discarded**: the local counterparts retain `T0.*` IDs above, and the original hosted responsibilities are rehomed below. Each Gate requires explicit owner authorization as defined in `PHASES.md` and `RAILWAY_DEPLOYMENT.md`.

### Gate A — Local release candidate (P8-01 through P8-08; NO Railway, NO remote Git)

- [ ] **T8.01 — Local release security/recovery sweep.** Close high-risk auth/DM secrecy issues; test cross-campaign access, malformed commands, upload controls, backup+asset restore, migration forward-compatibility, and safe restart. Maps to `P8-01`–`P8-04`.
- [ ] **T8.02 — Local game-night and operational rehearsal.** Run DM + 4–5 player browsers, disconnected/reconnected clients, voice/video fallback, smoke/load tests, clean install/build, logs, **login → create/select character → autosave → submit/approve or waiver → live play**, and a full sheet/game-state stop/restart/resume. Maps to `P8-05`–`P8-08`.
- [ ] **Gate A owner approval.** Present observed test/restore results, missing features/approved deferrals, secrets review and proposed release commit. **Do not push a remote** until approval is recorded.

### Gate B — Reviewed Git promotion (P8-09, P8-10)

- [ ] **T8.03 — Push owner-approved reviewed Git commit and verify remote.** Scan local working tree/history for secrets, dumps, uploaded files and volumes; confirm repository visibility; push the approved commit; record SHA; verify clean-checkout build, tests, and remote CI. Includes the **remote execution deferred from T0.30**. Maps to `P8-09` and `P8-10`.
- [ ] **T8.04 — Gate B owner approval.** Present remote SHA, checks, Railway plan/budget, expected services, and rollout controls. Obtain authorization **before** creating Railway staging resources.

### Gate C — Railway staging (P8-11 through P8-13)

- [ ] **T8.05 — Provision Railway project** with authorized owner access; record approved project/service names without secrets. **Preserves original hosted T0.12.**
- [ ] **T8.06 — Create isolated Railway staging environment**, with a plan for independent production secrets/databases and separate release authorization. **Preserves original hosted T0.13.**
- [ ] **T8.07 — Provision staging services:** Railway `web`, `game-api`, **Railway PostgreSQL**, and **private Railway S3-compatible Bucket**, subject to supported plan/region. **Preserves original hosted T0.14.**
- [ ] **T8.08 — Configure secure Railway runtime networking:** reference variables, server-only DB credentials, private Postgres access, public HTTPS/WSS browser/API ingress; verify proxies/cookies/origins. **Preserves original hosted T0.15.**
- [ ] **T8.09 — Verify actual Railway staging inventory and isolation** without copying secrets. **Preserves original hosted T0.16.**
- [ ] **T8.10 — Deploy Railway staging web and API** from reviewed Git SHA, with correct monorepo build/start commands, health checks and ports. **Preserves original hosted T0.38.**
- [ ] **T8.11 — Apply and verify staged migrations exactly once**, on **Railway PostgreSQL**, after local validation, recording migration IDs and safe rollback/run-forward plan. **Preserves hosted portion of original T0.26.**
- [ ] **T8.12 — Verify staging HTTPS web and API health** using observed requests, logs and real environment URLs. **Preserves original hosted T0.39.**
- [ ] **T8.13 — Verify staging DB connectivity and live WSS:** API-to-Railway-Postgres authorized read/write and migration version; Socket.IO WSS handshake/reconnect; no public DB credentials. **Preserves original hosted T0.40 and T0.41.**
- [ ] **T8.14 — Configure and validate Railway PostgreSQL backup/recovery**, using only features available on the chosen plan; independently protect/reconcile **Railway Bucket assets**, restore safely into an isolated non-production destination, and record verified results. **Preserves original hosted T0.34, plus hosted part of T0.33–T0.37.**
- [ ] **T8.15 — Staging restart/redeploy persistence drill:** verify real data, authorized files, hidden DM state, chat, Socket.IO reconnect, **character drafts/readiness/review/waivers and saved game/sheet state** after restart, without resetting storage. **Preserves original hosted T0.42.**
- [ ] **T8.16 — Hosted staging exit audit:** independently inspect network boundaries, service isolation, migrations, logs, tests, backups/restores and user journeys against `P8-11`–`P8-13`; record actual evidence and blockers. **Preserves original hosted T0.43.**
- [ ] **Gate C owner approval.** Present staging SHA, tested migration/restore results, expected production cost and known limitations; obtain explicit production authorization.

### Gate D — Railway production (P8-14 through P8-16)

- [ ] **T8.17 — Create separate production environment** with unique secrets, domains, auth configuration and no shared staging data. **Completes the original T0.13 hosted environment-isolation intent.**
- [ ] **T8.18 — Provision independent production resources:** `web`, `game-api`, **Railway PostgreSQL**, and **private Railway Bucket**. Configure private networking, public HTTPS/WSS app ingress, runtime credential references, health checks, and a designated single migrator. **Completes original T0.14–T0.15 hosted provisioning intent.**
- [ ] **T8.19 — Verify production isolation and deploy staged SHA:** test service inventory, secrets, Postgres/bucket isolation, migrations exactly once, auth, invites, **character draft/ready/approved/waiver game-entry gate**, token sync, dice/chat, DM visibility and exact sheet/session resume after restart. **Completes original T0.16 hosted verification intent.**
- [ ] **T8.20 — Production backup/recovery readiness and handoff:** configure available Railway PostgreSQL backup/PITR policy, independent asset recovery, alerting, safe restore/run-forward guidance and owner-facing operations notes; verify without destructive actions against live data. **Completes original T0.34 hosted recovery intent.**
- [ ] **Gate D owner signoff.** Record commit SHA, migration IDs, domains, verified checks, backup/asset plan, remaining limitations and launch approval.

### Legacy task traceability (v1.0 → v1.1)

| Original task/intent | Local-first treatment | Hosted responsibility retained at |
|---|---|---|
| `T0.12` Railway project | T0.12 now local service provisioning (no Docker) | `T8.05` |
| `T0.13` hosted staging/production separation | T0.13 now local test isolation | `T8.06`, `T8.17` |
| `T0.14` Railway services/DB/buckets | T0.14 now local Compose resources | `T8.07`, `T8.18` |
| `T0.15` Railway networking | T0.15 now local backend wiring | `T8.08`, `T8.18` |
| `T0.16` hosted inventory checks | T0.16 now local health/isolation | `T8.09`, `T8.19` |
| `T0.26` hosted migration verification | T0.26 now local migration-only | `T8.11` |
| `T0.30` remote CI run | T0.30 now CI files + local equivalent | `T8.03` |
| `T0.33`–`T0.37` hosted DB/asset recovery | Local backup/export/isolated restore retained | `T8.14`, `T8.20` |
| `T0.38` Railway staging deploy | T0.38 now local startup | `T8.10` |
| `T0.39` staging health | T0.39 now localhost health | `T8.12` |
| `T0.40` Railway DB runtime | T0.40 now local runtime DB | `T8.13` |
| `T0.41` hosted WSS | T0.41 now localhost socket | `T8.13` |
| `T0.42` staging deploy/restart | T0.42 now local restart/persistence | `T8.15` |
| `T0.43` hosted exit audit | T0.43 now Phase 0 local exit audit | `T8.16` |

**No task may be checked for a Railway result based on a local pass or for production based on a staging pass.** Retain the test evidence separately for every environment.

## 7. Owner actions, decisions and external blockers

- [x] **Rules edition and content rights:** Decided 2026-11-11 — SRD 5.2.1 default pack (ADR-052, CC-BY-4.0, verbatim attribution); only the SRD 5.2.1 document, original or homebrew content. The owner-supplied 2024 PDF is **field reference only**, not a licensed art/layout/code/content asset for redistribution. This does not block Phase 0.
- [ ] **Character review preference (Phase 2):** Confirm whether DM approval is required by default for submitted PCs; recommended default OFF to preserve fast onboarding, with a per-campaign ON setting. Regardless, create/select/validate a ready PC before live play unless an authorized, recorded DM waiver exists.
- [ ] **Character storage/contracts (Phase 2):** Before T2.02 implementation, reconcile readiness, selected PC, reviewer decisions and waivers with existing `DATABASE_SCHEMA.md`, `API_CONTRACTS.md`, `AUTH_AND_PERMISSIONS.md` and `REALTIME_PROTOCOL.md`. Create scoped implementation migrations/contract changes when needed; no implicit columns or endpoints based solely on this tracker.
- [ ] **Local prerequisites:** Owner provides a supported local development computer with PostgreSQL 17, SeaweedFS, Node, pnpm and permission to create local Git commits; record any unavailable environment instead of claiming it works.
- [ ] **Transactional email plan:** Decide local email testing (e.g., inbox emulator) and eventual hosted email delivery before real password reset or invitations require external delivery; do not block local registration tests on hosted email.
- [ ] **LiveKit integration:** Approve sandbox credentials or local media server for Phase 4 tests if needed. Do not confuse LiveKit with the database or substitute it for Railway hosting.
- [ ] **Optional AI privacy/provider/budget:** Approve before Phase 7 external AI calls; local mode must remain functional without an AI account.
- [ ] **Gate A release decision:** Review complete local game-night rehearsal, security findings, backup/restore, test outputs and feature deferrals. Explicit authorization required **before Git remote push**.
- [ ] **Git provider/repository:** At Gate B only, approve private repo destination and visibility; no secrets, local dumps, uploads or local data folders in the commit.
- [ ] **Railway access and budget:** At Gate C only, approve Railway project/workspace/plan and estimated staging costs before provisioning billable resources.
- [ ] **Railway domain/backup choices:** Before staging/production, choose domains, per-environment configuration, available DB backup/PITR and file-recovery approach; do not claim plan support without verification.
- [ ] **Production launch approval:** After staging tests, owner explicitly approves isolated production deployment and projected spend.

## 8. Standard Claude execution workflow

At the start of each session:

1. Read `CLAUDE.md`, `PHASES.md`, `RAILWAY_DEPLOYMENT.md`, current `TASKS.md`, and relevant sections of `MASTER_PLAN.md`/`DATABASE_SCHEMA.md`.
2. State execution stage (`LOCAL`, `GIT PROMOTION`, `RAILWAY STAGING`, `RAILWAY PRODUCTION`), active phase, `P-ID`, and `T-ID`.
3. List files expected to change, planned DB migration effects, DM/privacy implications, and exact tests.
4. Complete the **smallest coherent unchecked task**. Do not jump ahead to cloud provisioning during local work.

Before marking any checkbox complete:

1. Inspect the actual behavior with meaningful test assertions and manual checks where needed.
2. Run relevant commands, capturing exact passing, failing, blocked, or not-run outcomes.
3. Verify DB migration/transaction/restore and permission rules when relevant. Character work must include ownership, readiness, approval/waiver, selected PC and socket/REST bypass tests before a phase gate passes.
4. Prove environment-specific results: **local** results in Phases 0–8A; later **Git**, **staging**, then **production** results at their own gates.
5. Confirm no credentials or DM-only data leaked through browser, API, sockets, logs or assets.
6. Mark `[x]` only with evidence; update `PHASES.md` if its separately defined gate has also passed; point to the next single task.

**Expected validation commands when scripts have been created** (not evidence they currently exist):

```bash
pnpm services:start
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm build
# Stop local services while preserving persistent volumes:
pnpm services:stop
```

Never use deleting the local data folders against valued local campaigns or test data without explicit, informed approval. Never use a Railway production connection string for local development.

## 9. End-of-session handoff template

```markdown
### Session: YYYY-MM-DD
- Execution stage (LOCAL / GIT PROMOTION / RAILWAY STAGING / RAILWAY PRODUCTION):
- Active phase / package / task:
- Changes made / files changed:
- Database migrations added/applied (state **where**):
- Local container/database/storage status:
- Exact commands and results (PASS / FAIL / NOT RUN / BLOCKED):
- Manual browser, API, socket, character readiness/review, and persistence checks:
- Security / DM-only authorization tests:
- Backup/restore evidence (local or hosted, distinguish):
- Git local commit / remote push? (SHA; remote push only if Gate A approved):
- Railway resource / variable / deployment changes? (none unless Gate B approved):
- Known issues / blockers / owner action required:
- TASKS.md boxes updated / PHASES.md status updated:
- Next smallest unchecked task:
```

## 10. Current checkpoint — do not imply progress

| Item | Current value |
|---|---|
| Current phase | **Phase 0 — VERIFIED (LOCAL)**; Phase 1 next |
| Work package | **P1-01 — Accounts** (after expanding Phase 1 into task IDs) |
| Next task | Expand Phase 1 (`P1-01`…`P1-07`) into `T1.*` tasks, then start with the Phase 1 migrations (ADR-034…036) and the game-access JWT bridge (ADR-032/033) |
| Current stage | **LOCAL** |
| Implementation code/tests verified | **Yes, LOCAL** — see §4 evidence table and per-task evidence |
| PostgreSQL target during development | **Local native PostgreSQL 17 service** (ADR-023/026; no Docker) |
| Final PostgreSQL target | **Railway PostgreSQL at Gate C/D only** |
| Git remote push authorized/completed | **No** |
| Railway services provisioned | **No** |
| Last verified test | **2026-11-10 LOCAL:** lint, format, typecheck, unit 48, integration 30, E2E 5, build, fresh-clone rehearsal — all pass |
| Allowed immediate work | **Phase 1** (Contract Amendment Set 1 approved and applied, ADR-028…039) |

**Claude's immediate assignment:** Start with **T0.01**. Inspect the local repository first; then implement `P0-01` tasks in order, verifying each. The Phase 2 character onboarding, Phase 3 full sheet and Phase 6 guided builder are **planned, not started**. **Build/test locally first; no Supabase; no Railway deployment or Git remote push until the approved Phase 8 gates.**
