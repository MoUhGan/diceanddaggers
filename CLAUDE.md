# CLAUDE.md — Custom D&D Virtual Tabletop

> **Audience:** Claude Code and any coding agent working in this repository  
> **Version:** 1.1 — local-first development rules  
> **Updated:** 2026-11-09  
> **Status:** Planning instructions; implementation, tests, Git promotion and deployment are **not** assumed complete  
> **Active checkpoint:** Phase 0 / `P0-01` / `T0.01`, unless verified repository evidence and updated trackers prove otherwise  
> **Final hosting, database and asset storage:** Railway; **no Supabase**

## 1. Mission and non-negotiable decisions

Build a secure, persistent, browser-based D&D-style virtual tabletop (VTT) for a Dungeon Master and approximately 4–5 players. It must support campaigns that run over many weeks, with secure accounts and invitations, separate DM/co-DM/player/spectator permissions, synchronized maps and tokens, character sheets, combat, chat, voice/video, and saved progress that survives process restarts.

**The owner has specified the development and release sequence:**

1. **Build and test the complete application locally** on the development computer.
2. After the local release candidate passes its tests **and the owner explicitly approves**, push the reviewed, tested commit to a Git remote.
3. After a separate approval, deploy that commit to **Railway staging** and test again.
4. After a separate approval, deploy the staging-tested commit to **Railway production**.

Railway is the **final** app host, PostgreSQL provider, and private asset storage provider. During local development use **local PostgreSQL and local S3-compatible object storage** (SeaweedFS locally, ADR-026). The application must use the same database schema/migrations and the same object-storage interface across local and hosted environments. **Do not introduce Supabase services or SDKs.**

**Never interpret “Railway is our database” to mean that local development should connect to Railway PostgreSQL.** Do not provision Railway services, spend on hosted resources, push to a Git remote, or deploy before the respective owner-approved release gate. Local Git initialization and commits are allowed.

## 2. Required project reading order and document authority

At the start of each work session, read the actual files present in the repository, not assumptions about what they might contain:

1. `CLAUDE.md` — operating instructions (this file).
2. `MASTER_PLAN.md` — feature scope, architecture and product goals.
3. `PHASES.md` — **authoritative phase sequence and exit gates**; currently v1.2 local-first.
4. `TASKS.md` — **authoritative granular checklist and task IDs**; currently v1.2 local-first.
5. `DATABASE_SCHEMA.md` — canonical relational data model and migration intent.
6. `RAILWAY_DEPLOYMENT.md` — **authoritative local → Git → Railway release runbook**, including approval gates.
7. Specific design documents, when created: `ARCHITECTURE.md`, `AUTH_AND_PERMISSIONS.md`, `REALTIME_PROTOCOL.md`, `API_CONTRACTS.md`, `MAP_ENGINE.md`, `GAME_RULES.md`, `TEST_PLAN.md`, `ASSET_STORAGE.md`, `AI_DM_SPEC.md`, `CHARACTER_SHEETS.md`, `UI_UX_SPEC.md`, `DECISIONS.md` and `CHANGELOG.md`. There is deliberately no `SECURITY.md` (ADR-011); security requirements live in `AUTH_AND_PERMISSIONS.md` and `TEST_PLAN.md`.

If a document is missing, say so; **do not invent its contents**. Create or update a companion Markdown file only when the owner asks or when the active work explicitly requires it. When producing requested planning files, change **one file at a time** and do not assemble the final ZIP until the owner requests it.

### Conflict-resolution policy

- A later **explicit owner instruction** takes precedence over an earlier planning assumption.
- `MASTER_PLAN.md` controls features and broad technical choices.
- `DATABASE_SCHEMA.md` controls data modeling; update it through reviewed decisions/migrations if implementation reveals a necessary correction.
- `PHASES.md` controls phase ordering and advancement; `TASKS.md` controls current task IDs, completion evidence and the next task.
- `RAILWAY_DEPLOYMENT.md` controls **when and how Git and Railway are used**.
- `CLAUDE.md` controls coding and reporting behavior.
- **Known legacy discrepancy:** some sections of `MASTER_PLAN.md` and `DATABASE_SCHEMA.md` may still describe earlier Railway-in-Phase-0 assumptions. For **scheduling only**, the owner's local-first decision and revised `PHASES.md`, `TASKS.md`, and `RAILWAY_DEPLOYMENT.md` supersede those older instructions. Do not provision Railway early. Propose separate document updates instead of silently editing unrelated files.
- For any other material contradiction (especially rules edition, data security, licensing, schema or service choice), surface the discrepancy before implementing the conflicting decision. Record accepted architectural choices in `DECISIONS.md` once that file exists.

