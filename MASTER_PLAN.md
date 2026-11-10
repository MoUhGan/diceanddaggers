# Custom D&D Virtual Tabletop — Master Plan

> **Status:** Planning baseline, v1.2 — local-first + character-onboarding aligned (no implementation claimed complete)  
> **Prepared:** 2026-11-09  
> **Primary implementer:** Claude / Claude Code  
> **Development:** Local web/API + local PostgreSQL + private local S3-compatible object storage  
> **Final deployment (after approval):** Railway web, game API, PostgreSQL, and private asset bucket — **no Supabase**  
> **Required order:** Build/test locally → owner-approved Git remote push → owner-approved Railway staging → owner-approved Railway production  
> **Companions:** [`DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md) · [`PHASES.md`](./PHASES.md) · [`TASKS.md`](./TASKS.md) · [`CLAUDE.md`](./CLAUDE.md) · [`RAILWAY_DEPLOYMENT.md`](./RAILWAY_DEPLOYMENT.md) · [`CHARACTER_SHEETS.md`](./CHARACTER_SHEETS.md) · [`GAME_RULES.md`](./GAME_RULES.md)

## 0. How Claude should use this plan

This document is authoritative for **product scope and overall architecture**. Use [`PHASES.md`](./PHASES.md) for the authoritative phase order, exit criteria, and Phase 8 promotion gates; [`TASKS.md`](./TASKS.md) for granular task IDs/checklists; [`DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md) for tables and domain relationships; [`RAILWAY_DEPLOYMENT.md`](./RAILWAY_DEPLOYMENT.md) for local setup and the approved Git → Railway release runbook; and [`CLAUDE.md`](./CLAUDE.md) for day-to-day operating instructions. [`CHARACTER_SHEETS.md`](./CHARACTER_SHEETS.md) defines the uploaded-PDF field coverage, character readiness state machine, manual creation, and optional review. [`GAME_RULES.md`](./GAME_RULES.md) governs the optional rule enforcement modes; neither rule toggles nor a client-side flag can grant unauthorized live-game access. If these documents conflict, do not silently implement one interpretation: follow the specific owner's **local-first** sequencing decision and propose an explicit decision/document correction.

**Claude operating rules**

1. Begin with **Phase 0 / P0-01** on the developer's computer. Complete and test one small work package at a time, then verify each phase's exit criteria before moving forward.
2. Before coding, state the active phase/task IDs, affected files, database changes, test plan, and acceptance criteria. After coding, run applicable checks and report actual evidence, including failures and unrun tests.
3. **Phases 0–7 and Phase 8 Gate A are local-only.** Run Next.js and the game server on localhost, local PostgreSQL, and private S3-compatible object storage locally (SeaweedFS locally, ADR-026). Do not need a Railway account, Railway database, or production credentials to build the game.
4. Local Git initialization and local commits are allowed. **Do not push to any remote, provision hosted infrastructure, incur Railway costs, or deploy** until the appropriate explicit owner approval at Phase 8 Gate A/B/C/D. A Git push is not permission to deploy.
5. For final hosting use **Railway** for `web`, `game-api`, PostgreSQL, and private S3-compatible buckets (isolated staging and production). **Never use Supabase** Auth, database, Realtime, Storage, or SDKs.
6. Keep the server authoritative. Check authorization on every API/socket operation and asset access. Never ship private DM notes, unrevealed tokens, hidden rolls, or private whispers to unauthorized clients.
7. Store all committed gameplay mutations transactionally in PostgreSQL; use the same Drizzle migration history locally and on Railway. Test database **and asset** backup/restore separately. Do not confuse local recovery evidence with hosted recovery evidence.
8. Never commit credentials or user content. Maintain `.env.example` with placeholders; real local secrets belong in ignored local env files and hosted secrets in Railway variables **after approval**.
9. Prefer incremental, tested changes over broad scaffolding. Record genuine completion in `TASKS.md` and `PHASES.md` **only after tests actually pass**. A plan is not proof of working software.
10. The D&D rules edition is **undecided**. Keep `ruleset_id` and versioned definitions extensible; do not hard-code 2014 or 2024 mechanics without owner selection. Only use appropriately licensed rule content and artwork.
11. AI-generated content is optional, **DM-private draft only**, editable and published to players only by explicit DM action.
12. Require a **selected, owned, ready/approved player character before live gameplay** by default; only an authorized, auditable DM waiver may bypass incomplete-sheet readiness. Players may access a safe lobby and edit drafts before being ready. See `CHARACTER_SHEETS.md` and updated `PHASES.md` v1.2.
13. Keep local infrastructure reproducible and disposable *without* deleting working campaign data. Destructive resets, remote actions, and deployment require appropriate confirmation.

**Implementation target:** Private group of one DM and four or five players first, with multi-campaign isolation and roles designed to scale later. No subscriptions, public marketplace, paid content store, or public campaign discovery in v1.

## 1. Product vision and non-negotiables

Build a persistent, live D&D-style tabletop where a DM creates a campaign, invites 4–5 friends, runs sessions, and returns weeks later with maps, player positions, character sheets, combat state, journals, quests, and private notes intact.

**Primary journeys**

- **DM:** sign up → create campaign → configure ruleset → upload/create a scene → place tokens and notes → invite players → run a live session → save/end → return to exact state later.
- **Player:** sign up/log in → redeem invitation or choose joined campaign → create a character or resume an autosaved draft → complete required fields → mark ready (and obtain DM/co-DM approval if enabled) → select that campaign PC → enter the live map → move permitted token, roll/chat/act → return later with sheet and game state intact. A player without an eligible PC can still view their safe campaign lobby and edit a draft.
- **Co-DM:** assist with setup and session controls within explicitly granted permissions.
- **Spectator:** view an explicitly allowed, sanitized board and/or AV feed without editing gameplay.

