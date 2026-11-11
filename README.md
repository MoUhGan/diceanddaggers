# Tabletop — private D&D-style virtual tabletop

A persistent, browser-based virtual tabletop for one DM and ~4–5 players. **Status: Phase 0 (local foundation) in progress.** See `IMPLEMENTATION_PLAN.md` and `TASKS.md` for verified progress — nothing is complete unless recorded there with evidence.

## Development model

- **Local first.** Everything is built and tested on this machine: native PostgreSQL + native MinIO (S3-compatible), no Docker (owner decision 2026-11-10).
- **No remote Git push and no Railway** until the owner approves the Phase 8 gates (A → B → C → D). **No Supabase.**

## Prerequisites (Windows)

| Tool | Version | Install |
|---|---|---|
| Node.js | 26.13.0 (see `.node-version`) | `winget install OpenJS.NodeJS.LTS` |
| pnpm | 12.x | `npm install -g pnpm` |
| Git | 2.56+ | `winget install Git.Git` |
| PostgreSQL | 17.11 (Windows service, localhost only) | `winget install PostgreSQL.PostgreSQL.17`; superuser secret kept in `C:\vtt-data\secrets\` |
| Mailpit (local test inbox) | 1.33 | `winget install axllent.mailpit` (user install, no admin). Catches verification/reset emails; inbox at http://127.0.0.1:8025 |
| SeaweedFS (S3-compatible) | 4.52 | GitHub release `windows_amd64.zip` → `C:\vtt-data\bin\seaweedfs` (MinIO binaries are no longer distributed — ADR-026). |

The PostgreSQL superuser password must be in `C:\vtt-data\secrets\postgres-superuser.txt` (one line). Everything under `C:\vtt-data` stays outside the repo.

## Getting started

```powershell
pnpm install --frozen-lockfile
pnpm services:bootstrap   # one-time, idempotent: DB roles/databases, buckets, apps/game-api/.env.local
pnpm services:status      # health + "anonymous access refused" + loopback-only bind check
pnpm lint
pnpm typecheck
pnpm test                 # unit tests, no services needed
pnpm test:integration     # needs local services; uses ONLY vtt_test + vtt-local-test
pnpm build
```

### Database (P0-05)

```powershell
pnpm db:migrate          # apply pending migrations to vtt_dev (serialized; prints tags only)
pnpm db:migrate:test     # same for the disposable vtt_test
pnpm auth:generate       # after changing Better Auth options: regenerate auth tables (ADR-027)
pnpm db:generate         # after changing packages/db/src/schema: write a new versioned migration
```

Migrations live in `packages/db/drizzle/` and are committed. They are forward-only: there is no `push` or reset command for the dev database, and the runner refuses a non-local database unless `NODE_ENV=production` (the single Railway migrator at Gate C/D). Current migrations: `0000_better_auth`, `0001_profiles_rulesets`, `0002_seed_manual_core_ruleset`.

### Quality gates (P0-06)

```powershell
pnpm format:check        # Prettier
pnpm lint                # ESLint: strict TS, no `any`, no import cycles, no DB imports in browser code
pnpm typecheck           # every package + tests/
pnpm test                # unit tests (no services)
pnpm test:integration    # real PostgreSQL + SeaweedFS, test environment only
pnpm test:e2e            # builds both apps, starts them, runs Playwright (Chromium) smoke tests
```

One-time browser install for E2E: `pnpm exec playwright install chromium`. E2E uses the dev env (`apps/game-api/.env.local`); stop any `pnpm dev` on ports 3000/4000 first or Playwright reuses it.

CI (`.github/workflows/ci.yml`) runs the same commands on Linux with throwaway credentials and no repository secrets. It cannot run until the owner-approved Git promotion (Gate B).

### Game login keys (Phase 1)

`pnpm services:bootstrap` creates an Ed25519 key for game-access tokens (private key on web only; game-api gets the public key). To rotate it:

```powershell
pnpm keys:rotate         # new key signs; the previous key stays trusted (verify-only) on game-api
# restart web and game-api, wait at least 5 minutes (old tokens expire), then:
pnpm keys:retire         # stop trusting the previous key; restart game-api
```

The browser keeps game tokens in memory only (never storage, cookies or URLs) and refreshes them a minute before they expire.

### Uploaded images (T2.25)

Map and token images are uploaded straight to the private local store and verified by the server before they are usable. Abandoned uploads (started, never finished) can be reviewed and removed:

```powershell
pnpm uploads:cleanup               # report only
pnpm uploads:cleanup -- --apply    # delete their files and mark them expired
```

### Persistence drill (T1.20)

Proves saved campaigns survive a PostgreSQL restart. It uses only the disposable test database.

```powershell
pnpm drill:persistence seed      # act out a short session; save what every test user sees
# restart PostgreSQL (admin shell): Restart-Service postgresql-x64-17
pnpm drill:persistence verify    # PASS only if PostgreSQL really restarted AND every view is identical
pnpm drill:persistence cleanup   # remove the drill's rows and file
```

### Backup and restore (P0-07)

```powershell
pnpm backup              # dev database + dev files -> C:\vtt-data\backups\<timestamp>-vtt_dev
pnpm backups:list
pnpm restore:latest      # into the isolated vtt_restore + vtt-local-restore, then verify + reconcile
```

Restores never target dev data. Targets, retention and the manual owner-approved procedure for replacing dev data are in [`docs/LOCAL_RECOVERY.md`](docs/LOCAL_RECOVERY.md).

## Local services (P0-03)

| Service | How it runs | Address | Notes |
|---|---|---|---|
| PostgreSQL 17 | Windows service `postgresql-x64-17` (auto-start) | `127.0.0.1:5432` | Status only from our scripts; start/stop needs an admin shell |
| SeaweedFS 4.52 | Background process via `pnpm services:start` / `services:stop` | S3 at `127.0.0.1:8333` | Data in `C:\vtt-data\seaweedfs`, logs in `C:\vtt-data\logs` |
| Mailpit 1.33 | Background process via `pnpm services:start` / `services:stop` | SMTP `127.0.0.1:1025`, inbox `http://127.0.0.1:8025` | Loopback only, Host-header allowlist, 7-day retention; data in `C:\vtt-data\mailpit` |