## 3. Development stages and promotion gates

| Stage | Scope | Permitted infrastructure/actions | Requirement to advance |
| --- | --- | --- | --- |
| **LOCAL — Phases 0–7** | Build features and tests | Local Next.js/Node services; local PostgreSQL; local private S3-compatible storage; local Git commits | Each phase's acceptance criteria actually pass |
| **Gate A — Phase 8 local release candidate** | Full regression, restore, security, performance and game-night rehearsal | Still **local only**; no Git remote push or Railway provisioning | Recorded results plus **explicit owner approval** |
| **Gate B — Git promotion** | Publish tested source commit to approved remote | Remote Git push, remote CI/clean-checkout checks | Approved destination/visibility, secret scan, tested SHA and approval to proceed |
| **Gate C — Railway staging** | Provision and test hosted staging | Railway staging `web`, `game-api`, PostgreSQL and private Bucket | Staging integration, security, migrations, backup/asset restore, owner approval |
| **Gate D — Railway production** | Isolated production deployment | Separate Railway production resources and secrets | Staging-tested SHA, production checks, owner signoff |

**Rules for the gates:**

- Do not perform Gate B actions merely because the application builds; Gate A requires the complete release-candidate review and approval.
- Do not provision Railway while in Phases 0–7 or Gate A. Staging provisioning is part of Gate C, not Phase 0.
- Do not assume a Git push automatically authorizes a Railway deploy; use controlled deployment triggers appropriate to the approved plan.
- Staging and production have **different PostgreSQL instances, private buckets and secrets**; never use production credentials for local tests.
- Do not claim a gate passed unless the stated tests were executed and evidence was recorded.
- Remote actions, cloud costs, destructive changes and production promotion require explicit user approval. An implementation-only request is **not** approval to deploy.

## 4. Approved technical baseline

| Concern | Decision | Local-first implementation note |
| --- | --- | --- |
| Repository | `pnpm` monorepo + strict TypeScript | Local Git initialized; remote remains unconfigured or unused until Gate B |
| Frontend | Next.js + React | Run on localhost until final release |
| Game backend | Node.js + Fastify | Server-authoritative REST and game logic; run locally |
| PostgreSQL | **local PostgreSQL locally → Railway PostgreSQL at Gate C/D** | Same Drizzle migrations; no browser DB credentials |
| ORM/migrations | Drizzle ORM + Drizzle Kit | Versioned, reviewed and tested against clean and populated local DBs |
| Authentication | Better Auth + PostgreSQL | Server-validated sessions; never Supabase Auth |
| Multiplayer | Socket.IO | Rooms, authorization, acknowledgements, resync and restart handling |
| Map renderer | PixiJS | Grids, tokens, layers, fog, walls, lighting and effects |
| Asset storage | Local private S3-compatible store → **Railway private Bucket** | DB contains object keys/metadata; short-lived authorized access |
| Voice/video | LiveKit Cloud intended for final integration | Develop with a local/test server or approved sandbox; app boots without media credentials |
| Optional AI DM helper | Server-side, provider-agnostic | Owner opt-in; never automatically publish drafts or require AI to play |
| Testing | Vitest, Playwright, API/socket integration tests | Run locally; CI validates approved Git remote later |
| Hosting | Railway `web` and `game-api` services | **Deployment in Phase 8 only** |

**Local topology:** The Next.js frontend and Fastify/Socket.IO API run on localhost; local service scripts (`pnpm services:*`) starts **local PostgreSQL** and a local private S3-compatible store. Use distinct local dev and disposable test databases/buckets. Persist developer data with data folders; never destroy them casually.

**Final Railway topology:** Staging and production each contain independent `web`, `game-api`, Railway PostgreSQL and a private S3-compatible Bucket. API-to-database communication uses appropriate private runtime connectivity; browser access is through HTTPS/WSS application endpoints only. Plan one game API replica initially; scaling Socket.IO across replicas requires a deliberate coordination design.

