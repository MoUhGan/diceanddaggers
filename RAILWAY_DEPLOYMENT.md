# RAILWAY_DEPLOYMENT.md — Local-First Development & Final Railway Release

> **Project:** Custom D&D Virtual Tabletop (VTT)  
> **Document version:** 1.0  
> **Prepared:** 2026-11-09  
> **Audience:** Claude Code and project owner  
> **Status:** Planning runbook; no local test, Git push, Railway service, or deployment is claimed complete  
> **Deployment platform:** Railway for web/API hosting, **Railway PostgreSQL** for the hosted database, and **Railway private S3-compatible Buckets** for hosted asset storage  
> **Hard exclusion:** **Never use Supabase.**  
> **New owner-approved development order:** **Build and test locally → push to Git remote → deploy Railway staging → validate → deploy Railway production.**

## 0. Critical instruction to Claude: local first

The project owner explicitly changed the rollout strategy after the original plans were written. This newer instruction **supersedes** any language in `MASTER_PLAN.md`, `PHASES.md`, `CLAUDE.md`, and `TASKS.md` that suggests provisioning Railway or deploying staging during initial Phase 0.

**Do not** create Railway services, connect to a Railway database, push to a remote Git repository, or deploy to Railway while building the local product unless the owner explicitly authorizes that stage. You **may** initialize a local Git repository and make local commits to protect work.

1. **Local build:** Implement and exercise the full selected VTT feature set on the developer's machine, using local PostgreSQL and a local S3-compatible asset-storage emulator. Local services must be disposable and must not use production credentials.
2. **Local verification:** Pass automated tests and a realistic DM + 4–5-player multi-browser game-night rehearsal, including save, stop, restart, and resume. Fix discovered issues locally.
3. **Git push:** After owner approval and a successful local verification gate, create/connect an approved private remote repository and push the reviewed code. Ensure local env files, database volumes, uploaded files, and keys are never committed.
4. **Railway staging:** Provision `web`, `game-api`, Railway PostgreSQL, and a **private Railway Bucket** in staging. Deploy code from the approved Git repository; apply reviewed migrations exactly once. Confirm staging with disposable data and a restore drill.
5. **Railway production:** Create an independent production database and private bucket, deploy the tested commit, perform smoke tests, and retain tested rollback/recovery options.

**Interpretation of “Railway database”:** The **hosted/final database is Railway PostgreSQL**. Local local PostgreSQL is only a temporary development instance, not a change to the chosen hosting/database platform. Never silently substitute a hosted competitor.

**Important document conflict to resolve later (one file per user request):** `PHASES.md` currently lists Railway provisioning as `P0-03`, backup/recovery as `P0-07`, and staging deployment as `P0-08`; `TASKS.md` and `CLAUDE.md` inherit that sequence. When the user asks to revise those files, move the cloud-specific gates to the final release phase or a dedicated *Railway Release* stage, and replace early gates with equivalent **local** readiness checks. **Do not mark existing Railway-specific P0 tasks complete** on the strength of local work. Keep a clear exception/decision note until the source documents are aligned.

## 1. Scope, architecture and ownership

| Layer | Local development | Final Railway deployment |
|---|---|---|
| UI | Next.js + React on localhost | `web` service on Railway |
| Authoritative REST/Socket.IO | Node.js + Fastify on localhost | `game-api` service on Railway |
| Persistent database | Local PostgreSQL | **Railway PostgreSQL**, one DB per hosted environment |
| DB access | Server-only local connection string | Server-only Railway private-network `DATABASE_URL` reference |
| ORM | Drizzle ORM + committed migrations | Same migration history, run by one designated release migrator |
| Auth | Better Auth with local PostgreSQL | Same auth provider with Railway PostgreSQL; separate session secrets |
| Maps/tokens/handouts | Local S3-compatible emulator (SeaweedFS locally, ADR-026) | **Railway private S3-compatible Bucket** |
| Media calls | Mock/disabled by default or optionally self-hosted local LiveKit test instance | LiveKit Cloud initially; only short-lived backend-issued room tokens |
| AI DM preparation | Stub/disabled unless test credentials are authorized | Optional backend adapter; secrets only on server |
| Git | Local commits only until approved | Approved private Git remote, branch-controlled deploys |

