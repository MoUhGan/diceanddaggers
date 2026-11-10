# Local backup and recovery (Phase 0, P0-07)

> **Scope:** the local development machine only (Phases 0–7 and Gate A). Hosted Railway recovery is a separate Gate C/D task; nothing here is evidence about Railway.
> **Status:** targets below are **proposed defaults** for owner review (T0.33). The tooling and drill they describe were run and verified on 2026-11-10 (see `TASKS.md` T0.34–T0.37).

## 1. What holds the data

| Data | Lives in | Survives stop/restart? | Notes |
|---|---|---|---|
| Database (dev) | PostgreSQL 17 service, database `vtt_dev` | Yes | Windows service data directory (PostgreSQL install) |
| Files (dev) | SeaweedFS, bucket `vtt-local-dev`, data in `C:\vtt-data\seaweedfs` | Yes | Folder restricted to owner, Administrators, SYSTEM |
| Test data | `vtt_test` + `vtt-local-test` | Yes, but disposable | Reset freely by tests and `pnpm services:reset-test` |
| Restore target | `vtt_restore` + `vtt-local-restore` | Yes, but disposable | Overwritten by every restore |
| Backups | `C:\vtt-data\backups\<timestamp>-<db>\` | Yes | Restricted folder; contain account data (password hashes) — treat as secret |
| Secrets | `C:\vtt-data\secrets\` | Yes | Not included in backups; regenerate with `pnpm services:bootstrap` if lost |

A database backup does **not** contain file bytes. Every backup therefore has two halves — `database.dump` (pg_dump custom format) and `objects/*.bin` — tied together by `manifest.json` (table row counts, object keys, sizes, SHA-256 of every file).

## 2. Commands

```powershell
pnpm backup            # dev  -> C:\vtt-data\backups\<timestamp>-vtt_dev
pnpm backup:test       # test -> C:\vtt-data\backups\<timestamp>-vtt_test
pnpm backups:list
pnpm restore:latest    # newest backup -> vtt_restore + vtt-local-restore, then verify + reconcile
pnpm restore <folder>  # a specific backup -> the restore target
```

`restore` verifies every checksum **before** touching the target, refuses any target that is not a local `*_restore` database and `*-restore` bucket, compares row counts and object checksums afterwards, and prints a reconciliation report (missing / mismatched / unreferenced objects). Reconciliation never deletes anything.

## 3. Proposed recovery targets (owner to confirm)

| Item | Proposed default | Reasoning |
|---|---|---|
| Backup frequency | Before every migration, dependency upgrade or risky change, and at least weekly while real campaign data exists | Manual and cheap (< 1 s today); no background job needed for one developer |
| Recovery point (RPO) | Loss of at most the work since the last backup (≤ 1 week) | Local dev data is mostly synthetic until game nights begin |
| Recovery time (RTO) | ≤ 15 minutes to a verified copy in the restore target | Measured: dev backup 0.56 s, restore + verify seconds |
| Retention | Keep the newest 10 backups plus every pre-migration backup; prune by hand | No automatic deletion (data-loss risk outweighs disk cost) |
| Off-machine copy | Copy `C:\vtt-data\backups` to an external drive or encrypted cloud folder of the owner's choice before game nights | Backups sit on the same disk as the data; they do not protect against disk loss or theft |
| Restore drill | `pnpm test:integration` runs the full drill every time; owner-run `pnpm backup` + `pnpm restore:latest` monthly | Proves backups are actually restorable, not just present |
| Responsibility | Owner decides when to restore; Claude never restores over dev data | Matches CLAUDE.md §8 (no destructive actions without informed approval) |

## 4. Replacing the dev database from a backup (manual, owner-approved only)

There is deliberately no command for this. If dev data is damaged:

1. Stop the apps. Run `pnpm backup` first so the damaged state is also kept.
2. Run `pnpm restore <folder>` and inspect the result in `vtt_restore` / `vtt-local-restore` (counts, reconciliation).
3. Only after the owner confirms, swap the data into dev in an elevated session: restore the dump into `vtt_dev` (`pg_restore --clean --if-exists --no-owner --no-privileges` as `vtt_dev_app`) and copy the objects into `vtt-local-dev` with the dev key. Then run `pnpm db:migrate` and `pnpm services:status`.
4. Record what was restored, from which backup, and why in `CHANGELOG.md`.

## 5. Known limits

- Objects are read into memory one at a time during backup/restore — fine for the planned 25 MiB maximum file size; revisit if larger files are allowed.
- Until Phase 2 adds the `assets` table, reconciliation has no DB references for dev, so every object reports as "unreferenced". The drill uses a test-only reference table to exercise missing / mismatched / orphan detection.
- `pg_dump`/`pg_restore` must match the server major version (17). CI installs the matching client.

## 6. Questions for Phase 8 (Railway, Gate C) — not current services

- Which Railway plan features are actually available for PostgreSQL backups and point-in-time recovery, with what retention and cost?
- How will bucket objects be exported, given Railway Buckets currently have no versioning, lifecycle rules or object lock?
- Where does the off-platform copy live, who can read it, and how is it encrypted?
- Rehearse: restore the database into a **new** isolated service and the files into a separate bucket, reconcile, and record the evidence before production.