- Keep real secrets in ignored local `.env` files during development and Railway environment variables only after promotion. Commit a placeholder-only `.env.example`.
- Do not use `railway run` for normal development or inject hosted connection strings into local services.
- Make migrations **explicit and serialized**, run once per target environment. Do not require Railway private networking during image/build stages.
- A database backup does **not** protect bucket assets; both require separate recovery and restore tests.
- Confirm current Railway behavior and account-plan availability when Gate C/D is authorized; do not invent active resources or backup/PITR guarantees.

## 5. Repository layout to build toward

```text
/
├── CLAUDE.md
├── MASTER_PLAN.md
├── DATABASE_SCHEMA.md
├── PHASES.md
├── TASKS.md
├── RAILWAY_DEPLOYMENT.md
├── README.md                       # local setup first
├── scripts/local/              # local PostgreSQL + S3-compatible storage
├── .env.example                     # placeholders only
├── pnpm-workspace.yaml
├── apps/
│   ├── web/                        # Next.js, DM/player UI, PixiJS integration
│   └── game-api/                   # Fastify, Socket.IO, authenticated commands
├── packages/
│   ├── db/                         # Drizzle schema and migrations
│   ├── shared/                     # contracts, validation, permission helpers
│   ├── game-engine/                # dice, grid, rules and combat logic
│   ├── map-renderer/               # PixiJS renderer
│   └── ui/                         # shared components
├── tests/
│   ├── integration/
│   └── e2e/
└── docs/                          # detailed specs created as requested
```

Do not build empty future-phase modules merely to fill out this structure. Add a directory when its work package needs it. Keep planning documents in the project root so Claude can find them.

## 6. Standard Claude task execution procedure

**One phase at a time. One small, coherent vertical slice at a time.** Never move to Phase N+1 until Phase N's exit criteria in `PHASES.md` are met and verified. Start with the next unchecked task in `TASKS.md`; task IDs must remain traceable.

### Before changing code

1. Identify current **stage**, **phase**, **work package** (e.g., `P0-01`) and **task** (e.g., `T0.01`).
2. Inspect repository state and existing code; never assume a service, test or feature already exists.
3. Describe intended behavior and list the files to change, migration impact, permissions/privacy risks and test steps.
4. Select a reversible, local-only default when safe. Escalate destructive, expensive or incompatible decisions for approval.

### While implementing

1. Keep changes phase-scoped and preserve working features.
2. Validate inputs and enforce campaign membership, ownership and visibility **on the server**.
3. Persist authoritative game actions transactionally and make duplicates/reconnects safe.
4. Write unit, API, socket, security and/or browser tests as applicable; include unauthorized-path tests.
5. Commit every necessary schema migration; test on **disposable local PostgreSQL** before any later hosted deployment.
6. Use shared typed request/event schemas, stable IDs and explicit state versions. Do not hard-code secrets or use `any` as an escape hatch.
7. Update affected API, socket, storage and schema documentation without expanding scope unexpectedly.

### After implementing

1. Run applicable local checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `pnpm build`, migrations and integration tests. Only report results of commands actually executed.
2. Manually test relevant flows, including two browsers and a full stop/restart when applicable.
3. Check DM secrecy and cross-campaign isolation for any changed data paths.
4. Update `TASKS.md` checkboxes **only for individually verified tasks**. Update `PHASES.md` only when its corresponding work package/phase gate is verified. Note unverified or blocked work explicitly.
5. Give the session handoff in Section 12, stating the next exact unchecked task.

**Planning-document requests:** Produce just the one Markdown document requested, keep other files unchanged unless explicitly requested, and do not create the final ZIP until asked. A new planning file is not evidence that code, tests, or hosting are complete.

## 7. Security and permissions — mandatory for every feature

- Roles are assigned **per campaign**: DM, co-DM, player, spectator. Co-DM elevation is explicit; spectators are read-only except for deliberately permitted interactions.
- Check access on every REST route, socket command, asset request, media token, game snapshot, event replay, and AI action. The frontend cannot grant its own permissions.
- Never send unauthorized clients DM-only notes, unrevealed fog/map objects, hidden monsters, secret encounters or rolls, private journals, whispers or handouts. Hiding content with CSS is **not** security.
- Filter snapshots, reconnect state, logs, and socket event broadcasts by role and current campaign membership.
- Players can move/edit only their authorized tokens, characters, inventories and other scoped objects. Check ownership on the server, not only in UI controls.
- Validate all uploads, file types, sizes and object paths. Object storage must remain private; use authorized short-lived reads or a secure backend proxy.
- Use hashed/revocable invitations, short-lived scoped credentials, CSRF and origin protections appropriate to sessions, abuse controls, and safe error messages.
- Never expose passwords, session tokens, raw invitation secrets, DB credentials, AI secrets, secret DM material or private chat text in logs or client bundles.
- Verify campaign A cannot read or mutate campaign B via guessed IDs, tampered requests or stale/replayed socket commands.