**Keep the monorepo defined elsewhere:** `apps/web`, `apps/game-api`, `packages/db`, `packages/shared`, plus `docs`. Use `pnpm`, TypeScript, Drizzle, Better Auth, Socket.IO, and PixiJS per `MASTER_PLAN.md` and `CLAUDE.md`. Do not create a second competing stack here.

**Source of truth:** The game server is authoritative. The database persists campaign state; neither Socket.IO memory nor browser local storage is authoritative. Store uploads in object storage, not PostgreSQL byte columns.

## 2. Local machine prerequisites — before any Railway account setup

- Current supported Node.js LTS version appropriate for the repository; pin it using `.node-version` or the repository's chosen version manager. Record the exact tested version.
- `pnpm` via Corepack (or another documented, reproducible installation); commit `pnpm-lock.yaml`.
- PostgreSQL 17 (Windows service, localhost only) and SeaweedFS 4.52 (local S3-compatible storage), managed with `pnpm services:*` — no Docker (ADR-023/026).
- Git installed for **local version history**; a remote is not yet required.
- A modern Chromium-based browser plus at least one additional browser/profile for simultaneous player testing.
- Optional: local LiveKit server or authorized LiveKit Cloud sandbox for voice/video integration; the default local app must start without paid third-party credentials.

### 2.1 Planned local repository structure

```text
vtt/
├── apps/
│   ├── web/                  # Next.js DM/player UI
│   └── game-api/             # Fastify REST + Socket.IO authoritative service
├── packages/
│   ├── db/                   # Drizzle schema, migrations, database client
│   └── shared/               # Shared contracts, validation, game types
├── docs/
├── scripts/local/       # Development-only Postgres + local S3 emulator
├── .env.example             # Placeholders only; never a real secret
├── .gitignore
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
├── MASTER_PLAN.md
├── DATABASE_SCHEMA.md
├── PHASES.md
├── TASKS.md
├── CLAUDE.md
└── RAILWAY_DEPLOYMENT.md
```

Actual build scripts/package names must be verified once the repository is created; the commands below describe the intended contract and are **not** claims that scripts already exist.

### 2.2 Local infrastructure

Use one development-only local services setup with:

- `postgres`: PostgreSQL, named persistent local volume, health check, TCP bound to **127.0.0.1** only (if ports are published).
- `object-store`: S3-compatible emulator SeaweedFS (ADR-026), private local bucket named for development, named persistent data volume, loopback-only published ports and console.
- Optional local LiveKit: only when testing media; isolate credentials and document local requirements.

Local object storage is a **protocol-compatible test stand-in**, not Railway production storage. Test presigned upload/download, content-type handling, CORS where applicable, object deletion, and expiration **again in Railway staging** because S3 implementations differ.

Recommended development commands (create the scripts before using them):

```bash
# Local-only infrastructure; NOT a Railway deployment
pnpm services:start

# Install dependencies exactly from lockfile
corepack enable
pnpm install --frozen-lockfile

# Apply current local database migrations (never use 'push' against prod)
pnpm db:migrate

# Start local web and API servers
pnpm dev

# Quality gates
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
```

Use `pnpm services:stop` to stop local infrastructure **without deleting volumes**. Use deleting the local data folders **only for disposable local test data after explicit confirmation**; it erases local database/object-store volumes and may destroy campaign progress.

### 2.3 Local configuration, no hosted credentials needed

Create `.env.example` with **variable names and placeholders**, not actual secrets:

```dotenv
# Only examples; real values belong in ignored local env files.
NODE_ENV=development
WEB_ORIGIN=http://localhost:3000
API_ORIGIN=http://localhost:4000
DATABASE_URL=<local-postgres-connection-url>
BETTER_AUTH_SECRET=<locally-generated-random-secret>
BETTER_AUTH_URL=http://localhost:3000   # the WEB origin (ADR-030)
S3_ENDPOINT=<local-s3-endpoint>
S3_REGION=<local-s3-region>
S3_BUCKET=<local-dev-bucket>
S3_ACCESS_KEY_ID=<local-dev-key>
S3_SECRET_ACCESS_KEY=<local-dev-secret>
LIVEKIT_URL=<optional-local-or-test-url>
LIVEKIT_API_KEY=<optional-test-key>
LIVEKIT_API_SECRET=<optional-test-secret>
AI_PROVIDER_API_KEY=<optional-opt-in-secret>
```