**Hard requirements**

- Persistent, transactional **local PostgreSQL during development**, migrated to **Railway PostgreSQL only at approved hosted release**; no Supabase.
- Real-time updates across browsers, with reconnection and canonical resync.
- Authoritative server; no browser-to-database access.
- DM/private information must never be included in player/spectator payloads, even if hidden in UI.
- Automatic save of committed actions **including character-sheet drafts, revisions, selection and review state**; **local PostgreSQL + local asset restore tests first**, with separate Railway database and private-bucket recovery drills at staging before production.
- Require a selected, eligible campaign PC before a player can participate in live gameplay (unless a specifically authorized, reversible and logged DM waiver is valid); enforce the check on direct URLs, REST issuance, Socket.IO join/reconnect and gameplay commands—not only the UI. DM/co-DM/spectator roles do not require a player PC for their permitted activities.
- Multi-campaign isolation; users may participate in multiple campaigns in different roles.
- Uploaded content is private by default; file access only after server-side authorization.
- Accessibility and keyboard alternatives for key combat/map actions.

**Non-goals for initial release:** mobile-native apps, automated rules for every D&D edition, public campaign discovery, integrated payments, large-scale public hosting, official D&D Beyond account/content synchronization, recording voice/video by default.

## 2. Architectural decisions

| Concern | Choice | Rationale / boundaries |
|---|---|---|
| Language | TypeScript everywhere | Shared types between web/server/engine |
| Monorepo | pnpm workspaces | One repo, shared schemas, independent deployments |
| Web UI | Next.js + React | Authenticated dashboards and reactive session UI |
| Visual map | PixiJS | High-performance 2D rendering; use DOM for accessible controls |
| Game API | Node.js + Fastify (or similarly small framework) | Authoritative commands, validation, snapshots |
| Realtime | Socket.IO | Room broadcasts, acknowledgements, reconnect support |
| Database | **local PostgreSQL locally → Railway PostgreSQL after approval** | Same schema/migrations, server-only connection; never hosted DB for routine local work |
| ORM / migrations | Drizzle ORM + Drizzle Kit | Typed query layer, explicit migrations |
| Authentication | Better Auth + PostgreSQL (local, then Railway) | Password/session management; generated auth tables; no Supabase Auth |
| User media/assets | **Local private S3-compatible store → Railway private S3-compatible Bucket** | Same storage adapter, object keys, expiring authorized URLs; no Supabase Storage |
| Voice/video | Local mock or approved LiveKit test setup → LiveKit Cloud at release | Backend issues scoped room tokens; local app boots without paid media credentials; do not assume self-hosting media on Railway |
| AI assistance | Optional server-side LLM provider adapter | Provider-independent, opt-in, secret-protected, draft-only |
| Tests | Vitest + Playwright + integration tests | Unit, API, realtime, authorization, reconnection |
| Logs | Structured JSON with correlation IDs | Investigate lost commands and failed sync |

### 2.1 Local architecture and approved Railway release topology

**All feature development and the first full game-night rehearsal are local.** Keep two app processes and two local state services so code can be promoted without a rewrite:

```text
LOCAL — Phases 0–7 and Phase 8 Gate A (no hosted services)
  Browser → http://localhost:3000   web (Next.js, Better Auth UI/API)
          → http://localhost:4000   game-api (Fastify + Socket.IO)
  web/game-api → local PostgreSQL (private/local, server-only)
               → private local S3-compatible object store (SeaweedFS locally, ADR-026)
  optional local/approved test LiveKit; AI stubbed/disabled unless approved
  local Git commits only; NO remote push, Railway provisioning, or deployment

AFTER OWNER APPROVAL — Phase 8 Gates B/C/D
  Gate B: approved source commit → private Git remote + clean-checkout CI
  Gate C: Railway staging (web + game-api + Railway PostgreSQL + private Bucket)
  Gate D: Railway production (separate services, PostgreSQL, private Bucket)
  Browser HTTPS/WSS → public Railway web + game-api routes
  Optional LiveKit Cloud handles AV; server issues short-lived scoped tokens
```

**Operational constraints (mandatory when hosting is approved):**

- Use one Railway `web` service and one `game-api` service initially, plus Railway PostgreSQL and a **private S3-compatible Railway Bucket** in each environment. Keep staging and production **isolated**: different DB, buckets, credentials, domains, and appropriate backup policies.
- Use Railway service variable references for server-only `DATABASE_URL` configuration, e.g. `${{Postgres.DATABASE_URL}}` entered in Railway's service settings, never embedded into code or exposed to browsers. Local `DATABASE_URL` points **only** to local PostgreSQL.
- Railway private networking works for runtime service-to-service access, **not** browser connectivity or image-build migration steps. Expose correct HTTPS/WSS app endpoints for browsers.
- Use a **single designated migrator** at hosted release time, after build and on reachable private networking; test versioned migrations and a populated-data upgrade locally before Git promotion, then on Railway staging before production.
- The web service authenticates users and issues audience-scoped, short-lived socket tokens; the game API validates them and rechecks active campaign membership and role for every sensitive command and after reconnect.
- Start Socket.IO with a **single game-api replica**. Only introduce shared adapters, affinity, or multi-replica recovery after tested need; room broadcasts alone are not durable saved state.
- Upload map/token/handout bytes to local private S3-compatible storage during development and to Railway private Buckets after promotion. Store keys/metadata in PostgreSQL, never public long-lived URLs. Retest provider-specific presigned URLs, CORS, upload policies, object deletion, and access controls at staging; database backups alone do **not** protect file assets.
- Local backup/restore is proven before release. At Gate C, configure and validate an applicable Railway PostgreSQL backup/PITR mechanism **and separately test asset restoration** with isolated staging/test resources. Review eligibility, retention, and cost at deployment time; do not assume backup features are automatically enabled.
- Never provision Railway, connect local processes to a hosted DB, push to a remote, or initiate a deployment early. Each gate requires explicit owner approval: **A local candidate → B Git remote → C Railway staging → D Railway production**. See `RAILWAY_DEPLOYMENT.md` for exact commands and safeguards.