## 8. Persistence, consistency, and recovery

- **During development**, the source of truth is **local PostgreSQL**. **After deployment**, it is the corresponding **Railway PostgreSQL** instance. Memory, frontend state and Socket.IO rooms are caches/projections, never the durable record.
- Validate and authorize a game command, commit its DB transaction, then broadcast the allowed state change. Acknowledge command IDs and state versions so a reconnect can safely resync.
- Use transactional updates, constraints, optimistic versioning and/or idempotency where appropriate to prevent corrupted HP, money, inventory, turns, initiative and scene state.
- On reconnect or backend restart, reauthenticate and reload an authorized canonical state. Never trust the client to replay authoritative history without validation.
- Preserve cross-week campaigns: scenes, positions, fog state, encounters, HP, turn order, equipment, journals and progress must persist as their features are introduced.
- Maintain versioned migrations, exercise both fresh and already-populated **local** databases, and forbid destructive test resets against valuable developer data.
- Test local PostgreSQL dump/restore **and** local asset export/restore into isolated disposable destinations. At Gate C/D repeat recovery verification for Railway PostgreSQL and private Railway Bucket assets; never claim it passed merely because backups were enabled.
- Do not run destructive migrations, reset scripts, deleting the local data folders on valued data, or database wipes without informed approval and a recovery plan.

## 9. Game rules, assets and AI boundaries

- The rules edition (2014 versus 2024 or another supported system) is not yet chosen. Keep a `ruleset_id`/version abstraction and implement edition-neutral primitives first.
- Keep custom VTT infrastructure separate from edition-specific class, spell, monster, character creation and encounter-difficulty logic.
- Use only licensed/open SRD material, original content, or user-supplied material with appropriate rights. Do not scrape or reproduce proprietary D&D Beyond, Roll20 or commercial rulebook content.
- Provide DM override for adjudication; never silently enforce an unchosen ruleset.
- The optional AI assistant is opt-in, server-side, private to the DM by default, and must not auto-publish generated content, impersonate a player or require an external AI provider to run the game.

## 10. Definition of done and acceptance scenarios

A task may be marked complete only if the applicable evidence exists:

- [ ] Approved behavior meets the relevant `TASKS.md` item and `PHASES.md` work-package criteria.
- [ ] Server-side validation, ownership and campaign permissions are implemented and tested.
- [ ] Persistence works after refresh, reconnect, restart and cross-week reload where applicable.
- [ ] Local database migrations run safely against both clean and relevant populated test data.
- [ ] Relevant unit, integration, E2E and security checks were actually executed and recorded.
- [ ] User-facing functionality has been manually smoke-tested in local browsers.
- [ ] Expected failures produce usable UI or API errors without leaking secret information.
- [ ] Documentation and task/phase checkboxes match verified reality.

Protect these end-to-end scenarios as systems become available:

1. A campaign A user cannot retrieve or modify campaign B data without membership.
2. Player/spectator browsers never receive unrevealed DM content, including during reconnect or via direct API calls.
3. Players cannot move other players' tokens or modify another character's resources.
4. Invites that are expired, revoked, reused improperly or exhausted are rejected safely.
5. Two browser sessions see authorized token movement and scene changes consistently.
6. A disconnected player rejoins with current state and without applying duplicate actions.
7. A game persists after closing browsers and restarting API, PostgreSQL and object store **without deleting volumes**.
8. Simultaneous HP, inventory, currency or turn updates do not corrupt game state.
9. Private map/token/handout assets cannot be fetched by guessing object keys.
10. Backups and assets can be restored into isolated destinations and their records reconciled.

A checked box, working UI screenshot or source file is **not by itself** proof of completion.

## 11. Release and Railway safety checklist — **Phase 8 only**

**Gate A — Local release candidate:**