Map these app-specific `S3_*` names to the actual S3 client interface via one typed environment parser. Browser-exposed configuration must include only nonsecret safe values. Add `.env`, `.env.*.local`, dumps, local volumes, and upload directories to `.gitignore`; **do not ignore `.env.example`**.

- A local `DATABASE_URL` points to the local PostgreSQL service; it must **not** point to a Railway private hostname.
- Do not use `railway run` as the standard local workflow; it imports cloud variables, potentially connecting a developer process to staging/production. Only use with an explicit, isolated, approved test target.
- Never expose `DATABASE_URL`, Better Auth secrets, S3 credentials, LiveKit signing credentials, or AI credentials through `NEXT_PUBLIC_*`, frontend bundles, socket events, or logs.
- Local auth redirects/cookies/CORS must match localhost ports. The deployment environment will use different secure cookie settings and origins.

## 3. Local development milestones and acceptance gate

The feature specifications remain those in `MASTER_PLAN.md`, `PHASES.md`, and `DATABASE_SCHEMA.md`; this runbook changes **when** hosting occurs, not **what** is built.

| Local work stage | Essential evidence before moving on |
|---|---|
| Foundation | Web and API boot locally; local PostgreSQL migration works; local storage works; validation and tests run |
| Accounts/campaigns | DM/player/co-DM/spectator permissions enforced; invitations work; multiple campaigns are isolated |
| Map engine | Square/hex maps, scene switch, layers, tokens, fog, and live sync work in separate local browsers |
| Characters/combat | Character persistence, dice modes, initiative, HP, conditions, encounters, and saving work |
| Collaboration/story | Chat/privacy, journals, quests, handouts, loot/shop, session summaries, and media controls work |
| Advanced maps/tools | Walls/doors, vision, lighting/darkvision, terrain, spell templates, drawing, map editor, weather work |
| Rules/content/polish | Character builder, creatures/rules search with licensed content, leveling, animations, estimator, AI opt-in work |
| Local release candidate | Full multi-user rehearsal and failure/recovery checks pass; owner signs off before Git remote push |

**Minimum local release-candidate acceptance tests:**

1. Create two campaigns with different owners and memberships; verify cross-campaign information is never sent to unauthorized users, including DM-only notes and hidden fog layers.
2. DM creates a campaign and invites 4–5 player/browser sessions; verify online presence and role-restricted actions.
3. Upload a map; adjust square grid alignment; open a hex map; place tokens; verify drag/snap, range tools, line of sight, lighting and scene changes.
4. Start combat; roll public/private/DM-only dice; verify only eligible recipients receive results. Track initiative, current turn, movement, HP, conditions and effects.
5. Exercise voice/video, text chat, private messages, player handouts, quests, loot/shop and optional AI draft acceptance; gracefully skip *external* media/AI tests only with an explicitly recorded blocker (not a pass).
6. Stop **both** web and API; keep local DB/storage intact; restart and prove that character sheets, map/token locations, combat state, journal and campaign ownership remain correct.
7. Disconnect a client during a state change and reconnect; verify canonical resync, no duplicate actions, no accidental exposure of hidden content.
8. Run tests against malformed payloads, unauthorized socket events, forged membership IDs, expired invitations, invalid asset types, and concurrent state edits.
9. Run lint, typecheck, unit, integration, and E2E suites; document actual output and known limitations.
10. Recreate a **fresh local** database/storage using migrations + fixture imports; rehearse restore of a separate local backup, then confirm existing campaign data in the primary local environment was untouched.

A feature can be feature-complete locally even if hosted-provider integration is pending. The **product is not production-ready** until Railway staging and production gates separately pass.

## 4. Git promotion gate — only after local signoff

**Only proceed with the owner's approval.** Local Git commits can happen throughout development; remote pushes start at this gate.

1. Make sure documentation, migration files, lockfile, env example, tests, build scripts, and license/asset permissions are in version control.
2. Confirm `.gitignore` excludes `.env*` secrets (while allowing `.env.example`), logs, dumps, local uploaded files, `.next`, `node_modules`, and local data folders.
3. Scan repository history and working tree for leaked API keys or connection strings. If secrets were ever committed, rotate them; simply deleting a file from the latest commit does not remove it from history.
4. Ensure CI can run without Railway infrastructure, using temporary PostgreSQL/object storage services where appropriate.
5. Create/connect an **approved private Git remote** (GitHub is compatible with Railway Git integration; the actual repository/organization is an owner choice).
6. Push the reviewed local release candidate to the designated branch; record commit SHA and test results. Avoid unreviewed automatic production deploys from routine commits.
7. Protect the production branch and require checks/review if the Git provider and account permit it.