### 2.2 Proposed repository layout

```text
/
  MASTER_PLAN.md
  DATABASE_SCHEMA.md
  PHASES.md
  TASKS.md
  CLAUDE.md
  RAILWAY_DEPLOYMENT.md
  scripts/local/            # local PostgreSQL + local S3-compatible store only
  .env.example                  # placeholders; actual secrets ignored by Git
  .gitignore
  pnpm-workspace.yaml
  pnpm-lock.yaml
  apps/
    web/                        # Next.js dashboard and accessible session UI
    game-api/                   # authoritative Fastify API + Socket.IO server
  packages/
    db/                         # Drizzle schema + versioned migrations
    shared/                     # Zod commands, types, role/permission helpers
    game-engine/                # grid, dice, movement, combat state
    map-renderer/               # PixiJS scenes, layers, lighting
    ui/                         # shared UI components
  tests/
    integration/
    e2e/
  docs/                         # focused design documents, one at a time
```

Keep one canonical domain schema in `packages/db` and one runtime command validator in `packages/shared`. Use a storage adapter to hide local-vs-Railway object store differences. local service scripts (`pnpm services:*`) volumes persist between normal stop/start; **never run destructive volume removal against important local campaign data**. Deployment/hosting configuration can be drafted locally but is not executed before release approval.

## 3. Role and permission model

| Operation | Owner DM | Co-DM | Player | Spectator |
|---|---:|---:|---:|---:|
| Create/delete campaign | Yes | No by default | No | No |
| Invite/revoke members | Yes | Configurable | No | No |
| Edit DM notes/hidden objects | Yes | Yes if granted | Never | Never |
| Control scene/fog/initiative | Yes | Yes if granted | No | No |
| Read public campaign material | Yes | Yes | Yes | Allowed subset |
| Move a player token | Yes | Yes | Owned/assigned only | No |
| Edit character/HP/inventory | Yes | Yes | Authorized actor only | No |
| Send public chat | Yes | Yes | Yes | Configurable |
| Send whisper/private message | Yes | Yes | Yes (authorized recipients) | No by default |
| Join voice/video | Yes | Yes | Yes | Configurable |
| See hidden rolls/encounters | Yes | Yes if granted | Never unless revealed | Never |

Role is membership-specific, **not** a global account property. DM owner rights cannot be removed accidentally. A co-DM may be restricted by campaign policy. A spectator receives sanitized scene snapshots, not just a read-only player UI.

**Player character entry:** Players may authenticate, accept invitations, browse a safe lobby, and edit their own character drafts before readiness. Live-play participation requires a selected PC belonging to that player in that campaign, with state `ready` when campaign approval is OFF or `approved` when approval is ON, or a valid named DM waiver. Only the DM or authorized co-DM may approve a submitted sheet, request changes, or issue/revoke waivers. The server must re-check eligibility upon join, reconnect, character switch, and relevant commands; hiding the Play button is insufficient.

## 4. Complete selected feature inventory and delivery assignment

Each line corresponds to a selected user feature; **every selected feature is accounted for**. `M#` identifies its first deliverable milestone. Some features are improved again in later milestones.

### Accounts & multiplayer (8)

| Feature | Milestone |
|---|---|
| DM login and private dashboard | M1 |
| Player accounts and login | M1 |
| Private invitation code/link | M1 |
| DM, player, co-DM, spectator permissions | M1 |
| Live multiplayer map synchronization | M2 |
| Text chat and private DM messages | M4 |
| Voice and video chat | M4 |
| Online status and reconnect support | M2 |

### Campaigns & database (7)

| Feature | Milestone |
|---|---|
| Create, rename, archive, delete campaigns | M1 |
| Save and resume across weeks | M2 |
| Multiple campaigns per DM | M1 |
| Session history, summaries, notes | M4 |
| World lore, locations, NPCs, quests | M4 |
| DM notes and player journals | M4 |
| Automatic saves and database backups | M0 local recovery baseline; M2 auto-save/resume; M8 hosted recovery verification |

### Maps & grids (15)

| Feature | Milestone |
|---|---|
| Upload battle maps | M2 |
| Adjustable square grids and alignment | M2 |
| Hex grids | M5 |
| Zoom, pan, fullscreen | M2 |
| Drag-and-drop, grid snapping | M2 |
| Multiple maps/scene switching | M2 |
| Background, tokens, objects, DM-only layers | M2 baseline; M5 advanced |
| Manual fog and reveal tools | M3 |
| Drawing, ruler, ping, measurements | M3 |
| Walls, doors, line of sight | M5 |
| Dynamic lighting, darkvision, torches | M5 |
| Terrain, furniture, environmental props | M5 |
| Cone, circle, line spell templates | M5 |
| Built-in dungeon/map editor | M6 |
| Weather/environmental effects | M7 |

### Characters & tokens (11)