| Environment | Database / role | Bucket | May be reset? |
|---|---|---|---|
| dev (working data) | `vtt_dev` / `vtt_dev_app` | `vtt-local-dev` | **Never** by any script |
| test (disposable) | `vtt_test` / `vtt_test_app` | `vtt-local-test` | Yes: `pnpm services:reset-test` |
| restore (disposable) | `vtt_restore` / `vtt_restore_app` | `vtt-local-restore` | Yes: overwritten by every restore |

Security properties (verified by `pnpm test:integration`): each app role can connect only to its own database and has no superuser/createdb/createrole rights; each S3 key is scoped to one bucket; there is no anonymous S3 identity, and the filer/volume HTTP ports require signed JWTs, so files cannot be read around S3 auth; all listeners are loopback-only. Secrets are generated once into `C:\vtt-data\secrets\local-services.json`; the only copies inside the repo folder are the git-ignored `apps/game-api/.env.local` / `.env.test.local`. Outside `NODE_ENV=production` the API refuses to start if `DATABASE_URL` or `S3_ENDPOINT` is not on this machine.

## Repository layout

```text
apps/web          Next.js UI + Better Auth            (P0-02)
apps/game-api     Fastify + Socket.IO authoritative API (P0-02)
packages/db       Drizzle schema, migrations, runner    (P0-05)
packages/shared   Shared Zod contracts and types
docs/             Focused design notes
reference/        Owner reference material — git-ignored, never committed
*.md (root)       The 19 authoritative specs + IMPLEMENTATION_PLAN.md
```

## Configuration, origins and cookies (P0-04)

- **Template:** `.env.example` (placeholders only) documents every variable, which app reads it, and whether it is `[server]`-only or `[public]` (browser-visible). A unit test fails if it falls out of sync with the API's config schema or gains a real-looking secret.
- **Fail fast:** the API exits on startup with the *names* of missing/malformed variables, never their values. Outside production it also refuses a non-local `DATABASE_URL`, `S3_ENDPOINT` or `WEB_ORIGIN`; in production `WEB_ORIGIN` must be `https://`.
- **One local origin:** open the app at **`http://localhost:3000`**. The API's CORS allows exactly that origin (not `127.0.0.1:3000`), with no credentialed CORS; auth to the API will be a bearer token, not cookies.
- **Headers:** web pages send `nosniff`, `X-Frame-Options: DENY`, a strict referrer policy and a permissions policy; API responses send `nosniff` and `Cache-Control: private, no-store`.
- **Cookie/session defaults for Better Auth (implemented in P0-05/Phase 1):** session cookie HttpOnly, `SameSite=Lax`, host-only (no `Domain`), never in localStorage; `BETTER_AUTH_URL` = the web origin; `Secure` comes from the https origin at Gate C (plain http locally); cookie caching off for game-token issuance. Game-access JWTs are kept in memory only.
- **Later, hosted (Gate C, not now):** HTTPS/WSS public domains, `WEB_ORIGIN`/`BETTER_AUTH_URL` set to those https origins in Railway variables, Fastify `trustProxy` for Railway's proxy, and a full Content-Security-Policy once script/connect sources are known.

## Data safety

Never delete the development database or the SeaweedFS data folder without explicit approval. Only the disposable `vtt_test` database and `vtt-local-test` bucket may be reset (`pnpm services:reset-test`, which connects as the test role and cannot reach dev data).