Suggested branch policy: `main` is protected and production-eligible; use short-lived feature branches and a staging promotion strategy. The owner selects exact branch names and Git provider before connecting Railway.

## 5. Railway environment topology — deployment stage only

```text
Railway project: vtt
├── staging (first hosted deployment)
│   ├── web           (Next.js)
│   ├── game-api      (Fastify + Socket.IO; initially one replica)
│   ├── postgres      (Railway PostgreSQL, staging only)
│   └── assets        (Railway private S3-compatible Bucket)
└── production (only after staging signoff)
    ├── web           (Next.js)
    ├── game-api      (Fastify + Socket.IO; initially one replica)
    ├── postgres      (Railway PostgreSQL, production only)
    └── assets        (Railway private S3-compatible Bucket)
```

**Do not copy real production campaign data into staging.** Hosted environments must use different auth secrets, Postgres services, S3 bucket instances, AV credentials, session cookies, and domains. Railway environments isolate their private networks and bucket instances.

### 5.1 Provision staging (later; not yet performed)

1. Owner approves hosting costs and creates or grants access to a Railway project/workspace.
2. Create the `staging` environment, `web`/`game-api` services, Railway PostgreSQL, and a Railway private Bucket. Choose a bucket region deliberately; Railway says bucket region cannot be changed after creation.
3. Link services to the Git remote. For a shared `pnpm` monorepo, ensure builds have access to root `pnpm-lock.yaml`, workspace manifests, and shared packages; configure service-specific build/start commands instead of accidentally excluding shared packages with an overly narrow root directory.
4. Configure app domain, API domain, HTTPS/WSS, health-check paths, startup ports and allowed origins. Browser-facing sockets must use a public HTTPS/WSS endpoint or an explicitly configured same-origin proxy; Railway internal DNS is **not reachable from browsers**.
5. Add variable references to Railway database and bucket credentials. Do not paste rendered secrets into Markdown or source files.
6. Apply the reviewed schema from migrations by **one designated migrator**, then deploy and verify web/API routes and Socket.IO handshake.
7. Smoke-test a disposable example campaign; validate bucket uploads and downloads with signed URLs or authenticated proxy; verify DM secrecy and reconnect.
8. Record tested deployment commit, deployed migration, public URLs, environment configuration summary, and result in release notes. Never claim success based only on green build status.

### 5.2 Recommended service build/start contract

Use scripts from each package when they exist. The following are **illustrative**, assuming package names `@vtt/web`, `@vtt/game-api`, and `@vtt/db` (rename to real package names):

```bash
# Run from workspace root with shared dependency access:
pnpm install --frozen-lockfile
pnpm --filter @vtt/web... build
pnpm --filter @vtt/game-api... build

# Start commands (one per Railway service)
pnpm --filter @vtt/web start
pnpm --filter @vtt/game-api start

# One isolated migration command, for the designated migrator only
pnpm --filter @vtt/db migrate
```

Do not blindly copy these into Railway until Claude has verified actual package names, production dependency packaging, entrypoints, and scripts. The API must listen on `0.0.0.0` and the Railway-provided `PORT`. Configure Next.js runtime/start appropriately; health endpoints must report true readiness (especially database connections for the API).

Use Railway's supported monorepo configuration/explicit commands rather than assuming each service's subfolder can install the shared workspace in isolation.

### 5.3 Hosted environment variable mapping

These names describe **our application interface**; Railway native variables may have different names. Configure per environment with references in Railway's Variables UI:

