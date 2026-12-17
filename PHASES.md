# PHASES.md — Claude Code Execution Roadmap

> **Project:** Custom D&D-style Virtual Tabletop (VTT)  
> **Document version:** 1.2 — local-first sequencing + pre-game character readiness  
> **Created:** 2026-11-09  
> **Status:** Planning — no phases marked complete  
> **Implementation assistant:** Claude / Claude Code  
> **Final infrastructure decision:** **Railway hosts the web app, game API, PostgreSQL, and private asset buckets after local development and validation. Do not use Supabase.**  
> **Local development:** local PostgreSQL + local S3-compatible object storage; localhost web/API.  
> **Mandatory promotion order:** **Build/test locally → owner-approved Git remote push → Railway staging → owner-approved Railway production.**  
> **Companion files:** [`MASTER_PLAN.md`](./MASTER_PLAN.md), [`DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md), [`CLAUDE.md`](./CLAUDE.md), [`TASKS.md`](./TASKS.md), [`RAILWAY_DEPLOYMENT.md`](./RAILWAY_DEPLOYMENT.md), [`CHARACTER_SHEETS.md`](./CHARACTER_SHEETS.md)

## 1. Purpose and instructions for Claude

This document is the **execution tracker** for building the VTT in controlled, testable phases. `MASTER_PLAN.md` defines product scope and architecture; `DATABASE_SCHEMA.md` defines the target data model. `RAILWAY_DEPLOYMENT.md` defines the **owner-approved local-first release sequence**. This file defines **exactly what to work on next and what proves it works**.

**Owner decision (2026-11-09):** Finish and thoroughly test the game on the local computer **before** pushing code to a remote Git repository or provisioning Railway services. Local Git initialization and local commits are allowed. Only the final deployed environment uses Railway PostgreSQL and Railway private buckets. Other existing docs may still contain earlier Phase 0 Railway instructions; those are **superseded for scheduling** by this file and `RAILWAY_DEPLOYMENT.md` until each doc is separately revised.

**Non-negotiable operating rules**

1. Start with **Phase 0**. Complete and verify a phase before starting the next one. Within a phase, use the numbered work packages in order unless a dependency requires a different order.
2. At the start of each Claude coding session, read this document plus relevant sections of `MASTER_PLAN.md` and `DATABASE_SCHEMA.md`. State the active phase, selected work package(s), files to touch, and verification plan.
3. Work in small, independently testable increments. Do **not** build all database tables, screens, automation, and effects in one giant change.
4. After each work package: run the applicable format/lint/typecheck/tests; summarize changes; list commands and outcomes; call out anything unverified. Never mark a checkbox complete solely because code was written.
5. Before moving to the next phase, complete **all exit criteria** and a realistic browser/API smoke test. Ask for user approval if the user wants to control phase transitions.
6. Follow migrations committed to **local Git history** while building. Verify migrations on a clean local PostgreSQL instance and a populated local test DB. Later verify on Railway staging before production. Never reset, drop, or overwrite a live hosted database to solve migration problems.
7. All persistent authoritative game state resides in **PostgreSQL**: **local PostgreSQL while developing**, then **Railway PostgreSQL when deployed**. Store assets in a local S3-compatible test store while developing, then in **Railway private S3-compatible buckets** after promotion. The DB stores asset keys/metadata, not raw binaries or persistent signed URLs.
8. **No Supabase SDK, Auth, Realtime, Storage, or database services**. Authentication is Better Auth with PostgreSQL; real-time gameplay uses the application's Socket.IO server.
9. Protect DM-only state on the server at every boundary (API, sockets, asset access, snapshots, event replay). Never fetch hidden content into an unauthorized browser and merely conceal it visually.
10. The default rules pack is **SRD 5.2.1** (CC-BY-4.0, ADR-052); Freeform stays available. Keep the ruleset/version abstraction and the engine/content split; implement generic primitives plus the `srd-5.2.1` module, with DM override. Use only the SRD 5.2.1 document itself — no other rulebooks, monsters, artwork, or official assets. Use the owner-provided two-page 2024 blank character-sheet PDF as a **functional field reference only**, not as a template to copy its art, layout, or branding.
11. Revisit this document when a phase is split, scope changes, or a decision is made. Record significant tradeoffs in `DECISIONS.md` when that file exists.
12. This is a living plan, not evidence that anything has been deployed or tested. Use `[x]` only after demonstrated completion.
13. **No Railway provisioning, hosted database connection, remote Git push, or staging/production deployment during Phases 0–7.** Wait until Phase 8's local release candidate is verified and the owner authorizes each promotion gate. Local commits are fine.
14. Before joining a live game **as a player**, a campaign member must select a saved, server-validated **ready/approved PC**, unless a DM grants a specific recorded waiver. This applies to direct game routes and Socket.IO joins, not merely the frontend navigation. Draft editing and campaign lobby remain accessible; spectators and nonplaying co-DMs do not require PCs. See `CHARACTER_SHEETS.md`.
15. Phase 8 has four **separately approved** gates: A — local release candidate, B — remote Git push, C — Railway staging, D — Railway production. A code build passing does not mean a hosted deployment or recovery drill has passed.

## 2. Fixed technical baseline

| Concern | Chosen approach | Notes |
|---|---|---|
| Application hosting | Localhost initially; **Railway at release** | `web` and `game-api` are separate services both locally and after deployment. |
| Database | **Local PostgreSQL → Railway PostgreSQL** | Same Drizzle migrations and application contract; no browser DB credentials. |
| Asset storage | **Local S3-compatible test store → Railway private Bucket** | Use storage adapter, object keys and expiring authorized access; never public. |
| Frontend | Next.js, React, TypeScript | Responsive DM/player dashboards and game board. |
| Game API | Node.js, TypeScript, Fastify | Validates commands; owns permissions and authoritative game logic. |
| Realtime | Socket.IO | Campaign/scene rooms; reconnection by state/version sync, not by trusting missed events. |
| Map engine | PixiJS | 2D scene graph: grid, layers, tokens, fog, lighting, effects. |
| Auth | Better Auth + PostgreSQL | Generate and migrate the adapter's schema; secure sessions and membership checks. |
| SQL migrations | Drizzle ORM + Drizzle Kit | Incremental, versioned schema migrations. |
| Audio/video | Local mock/self-hosted LiveKit test or optional approved sandbox; LiveKit Cloud at release | Backend issues short-lived tokens; local baseline must boot without external media credentials. |
| Tests | Unit + API integration + browser E2E | Include two-user and two-campaign permission tests. |

**Development versus deployment topology:**

```text
LOCAL DEVELOPMENT — Phases 0–8, Gate A
  localhost web (Next.js) ─┐
  localhost game-api        ├─ local PostgreSQL
                            └─ local S3-compatible store (SeaweedFS locally, ADR-026)
  optional local/test LiveKit for media validation

FINAL DEPLOYMENT — only after owner approval of Gate A and Git Gate B
  Railway staging:    web + game-api + Railway PostgreSQL + private Bucket
  Railway production: web + game-api + separate Railway PostgreSQL + private Bucket
  optional external LiveKit Cloud for media
```

- **Do not** provision Railway services, use Railway credentials locally, or push to a Git remote while completing initial development phases without explicit owner authorization.
- Maintain local environment secrets in ignored files; commit only placeholders. Avoid `railway run` in normal development so cloud variables cannot inadvertently point local processes at hosted data.
- Use a storage adapter so tests target a private local S3-compatible store; test hosted signed URLs and permissions again in Railway staging because implementations can differ.
- When Phase 8 reaches Railway staging: use service reference variables, private runtime networking, and a single designated database migrator. Browser traffic uses HTTPS/WSS; no DB credentials in the browser.
- Keep staging and production databases, buckets, and secrets independent. Prove DB restores and separate asset recovery before production; database backups alone do not restore uploaded files.
- Consult current Railway docs when configuring hosting, services, buckets, networking, or recovery. `RAILWAY_DEPLOYMENT.md` is the execution runbook for hosted actions.

## 3. Definition of a completed work package

A work package may be checked only when:

- [ ] Feature behavior is implemented and reviewed.
- [ ] Authorization and data exposure are evaluated for relevant operations.
- [ ] Required migration is versioned, applied to a clean local test DB **and** verified against appropriate populated local test data; staging verification is required later at the Railway promotion gate.
- [ ] Automated tests are added or updated, then executed successfully (or missing coverage is explicitly documented).
- [ ] UI/API behavior was manually exercised when the feature is user-facing.
- [ ] Logs contain sufficient diagnostic context and no credentials, secret content, or unnecessary player private data.
- [ ] Documentation and phase tracking reflect what actually changed.

**Common quality commands** (final command names must match the actual repo's package scripts):

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm build
```

**Do not claim these commands pass until run.** If there is no script yet, create it in Phase 0 or explicitly mark it missing.

---

## Phase 0 — Local repository, development infrastructure, quality foundation

**Goal:** A working **local** application skeleton with reproducible local PostgreSQL, local private S3-compatible asset storage, and automated quality gates. **No remote Git push or Railway resources.**

**Dependencies:** None.  
**Primary database changes:** Better Auth-generated schema, `profiles`, `rulesets`, and migration infrastructure, applied to **local PostgreSQL**.  
**Deliverables:** Local Next.js web and Fastify API, local PostgreSQL, local object store, local Git history, env validation, health checks, CI-ready scripts, and local backup/restore drill.

### Work packages

- [x] **P0-01 — Repo structure:** Configure TypeScript monorepo, `pnpm`, local Git repository, and folders `apps/web`, `apps/game-api`, `packages/db`, `packages/shared`, and `docs`. Commit a starter `.gitignore` and lockfile locally; **do not push to a remote**.
- [x] **P0-02 — Base apps:** Create working Next.js and Fastify projects, `/health` routes, safe runtime config loading, and shared schemas. Start both on localhost.
- [x] **P0-03 — Local infrastructure:** Add local service scripts (`pnpm services:*`) for local PostgreSQL and local S3-compatible storage (SeaweedFS locally, ADR-026); use persistent data folders, localhost-only published ports where required, health checks, and a documented setup/reset policy.
- [x] **P0-04 — Environment safety:** Add `.env.example` with placeholder-only values, `.gitignore` rules for credentials/uploads/volumes, server-side secrets, and scoped local CORS/auth origins. Keep Railway credentials out of local development.
- [x] **P0-05 — Database foundation:** Add Drizzle + Better Auth adapter; generate auth schema, `profiles`, basic `rulesets`; commit migrations. Run them on clean and previously initialized **local databases**.
- [x] **P0-06 — Quality gates:** Configure lint, typecheck, unit test runner, minimal API tests, browser E2E harness, build scripts, structured logs, and CI workflow files (without needing a remote CI run yet).
- [x] **P0-07 — Local data protection:** Document volume persistence and safe local backup/export for PostgreSQL **and** object storage. Restore into isolated disposable local destinations and verify test data/assets without deleting working data.
- [x] **P0-08 — Local startup verification:** Verify fresh checkout/bootstrap instructions, DB health and migrations, web/API health, local login or a documented auth stub, a Socket.IO handshake stub over localhost, and S3 upload/download test using dummy files.

### Exit criteria

- [x] A clean checkout starts web and API locally following the documented commands, without any Railway account.
- [x] Local PostgreSQL accepts migrations and round-trip test records; a fresh database and a populated local test database both work.
- [x] A dummy uploaded map file round-trips through the local private S3-compatible adapter with authorization-aware access.
- [x] Local restart preserves DB rows and stored files; local backup/restore drill succeeds against disposable isolated data.
- [x] Local environment variables are validated and no secrets are committed; local service ports are bound to 127.0.0.1 only.
- [x] Lint, typecheck, unit/integration tests, and build run locally; E2E harness launches and basic local smoke test passes.
- [x] Local Git history exists; **no remote Git push, Railway service, or hosted deployment is required or authorized by this phase**.

**Phase advancement gate:** Begin accounts/campaign work only after all local Phase 0 exit criteria pass. Continue developing **locally** in Phases 1–7.
---

## Phase 1 — Authentication, campaign management, roles, invitations

**Goal:** A DM can log in, create campaigns, and safely invite distinct player/co-DM/spectator accounts.

**Dependencies:** Phase 0.  
**Primary database changes:** `campaigns`, `campaign_members`, `campaign_invites`, baseline `campaign_state`; auth/profile refinements.

### Work packages

- [x] **P1-01 — Accounts:** Registration, login/logout, protected routes, password reset/verification behavior appropriate to Better Auth and the chosen email provider.
- [x] **P1-02 — Dashboards:** DM campaign overview, player campaign list, account/profile view, and role-appropriate navigation.
- [x] **P1-03 — Campaign lifecycle:** Create, list, rename, archive, soft-delete/recover, choose ruleset placeholder; support multiple campaigns per DM.
- [x] **P1-04 — Memberships:** Owner DM, co-DM with scoped grants, player, spectator; membership management and owner-protection rules.
- [x] **P1-05 — Invitations:** Expiring/revocable codes or links stored as hashes; atomic redemption, use limits, and duplicate-member handling.
- [x] **P1-06 — Server authorization:** Campaign-scoped permissions on REST routes and socket authorization foundation; membership revocation handling.
- [x] **P1-07 — Security tests:** Separate accounts/campaigns, role-based reads and writes, invitation edge cases, and direct unauthorized endpoint attempts.

### Exit criteria

- [x] One account can create two independent campaigns and see only campaigns it belongs to.
- [x] A separate player and co-DM can join using valid invites; revoked and expired codes fail.
- [x] Player/spectator requests cannot edit owner-only settings via direct API calls.
- [x] Revoke membership and log out both deny subsequent privileged operations.
- [x] Campaign changes persist after refresh, sign-out, and a **local API/app restart**.

**Release gate:** Only authorized campaign members can reach the next phase's game rooms.

*Verification 2026-11-11 (LOCAL): every work package and exit criterion above is verified by tests that ran — evidence map in [`docs/PHASE1_GATE.md`](docs/PHASE1_GATE.md). Owner ran the demo and approved on 2026-11-11 (T1.21).*

---

## Phase 2 — Maps, tokens, real-time rooms, persistent sessions + character onboarding

**Goal:** First playable multiplayer **map** with live movement and reliable saving across weeks **and a minimal character sheet completed after login/before entering live play**. Build only the pre-game minimum in Phase 2; full sheet is Phase 3 and guided wizard is Phase 6.

**Dependencies:** Phase 1.  
**Primary database changes:** `assets`, `scenes`, `scene_layers`, minimal `actors` (including versioned draft/readiness state in the canonical sheet model), `tokens`, `game_events`, `command_receipts`, `game_snapshots`. Reuse `DATABASE_SCHEMA.md` tables/relationships; review any new approval/selection persistence fields in a dedicated schema revision rather than inventing columns here.  
**Character creation spec:** [`CHARACTER_SHEETS.md`](./CHARACTER_SHEETS.md) §§3–6 and 10–11. The supplied `Character-Sheet.pdf` / `Character-Sheet(1).pdf` is a two-page 2024 *field reference*, not a UI asset to ship.

### Work packages

- [x] **P2-01 — Assets:** Authorized map/token/portrait uploads to the **local S3-compatible store** via a provider-neutral adapter; validate file type/size; store object metadata in local PostgreSQL; issue expiring signed reads or an authorized proxy. Railway private bucket compatibility is retested at Gate C.
- [x] **P2-02 — Scene model:** Create/edit/delete/switch maps within campaigns; active scene pointer, per-scene square grid dimensions, origin, cell size, rotation/alignment options.
- [x] **P2-03 — PixiJS canvas:** Background layer, zoom, pan, fullscreen, responsive sizing, coordinate transforms, and visual square-grid overlay.
- [x] **P2-04 — Token handling:** Place, select, drag, snap, rotate, name, and assign tokens to permitted actors/players.
- [x] **P2-05 — Basic layers:** Background, objects, visible tokens, and DM-only layer; send **sanitized** player/spectator snapshots.
- [x] **P2-06 — Authoritative socket commands:** Authenticate socket, join authorized campaign/scene room, validate movement rights and bounds, serialize conflicting moves, broadcast versioned updates.
- [x] **P2-07 — Autosave + reconnect:** Persist accepted commands transactionally; implement idempotent command IDs, snapshot/version sync, reconnect after disconnect, and state reload after server restart.
- [x] **P2-08 — Presence:** Connected/away/disconnected indicators with appropriate heartbeat/expiration handling.
- [x] **P2-09 — Multi-user tests:** 1 DM + 4–5 player browsers; token movement, denial of unauthorized movement, simultaneous edits, refresh/reconnect, and one-week resume simulation.
- [x] **P2-10 — Pre-game character sheet (minimum):** After login and campaign membership, let a player create or resume an owned `actors.kind=pc` draft. Provide character name, role/class label, species/ancestry, background, starting level, six abilities when the chosen completion profile requires them, HP/current/max, AC, speed and optional portrait. Allow valid freeform/manual entries when the campaign has no chosen licensed ruleset. Persist autosaved edits and revisions in **local PostgreSQL** and show a server-acknowledged save status; support multiple personal drafts without accidental overwrites.
- [x] **P2-11 — Character submission, selection, and optional DM review:** Implement campaign-configurable minimum completion profiles (`tabletop-basic-v1` by default; optional `freeform-minimal-v1`), server-validated draft → ready → approved/changes-requested transitions, one selected playable PC per player/campaign, and an optional DM approval requirement. Only authorized DM/co-DM reviewers may approve or request edits. Provide a clearly scoped, time/actor-attributed, auditable DM waiver for an unfinished sheet; never let player-authored JSON set its own approval or waiver.
- [x] **P2-12 — Authoritative pre-game entry guard:** Permit player login, campaign entry, draft editing, and a safe lobby without a complete character; deny **live-play participation** through direct URLs, REST game-access checks and `Socket.IO` join/commands until the user has an owned selected ready/approved PC or a valid DM waiver. Revalidate on reconnect, membership revocation, character retirement and approval changes. Spectators and co-DMs acting only as facilitators are exempt from player-PC readiness, but retain strict role permissions. Do not send hidden DM data or another player's private sheet in readiness events.
- [x] **P2-13 — Character-onboarding tests:** Exercise two player accounts, a DM, optional co-DM/spectator, two campaigns, unfinished drafts, all completion profiles, approval ON/OFF, change requests, explicit waiver and waiver revocation, manipulated approval payloads, direct URL/API/socket bypasses, two candidate PCs/selection, autosave conflicts, restart/reconnect, and hidden-sheet/cross-campaign isolation.

### Exit criteria

- [x] DM and player browsers see consistent map and token positions after each accepted action.
- [x] Only assigned/authorized tokens can be moved by players; spectator cannot alter scenes.
- [x] Hidden-layer records never appear in unauthorized network responses or event replay.
- [x] Refresh, disconnect, and API restart lead to the same last-committed state.
- [x] DM can return to an earlier campaign and reopen the exact saved scene after a simulated multiweek gap.
- [x] Assets do not break merely because their signed URLs expired; backend can issue fresh authorized URLs.
- [x] A new player logs in, joins a campaign, creates or resumes a **minimal fillable digital sheet**, gets an authenticated save confirmation, closes the browser, and resumes the identical character after a local API/PostgreSQL restart.
- [x] A player with only an incomplete or unapproved sheet cannot participate in live gameplay, **including via direct URL, REST, Socket.IO or reconnect**. With review disabled, a validated ready PC qualifies; with review enabled, explicit DM/co-DM approval is required. Approved DM waiver is narrowly scoped and recorded.
- [x] A player with a selected eligible PC can enter a map and move only their authorized token; spectators and nonplaying co-DMs are not forced into a PC-creation workflow; other players cannot read/edit another user's private sheet.

**Release gate:** A real group can join and use a saved multiplayer map safely **after creating/selecting eligible characters**, with a working draft/lobby flow. No complete spell/advancement wizard is required yet.

---

## Phase 3 — Character sheets, dice, combat, fog, basic tabletop

**Goal:** First complete tabletop **game night** with characters, monsters, dice, and one combat.

**Dependencies:** Phase 2.  
**Primary database changes:** Expanded `actors`, conditions/items/spells/abilities/slots, `encounters`, `encounter_combatants`, `dice_rolls`, `fog_regions`.

### Work packages

- [ ] **P3-01 — Full editable character sheets:** Expand the Phase 2 draft into a complete **original-design, accessible** digital sheet covering both pages of the owner-provided PDF (functional fields only): identity, six abilities/skills/saves/proficiencies, AC/HP/temporary HP/death saves/hit dice, speed/initiative, attacks, feats/traits/features, spellcasting and slot levels 1–9, inventory/attunement, currency, languages, appearance and backstory. Include in-game compact view and permissions; conditional spell fields are not required for noncasters. Follow `CHARACTER_SHEETS.md` and `GAME_RULES.md` (OFF/WARN/ENFORCE, manual overrides) without treating 2024 formulas as universal. **ADR-052:** includes choosing an SRD 5.2.1 species, class and background, with derived stats (from the P3-10 pack).
- [ ] **P3-02 — Nonplayer actors:** NPC and monster stat blocks; assign reusable actors to map tokens; basic conditions/status icon management.
- [ ] **P3-03 — Dice service:** Server-generated d4/d6/d8/d10/d12/d20/d100 rolls; modifiers, advantage/disadvantage, and authorized public/private/DM-only visibility.
- [ ] **P3-04 — Combat:** Initiative, round counter, active turn, movement usage, damage/heal, attack and saving throw buttons, DM overrides.
- [ ] **P3-05 — Encounter persistence:** Build, start, pause, resume, and reuse encounters; save combatants and current combat state.
- [ ] **P3-06 — Fog tools:** Manual fog paint/reveal/hide; DM-only visibility mask; server filtering for hidden tokens and objects.
- [ ] **P3-07 — Tabletop tools:** Grid distance ruler, scene ping, simple drawing/annotation tools.
- [ ] **P3-08 — Full combat tests:** Multi-browser turn sync, concurrent HP updates, private roll protection, reload mid-combat, actor ownership checks.
- [ ] **P3-09 — Complete character-sheet regression:** Verify each section from both supplied PDF pages is editable or safely derived, persists after restarts, respects character ownership, handles manual/house rules, and updates the **same authoritative actor record** that combat, token views, HP, spell slots and inventory use. Validate autosave conflicts and private-sheet projections for DM/player/co-DM/spectator.
- [ ] **P3-10 — SRD 5.2.1 content pack (ADR-052):** Repeatable, reviewed import pipeline from the official SRD 5.2.1 document into schema-validated `compendium_sources` / `compendium_entries` (rules glossary, conditions, abilities/skills, species, classes + SRD subclasses and level tables, backgrounds, feats, spells, weapons/armor/gear, magic items, monsters/stat blocks), each entry with kind, source section/page and pack version; verbatim CC-BY-4.0 attribution in a "Credits & licenses" screen, source views and `README.md`; authorized read API. Scheduled **first** in Phase 3, because P3-01…P3-05 consume it. Accuracy checks against the source (counts per kind, sampled spot checks, schema validation) are part of done.

### Exit criteria

- [ ] A party of 4–5 characters completes a sample encounter against multiple monsters.
- [ ] Every browser agrees on round, active combatant, HP, conditions, and published rolls.
- [ ] Server controls roll outcomes and rejects client-authored results masquerading as real rolls.
- [ ] Private DM rolls and fogged entities are absent from unauthorized APIs, snapshots, and socket events.
- [ ] Closing every browser and restarting the game API preserves the encounter and all character changes.
- [ ] The SRD 5.2.1 pack drives character stats, checks/saves/attacks, spellcasting resources, combat and conditions, with manual DM overrides; Freeform campaigns still work without it.
- [ ] Every functional field category in the owner's two-page 2024 reference sheet is available in the app's **own UI**; unlicensed official art, layout and text are not copied.
- [ ] Changes to HP, resources, inventory and spells from sheet or combat resolve to one authoritative server-owned actor state and survive refresh, reconnect and local PostgreSQL restart.
- [ ] Every real player participant has a selected eligible PC (or audited DM waiver), and the pre-game lobby/approval gate still works when combat is enabled.

**Release gate:** Ready for a real multiplayer session with basic combat and complete editable digital character sheets.

---

## Phase 4 — Campaign content, chat, journals, voice/video

**Goal:** Support storytelling, communication, campaign history, and private handouts over many sessions.

**Dependencies:** Phase 3.  
**Primary database changes:** `game_sessions`, chat/message tables, `journal_entries`, `journal_grants`, `quests`, `quest_objectives`, `media_rooms`.

### Work packages

- [ ] **P4-01 — Chat:** Campaign/group chat, whispers/private DM messages, persisted message history, recipient-based query authorization, rate limits.
- [ ] **P4-02 — Sessions:** Begin/end session, dated session history, notes, summaries, and optional published recap.
- [ ] **P4-03 — Campaign wiki:** Lore, places, NPC information, structured journals, and per-entry visibility grants.
- [ ] **P4-04 — Quests:** Objectives, status tracking, DM-only quest details, and player-readable quest log.
- [ ] **P4-05 — Handouts:** Images, letters, secret documents, and authorized download/view access with expiring object URLs.
- [ ] **P4-06 — Voice/video:** Integrate LiveKit with backend-issued short-lived scoped access tokens, mute/video toggles, participant status, and role-based joining permissions. Test locally with an approved LiveKit test instance or local server; app must remain usable if media credentials are unavailable. Revalidate with Railway-issued tokens at Gate C.
- [ ] **P4-07 — Communication security:** Test whisper/handout leaks, revocation, expired tokens, and cross-campaign isolation.
- [ ] **P4-08 — Story structure and world state (ADR-052):** Chapters/arcs; quests with objectives and rewards; branching decisions with recorded player choices and consequences; connected locations/regions; NPCs with relationships and dialogue notes; secrets and traps (DM-only until revealed); versioned campaign world-state flags; campaign info fields (setting, recommended levels, player limit, starting location). All campaign-scoped, filtered per viewer, persisted and restorable.

### Exit criteria

- [ ] DM can publish one journal/handout to only selected players.
- [ ] Unapproved players cannot obtain private content by guessing links or querying IDs.
- [ ] Chat history and session recaps remain available next month.
- [ ] Group and private chat messages reach correct participants only.
- [ ] Authorized campaign members can join voice/video; revoked users cannot obtain new credentials. Existing media sessions have an explicit removal/expiry strategy.
- [ ] Voice/video failures do not prevent a campaign from continuing with text and maps.

**Release gate:** A campaign can operate for repeated weeks/months with communication and long-term records.

---

## Phase 5 — Advanced map engine, hex grids, lighting, geometry

**Goal:** Make map exploration behave like a high-quality VTT.

**Dependencies:** Phase 4.  
**Primary database changes:** `scene_walls`, `scene_lights`, `scene_objects`, `scene_effects`; advanced grid metadata.

### Work packages

- [ ] **P5-01 — Hex grids:** Pointy/flat layouts as specified, coordinate conversion, snapping, measurement, movement range, and switching per scene.
- [ ] **P5-02 — Walls and doors:** Editing, rendering, collision/occlusion, door opening/closing and permissions.
- [ ] **P5-03 — Line of sight:** Server-authorized visibility, vision sources, visible-token filtering, and fog integration.
- [ ] **P5-04 — Dynamic lighting:** Scene lights, torch radius, dim/bright regions, configurable darkvision and light blocking.
- [ ] **P5-05 — Objects and terrain:** Place/move/rotate furniture and environmental objects in map layers; reusable object templates.
- [ ] **P5-06 — Spell templates:** Circle, cone, and line overlays with grid-aware measurements; DM/player controls.
- [ ] **P5-07 — Performance:** Caching/batching, interest-based updates where suitable, configurable visual quality, accessibility alternatives.
- [ ] **P5-08 — Security/performance tests:** Hidden entities do not leak through visibility changes; evaluate reference map/token loads and document resulting FPS/latency.

### Exit criteria

- [ ] Square and hex scenes measure/snap consistently under configured rules.
- [ ] Door and wall geometry influences movement/vision where configured.
- [ ] Hidden content never reaches unauthorized observers, even if an image is revealed by lighting or fog changes.
- [ ] Spell templates, props, and torches persist after refresh.
- [ ] Reference gameplay load has documented performance targets and results; lower-spec devices have a reduced-effects mode.

**Release gate:** Advanced exploration tools are usable and secure.

---

## Phase 6 — Editors, character advancement, compendium, loot and shops

**Goal:** Support character growth, homebrew content creation, and ongoing campaign economies.

**Dependencies:** Phase 5.  
**Primary database changes:** `actor_level_history`, compendium and homebrew tables, loot/shop tables, ruleset/wizard metadata.

### Work packages

- [ ] **P6-01 — Dungeon editor:** Built-in floors/walls/doors/props map authoring, save/load, editing permissions, and reusable scene assets.
- [ ] **P6-02 — Optional advanced character wizard:** Build a ruleset-aware guided creator over the **same actors/sheet storage** already usable from Phase 2. Support compatible licensed class/species/feat/spell choices, ability-generation policies, step review and validated submission; honor per-campaign rule toggles, keep freeform/manual sheet creation available, and preserve earlier drafts, status, approval history and data when ruleset packs change.
- [ ] **P6-03 — Advancement:** XP, milestone leveling, feature/HP/resource updates, history and DM corrections.
- [ ] **P6-04 — Compendium:** Search/index licensed or original rules/creatures, record source and license, provide homebrew entries separately. **ADR-052:** SRD data already arrives in P3-10; this package adds full search/browse UI and homebrew authoring.
- [ ] **P6-05 — Companions:** Pets/familiars/companions with owner links, stats, and controllable tokens.
- [ ] **P6-06 — Difficulty estimator:** Transparent assumptions, ruleset-specific formulas where permitted, editable DM judgement.
- [ ] **P6-07 — Shared loot and shops:** Party inventory, currency, shops, purchase/transfer actions, transactional accounting, idempotency.
- [ ] **P6-08 — Content tests:** Wizard builds valid actors, level changes persist, shop retries do not duplicate items/currency.
- [ ] **P6-09 — Campaign templates and guided builder (ADR-051):** Guided in-app campaign builder; versioned campaign package (manifest + images) for Import campaign, Export / Save as template and New from template; imports always create a new owner-only campaign with hidden/DM-only content, verified images and no cross-campaign or permission data; `CAMPAIGN_TEMPLATES.md` spec approved first.
- [ ] **P6-10 — Original starter campaign (ADR-052):** One small, completely original campaign on the SRD 5.2.1 pack, shipped as a campaign package: introductory storyline, starting village, several NPCs, a small dungeon on a grid map, multiple SRD-stat-block encounters, treasure and rewards, a main quest with optional choices, and a final encounter. Doubles as an end-to-end test: a DM picks it, invites players, and they play it through.

### Exit criteria

- [ ] DM builds a simple dungeon using in-app tools and saves it as a campaign scene.
- [ ] Player completes **optional** guided character creation for a configured, appropriately licensed ruleset; the manual form still creates ready/approved characters without using the wizard and existing drafts remain intact.
- [ ] Leveling history remains auditable and DM corrections do not silently destroy prior state.
- [ ] Compendium records link to a lawful source/license; protected third-party books are not distributed without rights.
- [ ] Concurrent purchase or trade requests maintain consistent stock and currency.

**Release gate:** Long-running campaigns can create, grow, and manage content directly in the app.

---

## Phase 7 — Animations, weather, optional AI DM assistance

**Goal:** Add optional immersion and preparation tools without destabilizing the core game.

**Dependencies:** Phase 6.  
**Primary database changes:** `ai_drafts`, saved effect settings and retention metadata as needed.

### Work packages

- [ ] **P7-01 — Dice visuals:** Optional animated 3D dice and combat effects whose displayed result always matches the authoritative server roll.
- [ ] **P7-02 — Weather/environment:** Rain, fog visuals, wind, and configurable environmental effects; effects do not inadvertently reveal hidden entities.
- [ ] **P7-03 — AI assistant:** Optional prompt-driven NPC, encounter, quest, scene, recap, and session-prep drafts; private to the DM until publication. Includes an optional conversational helper for the P6-09 campaign builder that drafts package content for the DM to review (ADR-051).
- [ ] **P7-04 — AI security:** Server-side keys, opt-in use, input/output filtering where appropriate, budget controls, provenance labeling, and clear rules that generated content is not official rules text.
- [ ] **P7-05 — Accessibility and polish:** Motion reduction, keyboard support, contrast checks, responsive layout, error messages, loading/empty states.
- [ ] **P7-06 — Regression tests:** New visual/AI features do not alter dice results, authorization, save semantics, or active encounters.

### Exit criteria

- [ ] Animations and weather can be disabled without losing mechanical functionality.
- [ ] AI produces editable DM-only drafts, never auto-publishes player-visible material.
- [ ] Secrets and private content aren't exposed in frontend code or telemetry.
- [ ] Core game-night regression tests still pass.

**Release gate:** Extra features are optional and safe rather than prerequisites for playing.

---

## Phase 8 — Local release candidate, Git promotion, Railway staging and production

**Goal:** Prove the **full selected game** is stable on a local machine, then **only with owner approval** promote the tested code through Git, Railway staging, and finally Railway production.

**Dependencies:** Phases 0–7, unless the owner explicitly signs off on a reduced feature scope.  
**Primary database changes:** Reviewed indexes/constraints, production-safe migration checks, and any tested final amendments. Hosted databases and buckets are **created only in Gates C and D**.  
**Canonical operational guide:** [`RAILWAY_DEPLOYMENT.md`](./RAILWAY_DEPLOYMENT.md). Do not interpret completion of a local task as proof a hosted service works.

### Gate A — Local release candidate (no remote Git, no Railway)

- [ ] **P8-01 — Local security review:** Threat model auth, invites, role escalation, sockets, XSS/CSRF, uploads, signed local object URLs, and DM-only information; close critical issues.
- [ ] **P8-02 — Isolation audit:** Automated cross-campaign/cross-role authorization tests for all relevant REST, socket, media-token, file, snapshot, and event history paths.
- [ ] **P8-03 — Local data reliability:** Backup/restore drill using isolated **local PostgreSQL and local S3-compatible files**, migration upgrade with populated data, restore reconciliation, and restart-resume tests.
- [ ] **P8-04 — Local deployment-readiness:** Reproducible full clean install, builds, local environment validation, health endpoints, one-at-a-time migration strategy, configuration inventory, and written production rollback/run-forward plan. **Do not provision Railway yet.**
- [ ] **P8-05 — Local load/reconnect:** DM + 4–5 simulated players, multi-browser sessions, lag/packet loss, larger maps, chat, game API restart, and voice/video fallback. Record measurements and limits.
- [ ] **P8-06 — Operational visibility:** Structured logs without secrets/whispers, rate-limit and audit records, app errors, local failure recovery, and an eventual hosting alert plan.
- [ ] **P8-07 — User/maintainer docs:** Local README and onboarding, DM and player quickstarts, `CLAUDE.md`, project setup, Railway deployment guide, troubleshooting, and release notes.
- [ ] **P8-08 — Local game-night rehearsal:** Run a complete local campaign session with one DM and 4–5 players, **each logging in, completing/selecting a playable character sheet, passing the configured review/readiness gate, and entering the scene**. Stop the server and containers **without deleting volumes**, restart, verify exact campaign and character/sheet state, run the locally built candidate again, and check every approved feature or owner-documented deferral.
- [ ] **Gate A owner approval:** Show passing local test evidence, known limitations, secret scan, migration/restore results, and a proposed release commit; obtain approval **before** creating a remote or using hosted services.

### Gate B — Git promotion (only after Gate A approval)

- [ ] **P8-09 — Reviewed Git remote:** Confirm the repository/visibility and release branch with the owner, check committed files for secrets, local backups, volumes and user uploads; push **the approved tested commit** to the chosen remote and record SHA.
- [ ] **P8-10 — Remote verification:** From a clean checkout of that SHA, verify build, tests and migrations. Confirm remote CI checks and release branch/deployment trigger controls. A push does **not** authorize production deployment.
- [ ] **Gate B owner approval:** Review remote commit and hosted service costs; obtain approval to provision Railway **staging**.

### Gate C — Railway staging (only after Gate B approval)

- [ ] **P8-11 — Stage hosting setup:** Provision Railway `web`, `game-api`, **Railway PostgreSQL**, and a **private Railway Bucket** in staging only. Configure per-environment credentials, origins/domains, migrations by one designated owner, private networking at runtime and production-safe reference variables.
- [ ] **P8-12 — Staging integration:** Deploy the Git SHA; verify HTTPS/WSS, auth, invitations, **character creation/approval/game-entry guards**, campaigns, maps, Socket.IO, files and signed links, LiveKit room tokens, server restarts, and exact sheet/session resume behavior with synthetic test data. Validate hosted S3 implementation separately from local store.
- [ ] **P8-13 — Staging recoverability:** Configure applicable Railway PostgreSQL backup/PITR method, **separate asset recovery**, safe isolated DB restore, reconciliation and permissions tests; document rollback/run-forward decision paths and costs.
- [ ] **Gate C owner approval:** Present verified staging checks, migration records, recovery evidence, estimated hosting costs and planned production SHA; obtain explicit production approval.

### Gate D — Railway production (only after Gate C approval)

- [ ] **P8-14 — Production isolation:** Provision **separate** Railway production `web`, `game-api`, **Railway PostgreSQL**, and **private Bucket**; unique secrets and domains, backup policy, restricted credentials, and migration process; never share staging datasets by default.
- [ ] **P8-15 — Controlled production deploy:** Deploy the **staging-tested commit**, execute migrations exactly once, verify health, TLS/WSS, authentication, data permissions, inviting players, map movement, rolls, chat, media, saved-game reload, and authorized file access.
- [ ] **P8-16 — Production recovery and handoff:** Confirm backup/asset recovery processes and operational alerts, rehearse compatible code rollback or tested restore in an isolated destination, record SHA/migration IDs, handoff instructions and known limitations. Obtain final owner signoff.

### Exit criteria

- [ ] **Local gate passed first:** Full approved scope or explicit owner deferrals; all applicable local quality/permission/restore/game-night tests completed with actual evidence.
- [ ] **Git gate passed second:** Owner-approved remote contains reviewed release SHA and passing clean-checkout/CI verification.
- [ ] **Staging gate passed third:** Hosted Railway services and migrations work; synthetic campaign, authorized file access, multiplayer, and a **verified isolated DB + asset restore** pass.
- [ ] **Production gate passed last:** Isolated Railway resources run the staged SHA safely, no destructive schema changes or data loss, relevant end-to-end checks pass, and recovery is documented.
- [ ] Each authorization is recorded; no gate is implicitly granted by earlier success.

**Release gate:** Stable private-group release. Expanding to an open public platform requires a separate decision; do not treat it as part of this plan.
---

## 4. Phase tracking table

Claude must update this table **only after verified tests**, keeping the phases in order. Status values: `NOT STARTED`, `IN PROGRESS`, `BLOCKED`, `VERIFIED`.

| Phase | Short name | Status | Verification evidence / blocker |
|---|---|---|---|
| 0 | Local repository + infrastructure foundation | VERIFIED | 2026-11-10 LOCAL: P0-01…P0-08 and all exit criteria verified with recorded evidence (TASKS.md §3–§4); PostgreSQL service restart verified 23:13 UTC. No remote push, no Railway. |
| 1 | Authentication, campaigns, roles, invitations | VERIFIED | 2026-11-11 LOCAL: P1-01…P1-07 and all exit criteria verified by tests (docs/PHASE1_GATE.md); owner ran the two-browser demo and approved 2026-11-11. No remote push, no Railway. |
| 2 | Multiplayer maps + persistent sessions + pre-game character readiness | VERIFIED | 2026-11-17 LOCAL: exit criteria mapped to tests in docs/PHASE2_GATE.md; owner approved moving on (MVP fast track). No remote push, no Railway. |
| 3 | Full digital character sheets + dice + combat | NOT STARTED | — |
| 4 | Journals + chat + voice/video | NOT STARTED | — |
| 5 | Hex + geometry + dynamic lighting | NOT STARTED | — |
| 6 | Editors + compendium + loot | NOT STARTED | — |
| 7 | Visual effects + optional AI | NOT STARTED | — |
| 8 | Local release candidate → Git → Railway staging → production | NOT STARTED | — |

### MVP fast track (owner decision 2026-11-17)

The owner approved a reduced path to the first online game night. It **overrides the phase order above for scheduling**; the full Phase 3–7 scope stays as the post-launch backlog. Release gates A–D and their approvals are unchanged.

| Step | Scope | Source packages |
|---|---|---|
| MVP-0 | Close Phase 2: T2.22 done; T2.39 dropped (covered by T2.22 + existing E2E); T2.23 = short gate checklist from existing evidence | P2-* |
| MVP-1 | Dice: server-generated rolls, modifiers, adv/dis, public or DM-only, persisted roll log | P3-03 |
| MVP-2 | Chat: campaign chat + whispers, persisted, recipient-filtered | P4-01 (basic) |
| MVP-3 | Combat lite: initiative order, round/turn, HP/conditions on tokens, DM NPC/monster tokens with simple stat notes | P3-02, P3-04 (lite) |
| MVP-4 | Fog lite: DM paints/reveals rectangles; server hides covered tokens from members | P3-06 (lite) |
| MVP-5 | Ruler + ping | P3-07 (part) |
| MVP-6 | Phase 8 gates A → D (each needs explicit owner approval) | Phase 8 |

**Deferred until after launch:** full two-page sheet and SRD import (P3-01, P3-09, P3-10), encounter library (P3-05), journals/quests/handouts/sessions (P4-02…P4-05, P4-08), **voice/video — use Discord for the MVP** (P4-06), all of Phases 5–7.

**Lean testing (owner decision):** no new or repeated E2E runs — the owner tests in the browser. Per feature at most one small integration test, mainly for secrets (DM-only rolls, fog, whispers); lint, typecheck, unit and integration once per MVP step.

### Current checkpoint

- **Current phase:** MVP fast track — MVP-1 … MVP-5 done (TASKS.md §4C, 2026-11-17), plus many owner-requested extras through 2026-12-16; Phases 0–2 VERIFIED
- **Current work package:** MVP-6 preparation — Gate A (local release candidate)
- **Current execution stage:** LOCAL (Gate A not yet reached)
- **Last verified test run:** 2026-12-16 LOCAL — `pnpm test` all pass (game-engine 67, db 2, shared 97, map-renderer 28, web 92, game-api 177); lint and typecheck clean on changed files; `pnpm build` passed earlier the same day; targeted integration tests pass. Full E2E suite repaired 2026-12-17: 63 passed, 2 skipped (2 sleep-caused timeouts passed on rerun).
- **Git remote pushed:** No / not authorized during local development
- **Railway staging/production provisioned:** No / not authorized during local development
- **Next action:** run the Gate A checklist (§3 Phase 8): full regression, local PostgreSQL + asset backup/restore drill into a disposable target, two-browser game-night rehearsal; owner approval before any Git push.
- **Rules edition:** decided — SRD 5.2.1 default pack (ADR-052); Freeform remains selectable.
- **Cross-document note:** Older `MASTER_PLAN.md`, `CLAUDE.md`, and `TASKS.md` may still contain Phase 0 hosted-service work. `RAILWAY_DEPLOYMENT.md` and this revised file override that **timing only** until those documents are separately updated.

## 5. Standard Claude handoff after every work session

Use this exact reporting outline:

```markdown
## Claude Development Handoff
- Execution stage (LOCAL / GIT PROMOTION / RAILWAY STAGING / RAILWAY PRODUCTION):
- Phase / work package:
- Changes made:
- Database migrations added/applied (local or hosted environment, specify):
- Commands actually executed and results:
- Manual browser/API verification and restart/resume checks:
- Security and permissions checked:
- Git remote push performed? (No unless authorized; SHA if yes):
- Railway services/variables/deployments changed? (No unless authorized; environment if yes):
- Backup/restore test evidence (local or hosted, specify):
- Known issues / limitations:
- Checkbox and phase/gate status changes:
- Owner approval needed before next gate:
- Next smallest work package:
```

Before saying **"complete"**, include concrete evidence: test output, localhost URL for local stages or hosted URL only after actual deployment, migration identifier, and what was exercised. Do not fabricate results. Do not present a local pass as a Railway pass.

## 6. Existing and planned companion docs (create or update separately, one at a time)

These are **not** replacements for canonical specifications. Existing docs should link back to this execution roadmap; new docs should be created separately:

1. `CLAUDE.md` — existing permanent instructions; update separately to enshrine local-first execution.
2. `TASKS.md` — existing sprint backlog; update separately to move hosted Phase 0 tasks to Phase 8 gates.
3. `RAILWAY_DEPLOYMENT.md` — **existing canonical runbook** for local-first work, Git promotion, Railway staging/production, variables, migrations and recovery.
4. `ARCHITECTURE.md` — subsystem boundaries and major data flows.
5. `AUTH_AND_PERMISSIONS.md` — permission matrix and server enforcement patterns.
6. `REALTIME_PROTOCOL.md` — command/event schemas, acknowledgments, idempotency, reconnect contracts.
7. `API_CONTRACTS.md` — authenticated HTTP endpoints and response/error schemas.
8. `MAP_ENGINE.md` — rendering, grids, geometry, layers, fog, and lighting.
9. `GAME_RULES.md` — pluggable rulesets, dice, combat and progression mechanics.
10. `CHARACTER_SHEETS.md` — **existing** owner-PDF-based character-sheet spec, required pre-game readiness gate, early draft and optional later wizard.
11. `UI_UX_SPEC.md` — screen behavior, navigation, layout, accessibility.
12. `TEST_PLAN.md` — full test matrix and fixtures.
13. `ASSET_STORAGE.md` — Railway bucket upload, access, deletion, security policy.
14. `AI_DM_SPEC.md` — optional AI capabilities, privacy and guardrails.
15. `DECISIONS.md` — architecture decision log.
16. `CHANGELOG.md` — release history.

There is no `SECURITY.md` (ADR-011): the threat model and security controls live in `AUTH_AND_PERMISSIONS.md`, `ASSET_STORAGE.md` and `TEST_PLAN.md`.

## 7. Current official technical references

- Railway PostgreSQL: https://docs.railway.com/databases/postgresql
- Railway private networking: https://docs.railway.com/networking/private-networking
- Railway storage buckets: https://docs.railway.com/storage-buckets
- Railway PostgreSQL point-in-time recovery: https://docs.railway.com/volumes/point-in-time-recovery

> **Claude's first instruction:** Read `RAILWAY_DEPLOYMENT.md`, `MASTER_PLAN.md`, `DATABASE_SCHEMA.md`, `CHARACTER_SHEETS.md`, and this revised `PHASES.md`. Begin at **local P0-01**; work locally through the feature phases. **Do not push to a remote, provision Railway, or deploy until Gate A and subsequent owner approvals.** Build only the tables/features needed for the active phase.
