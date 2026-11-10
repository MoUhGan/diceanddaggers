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
| SeaweedFS (S3-compatible) | 4.52 | GitHub release `windows_amd64.zip` → `C:\vtt-data\bin\seaweedfs` (MinIO binaries are no longer distributed — ADR-026). Start/stop scripts arrive in P0-03. |

## Getting started

```powershell
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
```

Further commands (`dev`, `db:migrate`, `test:integration`, `test:e2e`, `build`, local service start/stop, backup/restore) are added by their Phase 0 work packages and documented here when they actually work.

## Repository layout

```text
apps/web          Next.js UI + Better Auth            (P0-02)
apps/game-api     Fastify + Socket.IO authoritative API (P0-02)
packages/db       Drizzle schema + migrations           (P0-05)
packages/shared   Shared Zod contracts and types
docs/             Focused design notes
reference/        Owner reference material — git-ignored, never committed
*.md (root)       The 19 authoritative specs + IMPLEMENTATION_PLAN.md
```

## Data safety

Never delete the development database or MinIO data folder without explicit approval. Only the disposable `vtt_test` database and test bucket may be reset.