| App variable | Railway source | Service | Exposure |
|---|---|---|---|
| `DATABASE_URL` | Railway Postgres `DATABASE_URL` variable reference | `game-api` / designated migrator / `web` (Better Auth tables only, ADR-031) | Server-only; private-network string |
| `BETTER_AUTH_SECRET` | Unique Railway secret for each environment | `web` (Better Auth) | Server-only |
| `BETTER_AUTH_URL` | Public **web** HTTPS origin | `web` | Nonsecret URL |
| `GAME_ACCESS_JWT_PRIVATE_KEY`, `GAME_ACCESS_JWT_KID` | Unique per-environment Ed25519 key (ADR-032) | `web` | Server-only |
| `GAME_ACCESS_JWT_PUBLIC_KEYS` | JWKS with the current (and previous) public key | `game-api` | Nonsecret, but environment-specific |
| `GAME_ACCESS_JWT_ISSUER`, `GAME_ACCESS_JWT_AUDIENCE` | Web origin / `dnd-vtt-game-api` | `web`, `game-api` | Nonsecret |
| `WEB_ORIGIN` | Actual public web HTTPS origin | `game-api` | Nonsecret origin |
| `API_ORIGIN` | Actual public API HTTPS origin | `web`, API config | Nonsecret URL |
| `S3_BUCKET` | Bucket's **`BUCKET`** reference | `game-api` | Server-only |
| `S3_ENDPOINT` | Bucket `ENDPOINT` reference | `game-api` | Server-only configuration |
| `S3_REGION` | Bucket `REGION` reference | `game-api` | Server-only configuration |
| `S3_ACCESS_KEY_ID` | Bucket `ACCESS_KEY_ID` reference | `game-api` | Server-only |
| `S3_SECRET_ACCESS_KEY` | Bucket `SECRET_ACCESS_KEY` reference | `game-api` | Server-only |
| `LIVEKIT_URL` | Environment-specific media host | `game-api` / permitted web client URL | Public endpoint only where needed |
| `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | Owner-managed media secrets | `game-api` only | Server-only |
| `AI_PROVIDER_API_KEY` | Optional owner-managed key | `game-api` only | Server-only |
| `NODE_ENV` | `production` for hosted services | web/API | Nonsecret |

**Railway bucket detail:** The S3 API bucket name uses the variable `BUCKET`; `RAILWAY_BUCKET_NAME` is a display name and **must not** be substituted as the S3 bucket identifier. Use the bucket's documented endpoint/addressing style. Railway private buckets expose files only through authenticated S3 operations, short-lived presigned URLs, or an authorized backend proxy.

**Networking distinction:** Railway `*.railway.internal` addresses work for backend-to-backend access **at runtime**, not during image builds and not from browsers. The Railway Bucket S3 endpoint is separate from this private-network mechanism; account for possible service network egress.

**Do not publish credentials into** `NEXT_PUBLIC_*`, GitHub Actions log output, browser hydration/HTML, socket payloads, error messages, or presigned URLs stored permanently in the database.

## 6. Hosted schema migrations and safe releases

1. All schema changes originate in `packages/db`, are versioned and committed, and pass tests against a fresh local DB before promotion.
2. Test migrations against a staging copy with **synthetic** representative data; never assume a clean DB is sufficient to validate a change to an occupied database.
3. During deployment, the migration runner must execute **once for the release**, not independently in both web and API startup. Pick one explicit owner (e.g., `game-api` pre-deploy command or a separately controlled one-off release job).
4. Railway supports **pre-deploy commands** that run after build and before deployment, inside the private network; they can run migrations. Use the documented facility where it fits the chosen deployment method, with a sensible timeout. They run in a separate container, so do not depend on filesystem changes to survive it.
5. Use migration locking/serialization and Drizzle's migration history. Prefer backward-compatible, additive migrations, especially where old and new service instances can overlap.
6. Do not use `drizzle-kit push`, automatic schema reset, `DROP`, or ad-hoc destructive SQL against hosted production.
7. Before risky migrations, verify a usable database recovery point. Back up/verify asset manifests separately when asset metadata will change.
8. Promote the **same tested Git commit** from staging to production. Run a post-deployment schema/version check and session-resume smoke test.
9. If a migration fails, stop rollout; do **not** retry blindly with resets or manual edits. Inspect migration state, recover safely, and create a forward correction or approved restore plan.

## 7. PostgreSQL backups and asset recovery

**Local:** Keep disposable test data separate from any long-running local campaign. Exercise `pg_dump`/`pg_restore` (or a documented equivalent) into an **isolated local database**, and export/re-import a sample of object-store files; verify references still resolve.

**Railway staging and production:** At provisioning time, review current Railway database backup and point-in-time recovery (PITR) capabilities, retention, eligibility, cost, and limitations. **Enable and verify** the agreed recovery mechanism before production use. Current Railway documentation describes:

- **Volume backups** with daily, weekly, and monthly schedule options; verify actual retention in the project and note that a volume restore can involve staged volume replacement.
- **PostgreSQL PITR** when enabled; archived WAL and base backups to a Railway bucket, with a restore into a **new database service** for a chosen timestamp. This is not automatically enabled or an automatic in-place rollback.
- A separate **private bucket** for user game assets. PostgreSQL backups/PITR do **not** restore map images, tokens, or handout objects; maintain an explicit asset copy/export and manifest-reconciliation procedure. A PITR archive bucket is not the user-upload asset bucket.

**Safe restore drill (not performed yet):**

1. Create disposable records and uploads in staging; log a test manifest with campaign IDs, object keys, DB timestamps, and content hashes.
2. Take/confirm database backup or PITR recoverable point; separately export/copy corresponding asset objects.
3. Restore into an **isolated new database/destination**, not the currently serving production database. Validate schema migrations, key rows, relationships, and authorization boundaries.
4. Restore/reconcile assets into a safe isolated bucket/destination; verify files referenced in restored rows exist and can be accessed only through authorized flows.
5. Run a staging clone of `game-api` against the restored DB/assets and test a saved campaign reload.
6. Record result and recovery limitations (e.g., possible last-minute data loss, expected rollback order, downtime needs). Do not declare backups "verified" if no restoration was tested.

**Recovery order for production incident:** Stop/limit writes if necessary; assess data integrity; capture logs and deployment SHA; select backup/PITR time; restore to an isolated destination; verify restored data and asset references; review a controlled cutover; rotate exposed secrets if relevant; communicate outcome. Never wipe a volume or delete the original service as the first step.

## 8. Hosted domain, cookies, HTTPS and realtime checklist

- [ ] Web and API deploy over HTTPS; player socket traffic upgrades to WSS and/or uses validated transport fallback.
- [ ] API CORS allows only intended web origins; socket handshake authenticates server-side and rechecks campaign membership/role on every command.
- [ ] Better Auth base URL, trusted origins, cookie domain, secure/SameSite attributes and CSRF protection are configured for actual domain topology; use same-site app/API subdomains when practical.
- [ ] Invite links and password-reset links use production/staging-specific origins; no staging email points to production.
- [ ] Session secrets are unique by environment; no auth tokens or passwords are stored in browser local storage if secure server-backed sessions are used.
- [ ] Server listens on the injected port and advertised host; health/readiness checks reflect API/Postgres connectivity.
- [ ] Socket.IO is deployed as **one** API replica initially. Scaling to multiple instances requires an approved shared room/adapter strategy, load/reconnect testing, and potentially session-affinity decisions.
- [ ] Reconnect fetches a fully authorized canonical state snapshot from PostgreSQL. Hidden DM information never leaks to spectators or players.
- [ ] File uploads validate file type, content size, ownership, malware risks as appropriate, and user quota; signed URLs expire promptly.
- [ ] Media room tokens are short-lived and scoped to campaign/role; media is not automatically recorded.

## 9. Deploy sequence and promotion approvals

### Gate A — LOCAL RELEASE CANDIDATE (owner approval required)

- [ ] All approved features implemented to their specified acceptance criteria, or explicitly deferred by owner.
- [ ] Local DB migrations and asset storage work; no Railway needed for normal development.
- [ ] Tests and full game-night rehearsal pass, including persistence and reconnect.
- [ ] Repository secret scan and dependency review pass.
- [ ] Owner approves creating/pushing a remote Git repository and provisioning paid resources.

### Gate B — GIT REMOTE (after Gate A)

- [ ] Approved private remote exists and reviewed commit SHA is pushed.
- [ ] CI checks pass from clean checkout; no local-only dependency leaks.
- [ ] Git/branch protection and deployment trigger strategy are recorded.

### Gate C — RAILWAY STAGING (after Gate B)

- [ ] Staging web/API/Postgres/bucket exist with environment-specific secrets.
- [ ] Build/runtime networking and healthy HTTPS/WSS are verified.
- [ ] Controlled migrations pass; synthetic campaigns work.
- [ ] Hosted bucket behavior tested independently of local S3 emulator.
- [ ] Backup/PITR and asset recovery drills are verified.
- [ ] Owner approves production rollout.

### Gate D — RAILWAY PRODUCTION (after Gate C)

- [ ] Production resources isolated from staging and verified before use.
- [ ] Same tested commit deployed; migration owner ran once.
- [ ] Auth, invited player join, map, chat, dice, save/resume, AV and permitted asset access smoke-tested.
- [ ] Alerts/logs, backup/PITR, incident response and rollback instructions documented.
- [ ] Owner accepts production release and records its SHA/date.

**No tasks are checked above.** This file is a plan and checklist, not execution evidence.

## 10. Rollback, cost controls and incident expectations

- **Code-only issue:** Prefer redeploying a known-good previous commit if the deployed database schema remains compatible. A code rollback is **not** a schema rollback.
- **Schema/data issue:** Halt writes if warranted, follow the vetted migration correction or PITR/backup restore process; test on a fork before switching traffic.
- **Asset issue:** Restore affected private objects from a separate verified asset export/backup; validate references and access. Bucket deletion is not a rollback strategy.
- **Socket instability:** Restart only after documenting impacted sessions; force canonical resync so disconnected clients do not overwrite durable state.
- **Cost:** Before enabling Railway staging/production, owner reviews project plan/limits, two environments, database storage/compute, bucket bytes, networking egress, and external LiveKit/AI usage. Avoid guessing monthly prices; consult current Railway billing information. Consider delaying always-on production until launch authorization.
- **Security incident:** Revoke/rotate compromised session, signing, database, bucket, or media secrets; inspect exposure, access logs, and object permissions.

## 11. Claude reporting template

At every development or deployment work session, report:

```text
Active stage: LOCAL / GIT PROMOTION / RAILWAY STAGING / RAILWAY PRODUCTION
Active phase + task ID: ...
Files changed: ...
Commands actually run: ...
Local tests passed/failed/not run: ...
Schema migration introduced/tested: ...
Data or auth security impact: ...
Git push performed? (Yes/No; SHA if yes): ...
Railway change performed? (Yes/No; exact environment if yes): ...
Backup/restore test evidence: ...
Blocking issues and next specific task: ...
Owner approval needed before next gate: ...
```

Never claim Railway resources have been created, database backups configured, Git pushed, or tests passed unless the actual operation has been observed.

## 12. Existing project document updates to request separately

To keep the owner's **one Markdown file at a time** workflow, do **not** silently edit other files now. As these are revised later, incorporate this decision consistently:

| Document | Required future change |
|---|---|
| `MASTER_PLAN.md` | Replace early hosted M0 goals with local-first goals; define a post-local Git/staging/production release gate; preserve full feature scope and Railway final platform. |
| `PHASES.md` | Shift `P0-03`, `P0-07`, `P0-08` Railway-specific work to hosted release; use local PostgreSQL/S3 tests in Phase 0; distinguish local completion from hosted approval. |
| `TASKS.md` | Replace early Railway provisioning subtasks and progress expectations with local infrastructure and testing; add Git push and Railway gates at the end. |
| `CLAUDE.md` | Add explicit local-first policy, no Railway/remote Git side effects without owner approval; update onboarding/current phase instructions accordingly. |
| `DATABASE_SCHEMA.md` | Data model can remain unchanged; clarify local PostgreSQL is the dev counterpart to hosted Railway PostgreSQL where helpful. |

Until documents are updated, **the latest explicit owner instruction and this runbook take precedence on deployment timing**. Domain schema, permissions, full scope, and technology choices still follow their respective authoritative documents.

## 13. Official reference documentation (verify again at execution time)

- Railway PostgreSQL: https://docs.railway.com/databases/postgresql
- Railway Storage Buckets: https://docs.railway.com/storage-buckets
- Railway private networking: https://docs.railway.com/networking/private-networking
- Railway monorepo deployment: https://docs.railway.com/deployments/monorepo
- Railway pre-deploy commands: https://docs.railway.com/deployments/pre-deploy-command
- Railway variables: https://docs.railway.com/variables
- Railway GitHub deployments: https://docs.railway.com/deployments
- Railway backups: https://docs.railway.com/volumes/backups
- Railway PostgreSQL PITR: https://docs.railway.com/volumes/point-in-time-recovery
- Railway CLI local variable injection (optional; **not** default local workflow): https://docs.railway.com/cli/run

---

**Immediate next action for Claude:** Stay entirely **local**. Begin at the first unverified repository task, scaffold the pnpm monorepo plus local PostgreSQL and local S3-compatible storage, and prove local startup/migrations/tests. **Do not push to remote Git, provision Railway, or deploy** until the project owner approves the corresponding later gate.