| Feature | Milestone |
|---|---|
| Editable character sheets | M2 basic creation/autosave/readiness; M3 complete two-page digital sheet |
| Abilities, skills, AC, speed, HP | M2 basic abilities/AC/speed/HP; M3 full skills and derived/manual controls |
| Inventory, gold, equipment, treasure | M3 baseline; M6 shop integration |
| Spells, slots, and abilities | M3 |
| Portrait and custom token upload | M2 (optional portrait on first draft) |
| NPC and monster stat blocks | M3 |
| Conditions, status icons, effects | M3 |
| Leveling, XP, milestones | M6 |
| Guided character creation wizard | M6 |
| Searchable rules/creature library | M6 |
| Familiars, pets, companion tokens | M6 |

### Dice & combat (10)

| Feature | Milestone |
|---|---|
| Standard polyhedral dice including d100 | M3 |
| Public, private, DM-only rolls | M3 |
| Initiative and rounds | M3 |
| Current turn and movement | M3 |
| Damage, healing, HP | M3 |
| Attack and save buttons | M3 |
| Advantage, disadvantage, modifiers | M3 |
| Saved/reusable encounters | M3 |
| Animated 3D dice/combat effects | M7 |
| Encounter difficulty estimator | M6 |

### Immersion & extras (4)

| Feature | Milestone |
|---|---|
| Images, letters, secret handouts | M4 |
| Quest tracker/objective checklist | M4 |
| Party loot and shop system | M6 |
| Optional AI-assisted DM preparation | M7 |

**Coverage:** 55 selected feature lines across six categories. The backlog is complete; no new scope may silently replace these items. **Character-before-game onboarding is an implementation requirement within the already-selected character-sheet/account features**, not an unapproved new feature or a reason to remove any listed item.

### 4.1 Required player character onboarding (cross-cutting product flow)