- [ ] Completed local phases and owner-approved feature deferrals recorded.
- [ ] Security/privacy review, local migration tests, backup-and-asset restore drill, two-browser tests and game-night rehearsal passed.
- [ ] Build, test logs and a specific Git commit SHA are recorded.
- [ ] **Owner expressly approved Git promotion.**

**Gate B — Git remote push:**

- [ ] Owner chose the Git provider, remote repository, visibility and release branch.
- [ ] Secret, backup, upload and environment-file scan passed; only intended source and docs are committed.
- [ ] Tested SHA was pushed; clean checkout/remote CI verification passed.
- [ ] **Owner approved beginning hosted staging.**

**Gate C — Railway staging:**

- [ ] Railway `web`/`game-api`, **staging Railway PostgreSQL** and **private staging Railway Bucket** provisioned only now.
- [ ] Server-only DB/storage credentials, appropriate Railway private runtime network, public HTTPS/WSS app domains and strict auth/CORS settings are configured.
- [ ] Exactly one reviewed migration runner executes on the intended staging DB and records migration IDs.
- [ ] Real auth, invitations, maps, sockets, media, private assets, restart/resume and migration tests passed in staging.
- [ ] Hosted PostgreSQL backup/recovery and separate Railway Bucket asset recovery were **actually** validated, with plan limitations documented.
- [ ] Staging SHA, known limitations, recovery/rollback plan and costs presented; **owner approved production.**

**Gate D — Railway production:**

- [ ] **Separate** production app services, Railway PostgreSQL, private Bucket, domains and secrets are provisioned.
- [ ] Exactly the staging-tested SHA is deployed; migrations are reviewed and run once.
- [ ] Production health, TLS/WSS, auth, membership, DM secrecy, file access, live movement, combat, and saved-campaign reload are verified.
- [ ] Database and asset recovery plans, logs, monitoring, cost controls and handoff are documented.
- [ ] Owner gives final launch signoff.

Never report Git pushes, Railway setup, backups, restores, LiveKit connections or production launch as complete without direct verification. **Do not execute any release gate without the corresponding approval.**

## 12. Mandatory end-of-session handoff

Provide this structure after coding work:

```markdown
## Claude Development Handoff
- **Execution stage:** LOCAL / GIT PROMOTION / RAILWAY STAGING / RAILWAY PRODUCTION
- **Active phase / work package / task:** Phase N / Pn-XX / Tn.YY
- **Status:** Complete / Partial / Blocked
- **Implemented:** [specific behavior or infrastructure]
- **Files changed:** [exact paths]
- **Database migrations:** [IDs; local/staging/production targets; actual results or none]
- **Verification performed:** [commands with PASS / FAIL / NOT RUN / BLOCKED]
- **Manual/reconnect/persistence checks:** [actual observations]
- **Security/privacy checks:** [specific outcomes or not tested]
- **Local Git commit / remote push:** [SHA or none; gate approval noted]
- **Railway changes:** [none before Gate C; otherwise actual resource/config changes]
- **Backup/restore evidence:** [environment and actual results or not tested]
- **Docs and checkboxes updated:** [exact files/items]
- **Outstanding blockers / owner decisions:** [specific items]
- **Next action:** [single smallest unchecked task]
```

Never invent commands, test output, deployment state or progress. If execution was not possible, identify exactly what remains unverified.

## 13. Current official starting point

These are **planning defaults**, not claims about code or cloud resources. Inspect repository and trackers before acting.

| Item | Baseline |
| --- | --- |
| Active stage | **LOCAL** |
| Active phase | **Phase 0 — local repository and development foundation; not yet verified complete** |
| First work package | **`P0-01` — repository structure** |
| First task | **`T0.01` — inspect the repository** |
| Local database | **local PostgreSQL** |
| Local assets | **Local private S3-compatible store** |
| Future database/assets | **Railway PostgreSQL / Railway private Bucket**, only at Gate C/D |
| Git remote push | **Not authorized or verified** |
| Railway resources | **Not authorized or verified** |
| D&D rules edition | **Undecided** |

**Immediate instruction to Claude:** inspect local repository state, then execute `T0.01` and continue `P0-01` in order. Read `PHASES.md` and `TASKS.md` before checking off work. **Build and test locally first; no Supabase; no Git remote push or Railway deployment before the appropriate owner-approved Phase 8 gate.**
