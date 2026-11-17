# Phase 2 gate — evidence (T2.23)

**Date:** 2026-11-17 · **Stage:** LOCAL · **Commit at gate:** see `git log` (T2.23) · Lean checklist under the owner-approved MVP fast track (PHASES.md §4).

**Migrations:** `0004_phase2_assets_scenes`, `0005_phase2_actors_tokens_live` — tested on clean and populated local databases (`packages/db/src/migrations.int.test.ts`, `phase2-schema.int.test.ts`, `phase2b-schema.int.test.ts`); applied to the dev DB after `pnpm backup`.

**Last full run (2026-11-12, T2.21):** format, lint, typecheck exit 0; unit 280, integration 368, E2E 63 passed (2 drill-only skipped). T2.22 suite added since: 6/6.

| Exit criterion | Evidence |
|---|---|
| DM and players see consistent positions after each accepted action | `realtime/tokens.int.test.ts`, `realtime/live-rooms.int.test.ts` (fan-out order), `test-support/table-restart.int.test.ts` (8 clients, simultaneous rounds), `tests/e2e/tokens.spec.ts`, `place-own.spec.ts` |
| Only authorized tokens movable; spectators cannot alter scenes | `realtime/tokens.int.test.ts` (refusals), `table-restart.int.test.ts`, `security/authorization-matrix.int.test.ts` |
| Hidden-layer records never reach unauthorized clients | `realtime/layers.int.test.ts`, `tokens.int.test.ts` (canaries), `reconnect.int.test.ts`, `table-restart.int.test.ts` |
| Refresh / disconnect / API restart → same committed state | `test-support/live-restart.int.test.ts` (graceful + SIGKILL), `table-restart.int.test.ts`, `reconnect.int.test.ts`, `tests/e2e/reconnect.spec.ts` |
| Reopen the saved scene after a multi-week gap | Live state has no TTL; snapshot is rebuilt from PostgreSQL (`live/snapshot-routes.ts`). Restart drills: T2.06 `pnpm drill:persistence` (API + PostgreSQL restart, 35/35) and T2.18 onboarding seed/resume drill. No clock-skew test (accepted for MVP). |
| Assets survive expired signed URLs | `assets/assets.int.test.ts` (60 s URLs, fresh URL on request), `private-asset-store.int.test.ts` (AS-18) |
| New player: join → draft → save → close → resume after API/PostgreSQL restart | `tests/e2e/onboarding.spec.ts` (+ restart drill), `character-persistence.spec.ts` |
| Incomplete/unapproved PC cannot play via URL, REST, Socket.IO, reconnect | `security/play-gate.int.test.ts`, `realtime/play-gate.int.test.ts`, `security/bypass.int.test.ts`, `tests/e2e/play-gate.spec.ts`, `review-waiver-gate.spec.ts` |
| Eligible PC enters and moves only own token; spectators/co-DMs not forced into PC flow; no reading others' sheets | `realtime/place-own.int.test.ts`, `security/role-exceptions.int.test.ts`, `actors/characters.int.test.ts`, `actors/concurrency.int.test.ts` |

**Dropped:** T2.39 (7-browser E2E) — owner fast track; covered by T2.22 + existing two-browser E2E.
**Owner demo:** optional; owner approved moving on 2026-11-17.