**Reference:** `CHARACTER_SHEETS.md` (based on the owner's two-page 2024 character-sheet PDF for **functional field coverage only**) and `PHASES.md` v1.2. Design our own responsive sheet; do **not** copy the PDF's artwork, branding, decorative layout, or unlicensed paid rule text.

```text
Authenticated player → campaign membership/invite → My Characters
  → Create blank / Resume draft / Select existing campaign character
  → Edit minimum fields and autosave in local PostgreSQL (Phase 2)
  → Mark Ready / Submit for DM review
     ├─ review OFF: ready PC may enter play
     └─ review ON: DM/co-DM reviews → approved PC may enter play
  → Choose one active playable PC per campaign by default
  → Server validates readiness on live join, reconnect and commands
  → Live battle map (Phase 2), full sheet & combat (Phase 3)
```

- **Phase 2 minimum sheet:** Character name; class or freeform role; species/ancestry; background; starting level; six abilities when the selected completion profile requires them; current/max HP; AC; speed; optional portrait. Player-owned drafts are **editable and autosaved**. One active PC per player/campaign by default, even if multiple drafts exist.
- **Phased sheet coverage:** Phase 3 expands the original UI to abilities/skill proficiencies and saves, equipment/training, attacks, HP and hit dice/death saves, spells and spell slots, currency, class/species features, feats, appearance, languages and backstory; conditionally show relevant fields for noncasters or chosen ruleset. Phase 6 adds an **optional** guided creator and advancement; never force all users through a wizard.
- **Readiness model:** Recommended states `draft`, `ready`, `approved`, `changes_requested`, `rejected`, `retired`. Default `characterRequiredBeforePlay = true`, `characterApprovalRequired = false`, and `tabletop-basic-v1` as the minimum completion profile; the DM may opt into `freeform-minimal-v1` for very casual campaigns. An authorized, scoped, auditable waiver is an exceptional override, not a player-controlled skip flag.
- **Rule configurability:** Allow game mechanics to run in disabled/warn/enforce modes where supported (`GAME_RULES.md`). Disabled rules may permit manual stat entry, but never bypass login, campaign membership, character ownership, selection, readiness/approval, asset privacy, or the server authority model.
- **Canonical storage:** Reuse `actors`, `actors.sheet_data` (versioned), `actor_items`, `actor_spells`, `actor_spell_slots` and related tables in `DATABASE_SCHEMA.md`. Proposed character selection, reviewer decisions and waiver persistence/REST/Socket contracts must be **reviewed and reconciled** with `DATABASE_SCHEMA.md`, `API_CONTRACTS.md`, `AUTH_AND_PERMISSIONS.md` and `REALTIME_PROTOCOL.md` before implementation; do not invent implicit columns or APIs in this master plan.
- **Roles:** DMs/co-DMs may run sessions in their management role without filling a player PC; spectators need none. Players can enter an authorized **safe lobby**, manage drafts, or request help while not ready, but cannot participate in live state-changing gameplay unless eligible or granted a legitimate DM waiver.

## 5. Milestones and definition of done

### M0 — Local repository, local infrastructure, quality gates (Phase 0)

**Build locally only:** `pnpm` monorepo; Next.js web and Fastify/Socket.IO game API; local service scripts (`pnpm services:*`) **local PostgreSQL** with persistent data folder and loopback-only ports; a **local private S3-compatible object store** (SeaweedFS locally, ADR-026) with persistent volume; Drizzle migrations; Better Auth skeleton with generated auth schema; typed environment validation; health/readiness routes; structured logs; local Git history; reusable test/build scripts; local DB/asset backup and restore instructions. Staging/production deployment configuration may be *documented* but **not provisioned or executed**.

**Acceptance**

- A clean checkout can start local PostgreSQL, object store, web, and game API with documented commands; no Railway credentials are needed.
- Health/readiness endpoints behave correctly, including when the local database is unavailable; all DB access stays on the server.
- Versioned migrations apply to a clean local DB, and a compatible upgrade path is tested against populated local fixtures. Better Auth's tables come from its supported schema generation/migration flow.
- Local asset upload/read/delete tests enforce private access; DB and object-store content survive normal stop/start without dropping local data folders.
- A **local disposable** database-and-assets backup/restore drill passes; local credentials are ignored by Git and `.env.example` contains placeholders only.
- Local formatting, lint, type checks, unit/integration tests, and build succeed; the basic browser smoke-test harness can run.
- **No Git remote push, Railway services, Railway connection strings, cloud staging deployments, or paid resources are used.**

**Gate:** Complete the verified local Phase 0 exit criteria before building Phase 1. Do **not** interpret completion of M0 as authorization to deploy.

### M1 — Identity, campaign dashboard, invitations, ACL

**Build:** Register/login/logout; authenticated profiles; create/list/rename/archive/soft-delete campaigns; memberships and role management; hashed, expiring invitation codes; default campaign settings (including character-readiness/review placeholders); membership-scoped API access; minimal DM/player/spectator dashboards. Phase 1 does **not** require completed characters or block invites/login.

**Acceptance**

- Two separate accounts can join the same campaign by an invitation; expired/revoked codes fail.
- A user can own more than one campaign; no campaign data appears in another campaign.
- Players/spectators receive 403 for DM-only operations, including direct API requests.
- Sign-out and revoked membership deny new socket tokens/API access.

### M2 — Live maps and resilient persistence (first multiplayer release)

**Build:** Scene creation/switching, custom uploaded map background, square grid alignment, token assets/placement, zoom/pan/fullscreen, snap/drag, layers, versioned snapshots, action log, movement authorization, online presence, reconnect, automatic persist. **Also build player onboarding before live play:** character create/resume/select, minimum editable sheet, server-acknowledged autosave, completeness profiles, ready/submitted state, optional DM/co-DM review, scoped DM waiver, player/DM readiness indicators and server-enforced live-entry eligibility (`PHASES.md` P2-10–P2-13).

**Acceptance**

- DM + 4–5 players see the same token positions within a responsive live session.
- Two clients attempting conflicting moves receive a clear authoritative outcome, not divergent state.
- Browser refresh, websocket drop, and server restart reload the canonical scene and scene version.
- DM-only objects are omitted from player and spectator snapshots and socket messages.
- A session can be resumed after a week with exactly the last committed scene, tokens, and active campaign.
- A newly invited player can log in, create and autosave an owned character draft, quit/restart the local app, resume their data, complete the minimum fields and select one playable PC. With approval OFF, a `ready` PC can join; with approval ON, only a DM/co-DM-approved PC can join.
- Incomplete, unselected, rejected, retired or pending-review PCs cannot bypass the play gate through URL navigation, REST, Socket.IO, replay or reconnect. A valid scoped DM waiver works and is revocable/auditable. These checks do not block draft editing, safe lobby access, or DM/co-DM/spectator permissions.
- Multiple drafts, concurrent edits, cross-campaign actor IDs and attempts to see/edit another player’s sheet do not leak data or silently overwrite progress.

### M3 — Playable tabletop + combat (first game-night release)

**Build:** Expand the Phase 2 minimum character form into the **full two-page field-equivalent digital sheet** described in `CHARACTER_SHEETS.md` using an original UI: abilities, skills/saves/proficiencies, defenses, hit dice/death saves, weapons/attacks, feats/traits/features, spells/spell slots, inventory/coins, equipment training, backstory/personality/appearance/languages, and conditionally visible class/edition fields. Integrate sheet data with HP, attacks, resources, NPC/monster blocks, conditions, crypto-secure server dice, roll visibility, advantage/modifiers, initiative/turns, movement allowance, saved encounters, manual fog, ruler, pings/drawing and basic turn tracker. Honor per-campaign manual/warn/enforce rule settings.

**Acceptance**

- One complete combat can run with 4–5 character actors and multiple monster tokens.
- Multiple browsers agree on the same round, turn, HP, conditions, and published roll results.
- A hidden DM roll is **not** present in player event feeds, snapshots, API results, or logs exposed to players.
- Auto-saved combat survives closing all browsers and a game server restart.
- Rules-engine toggles remain edition-neutral until a ruleset is configured; authorized manual overrides remain possible for the DM.
- A player can edit and reopen all applicable sheet sections from both reference-PDF pages, with correct save/version conflict behavior and no loss of inventory, currency, spells or resource state after server restart. Sheets are original UI, not a PDF embed or copied branded sheet.
- The selected, eligible PC drives permitted token ownership and sheet-backed rolls/HP/resources in combat; another player cannot modify that PC. Readiness remains enforced independently of optional mechanics rules.

### M4 — Campaign storytelling and communication

**Build:** Persistent group/whisper chat, delivery history and access rules, session calendar/history/recaps, lore and NPC notes, player journals, secret handouts, quest objectives, optional LiveKit Cloud voice/video with per-role access, participant mute/status.

**Acceptance**

- Only authorized recipients can fetch private messages and handout URLs.
- A DM can draft session notes and choose which entries to publish.
- All session summaries and quest changes persist across later game nights.
- Voice/video credentials are short-lived and issued only for valid campaign members; leaving/revocation prevents new access.

### M5 — Advanced scene engine

**Build:** Hex grids with orientation and measurement, wall/door/vision geometry, dynamic lighting, darkvision/torches, terrain props, area spell templates, enhanced multilayer tools, performance tuning.

**Acceptance**

- Square and hex scenes have correct snap, range, path distance, and template geometry.
- Doors/opaque walls block light/vision as designed; player visibility is calculated from server-authorized sources.
- A hidden token never leaks through search APIs or visibility updates when out of sight.
- Large maps meet an established frame-rate budget on a reference laptop; graceful degradation available.

### M6 — Content tools and deeper rules support

**Build:** In-app map/dungeon editor, **optional guided** character wizard (reusing the same actor/sheet data as manual entry), leveling/XP/milestones, searchable **licensed** compendium, companions/familiars, encounter difficulty estimator, shops and shared party loot, reusable assets and encounter templates. Existing manual drafts remain usable when the wizard is released.

**Acceptance**

- A DM can build a basic dungeon from the web UI without uploading an image.
- A player **may** complete guided character creation using the chosen compatible/licensed ruleset, or complete the same eligibility gate with manual character entry; the wizard is never required for gameplay.
- Compendium entries track license/source and can be searched; non-licensed material is not bundled.
- Item transfers and shop purchases are transactional and cannot duplicate or lose items under retries.

### M7 — Effects, AI assistance, and product polish

**Build:** Animated dice/combat, weather, optional AI-powered draft encounters/NPCs/recaps, accessibility polish, error handling, caching, performance profiles, content moderation for uploads if expanding beyond private group.

**Acceptance**

- Effects can be turned off for accessibility/performance without changing game mechanics.
- AI outputs are clearly labeled drafts, editable by the DM, private by default, and not used as official rules authority.
- All game-night critical flows still pass regression tests.

### M8 — Local release candidate, approved Git, Railway staging and production (Phase 8)

M8 has **four separate gates**, in the order defined by `PHASES.md` and `RAILWAY_DEPLOYMENT.md`. Passing a local test never counts as a hosted test, and an earlier approval never implies the next approval.

**Gate A — Local release candidate; owner approval required before remote Git actions**

- Complete threat model, ACL/asset authorization audit, upload validation, rate limits, secret scans, migration rehearsals, documented rollback/run-forward strategy, and performance/reconnect testing **on localhost**.
- Run full automated regression, browser game-night rehearsal with DM + 4–5 players, restart/resume tests across separate sessions, and a **local database + file-assets** restore drill using isolated disposable fixtures. The rehearsal must include login → join campaign → create/resume PC → autosave → mark ready/optional DM review or scoped waiver → select PC → live play → full-sheet and game-state restore.
- Record measurements, known issues, feature deferrals (if any), commit identity, and actual commands/results. The owner explicitly approves proceeding before a remote push or Railway provisioning.

**Gate B — Git remote; separately authorized**

- Confirm repository visibility and remote destination; ensure `.env` secrets, local DB volumes, uploads, and test credentials are excluded. Push only the reviewed, locally tested commit after owner approval.
- Rebuild and retest from a clean checkout of the same SHA; verify remote CI/security settings. Record SHA. A Git push does **not** authorize Railway deployment.
- Obtain explicit approval before provisioning Railway **staging**.

**Gate C — Railway staging; separately authorized**

- Provision `web`, `game-api`, **Railway PostgreSQL**, and a **private Railway Bucket**, using staging-only secrets, safe runtime networking, HTTPS/WSS, and exactly one controlled migrator.
- Deploy the approved SHA and test login, invites, **character draft/readiness/DM review and live-entry guard**, maps, fog, dice, combat, whispers, assets and signed links, LiveKit role grants, socket reconnect and weeks-later **sheet plus game-state** restoration with synthetic data.
- Configure and prove applicable Railway database backup/recovery and an **independent asset restore** to isolated staging/test resources. Capture test results, costs, migration IDs and rollback/run-forward plan.
- Obtain explicit owner approval before creating Railway **production** resources or deploying.

**Gate D — Railway production; separately authorized**

- Provision isolated production `web`, `game-api`, Railway PostgreSQL, and private Bucket; use unique secrets, separate backups, and the **staging-verified commit SHA**.
- Apply safe migrations exactly once, run production smoke/authorization/reconnect/saved-campaign checks, verify recovery procedures and operational visibility, and record owner signoff.

**M8 complete only when:** Local Gate A, Git Gate B, Railway staging Gate C, and Railway production Gate D have individually passed with recorded evidence and separate approvals. Character draft/review/selection/waiver state and the live-play eligibility gate must pass in all applicable environments. No release milestone or hosted task is marked complete based solely on planning.

## 6. Realtime protocol and consistency strategy

**Principle:** PostgreSQL is authoritative for saved state; the game server validates all commands and broadcasts committed outcomes. Avoid direct client patching of domain records.

### 6.1 Example command flow

```text
Client -> command: token.move
{ commandId, campaignId, sceneId, tokenId, x, y, expectedVersion }

Server:
  (1) validate socket authentication and active membership
  (2) load role, ownership, visibility, scene constraints
  (3) validate path/grid, turn/rules permissions
  (4) transaction: apply move + increment campaign state version + append event
  (5) ack caller with new version
  (6) broadcast sanitized token.moved event to permitted members

On failure -> structured error { code, message, authoritativeVersion }
```

All mutating commands require a `commandId` idempotency key per submitting user. If the same command is delivered twice, return the original outcome without applying the change twice.

### 6.2 Reconnect strategy

1. Reauthenticate and revalidate campaign membership.
2. Client supplies last seen event version.
3. Server returns authorized, sanitized delta events if available; otherwise a complete authorized snapshot.
4. Client replaces local canonical state and reapplies only pending UI intents if still valid.
5. Detect gaps/out-of-order events and force a snapshot refresh.

Do not rely exclusively on Socket.IO's built-in reconnect history: durable resynchronization must work after server restarts and between weeks-long sessions.

### 6.3 Data durability

- Persist **committed gameplay mutations** immediately in a transaction (no periodic-only save).
- Batch high-frequency noncritical events such as cursor movement/presence; do **not** persist every mouse move.
- Generate periodic compressed, versioned scene/game snapshots for faster reload; keep committed events for audit/undo policy.
- Avoid database writes for audio/video frames; media is transported by the WebRTC provider.
- Plan explicit retention for chat, event history, deleted campaigns, uploads, and AI drafts.

## 7. API and socket contract outline

REST / BFF examples (final contract belongs in `docs/API_CONTRACTS.md`):

```text
POST   /api/campaigns
GET    /api/campaigns
PATCH  /api/campaigns/:campaignId
DELETE /api/campaigns/:campaignId           (soft delete)
POST   /api/campaigns/:campaignId/invites
POST   /api/invites/redeem
GET    /api/campaigns/:campaignId/snapshot
POST   /api/campaigns/:campaignId/assets/upload-intent
POST   /api/game-access                         (on web; the single game-access token issuer, ADR-028)
POST   /api/campaigns/:campaignId/media-token
```

Realtime commands (final contract belongs in `docs/REALTIME_PROTOCOL.md`):

```text
campaign.join / campaign.leave
scene.activate / scene.patch
 token.create / token.move / token.update / token.delete
fog.reveal / fog.hide
combat.start / combat.nextTurn / combat.end / combat.applyDamage
roll.request
chat.send
ping.emit / drawing.create
presence.heartbeat
```

The API/socket contract must define: version, role permissions, request schema, response schema, retries, idempotency, visibility scope, rate limit, and resulting event. **Character workflows are specified in `CHARACTER_SHEETS.md` as proposals:** before Phase 2 implementation, explicitly reconcile create/save/submit/review/select/waive/readiness REST operations and live-entry Socket.IO checks with `API_CONTRACTS.md`, `AUTH_AND_PERMISSIONS.md`, `REALTIME_PROTOCOL.md` and the canonical database schema. This master plan does not silently create new endpoints or tables.

## 8. Rules and content licensing

- Treat 2014-style and 2024-style D&D rules as **different versioned data packs**; no edition chosen yet.
- Make manual/non-automated play possible even before any official rules pack is installed.
- D&D SRD 5.1 and SRD 5.2.1 can be used subject to their published CC BY 4.0 license terms and required attribution. Maintain a provenance/license field for every imported rules/creature item.
- Do not scrape or package paid D&D Beyond content, copyrighted adventure text, art, or tokens without rights.
- Keep campaign homebrew separate from globally shipped licensed compendium content.
- Rules can be individually enabled, warned on, enforced or disabled per campaign where a module supports it, following `GAME_RULES.md`. No rules toggle disables server-side security, permission checks or the pre-game character gate; only a specific authorized DM waiver can handle an exception to character completeness.
- Use neutral branding unless branding rights are secured; this is an independently built VTT, not an official D&D Beyond client.

## 9. Security, reliability, and observability

**Threats to test explicitly:** cross-campaign ID guessing, privilege escalation via socket payloads, hidden fog/token exposure, hidden DM notes in unauthorized snapshots, invite brute force, private chat leakage, unsafe user uploads, SQL injection, XSS in journals/chat, stale auth sessions, duplicate combat commands, and resource ownership changes mid-session.

**Controls:**

- Server-side per-request authorization; membership+role checks plus resource ownership.
- Zod input validation and sanitization; parameterized SQL via ORM.
- Encrypted TLS in hosted transit (and secure local-dev origin/cookie settings); real secrets in **ignored local env files** during development and in Railway environment variables **only after approved deployment**; key rotation plan.
- Login/invite/chat/dice/movement rate limits; basic abuse protection.
- Signed file access with short TTL; validate uploaded MIME/type/size and scan high-risk formats.
- Structured logs with request and command IDs, but **no passwords, tokens, full private whispers, or hidden DM document contents**.
- Health/readiness probes and graceful shutdown; queue/unacknowledged command handling.
- Separate local DB-and-assets backup/restore testing before release; staged Railway DB-and-assets recovery at Gate C; migration rollback or forward-fix protocol; explicit owner-approved promotion gates.

**Proposed performance goals (validate in M2/M8):** a normal 6-person room with 100 tokens should feel responsive; committed action confirmation under approximately 500ms at normal US latency when infrastructure is healthy, and 30–60fps map interaction on a mainstream laptop with effect quality options. These are *targets*, not guarantees.

## 10. Testing strategy

| Layer | Minimum tests |
|---|---|
| Pure logic | Dice syntax, grid math, hex conversions, distance, fog geometry, initiative turns, character completeness profiles, sheet calculations in off/warn/enforce modes |
| Authorization | Every role and sensitive resource, including direct URL and Socket.IO commands, player PC ownership/selection and DM-only review/waiver |
| Database | FK constraints, migrations, campaign isolation, transaction retries, idempotency, sheet draft/revision/selection persistence and approval history |
| API | Authentication, invitation expiry, campaign CRUD, asset access, character create/resume/submit/review/select/readiness operations once contracts are reviewed |
| Realtime | Two-client sync, concurrent move conflict, drop/reconnect, server restart, revalidated character eligibility and sheet privacy |
| Browser E2E | DM creates campaign; invited player logs in, drafts/autosaves/selects character, gets approved if configured, joins play, completes combat, logs out/in and resumes saved character and campaign a week later; verify non-ready/waiver paths |
| Media | Only current members get allowed LiveKit room grants; mute and rejoin |
| Operations | Local DB and object-store restart/restore (M0/M8 Gate A); secret rotation; controlled staging deploy + separate hosted DB/asset recovery (Gate C); production checks (Gate D) |

**Before any remote repository exists**, run `format`, `lint`, `typecheck`, `unit`, integration with disposable local PostgreSQL, and relevant Playwright smoke tests locally. After owner-approved Git promotion, configure remote CI to require these same checks; Railway staging and production require **additional** hosted integration/recovery tests at their distinct gates.

## 11. Milestone tracking template

`TASKS.md` owns granular task completion and `PHASES.md` owns phase/gate status. The master plan does not independently claim progress. Each task has:

```text
ID | Feature | Owner | Status | Dependencies | Local Commit | Verification Evidence | Notes
```

Statuses: `not-started`, `in-progress`, `blocked`, `in-review`, `done`.

- **M0–M7** are complete only after **local** functionality, tests, authorization, migrations, and documentation match the exit criteria for the corresponding phase.
- **M8 Gate A** is complete only after local release-candidate regression, real game-night and restore evidence, and recorded owner approval.
- **M8 Gate B** is complete only after approved remote Git push and clean-checkout/CI checks on the recorded SHA.
- **M8 Gate C** is complete only after successful Railway staging deployment, hosted migration validation, integration/security checks, and separate DB and object-store recovery proof, followed by approval.
- **M8 Gate D** is complete only after isolated Railway production deployment of the staging-verified SHA, production checks, and owner signoff.

Update checkboxes only after actually observed results; never claim a Git push, Railway resource, backup setting, test, or launch occurred unless verified.

## 12. Decisions still open (don't block M0)

1. D&D rules version / homebrew defaults: edition-neutral core until selected.
2. Campaign visibility: private by default; public sharing is out of v1 scope.
3. Whether a player can own multiple PCs in one campaign: schema allows multiple owned drafts; UI defaults to one **selected playable PC per campaign**, until an explicit DM delegation/multi-PC policy is designed.
4. Full/partial automation preferences: DM override always wins.
5. AV: LiveKit Cloud is the initial managed recommendation; confirm budget/privacy before enabling.
6. Whether to add a Redis/shared Socket.IO adapter later: only when multi-replica demand is demonstrated.
7. Custom visual branding and final product name.
8. Character-sheet review defaults: proposal is approval OFF by default with per-campaign option ON; confirm before Phase 2 implementation. Required character participation gate stays ON by default, with specific audited DM waivers.
9. Review `DATABASE_SCHEMA.md` / `API_CONTRACTS.md` for authoritative selection, status, reviewer decision and waiver storage/contracts before coding P2-10–P2-13; do not invent implicit schema or endpoints.
10. Treat the uploaded two-page 2024 character sheet as a field-reference only; use an independently designed UI and legally sourced character options and mechanics.

## 13. First Claude coding assignment — local P0-01 only

> Read `CLAUDE.md`, `PHASES.md`, `TASKS.md`, `MASTER_PLAN.md`, `DATABASE_SCHEMA.md`, `CHARACTER_SHEETS.md`, `GAME_RULES.md`, and the local setup sections of `RAILWAY_DEPLOYMENT.md`. Work on **P0-01 only**: initialize the **local** `pnpm` + strict TypeScript monorepo, local Git history, Next.js `web` and Fastify/Socket.IO `game-api` skeleton, shared Zod contracts, `packages/db` Drizzle skeleton, `.gitignore`, `.env.example` (placeholders only), and baseline local scripts/tests. Follow `TASKS.md` for exact subtask boundaries; bring up local PostgreSQL and the private local S3-compatible storage in the subsequent designated Phase 0 tasks, not by prematurely provisioning hosted resources. Generate Better Auth schema with its supported adapter/CLI rather than inventing auth tables. Run only the relevant existing checks and accurately record results. **Do not push code to any Git remote, create Railway services, connect to a Railway DB, deploy staging, fabricate secrets, or start Phase 1.** Report next smallest local task and update the applicable checklist only when tested.

## 14. Verified reference links (consult latest docs when implementing)

- SeaweedFS (local S3-compatible store, ADR-026): https://github.com/seaweedfs/seaweedfs
- Railway Postgres (later release only): https://docs.railway.com/databases/postgresql
- Railway private networking: https://docs.railway.com/networking/private-networking
- Railway reference variables: https://docs.railway.com/variables/reference
- Railway Storage Buckets (later release only): https://docs.railway.com/storage-buckets
- Railway Backups (later release only): https://docs.railway.com/volumes/backups
- Railway Point-in-Time Recovery (later release only): https://docs.railway.com/volumes/point-in-time-recovery
- Better Auth installation: https://better-auth.com/docs/installation
- Socket.IO adapters: https://socket.io/docs/v4/adapter
- LiveKit tokens/grants: https://docs.livekit.io/frontends/reference/tokens-grants/
- D&D SRD and licensing: https://www.dndbeyond.com/srd

---

**Change control:** Do not remove any of the **55 selected features** in section 4 without owner approval. Move milestones or split tasks only with a traceable feature-to-acceptance-test path. This v1.2 update adds **mandatory pre-game character onboarding in M2, full digital sheet coverage in M3 and an optional wizard in M6**; the local-first Git/Railway approval order remains unchanged. No project code, hosted service or test completion is claimed.
