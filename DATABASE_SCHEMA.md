# Custom D&D VTT — PostgreSQL Database Schema

> **Status:** Domain schema specification, v1.1 — local-first aligned; no implementation or migration claimed complete  
> **Prepared:** 2026-11-09  
> **Development database:** PostgreSQL in local local service scripts (`pnpm services:*`) (development and disposable test instances)  
> **Final hosted database:** Railway PostgreSQL (isolated staging and production; **only after owner approval at Phase 8**)  
> **Asset storage:** Local private S3-compatible store (SeaweedFS locally, ADR-026) during development → separate Railway private Buckets after approved release  
> **ORM / migration approach:** Drizzle ORM + Drizzle Kit; **same committed migrations** for local and Railway  
> **Authentication:** Better Auth (generates its own tables)  
> **Release order:** Local build/test → approved remote Git push → approved Railway staging → approved Railway production  
> **Companion documents:** [`MASTER_PLAN.md`](./MASTER_PLAN.md) · [`PHASES.md`](./PHASES.md) · [`TASKS.md`](./TASKS.md) · [`CLAUDE.md`](./CLAUDE.md) · [`RAILWAY_DEPLOYMENT.md`](./RAILWAY_DEPLOYMENT.md)  
> **Provider constraint:** **No Supabase** database, auth, storage, SDK, or realtime dependencies

## 0. Purpose and how to implement

This is a **Claude implementation specification**, not an instruction to create all tables in milestone M0. Implement tables incrementally in the milestone where they become necessary, using committed, versioned Drizzle migrations. Sections 3–8 define the target relational model; section 9 supplies a foundational SQL reference. The source of truth for implemented schema in **every environment** will be the **same versioned migrations** in `packages/db`, not a hand-edited production database.

**Development timing:** All schema design, coding, migrations, fixture loading, automated tests, and recovery rehearsals in Phases 0–7 are performed against **local PostgreSQL**. Phase 8 starts with a local release candidate and approval Gate A. Only afterward may Claude push to a Git remote (Gate B), provision/migrate Railway **staging** (Gate C), and provision/migrate Railway **production** (Gate D), each under the explicit approvals in `PHASES.md` and `RAILWAY_DEPLOYMENT.md`. Railway is the final database provider, **not** the default local development connection.

**Rules**

1. **Local development:** local PostgreSQL stores durable game state, and a local private S3-compatible store holds map/token/handout bytes. **Final deployment only:** separate Railway PostgreSQL and private Railway Buckets store that same logical data in staging and production. Preserve one schema and one asset-storage abstraction; never use Supabase.
2. Better Auth owns auth-related `user`, `session`, `account`, verification, and any configured plugin tables. **Generate its schema from the chosen adapter; do not manually overwrite it.** The app's `profiles.auth_user_id` maps to the generated user ID.
3. All client access goes through an authorized server API/game server. No public Postgres credentials, no direct browser DB queries.
4. Every campaign-scoped data access filters by `campaign_id` **and** active membership/role, with ownership/visibility checks where applicable. Never rely on UI hiding or client-supplied `campaign_id` alone.
5. Primary keys are UUIDs (`gen_random_uuid()`) for game-domain tables. Better Auth IDs stay whatever type its generated schema uses; use an `auth_user_id text` mapping only if the generated adapter actually uses text IDs.
6. Timestamps are `timestamptz` in UTC. Store game-world time separately as structured campaign data.
7. Explicit columns cover frequently filtered gameplay facts; `jsonb` covers evolving ruleset-specific fields, shapes, and rich-text documents. JSON never replaces FK, ownership, or monetary consistency checks.
8. Do not embed raw asset bytes, voice/video, passwords, session tokens, invitation codes, or API secrets into domain tables.
9. Use optimistic `version`/`state_version` and **transactions** for authoritative game mutations, inventory transfers, damage/HP, invitation redemption, and initiative advances.
10. `DELETE` of a campaign is soft-delete first with a recovery window and a controlled cleanup job; DB backups are a separate operational system, not an application table.

### 0.1 Environment and data-boundary contract

| Environment | PostgreSQL target | Asset bytes | May contain real player data? | When allowed |
|---|---|---|---|---|
| Local development | local PostgreSQL, persisted data folder | Local private S3-compatible bucket / data folder | Only owner-approved local data | Phases 0–7 and Phase 8 Gate A |
| Local automated tests | Separate disposable PostgreSQL database/container | Separate disposable local bucket | **No**; use deterministic synthetic fixtures | Every local phase |
| Railway staging | **Railway PostgreSQL, staging only** | **Railway private staging Bucket** | Prefer synthetic data; no production copy by default | Phase 8 Gate C after Gate B approval |
| Railway production | **Independent Railway PostgreSQL** | **Independent Railway private production Bucket** | Yes, after launch | Phase 8 Gate D after Gate C approval |

- **PostgreSQL major version: 17** locally (ADR-026/ADR-039); confirm Railway runs a compatible major at Gate C.
- Keep **database major versions** and required extensions compatible between the local PostgreSQL service and the selected Railway PostgreSQL image. Verify the hosted versions at Gate C; never assume them in advance.
- Define a single server-only `DATABASE_URL` contract for the game API and auth adapter. During local work, resolve it **only to local PostgreSQL**. At Railway, configure separate protected values per environment using Railway service references/runtime configuration. Do **not** commit live URLs or connect local processes to hosted databases.
- Example placeholders only (the definitive setup and variable names are in `RAILWAY_DEPLOYMENT.md`):

  ```dotenv
  # Ignored local .env; illustrative placeholders, NOT live credentials
  DATABASE_URL=postgresql://LOCAL_USER:LOCAL_PASSWORD@127.0.0.1:5432/vtt_dev
  S3_ENDPOINT=http://127.0.0.1:8333
  S3_BUCKET=vtt-local-dev
  S3_ACCESS_KEY_ID=LOCAL_ONLY_KEY
  S3_SECRET_ACCESS_KEY=LOCAL_ONLY_SECRET
  ```

- The client receives neither `DATABASE_URL` nor DB, S3, Better Auth or signing secrets. Configure separate local dev/test database and bucket names; never point tests at developer or production data. Use persistent volumes for local *working* data and disposable volumes/databases for tests.
- Keep `assets.bucket` and `assets.object_key` as **logical metadata**, not environment-specific permanent URLs. The same schema works locally and on Railway, but the bytes must be copied/verified **separately and only when a migration is explicitly approved**. A schema migration does not itself transfer player files or database rows from local to Railway.
- Local data is **not automatically promoted** to staging or production. Default deployment initializes a clean database, applies the reviewed migrations, and seeds only permitted reference data. If the owner later requests a campaign-data migration, prepare a separate documented, approved export/import with secret-scrubbing, ownership checks, object copying, row counts, and rollback plan.
- Use locally generated synthetic fixture accounts, characters, maps, invites and campaign events for integration tests. Do not mark a hosted migration or hosted restore as verified based solely on local results.

### 0.2 Schema authority and migration safety

- Use the schema defined below without dropping or renaming any existing target table or relationship merely to simplify the local-first transition. The environment change affects **connections, operations and timing**, not the relational model.
- Generate/review Drizzle SQL migrations and commit them with application code. At each phase, apply to (1) a clean disposable local DB and (2) a populated local test DB, confirming rollback/run-forward strategy and preservation of existing campaign data.
- Use `drizzle-kit generate` or the configured migration workflow for versioned changes. Do not use an interactive schema-push/reset shortcut against staging or production; destructive migrations need explicit planning and owner approval.
- Auth tables are generated from the **chosen Better Auth adapter**. Resolve their actual key types before creating `profiles.auth_user_id` FKs. Keep auth migrations and game-schema migrations in a documented consistent order.
- One designated migrator applies migrations **exactly once** per hosted environment after approval, with a pre-migration backup/recovery decision and compatible deploy order. Never run independent concurrent migrations from every app replica.
- **M0–M7 are schema milestones aligned with feature Phases 0–7; M8 is the schema/security and release audit in Phase 8.** Milestone labels are not permission to deploy early. `PHASES.md` and `TASKS.md` govern when work may advance.

## 1. Domain entity relationships

```mermaid
erDiagram
    PROFILES ||--o{ CAMPAIGNS : owns
    PROFILES ||--o{ CAMPAIGN_MEMBERS : joins
    CAMPAIGNS ||--o{ CAMPAIGN_MEMBERS : has
    CAMPAIGNS ||--o{ CAMPAIGN_INVITES : issues
    CAMPAIGNS ||--|| CAMPAIGN_STATE : tracks
    CAMPAIGNS ||--o{ GAME_SESSIONS : records
    CAMPAIGNS ||--o{ SCENES : contains
    SCENES ||--o{ SCENE_LAYERS : includes
    SCENES ||--o{ TOKENS : shows
    SCENES ||--o{ SCENE_WALLS : blocks
    SCENES ||--o{ SCENE_LIGHTS : lights
    SCENES ||--o{ FOG_REGIONS : reveals
    CAMPAIGNS ||--o{ ACTORS : includes
    ACTORS ||--o{ TOKENS : represented_by
    ACTORS ||--o{ ACTOR_ITEMS : holds
    ACTORS ||--o{ ACTOR_SPELLS : knows
    ACTORS ||--o{ ACTOR_CONDITIONS : suffers
    CAMPAIGNS ||--o{ ENCOUNTERS : uses
    ENCOUNTERS ||--o{ ENCOUNTER_COMBATANTS : contains
    CAMPAIGNS ||--o{ CHAT_CHANNELS : owns
    CHAT_CHANNELS ||--o{ CHAT_MESSAGES : contains
    CAMPAIGNS ||--o{ JOURNAL_ENTRIES : documents
    CAMPAIGNS ||--o{ QUESTS : tracks
    QUESTS ||--o{ QUEST_OBJECTIVES : includes
    CAMPAIGNS ||--o{ GAME_EVENTS : records
    CAMPAIGNS ||--o{ GAME_SNAPSHOTS : checkpoints
    CAMPAIGNS ||--o{ ASSETS : stores
```

**Design convention:** table names are `snake_case` and plural. The exact final names of Better Auth tables are generated by Better Auth; do not assume the diagram represents its auth internals.

## 2. Shared data types and conventions

| Concept | Storage | Constraint/meaning |
|---|---|---|
| Domain record ID | `uuid` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| External auth user ID | `text` or generated ID type | Reference generated auth user schema after inspection |
| Campaign ownership | `campaign_id uuid` | Required for all tenant-scoped durable tables, directly or transitively |
| Server state version | `bigint` | Monotonic per campaign; never decremented |
| Audit time | `timestamptz` | UTC, `DEFAULT now()` |
| Role | `text` | `dm`, `co_dm`, `player`, `spectator` |
| Visibility | `text` | `dm`, `party`, `owner`, `custom`, `public` as appropriate per entity |
| Game position | `numeric(12,4)` | Scene/grid units, not raw browser screen pixels |
| Dice/effects/state | `jsonb` | Validated with versioned Zod schema at API boundary |
| Money | `bigint` | Normalized smallest supported coin unit (e.g. copper), avoiding floats |
| Asset URL | Do not store | Derive short-lived signed URLs from authorized `object_key` |

Prefer `text CHECK (...)` for evolving enum values initially instead of a large number of PostgreSQL enum migrations. Use `ON DELETE RESTRICT` for important content parents until the domain's cascade/soft-delete policy is implemented intentionally.

## 3. Core schema: identity, membership, campaigns (M0–M1)

### 3.1 `profiles`

| Column | Type | Details |
|---|---|---|
| `id` | uuid PK | Internal domain user identifier |
| `auth_user_id` | text UNIQUE NOT NULL | Maps to Better Auth generated user; add FK after auth table confirmed |
| `display_name` | text NOT NULL | Sanitized length bounded |
| `avatar_asset_id` | uuid NULL | Optional future relation to managed profile asset |
| `preferences` | jsonb NOT NULL | Accessibility, map UI, dice animations; never permissions |
| `created_at`, `updated_at` | timestamptz | Audit fields |

**Important:** A profile is global, but campaign membership is not. Store role in `campaign_members`, not in `profiles`.

### 3.2 `rulesets`

`id uuid PK`, `slug text UNIQUE`, `name text`, `edition_tag text`, `version text`, `attribution text`, `license_uri text`, `settings_schema jsonb`, `created_at timestamptz`.

Rulesets are versioned and should not be silently overwritten once campaigns depend on them. Campaigns may initially have `ruleset_id = NULL` to support manual play without a chosen edition.

### 3.3 `campaigns`

`id uuid PK`, `owner_profile_id uuid FK profiles`, `ruleset_id uuid NULL FK rulesets`, `name text`, `description text`, `status text CHECK (draft|active|archived)`, `settings jsonb`, `created_at`, `updated_at`, `archived_at NULL`, `deleted_at NULL`, `version bigint NOT NULL DEFAULT 0` (ADR-035: incremented by every update; REST `If-Match` / `412` on mismatch).

The owner must always have an active `dm` membership (enforced in application transaction and integration tests). A campaign belongs to one profile but can have multiple co-DMs.

### 3.4 `campaign_members`

Composite PK `(campaign_id, profile_id)`; columns `role text`, `is_active boolean`, `permissions jsonb`, `joined_at`, `last_seen_at NULL`, `version bigint NOT NULL DEFAULT 0` (ADR-035). FKs to campaign and profile.

Permissions override fine-grained co-DM/spectator grants; **never** interpret arbitrary JSON as an unconditional allow. Add indexes `(profile_id, is_active)` and `(campaign_id, role)`.

### 3.5 `campaign_invites`

`id uuid PK`, `campaign_id FK`, `created_by_profile_id FK`, `token_hash text UNIQUE`, `invited_role text`, `expires_at`, `max_uses int`, `uses_count int DEFAULT 0`, `revoked_at NULL`, `created_at`.

- Store **hash of a cryptographically random invite secret**, not the secret itself.
- Redeem within a single transaction using `SELECT ... FOR UPDATE`; reject expired, revoked, used-up codes; increment `uses_count` and create/activate membership atomically.
- Default invitation role `player`; grant co-DM/spectator only if creator is permitted to invite those roles.

### 3.6 `campaign_state`

`campaign_id uuid PK`, `active_scene_id uuid NULL`, `active_game_session_id uuid NULL`, `active_encounter_id uuid NULL`, `state_version bigint DEFAULT 0`, `updated_at`.

Persist the *current pointer* here. Actual scenes, combats, and events live in their own tables. Some FKs are added after referenced tables exist to avoid migration-order cycles.

### 3.7 `game_sessions`

`id uuid PK`, `campaign_id FK`, `session_number int NULL`, `title text`, `status text` (`planned|live|ended`), `started_at NULL`, `ended_at NULL`, `summary text`, `dm_private_notes jsonb`, `created_by_profile_id FK`, `created_at`, `updated_at`.

This is a tabletop **game session**, not an authentication session. Index `(campaign_id, started_at DESC)`; enforce a partial unique constraint for non-null session numbers if numbering is used.

### 3.7a Implemented Phase 1 constraints (migration `0003_phase1_campaigns`)

Database-level guards for rules stated elsewhere in the specs:

- `campaigns`: name 1–120 characters, description ≤ 5000, status `draft|active|archived` (default `draft`), `version ≥ 0`; owner and ruleset FKs `ON DELETE RESTRICT`.
- `campaign_members`: role `dm|co_dm|player|spectator`; **at most one `dm` per campaign** (partial unique index — the protected owner, AUTH §5.1); co-DMs use `co_dm`.
- `campaign_invites`: `token_hash` must be 64 lowercase hex characters (a SHA-256, never a raw code) and unique; `invited_role` cannot be `dm`; `max_uses` 1–50; `0 ≤ uses_count ≤ max_uses`.
- `campaign_state`: one row per campaign; `state_version ≥ 0`; scene/session/encounter pointers stay FK-less until their tables exist.
- `http_idempotency_keys`: unique `(profile_id, route_key, idempotency_key)`; `request_hash` is hex SHA-256; default expiry 24 h.
- `audit_log`: `outcome` `success|denied|error`; `action` is dotted lowercase (`invite.create`).
- Every FK uses `ON DELETE RESTRICT`: campaigns and profiles are soft-deleted, never cascade-deleted.

### 3.8 `http_idempotency_keys` (Phase 1, ADR-034)

Retry protection for non-idempotent REST operations that require an `Idempotency-Key` (campaign create, invite create/redeem, upload intent, session create). Separate from `command_receipts`, which serves realtime commands.

`id uuid PK`, `profile_id uuid FK profiles`, `route_key text` (e.g. `POST /api/campaigns`), `idempotency_key uuid`, `request_hash text` (SHA-256 of the canonical body), `status text CHECK (in_progress|completed|failed)`, `response_status int NULL`, `response_json jsonb NULL`, `created_at`, `expires_at` (default now() + 24 h); UNIQUE `(profile_id, route_key, idempotency_key)`; index `(expires_at)`.

- Same key + same body → replay the stored response. Same key + different body → `422 IDEMPOTENCY_KEY_REUSED`. Concurrent duplicates serialize on the unique constraint.
- `response_json` **never** stores secrets: an invite-create replay returns metadata with `codeUnavailable: true` (`API_CONTRACTS.md` §5.9).
- Expired rows are removed by a dry-run-by-default cleanup task.

### 3.9 `audit_log` (Phase 1, ADR-036)

Append-only record of account, membership and security events (`AUTH_AND_PERMISSIONS.md` §12). Gameplay history stays in `game_events`.

`id uuid PK`, `occurred_at timestamptz`, `actor_profile_id uuid NULL FK profiles` (NULL for anonymous/failed attempts), `campaign_id uuid NULL FK campaigns`, `action text` (e.g. `invite.create`, `member.role_change`), `target_type text NULL`, `target_id text NULL`, `outcome text CHECK (success|denied|error)`, `request_id uuid NULL`, `metadata jsonb` (safe facts only — never codes, tokens or bodies); indexes `(campaign_id, occurred_at DESC)`, `(actor_profile_id, occurred_at DESC)`.

No UPDATE or DELETE paths exist in the application. Visible to the owning DM for their own campaign only. Proposed retention: 1 year (confirm with NEW-G).

## 4. Maps, assets, realtime-visible scene state (M2, M3, M5, M6, M7)

### 4.1 `assets`

`id uuid PK`, `campaign_id FK`, `uploaded_by_profile_id FK`, `kind text` (`map|token|portrait|handout|prop|other`), `bucket text`, `object_key text UNIQUE`, `mime_type text`, `byte_size bigint`, `checksum_sha256 text NULL`, `image_width int NULL`, `image_height int NULL`, `metadata jsonb`, `created_at`, `deleted_at NULL`.

**Never store signed URLs.** A backend endpoint grants access only after checking the caller may view the underlying campaign object. Prevent arbitrary user-supplied S3 keys and validate uploads. **Both the local S3-compatible bucket and later Railway Buckets must be private**; browser reads use time-limited signed URLs or a checked backend proxy. Confirm equivalent access behavior in staging before production.

### 4.2 `scenes`

`id uuid PK`, `campaign_id FK`, `name text`, `background_asset_id uuid NULL FK assets`, `grid_type text` (`square|hex`), `hex_orientation text NULL` (`pointy|flat`), `grid_cell_px numeric`, `grid_offset_x numeric`, `grid_offset_y numeric`, `width_px int`, `height_px int`, `grid_units_per_cell numeric`, `grid_unit_label text`, `settings jsonb`, `sort_order int`, `is_archived boolean`, `version bigint`, `created_at`, `updated_at`.

Map image dimensions are distinct from scene/grid logical units. Grid alignment is saved; the UI does not infer it differently per client. Hex snapping uses axial/cube coordinates derived from canonical scene transform.

### 4.3 `scene_layers`

`id uuid PK`, `scene_id FK scenes`, `layer_key text` (`background|terrain|objects|tokens|effects|drawings|gm`), `sort_order int`, `default_visibility text` (`party|dm`), `is_locked boolean`, `settings jsonb`; `UNIQUE(scene_id, layer_key)` for built-in layers. Custom layers may use unique names.

### 4.3a Implemented in migration `0004_phase2_assets_scenes` (T2.24, 2026-11-11)

- **Tables:** `game_sessions` (table only, ADR-045; adds `version`), `assets`, `asset_upload_intents` (ADR-043), `scenes`, `scene_layers`, simple `scene_objects` (ADR-044).
- **Same-campaign composite foreign keys:**
  - `scenes(background_asset_id, campaign_id) → assets(id, campaign_id)`
  - `scene_layers(scene_id, campaign_id) → scenes(id, campaign_id)`. **`scene_layers.campaign_id` is added** (not in §4.3) so tokens and objects can be tied to the same campaign and scene.
  - `scene_objects`: scene, layer and asset, with layer tied via `(layer_id, scene_id) → scene_layers(id, scene_id)`.
  - `asset_upload_intents(confirmed_asset_id, campaign_id) → assets`.
  - `campaign_state(active_scene_id | active_game_session_id, campaign_id) → scenes | game_sessions`.
- **Checks:**
  - `assets`: kind and MIME allowlists (PNG/JPEG/WebP/PDF only); positive sizes and dimensions; hex SHA-256; **object key must start with `campaigns/<own campaign_id>/`**.
  - `asset_upload_intents`: status `pending|confirmed|expired|failed|cancelled`, with **confirmed ⇔ asset set**; one intent per `(profile, idempotency_key)`.
  - `scenes`: `hex_orientation` present exactly when `grid_type = 'hex'`; positive sizes, cell size and units; name 1–120, unit label 1–16.
  - `scene_layers`: unique `(scene_id, layer_key)`; key format `^[a-z][a-z0-9_]{0,31}# Custom D&D VTT — PostgreSQL Database Schema

> **Status:** Domain schema specification, v1.1 — local-first aligned; no implementation or migration claimed complete  
> **Prepared:** 2026-11-09  
> **Development database:** PostgreSQL in local local service scripts (`pnpm services:*`) (development and disposable test instances)  
> **Final hosted database:** Railway PostgreSQL (isolated staging and production; **only after owner approval at Phase 8**)  
> **Asset storage:** Local private S3-compatible store (SeaweedFS locally, ADR-026) during development → separate Railway private Buckets after approved release  
> **ORM / migration approach:** Drizzle ORM + Drizzle Kit; **same committed migrations** for local and Railway  
> **Authentication:** Better Auth (generates its own tables)  
> **Release order:** Local build/test → approved remote Git push → approved Railway staging → approved Railway production  
> **Companion documents:** [`MASTER_PLAN.md`](./MASTER_PLAN.md) · [`PHASES.md`](./PHASES.md) · [`TASKS.md`](./TASKS.md) · [`CLAUDE.md`](./CLAUDE.md) · [`RAILWAY_DEPLOYMENT.md`](./RAILWAY_DEPLOYMENT.md)  
> **Provider constraint:** **No Supabase** database, auth, storage, SDK, or realtime dependencies

## 0. Purpose and how to implement

This is a **Claude implementation specification**, not an instruction to create all tables in milestone M0. Implement tables incrementally in the milestone where they become necessary, using committed, versioned Drizzle migrations. Sections 3–8 define the target relational model; section 9 supplies a foundational SQL reference. The source of truth for implemented schema in **every environment** will be the **same versioned migrations** in `packages/db`, not a hand-edited production database.

**Development timing:** All schema design, coding, migrations, fixture loading, automated tests, and recovery rehearsals in Phases 0–7 are performed against **local PostgreSQL**. Phase 8 starts with a local release candidate and approval Gate A. Only afterward may Claude push to a Git remote (Gate B), provision/migrate Railway **staging** (Gate C), and provision/migrate Railway **production** (Gate D), each under the explicit approvals in `PHASES.md` and `RAILWAY_DEPLOYMENT.md`. Railway is the final database provider, **not** the default local development connection.

**Rules**

1. **Local development:** local PostgreSQL stores durable game state, and a local private S3-compatible store holds map/token/handout bytes. **Final deployment only:** separate Railway PostgreSQL and private Railway Buckets store that same logical data in staging and production. Preserve one schema and one asset-storage abstraction; never use Supabase.
2. Better Auth owns auth-related `user`, `session`, `account`, verification, and any configured plugin tables. **Generate its schema from the chosen adapter; do not manually overwrite it.** The app's `profiles.auth_user_id` maps to the generated user ID.
3. All client access goes through an authorized server API/game server. No public Postgres credentials, no direct browser DB queries.
4. Every campaign-scoped data access filters by `campaign_id` **and** active membership/role, with ownership/visibility checks where applicable. Never rely on UI hiding or client-supplied `campaign_id` alone.
5. Primary keys are UUIDs (`gen_random_uuid()`) for game-domain tables. Better Auth IDs stay whatever type its generated schema uses; use an `auth_user_id text` mapping only if the generated adapter actually uses text IDs.
6. Timestamps are `timestamptz` in UTC. Store game-world time separately as structured campaign data.
7. Explicit columns cover frequently filtered gameplay facts; `jsonb` covers evolving ruleset-specific fields, shapes, and rich-text documents. JSON never replaces FK, ownership, or monetary consistency checks.
8. Do not embed raw asset bytes, voice/video, passwords, session tokens, invitation codes, or API secrets into domain tables.
9. Use optimistic `version`/`state_version` and **transactions** for authoritative game mutations, inventory transfers, damage/HP, invitation redemption, and initiative advances.
10. `DELETE` of a campaign is soft-delete first with a recovery window and a controlled cleanup job; DB backups are a separate operational system, not an application table.

### 0.1 Environment and data-boundary contract

| Environment | PostgreSQL target | Asset bytes | May contain real player data? | When allowed |
|---|---|---|---|---|
| Local development | local PostgreSQL, persisted data folder | Local private S3-compatible bucket / data folder | Only owner-approved local data | Phases 0–7 and Phase 8 Gate A |
| Local automated tests | Separate disposable PostgreSQL database/container | Separate disposable local bucket | **No**; use deterministic synthetic fixtures | Every local phase |
| Railway staging | **Railway PostgreSQL, staging only** | **Railway private staging Bucket** | Prefer synthetic data; no production copy by default | Phase 8 Gate C after Gate B approval |
| Railway production | **Independent Railway PostgreSQL** | **Independent Railway private production Bucket** | Yes, after launch | Phase 8 Gate D after Gate C approval |

- **PostgreSQL major version: 17** locally (ADR-026/ADR-039); confirm Railway runs a compatible major at Gate C.
- Keep **database major versions** and required extensions compatible between the local PostgreSQL service and the selected Railway PostgreSQL image. Verify the hosted versions at Gate C; never assume them in advance.
- Define a single server-only `DATABASE_URL` contract for the game API and auth adapter. During local work, resolve it **only to local PostgreSQL**. At Railway, configure separate protected values per environment using Railway service references/runtime configuration. Do **not** commit live URLs or connect local processes to hosted databases.
- Example placeholders only (the definitive setup and variable names are in `RAILWAY_DEPLOYMENT.md`):

  ```dotenv
  # Ignored local .env; illustrative placeholders, NOT live credentials
  DATABASE_URL=postgresql://LOCAL_USER:LOCAL_PASSWORD@127.0.0.1:5432/vtt_dev
  S3_ENDPOINT=http://127.0.0.1:8333
  S3_BUCKET=vtt-local-dev
  S3_ACCESS_KEY_ID=LOCAL_ONLY_KEY
  S3_SECRET_ACCESS_KEY=LOCAL_ONLY_SECRET
  ```

- The client receives neither `DATABASE_URL` nor DB, S3, Better Auth or signing secrets. Configure separate local dev/test database and bucket names; never point tests at developer or production data. Use persistent volumes for local *working* data and disposable volumes/databases for tests.
- Keep `assets.bucket` and `assets.object_key` as **logical metadata**, not environment-specific permanent URLs. The same schema works locally and on Railway, but the bytes must be copied/verified **separately and only when a migration is explicitly approved**. A schema migration does not itself transfer player files or database rows from local to Railway.
- Local data is **not automatically promoted** to staging or production. Default deployment initializes a clean database, applies the reviewed migrations, and seeds only permitted reference data. If the owner later requests a campaign-data migration, prepare a separate documented, approved export/import with secret-scrubbing, ownership checks, object copying, row counts, and rollback plan.
- Use locally generated synthetic fixture accounts, characters, maps, invites and campaign events for integration tests. Do not mark a hosted migration or hosted restore as verified based solely on local results.

### 0.2 Schema authority and migration safety

- Use the schema defined below without dropping or renaming any existing target table or relationship merely to simplify the local-first transition. The environment change affects **connections, operations and timing**, not the relational model.
- Generate/review Drizzle SQL migrations and commit them with application code. At each phase, apply to (1) a clean disposable local DB and (2) a populated local test DB, confirming rollback/run-forward strategy and preservation of existing campaign data.
- Use `drizzle-kit generate` or the configured migration workflow for versioned changes. Do not use an interactive schema-push/reset shortcut against staging or production; destructive migrations need explicit planning and owner approval.
- Auth tables are generated from the **chosen Better Auth adapter**. Resolve their actual key types before creating `profiles.auth_user_id` FKs. Keep auth migrations and game-schema migrations in a documented consistent order.
- One designated migrator applies migrations **exactly once** per hosted environment after approval, with a pre-migration backup/recovery decision and compatible deploy order. Never run independent concurrent migrations from every app replica.
- **M0–M7 are schema milestones aligned with feature Phases 0–7; M8 is the schema/security and release audit in Phase 8.** Milestone labels are not permission to deploy early. `PHASES.md` and `TASKS.md` govern when work may advance.

## 1. Domain entity relationships

```mermaid
erDiagram
    PROFILES ||--o{ CAMPAIGNS : owns
    PROFILES ||--o{ CAMPAIGN_MEMBERS : joins
    CAMPAIGNS ||--o{ CAMPAIGN_MEMBERS : has
    CAMPAIGNS ||--o{ CAMPAIGN_INVITES : issues
    CAMPAIGNS ||--|| CAMPAIGN_STATE : tracks
    CAMPAIGNS ||--o{ GAME_SESSIONS : records
    CAMPAIGNS ||--o{ SCENES : contains
    SCENES ||--o{ SCENE_LAYERS : includes
    SCENES ||--o{ TOKENS : shows
    SCENES ||--o{ SCENE_WALLS : blocks
    SCENES ||--o{ SCENE_LIGHTS : lights
    SCENES ||--o{ FOG_REGIONS : reveals
    CAMPAIGNS ||--o{ ACTORS : includes
    ACTORS ||--o{ TOKENS : represented_by
    ACTORS ||--o{ ACTOR_ITEMS : holds
    ACTORS ||--o{ ACTOR_SPELLS : knows
    ACTORS ||--o{ ACTOR_CONDITIONS : suffers
    CAMPAIGNS ||--o{ ENCOUNTERS : uses
    ENCOUNTERS ||--o{ ENCOUNTER_COMBATANTS : contains
    CAMPAIGNS ||--o{ CHAT_CHANNELS : owns
    CHAT_CHANNELS ||--o{ CHAT_MESSAGES : contains
    CAMPAIGNS ||--o{ JOURNAL_ENTRIES : documents
    CAMPAIGNS ||--o{ QUESTS : tracks
    QUESTS ||--o{ QUEST_OBJECTIVES : includes
    CAMPAIGNS ||--o{ GAME_EVENTS : records
    CAMPAIGNS ||--o{ GAME_SNAPSHOTS : checkpoints
    CAMPAIGNS ||--o{ ASSETS : stores
```

**Design convention:** table names are `snake_case` and plural. The exact final names of Better Auth tables are generated by Better Auth; do not assume the diagram represents its auth internals.

## 2. Shared data types and conventions

| Concept | Storage | Constraint/meaning |
|---|---|---|
| Domain record ID | `uuid` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| External auth user ID | `text` or generated ID type | Reference generated auth user schema after inspection |
| Campaign ownership | `campaign_id uuid` | Required for all tenant-scoped durable tables, directly or transitively |
| Server state version | `bigint` | Monotonic per campaign; never decremented |
| Audit time | `timestamptz` | UTC, `DEFAULT now()` |
| Role | `text` | `dm`, `co_dm`, `player`, `spectator` |
| Visibility | `text` | `dm`, `party`, `owner`, `custom`, `public` as appropriate per entity |
| Game position | `numeric(12,4)` | Scene/grid units, not raw browser screen pixels |
| Dice/effects/state | `jsonb` | Validated with versioned Zod schema at API boundary |
| Money | `bigint` | Normalized smallest supported coin unit (e.g. copper), avoiding floats |
| Asset URL | Do not store | Derive short-lived signed URLs from authorized `object_key` |

Prefer `text CHECK (...)` for evolving enum values initially instead of a large number of PostgreSQL enum migrations. Use `ON DELETE RESTRICT` for important content parents until the domain's cascade/soft-delete policy is implemented intentionally.

## 3. Core schema: identity, membership, campaigns (M0–M1)

### 3.1 `profiles`

| Column | Type | Details |
|---|---|---|
| `id` | uuid PK | Internal domain user identifier |
| `auth_user_id` | text UNIQUE NOT NULL | Maps to Better Auth generated user; add FK after auth table confirmed |
| `display_name` | text NOT NULL | Sanitized length bounded |
| `avatar_asset_id` | uuid NULL | Optional future relation to managed profile asset |
| `preferences` | jsonb NOT NULL | Accessibility, map UI, dice animations; never permissions |
| `created_at`, `updated_at` | timestamptz | Audit fields |

**Important:** A profile is global, but campaign membership is not. Store role in `campaign_members`, not in `profiles`.

### 3.2 `rulesets`

`id uuid PK`, `slug text UNIQUE`, `name text`, `edition_tag text`, `version text`, `attribution text`, `license_uri text`, `settings_schema jsonb`, `created_at timestamptz`.

Rulesets are versioned and should not be silently overwritten once campaigns depend on them. Campaigns may initially have `ruleset_id = NULL` to support manual play without a chosen edition.

### 3.3 `campaigns`

`id uuid PK`, `owner_profile_id uuid FK profiles`, `ruleset_id uuid NULL FK rulesets`, `name text`, `description text`, `status text CHECK (draft|active|archived)`, `settings jsonb`, `created_at`, `updated_at`, `archived_at NULL`, `deleted_at NULL`, `version bigint NOT NULL DEFAULT 0` (ADR-035: incremented by every update; REST `If-Match` / `412` on mismatch).

The owner must always have an active `dm` membership (enforced in application transaction and integration tests). A campaign belongs to one profile but can have multiple co-DMs.

### 3.4 `campaign_members`

Composite PK `(campaign_id, profile_id)`; columns `role text`, `is_active boolean`, `permissions jsonb`, `joined_at`, `last_seen_at NULL`, `version bigint NOT NULL DEFAULT 0` (ADR-035). FKs to campaign and profile.

Permissions override fine-grained co-DM/spectator grants; **never** interpret arbitrary JSON as an unconditional allow. Add indexes `(profile_id, is_active)` and `(campaign_id, role)`.

### 3.5 `campaign_invites`

`id uuid PK`, `campaign_id FK`, `created_by_profile_id FK`, `token_hash text UNIQUE`, `invited_role text`, `expires_at`, `max_uses int`, `uses_count int DEFAULT 0`, `revoked_at NULL`, `created_at`.

- Store **hash of a cryptographically random invite secret**, not the secret itself.
- Redeem within a single transaction using `SELECT ... FOR UPDATE`; reject expired, revoked, used-up codes; increment `uses_count` and create/activate membership atomically.
- Default invitation role `player`; grant co-DM/spectator only if creator is permitted to invite those roles.

### 3.6 `campaign_state`

`campaign_id uuid PK`, `active_scene_id uuid NULL`, `active_game_session_id uuid NULL`, `active_encounter_id uuid NULL`, `state_version bigint DEFAULT 0`, `updated_at`.

Persist the *current pointer* here. Actual scenes, combats, and events live in their own tables. Some FKs are added after referenced tables exist to avoid migration-order cycles.

### 3.7 `game_sessions`

`id uuid PK`, `campaign_id FK`, `session_number int NULL`, `title text`, `status text` (`planned|live|ended`), `started_at NULL`, `ended_at NULL`, `summary text`, `dm_private_notes jsonb`, `created_by_profile_id FK`, `created_at`, `updated_at`.

This is a tabletop **game session**, not an authentication session. Index `(campaign_id, started_at DESC)`; enforce a partial unique constraint for non-null session numbers if numbering is used.

### 3.7a Implemented Phase 1 constraints (migration `0003_phase1_campaigns`)

Database-level guards for rules stated elsewhere in the specs:

- `campaigns`: name 1–120 characters, description ≤ 5000, status `draft|active|archived` (default `draft`), `version ≥ 0`; owner and ruleset FKs `ON DELETE RESTRICT`.
- `campaign_members`: role `dm|co_dm|player|spectator`; **at most one `dm` per campaign** (partial unique index — the protected owner, AUTH §5.1); co-DMs use `co_dm`.
- `campaign_invites`: `token_hash` must be 64 lowercase hex characters (a SHA-256, never a raw code) and unique; `invited_role` cannot be `dm`; `max_uses` 1–50; `0 ≤ uses_count ≤ max_uses`.
- `campaign_state`: one row per campaign; `state_version ≥ 0`; scene/session/encounter pointers stay FK-less until their tables exist.
- `http_idempotency_keys`: unique `(profile_id, route_key, idempotency_key)`; `request_hash` is hex SHA-256; default expiry 24 h.
- `audit_log`: `outcome` `success|denied|error`; `action` is dotted lowercase (`invite.create`).
- Every FK uses `ON DELETE RESTRICT`: campaigns and profiles are soft-deleted, never cascade-deleted.

### 3.8 `http_idempotency_keys` (Phase 1, ADR-034)

Retry protection for non-idempotent REST operations that require an `Idempotency-Key` (campaign create, invite create/redeem, upload intent, session create). Separate from `command_receipts`, which serves realtime commands.

`id uuid PK`, `profile_id uuid FK profiles`, `route_key text` (e.g. `POST /api/campaigns`), `idempotency_key uuid`, `request_hash text` (SHA-256 of the canonical body), `status text CHECK (in_progress|completed|failed)`, `response_status int NULL`, `response_json jsonb NULL`, `created_at`, `expires_at` (default now() + 24 h); UNIQUE `(profile_id, route_key, idempotency_key)`; index `(expires_at)`.

- Same key + same body → replay the stored response. Same key + different body → `422 IDEMPOTENCY_KEY_REUSED`. Concurrent duplicates serialize on the unique constraint.
- `response_json` **never** stores secrets: an invite-create replay returns metadata with `codeUnavailable: true` (`API_CONTRACTS.md` §5.9).
- Expired rows are removed by a dry-run-by-default cleanup task.

### 3.9 `audit_log` (Phase 1, ADR-036)

Append-only record of account, membership and security events (`AUTH_AND_PERMISSIONS.md` §12). Gameplay history stays in `game_events`.

`id uuid PK`, `occurred_at timestamptz`, `actor_profile_id uuid NULL FK profiles` (NULL for anonymous/failed attempts), `campaign_id uuid NULL FK campaigns`, `action text` (e.g. `invite.create`, `member.role_change`), `target_type text NULL`, `target_id text NULL`, `outcome text CHECK (success|denied|error)`, `request_id uuid NULL`, `metadata jsonb` (safe facts only — never codes, tokens or bodies); indexes `(campaign_id, occurred_at DESC)`, `(actor_profile_id, occurred_at DESC)`.

No UPDATE or DELETE paths exist in the application. Visible to the owning DM for their own campaign only. Proposed retention: 1 year (confirm with NEW-G).

## 4. Maps, assets, realtime-visible scene state (M2, M3, M5, M6, M7)

### 4.1 `assets`

`id uuid PK`, `campaign_id FK`, `uploaded_by_profile_id FK`, `kind text` (`map|token|portrait|handout|prop|other`), `bucket text`, `object_key text UNIQUE`, `mime_type text`, `byte_size bigint`, `checksum_sha256 text NULL`, `image_width int NULL`, `image_height int NULL`, `metadata jsonb`, `created_at`, `deleted_at NULL`.

**Never store signed URLs.** A backend endpoint grants access only after checking the caller may view the underlying campaign object. Prevent arbitrary user-supplied S3 keys and validate uploads. **Both the local S3-compatible bucket and later Railway Buckets must be private**; browser reads use time-limited signed URLs or a checked backend proxy. Confirm equivalent access behavior in staging before production.

### 4.2 `scenes`

`id uuid PK`, `campaign_id FK`, `name text`, `background_asset_id uuid NULL FK assets`, `grid_type text` (`square|hex`), `hex_orientation text NULL` (`pointy|flat`), `grid_cell_px numeric`, `grid_offset_x numeric`, `grid_offset_y numeric`, `width_px int`, `height_px int`, `grid_units_per_cell numeric`, `grid_unit_label text`, `settings jsonb`, `sort_order int`, `is_archived boolean`, `version bigint`, `created_at`, `updated_at`.

Map image dimensions are distinct from scene/grid logical units. Grid alignment is saved; the UI does not infer it differently per client. Hex snapping uses axial/cube coordinates derived from canonical scene transform.

### 4.3 `scene_layers`

`id uuid PK`, `scene_id FK scenes`, `layer_key text` (`background|terrain|objects|tokens|effects|drawings|gm`), `sort_order int`, `default_visibility text` (`party|dm`), `is_locked boolean`, `settings jsonb`; `UNIQUE(scene_id, layer_key)` for built-in layers. Custom layers may use unique names.

; **the `gm` layer can only default to `dm`**.
  - `scene_objects`: kind `prop|pin|shape|text|drawing`; visibility `party|dm`.
- **Deletes:** RESTRICT everywhere (archive or soft-delete instead).
- **Code layout:** `campaign_state` moved from `schema/campaigns.ts` to `schema/state.ts` (code layout only; no table change).

### 4.4 `actors` and `tokens`

**Separation is essential:** An *actor* is the character/creature's persistent sheet. A *token* is a particular representation placed on a scene. HP, equipment, spell slots, and conditions belong to the actor; coordinates, layer, vision origin, and visibility belong to the token. Create a distinct actor instance for each independently damaged monster rather than sharing a mutable HP pool among monster tokens.

`actors`:

`id uuid PK`, `campaign_id FK`, `owner_profile_id uuid NULL FK`, `ruleset_id uuid NULL FK`, `kind text` (`pc|npc|monster|companion`), `parent_actor_id uuid NULL FK actors`, `name text`, `portrait_asset_id uuid NULL FK assets`, `visibility text`, `level int NULL`, `experience_points bigint DEFAULT 0`, `hp_current int`, `hp_max int`, `temp_hp int`, `armor_class int NULL`, `speed jsonb`, `ability_scores jsonb`, `skills jsonb`, `sheet_data jsonb`, `resource_state jsonb`, `version bigint`, `created_at`, `updated_at`.

`tokens`:

`id uuid PK`, `campaign_id FK`, `scene_id FK`, `layer_id FK scene_layers`, `actor_id uuid NULL FK actors`, `image_asset_id uuid NULL FK assets`, `label text`, `position_x numeric`, `position_y numeric`, `grid_q int NULL`, `grid_r int NULL`, `width_cells numeric`, `height_cells numeric`, `rotation_degrees numeric`, `visibility text` (`party|dm|conditional`), `vision_settings jsonb`, `status_markers jsonb`, `render_settings jsonb`, `is_locked boolean`, `version bigint`, `created_at`, `updated_at`.

**Required cross-entity checks:** token.scene, token.actor, token.layer, and token image must all belong to the same campaign (or be explicitly globally licensed content). Use composite FK design wherever practical and server-side checks in the same transaction. Player movement requires authorization on the linked actor/token; co-DM and DM have broader rights.

### 4.5 `scene_objects`, `scene_walls`, `scene_lights`, `fog_regions`

| Table | Core columns | Purpose |
|---|---|---|
| `scene_objects` | `id`, `campaign_id`, `scene_id`, `layer_id`, `asset_id NULL`, `kind`, `transform jsonb`, `properties jsonb`, `visibility`, `version` | Furniture, terrain, drawings, pins, and environment props |
| `scene_walls` | `id`, `campaign_id`, `scene_id`, `x1`, `y1`, `x2`, `y2`, `blocks_vision`, `blocks_light`, `blocks_movement`, `door_state`, `version` | Walls/doors/line of sight |
| `scene_lights` | `id`, `campaign_id`, `scene_id`, `token_id NULL`, `position_x`, `position_y`, `radius`, `color`, `brightness`, `enabled`, `settings jsonb` | Static/dynamic light sources |
| `fog_regions` | `id`, `campaign_id`, `scene_id`, `viewer_profile_id NULL`, `geometry jsonb`, `action`, `version`, `created_at` | Persisted reveal/hide shapes; null viewer means shared reveal |
| `scene_effects` | `id`, `campaign_id`, `scene_id`, `kind`, `geometry jsonb`, `settings jsonb`, `expires_at NULL` | Spell templates, atmosphere/weather effects |

All fog/wall/light geometry has a versioned validated schema. **Derived light polygons and per-frame shadow meshes are cache/render output, not authoritative database records.** Dynamic line-of-sight calculations must not disclose hidden objects through network results.

### 4.6 Grid coordinate model

- The scene stores an immutable-to-client canonical grid transform: type, size, origin offset, orientation, distance per cell.
- Square-grid tokens store `position_x/y` in grid-space (fractional for free placement), snapped according to server rule.
- Hex-grid tokens store axial `grid_q/grid_r` for snapped hex placement and corresponding grid-space `position_x/y` for rendering; derive one representation from the other on server, never trust both independently from client.
- A token movement command specifies destination and expected version; server checks map bounds, movement permissions, turn rule, optional walls, then commits.
- The DM may bypass movement restrictions via an explicit audited override operation.

## 5. Character data, compendium, commerce (M3–M6)

### 5.1 Character-related tables

| Table | Important columns | Notes |
|---|---|---|
| `actor_conditions` | `id`, `campaign_id`, `actor_id`, `condition_key`, `source_actor_id NULL`, `stacks`, `expires_at_round NULL`, `metadata jsonb`, `created_at` | Expiry logic depends on encounter and ruleset |
| `actor_items` | `id`, `campaign_id`, `actor_id`, `compendium_entry_id NULL`, `name`, `quantity`, `value_cp bigint`, `equipped`, `attuned`, `metadata jsonb`, `version` | Quantity cannot be negative |
| `actor_spells` | `id`, `campaign_id`, `actor_id`, `compendium_entry_id NULL`, `name`, `spell_level`, `prepared`, `known`, `metadata jsonb` | Known/prepared rules configured per ruleset |
| `actor_spell_slots` | `actor_id`, `slot_level`, `current_slots`, `max_slots`, `updated_at` | Composite PK `(actor_id, slot_level)` |
| `actor_abilities` | `id`, `campaign_id`, `actor_id`, `kind`, `source_ref`, `label`, `uses_remaining NULL`, `metadata jsonb` | Features, abilities, proficiencies, cooldowns |
| `actor_level_history` | `id`, `campaign_id`, `actor_id`, `previous_level`, `new_level`, `method`, `notes`, `occurred_at` | Progression / milestone audit |

`actor_items` is the canonical inventory quantity. Shared loot is modeled separately to avoid multiple owners for the same mutable row. Spell/ability definitions can reference `compendium_entries`, but actor-owned homebrew snapshots remain available even if the shared source changes.

### 5.2 Licensed rules and monster compendium

`compendium_sources`: `id uuid PK`, `slug UNIQUE`, `title`, `publisher`, `license_name`, `license_url`, `attribution_text`, `source_version`, `imported_at`.

`compendium_entries`: `id uuid PK`, `source_id FK`, `ruleset_id FK`, `kind text` (`spell|monster|item|feat|class|rule|condition|background|other`), `slug`, `name`, `content jsonb`, `search_text text`, `version text`, `is_public boolean`, `created_at`; unique `(source_id, kind, slug, version)`; full-text GIN index on normalized search text at M6.

`homebrew_entries`: `id uuid PK`, `campaign_id FK`, `author_profile_id FK`, `kind`, `name`, `content jsonb`, `visibility`, `created_at`, `updated_at`.

No unlicensed official D&D text/assets should be seeded. SRD 5.1 / 5.2.1 require attribution under CC BY 4.0. Rules editions are different and may need different calculations.

### 5.3 Shared loot and shops

| Table | Important columns | Notes |
|---|---|---|
| `party_stashes` | `id`, `campaign_id`, `name`, `currency_cp bigint`, `created_at` | Party-owned items, never implicitly actor-owned |
| `party_stash_items` | `id`, `stash_id`, `compendium_entry_id NULL`, `name`, `quantity`, `metadata jsonb` | Transactional transfers |
| `shops` | `id`, `campaign_id`, `name`, `journal_entry_id NULL`, `pricing_rules jsonb`, `visibility` | DM controls stock visibility |
| `shop_items` | `id`, `shop_id`, `compendium_entry_id NULL`, `name`, `stock_qty`, `price_cp bigint`, `metadata jsonb` | Never allow negative stock |
| `item_transfer_events` | `id`, `campaign_id`, `command_id`, `source_ref`, `destination_ref`, `item_ref`, `quantity`, `currency_cp`, `performed_by_profile_id`, `created_at` | Transfer audit / idempotent retry |

Transfers must be one DB transaction using row locks and a unique command ID. Do not implement balance changes as independent uncoordinated reads/writes.

## 6. Combat, dice, encounters, saved session actions (M3–M7)

### 6.1 `encounters`

`id uuid PK`, `campaign_id FK`, `scene_id FK NULL`, `name text`, `status text` (`template|active|paused|completed`), `round_number int DEFAULT 0`, `current_turn_index int DEFAULT 0`, `settings jsonb`, `created_by_profile_id FK`, `started_at NULL`, `ended_at NULL`, `created_at`, `updated_at`, `version bigint`.

Templates may be reusable; active encounter state is a distinct instance. Do not use a template row as a live combat encounter unless it is explicitly cloned first.

### 6.2 `encounter_combatants`

`id uuid PK`, `encounter_id FK`, `actor_id FK`, `token_id FK NULL`, `initiative_total int NULL`, `turn_order int NULL`, `is_active boolean`, `movement_used numeric`, `turn_resources jsonb`, `created_at`, `updated_at`.

Current HP belongs to `actors`, not duplicated in encounter rows. Initiative advances, damage, and round counters must be committed with a state_version increment and event record.

### 6.3 `dice_rolls`

`id uuid PK`, `campaign_id FK`, `game_session_id NULL FK`, `rolled_by_profile_id FK`, `actor_id NULL FK`, `expression text`, `dice_terms jsonb`, `modifier_total int`, `total int`, `roll_mode text` (`public|dm_only|self_only|whisper`), `whisper_to_profile_id uuid NULL`, `reason text`, `created_at`.

Use cryptographically secure server randomness. Store rolled faces and interpreted modifiers, not merely the final total. Only authorized readers may see private rolls. Never accept arbitrary client-claimed roll results as authoritative.

### 6.4 `game_events`, `command_receipts`, `game_snapshots`

`game_events`:

`id uuid PK`, `campaign_id FK`, `state_version bigint`, `game_session_id uuid NULL`, `scene_id uuid NULL`, `actor_profile_id uuid NULL`, `event_type text`, `audience text`, `payload jsonb`, `created_at`; unique `(campaign_id, state_version)`; index `(campaign_id, created_at DESC)`.

`command_receipts`:

`id uuid PK`, `campaign_id FK`, `submitted_by_profile_id FK`, `command_id uuid`, `command_type text`, `result_status text`, `result_payload jsonb`, `committed_state_version bigint NULL`, `created_at`; unique `(campaign_id, submitted_by_profile_id, command_id)`.

`game_snapshots`:

`id uuid PK`, `campaign_id FK`, `state_version bigint`, `snapshot_schema_version int`, `snapshot_data jsonb` (or a private asset reference for large snapshots), `created_at`; index `(campaign_id, state_version DESC)`.

**Security note:** Canonical snapshots may contain secrets and are always internal. Never send their raw contents to a player. The server must project a *separate authorized snapshot* using current role, per-object grants, per-token visibility, and fog before sending. The same applies to event replay: event payloads must be filtered/redacted by current authorization at send time.

**Event/command invariant:** For a successful mutation, changes to domain rows, incrementing `campaign_state.state_version`, inserting `game_events`, and inserting the success receipt occur **in one transaction**. For retried commands, retrieve the stored receipt. Handle a stale `expectedVersion` with a conflict response and resync rather than last-write-wins. Failed commands should not increment state.

## 7. Chat, notes, handouts, quests, AV, AI (M4, M6, M7)

### 7.1 Communication

| Table | Important columns | Meaning |
|---|---|---|
| `chat_channels` | `id`, `campaign_id`, `kind`, `name`, `created_by_profile_id`, `created_at` | Party, DM-only, whisper channels |
| `chat_channel_members` | `channel_id`, `profile_id`, `can_post`, `joined_at` | PK `(channel_id, profile_id)`; private channel access |
| `chat_messages` | `id`, `campaign_id`, `channel_id`, `author_profile_id`, `body`, `attachment_asset_id NULL`, `created_at`, `edited_at NULL`, `deleted_at NULL` | Enforce membership before read, send, replay |
| `media_rooms` | `id`, `campaign_id`, `game_session_id NULL`, `provider`, `provider_room_name UNIQUE`, `status`, `created_at`, `closed_at NULL` | Metadata only; no stored AV streams or long-lived tokens |

For a DM-only room, grant DM/co-DM automatically where policy allows. For a whisper, channel membership must include precisely the approved participants. No private message should be included in a global campaign broadcast.

### 7.2 Lore, journals, NPC notes and handouts

`journal_entries`: `id uuid PK`, `campaign_id FK`, `author_profile_id FK`, `kind text` (`lore|location|npc_note|session_note|handout|dm_note|other`), `title text`, `body jsonb`, `visibility text` (`dm|party|owner|custom`), `linked_actor_id uuid NULL`, `linked_scene_id uuid NULL`, `asset_id uuid NULL`, `published_at NULL`, `created_at`, `updated_at`, `version bigint`.

`journal_grants`: composite PK `(journal_entry_id, profile_id)` with `can_view`, `can_edit`; used when `visibility='custom'`.

**Editorial rule:** rich text is sanitized on render; DM drafts stay private until published. The handout asset endpoint checks the journal's actual visibility, not only the asset's campaign ID.

### 7.3 Quests

`quests`: `id uuid PK`, `campaign_id FK`, `title`, `description`, `status text` (`open|active|completed|failed`), `visibility text`, `created_by_profile_id FK`, `updated_at`.

`quest_objectives`: `id uuid PK`, `quest_id FK`, `sort_order int`, `description`, `is_complete boolean`, `completed_at NULL`, `completed_by_profile_id NULL`, `updated_at`.

### 7.4 AI preparation

`ai_drafts`: `id uuid PK`, `campaign_id FK`, `created_by_profile_id FK`, `kind text` (`session_outline|npc|encounter|recap|other`), `model_provider text`, `model_name text`, `prompt_summary text NULL`, `output jsonb`, `status text` (`draft|approved|discarded`), `created_at`, `updated_at`.

Do **not** store provider credentials. Exclude secrets and hidden private material from external AI calls unless the DM explicitly approves the scope. AI drafts never become public by default and cannot modify gameplay state without an explicit authorized action.

## 8. Indexes, integrity and data lifecycle

### 8.1 Required indexes

| Table | Index |
|---|---|
| `campaign_members` | `(profile_id, is_active)`, `(campaign_id, role)` |
| `campaign_invites` | UNIQUE `(token_hash)`, `(campaign_id, expires_at)` |
| `game_sessions` | `(campaign_id, started_at DESC)` |
| `assets` | UNIQUE `(object_key)`, `(campaign_id, kind)` |
| `scenes` | `(campaign_id, sort_order)` |
| `tokens` | `(scene_id, layer_id)`, `(campaign_id, actor_id)` |
| `actors` | `(campaign_id, kind)`, `(campaign_id, owner_profile_id)` |
| `encounters` | `(campaign_id, status)`, `(scene_id)` |
| `encounter_combatants` | `(encounter_id, turn_order)` |
| `dice_rolls` | `(campaign_id, created_at DESC)` |
| `chat_messages` | `(channel_id, created_at DESC)` |
| `journal_entries` | `(campaign_id, visibility, kind)` |
| `game_events` | UNIQUE `(campaign_id, state_version)` |
| `command_receipts` | UNIQUE `(campaign_id, submitted_by_profile_id, command_id)` |
| `game_snapshots` | `(campaign_id, state_version DESC)` |
| `compendium_entries` | `(source_id, kind)`, GIN full-text search at M6 |

### 8.2 Cross-campaign foreign keys

Whenever the same child holds both `campaign_id` and `scene_id`, `actor_id`, or `asset_id`, a plain FK on the referenced ID prevents missing rows but **does not** prevent cross-campaign linking. Use composite unique constraints `(id, campaign_id)` on parent tables and composite foreign keys `(scene_id, campaign_id) -> scenes(id, campaign_id)` etc. For polymorphic references that cannot be checked this way, validate in one server transaction and test adversarial cross-campaign IDs. This is mandatory before marking the feature complete.

### 8.3 Data privacy and permissions

- A profile may belong to multiple campaigns; all SQL queries filter on active membership and campaign.
- DM secrets: `game_sessions.dm_private_notes`, `journal_entries.visibility='dm'`, secret tokens/layers, DM rolls, private channels, undiscovered map objects.
- Never expose sensitive fields in public serializers. Define separate types: `DmCampaignView`, `PlayerCampaignView`, `SpectatorCampaignView`.
- A spectator is not automatically allowed to view player whispers, character secrets, or unrevealed map tiles.
- Use short-lived file and LiveKit tokens. Revalidate auth and access when issuing them.

### 8.4 Backup, retention and restore

**Local, before Git or Railway:** preserve working local data folders and define a tested backup procedure using `pg_dump`/`pg_restore` or a documented equivalent. Test restores into a **separate disposable local PostgreSQL destination**, not over the working database. Back up/export the private local S3-compatible bucket separately and reconcile restored object keys/checksums against `assets`. Verify representative campaigns, characters, scene locations, private DM fields, authorized file access, and clean reconnect after restart. Document actual evidence; a command listed in a runbook is not a successful restore.

**Railway staging/production, only in Phase 8 after approval:** configure the backup/recovery capabilities **actually available** on the selected Railway PostgreSQL service/plan (including point-in-time recovery only if confirmed). Recovery configuration is operational, **not** a domain `backups` table. Rehearse a staging restore to isolated non-production resources and independently test a Railway private Bucket object recovery/reconciliation procedure. Keep production and staging DBs, buckets and credentials isolated. Never run a destructive restore against the only production copy. Document recovery objectives and the option to run compatible migrations forward rather than assuming a database rollback is always safe.

A **PostgreSQL backup alone never restores map/token/handout bytes**. Design application-level asset versioning/retention and garbage collection as needed; verify Railway Bucket retention/versioning capabilities and costs at deployment instead of assuming features are present.

Suggested initial retention **policy to confirm with owner**: soft-deleted campaigns recoverable for 30 days; event logs at least 90 days while snapshots provide resume; game and chat histories kept unless manually deleted (subject to privacy requirements); expiring invites purged periodically. These are proposals, not live settings.

## 9. Foundational SQL reference (M0–M2)

The following is an **illustrative PostgreSQL starting point** for the game-domain tables. It is designed to be translated into Drizzle migrations **after** the Better Auth adapter has generated its tables. Full foreign-key strengthening, all advanced tables, audit triggers, and authorization logic are completed in later migrations. Do not execute it as a substitute for the repo's reviewed Drizzle migrations.

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE rulesets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  edition_tag TEXT NOT NULL,
  version TEXT NOT NULL,
  attribution TEXT,
  license_uri TEXT,
  settings_schema JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_profile_id UUID NOT NULL REFERENCES profiles(id),
  ruleset_id UUID REFERENCES rulesets(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','active','archived')),
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  archived_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE campaign_members (
  campaign_id UUID NOT NULL REFERENCES campaigns(id),
  profile_id UUID NOT NULL REFERENCES profiles(id),
  role TEXT NOT NULL CHECK (role IN ('dm','co_dm','player','spectator')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ,
  PRIMARY KEY (campaign_id, profile_id)
);
CREATE INDEX campaign_members_profile_idx
  ON campaign_members (profile_id, is_active);
CREATE INDEX campaign_members_role_idx
  ON campaign_members (campaign_id, role);

CREATE TABLE campaign_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES campaigns(id),
  created_by_profile_id UUID NOT NULL REFERENCES profiles(id),
  token_hash TEXT NOT NULL UNIQUE,
  invited_role TEXT NOT NULL DEFAULT 'player'
    CHECK (invited_role IN ('co_dm','player','spectator')),
  expires_at TIMESTAMPTZ NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK (max_uses > 0),
  uses_count INTEGER NOT NULL DEFAULT 0 CHECK (uses_count >= 0),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (uses_count <= max_uses)
);
CREATE INDEX campaign_invites_campaign_idx
  ON campaign_invites (campaign_id, expires_at);

CREATE TABLE campaign_state (
  campaign_id UUID PRIMARY KEY REFERENCES campaigns(id),
  active_scene_id UUID,
  active_game_session_id UUID,
  active_encounter_id UUID,
  state_version BIGINT NOT NULL DEFAULT 0 CHECK (state_version >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE game_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES campaigns(id),
  session_number INTEGER CHECK (session_number > 0),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned','live','ended')),
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  summary TEXT NOT NULL DEFAULT '',
  dm_private_notes JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by_profile_id UUID NOT NULL REFERENCES profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX game_sessions_number_idx
  ON game_sessions(campaign_id, session_number)
  WHERE session_number IS NOT NULL;
CREATE INDEX game_sessions_recent_idx
  ON game_sessions(campaign_id, started_at DESC);

CREATE TABLE assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES campaigns(id),
  uploaded_by_profile_id UUID NOT NULL REFERENCES profiles(id),
  kind TEXT NOT NULL,
  bucket TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  byte_size BIGINT NOT NULL CHECK (byte_size >= 0),
  checksum_sha256 TEXT,
  image_width INTEGER CHECK (image_width > 0),
  image_height INTEGER CHECK (image_height > 0),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX assets_campaign_kind_idx ON assets(campaign_id, kind);

CREATE TABLE scenes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES campaigns(id),
  name TEXT NOT NULL,
  background_asset_id UUID REFERENCES assets(id),
  grid_type TEXT NOT NULL DEFAULT 'square'
    CHECK (grid_type IN ('square','hex')),
  hex_orientation TEXT
    CHECK (hex_orientation IN ('pointy','flat')),
  grid_cell_px NUMERIC(12,4) NOT NULL DEFAULT 50 CHECK (grid_cell_px > 0),
  grid_offset_x NUMERIC(12,4) NOT NULL DEFAULT 0,
  grid_offset_y NUMERIC(12,4) NOT NULL DEFAULT 0,
  width_px INTEGER NOT NULL CHECK (width_px > 0),
  height_px INTEGER NOT NULL CHECK (height_px > 0),
  grid_units_per_cell NUMERIC(12,4) NOT NULL DEFAULT 5,
  grid_unit_label TEXT NOT NULL DEFAULT 'ft',
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  version BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(id, campaign_id)
);
CREATE INDEX scenes_campaign_idx ON scenes(campaign_id, sort_order);

CREATE TABLE scene_layers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scene_id UUID NOT NULL REFERENCES scenes(id),
  layer_key TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  default_visibility TEXT NOT NULL DEFAULT 'party'
    CHECK (default_visibility IN ('party','dm')),
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE(scene_id, layer_key)
);

CREATE TABLE actors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES campaigns(id),
  owner_profile_id UUID REFERENCES profiles(id),
  ruleset_id UUID REFERENCES rulesets(id),
  kind TEXT NOT NULL CHECK (kind IN ('pc','npc','monster','companion')),
  parent_actor_id UUID REFERENCES actors(id),
  name TEXT NOT NULL,
  portrait_asset_id UUID REFERENCES assets(id),
  visibility TEXT NOT NULL DEFAULT 'party'
    CHECK (visibility IN ('dm','party','owner','custom')),
  level INTEGER CHECK (level >= 1),
  experience_points BIGINT NOT NULL DEFAULT 0 CHECK (experience_points >= 0),
  hp_current INTEGER NOT NULL DEFAULT 1,
  hp_max INTEGER NOT NULL DEFAULT 1 CHECK (hp_max >= 1),
  temp_hp INTEGER NOT NULL DEFAULT 0 CHECK (temp_hp >= 0),
  armor_class INTEGER,
  speed JSONB NOT NULL DEFAULT '{}'::jsonb,
  ability_scores JSONB NOT NULL DEFAULT '{}'::jsonb,
  skills JSONB NOT NULL DEFAULT '{}'::jsonb,
  sheet_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  resource_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  version BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(id, campaign_id)
);
CREATE INDEX actors_campaign_kind_idx ON actors(campaign_id, kind);
CREATE INDEX actors_owner_idx ON actors(campaign_id, owner_profile_id);

CREATE TABLE tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES campaigns(id),
  scene_id UUID NOT NULL,
  layer_id UUID NOT NULL REFERENCES scene_layers(id),
  actor_id UUID,
  image_asset_id UUID REFERENCES assets(id),
  label TEXT NOT NULL DEFAULT '',
  position_x NUMERIC(12,4) NOT NULL DEFAULT 0,
  position_y NUMERIC(12,4) NOT NULL DEFAULT 0,
  grid_q INTEGER,
  grid_r INTEGER,
  width_cells NUMERIC(10,3) NOT NULL DEFAULT 1 CHECK (width_cells > 0),
  height_cells NUMERIC(10,3) NOT NULL DEFAULT 1 CHECK (height_cells > 0),
  rotation_degrees NUMERIC(10,3) NOT NULL DEFAULT 0,
  visibility TEXT NOT NULL DEFAULT 'party'
    CHECK (visibility IN ('party','dm','conditional')),
  vision_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  status_markers JSONB NOT NULL DEFAULT '[]'::jsonb,
  render_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  version BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (scene_id, campaign_id) REFERENCES scenes(id, campaign_id),
  FOREIGN KEY (actor_id, campaign_id) REFERENCES actors(id, campaign_id)
);
CREATE INDEX tokens_scene_layer_idx ON tokens(scene_id, layer_id);
CREATE INDEX tokens_actor_idx ON tokens(campaign_id, actor_id);

CREATE TABLE game_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES campaigns(id),
  state_version BIGINT NOT NULL CHECK (state_version >= 0),
  game_session_id UUID REFERENCES game_sessions(id),
  scene_id UUID REFERENCES scenes(id),
  actor_profile_id UUID REFERENCES profiles(id),
  event_type TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'party',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(campaign_id, state_version)
);
CREATE INDEX game_events_recent_idx ON game_events(campaign_id, created_at DESC);

CREATE TABLE command_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES campaigns(id),
  submitted_by_profile_id UUID NOT NULL REFERENCES profiles(id),
  command_id UUID NOT NULL,
  command_type TEXT NOT NULL,
  result_status TEXT NOT NULL,
  result_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  committed_state_version BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(campaign_id, submitted_by_profile_id, command_id)
);

CREATE TABLE game_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES campaigns(id),
  state_version BIGINT NOT NULL,
  snapshot_schema_version INTEGER NOT NULL DEFAULT 1,
  snapshot_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(campaign_id, state_version)
);

-- Add these references only after the target tables exist.
ALTER TABLE campaign_state
  ADD CONSTRAINT campaign_state_scene_fk
  FOREIGN KEY(active_scene_id) REFERENCES scenes(id);
ALTER TABLE campaign_state
  ADD CONSTRAINT campaign_state_session_fk
  FOREIGN KEY(active_game_session_id) REFERENCES game_sessions(id);
-- active_encounter_id FK is added in the encounter migration (M3).
-- Additional composite campaign-scoped FKs are mandatory before release.
```

**Notes on the reference DDL:**

- The `profiles.auth_user_id` to Better Auth `user.id` FK is intentionally deferred until the generated adapter schema is inspected. Add it once ID types/table names are confirmed.
- The `tokens.layer_id` check above ensures the layer exists; the implementation must also verify `scene_layers.scene_id = tokens.scene_id`. Prefer composite FK constraints when adding the final migration.
- `scene.background_asset_id`, `actors.portrait_asset_id`, `tokens.image_asset_id`, and `game_events.scene_id` also require same-campaign validation/composite FK hardening.
- Campaign state active pointers must be verified to belong to the same campaign. Add matching composite FK constraints.
- `game_events.audience` is metadata, **not** an authorization substitute. The server must filter event visibility when replaying.
- `updated_at` values must be explicitly set by application mutations or maintained by an audited trigger; defaults alone do not update timestamps automatically.

## 10. Transaction examples for Claude

### 10.1 Token movement

```text
BEGIN;
  SELECT * FROM campaign_state WHERE campaign_id = :c FOR UPDATE;
  -- verify active member, token scene/campaign, token ownership, movement rules
  -- compare expectedVersion to tokens.version (per-resource, ADR-029); reject if stale
  UPDATE tokens SET position_x=:x, position_y=:y, version=version+1,
    updated_at=now() WHERE id=:token AND campaign_id=:c AND version=:expectedVersion;
  UPDATE campaign_state SET state_version=state_version+1,
    updated_at=now() WHERE campaign_id=:c RETURNING state_version;
  INSERT INTO game_events (... event_type='token.moved', state_version=...);
  INSERT INTO command_receipts (... command_id=:commandId, result_status='ok');
COMMIT;
-- Send role/visibility-filtered committed event over Socket.IO.
```

To guarantee idempotent concurrent retries, insert or lock the `(campaign_id, profile_id, command_id)` receipt early in the transaction, resolve unique conflicts by reading the existing outcome, and handle transaction retries. Do not simply check then insert without a uniqueness-backed race strategy.

### 10.2 Inventory purchase

```text
BEGIN;
  -- verify purchaser authorized and shop is visible/usable
  -- lock the shop item and actor/stash balance rows
  -- verify stock and sufficient currency
  -- decrement stock and currency, increment owned item quantity
  -- append item_transfer_event and game_event, update state_version
  -- store idempotent command receipt
COMMIT;
```

Both transactions must roll back fully on validation failure or partial write errors.

## 11. Migration order and Claude deliverables

| Milestone | Introduce / extend |
|---|---|
| M0 | Better Auth generated schema, `profiles`, `rulesets`, migration runner, seed infrastructure |
| M1 | `campaigns` (+`version`), `campaign_members` (+`version`), `campaign_invites`, baseline `campaign_state`, invite constraints, `http_idempotency_keys`, `audit_log` |
| M2 | `assets`, `asset_upload_intents` (ADR-043), `scenes`, `scene_layers`, simple `scene_objects` (ADR-044), `game_sessions` table only (ADR-045), `actors` minimal + `creation_status`/`creation_profile`/`submitted_revision`, `character_reviews`, `character_waivers`, `campaign_members.selected_actor_id` (ADR-042), `tokens`, `game_events`, `command_receipts`, `game_snapshots` |
| M3 | Detailed actors, `actor_conditions`, `actor_items`, `actor_spells`, `actor_spell_slots`, `actor_abilities`, `encounters`, `encounter_combatants`, `dice_rolls`, `fog_regions` |
| M4 | session workflow on the existing `game_sessions` table, chat tables, `journal_entries`, `journal_grants`, `quests`, `quest_objectives`, `media_rooms` |
| M5 | `scene_walls`, `scene_lights`, `scene_objects` extensions, `scene_effects`, advanced grid metadata |
| M6 | `actor_level_history`, `compendium_sources`, `compendium_entries`, `homebrew_entries`, loot/shop tables, creation-wizard ruleset definitions |
| M7 | `ai_drafts`, richer effects metadata and retention logic |
| M8 | Final composite FK audit, permissions security tests, restore drills, query performance analysis |

**Migration-order clarification:** The reference DDL in section 9 shows some future-target columns/tables together for readability. In actual execution, respect the milestone order: introduce a column only after its referenced table exists or defer adding the foreign key; e.g. active session pointers and `game_sessions` can be created in M4, not M1. Cross-milestone fields must remain nullable/backward compatible until activated.

**Environment promotion order (separate from M0–M8 schema work):**

1. **Local phases 0–7:** Generate and apply each milestone's committed migration to the local development database; repeatedly test the entire migration history on fresh and populated disposable local databases. Take and restore local DB **and** object backups into isolated targets.
2. **Phase 8 Gate A — local candidate:** Lock/review migration IDs, test data preservation, private-data access, extension compatibility, restore/reconnect, full automated test suite, and feature completeness. Obtain the owner's explicit approval to proceed.
3. **Gate B — Git:** Push only the approved tested commit after approval; from a clean checkout, verify its migrations/tests. **No Railway provisioning merely because code was pushed.**
4. **Gate C — Railway staging:** After separate approval, create an isolated Railway PostgreSQL staging DB and private staging Bucket, run **the exact committed migrations once** via the designated migration step, seed synthetic data, test app/database and asset authorization, then test **isolated DB and asset recovery**. Obtain production approval.
5. **Gate D — Railway production:** After separate approval, provision independent production PostgreSQL and private Bucket; run staged and reviewed migrations exactly once in the controlled release, smoke-test persistence and permissions, and retain a tested recovery/run-forward procedure.

Do not manually re-create tables in Railway; deployment must replay the same migration files created and verified locally. Do not mistake a clean staging DB for evidence that a production schema alteration is non-destructive.

## 12. Database acceptance tests

- Two players in different campaigns cannot read or write each other's scenes, actors, dice, journals, chats, or assets, even by guessing UUIDs.
- DM-only roll, hidden token, DM note, custom-grant handout, and fog information are absent from unauthorized snapshots, event replay, and signed asset URLs.
- A player who has been removed from campaign membership loses access even if their browser retains a prior socket token.
- Invite redemption is atomic under concurrent requests; `uses_count` never exceeds `max_uses`.
- Replayed identical `command_id` does not duplicate token movement, dice roll, HP change, or inventory purchase.
- Two stale competing movement commands cannot silently diverge game state.
- Committed scene, token, combat, and quest state survives service restart and reconnect.
- An orphaned asset cannot be accessed after its referencing handout/campaign is deleted.
- **Before any remote deployment:** the full migration chain passes on a clean local database and a populated disposable local database **without destroying campaign history**. A local PostgreSQL backup and a separate local object backup restore correctly into isolated local targets.
- **After authorized Gate C deployment only:** the same committed migrations pass against Railway staging PostgreSQL; an isolated staging database **and asset** recovery drill yields a consistent campaign with authorized file access. No staging result is claimed before it is executed.
- Queries for a campaign's scenes/actors/events use indexed paths under a realistic seed dataset.

## 13. Next steps for Claude

1. Read `CLAUDE.md`, `MASTER_PLAN.md`, `PHASES.md`, `TASKS.md`, `RAILWAY_DEPLOYMENT.md`, and this file. Start with **local Phase 0 / P0-01**; do not push to a remote, provision Railway, or deploy.
2. Bring up **local PostgreSQL** with a named development volume, a separate disposable test DB, and local private S3-compatible storage. Confirm `DATABASE_URL` resolves to the local PostgreSQL service and no hosted credentials are present.
3. Generate Better Auth's PostgreSQL schema with its supported adapter and reconcile `profiles.auth_user_id` type/FK.
4. Implement only the tables necessary for the **current phase**: M0 foundations first, then M1 campaign tables in Phase 1. Build/review Drizzle migrations locally; never apply every table from the reference SQL at once.
5. Create a focused `docs/AUTH_AND_PERMISSIONS.md` and `docs/REALTIME_PROTOCOL.md` before implementing privileged scene commands, if those files have been approved/requested for creation.
6. Write local integration tests for cross-campaign isolation, command idempotency, clean/populated migrations, and DB-plus-asset restore. Record the commands actually run and outcomes in `TASKS.md`.
7. Update this document whenever the implemented schema legitimately diverges; record the design reason in `docs/DECISIONS.md` when that file exists. Obtain separate approval for Git push, Railway staging, and Railway production per `PHASES.md`.

## 14. Reference documentation

- PostgreSQL 17 documentation: https://www.postgresql.org/docs/17/
- PostgreSQL backup/restore: https://www.postgresql.org/docs/current/backup-dump.html
- Railway Postgres: https://docs.railway.com/databases/postgresql
- Railway private networking: https://docs.railway.com/networking/private-networking
- Railway private S3-compatible buckets: https://docs.railway.com/storage-buckets
- Railway Postgres backup/PITR: https://docs.railway.com/volumes/point-in-time-recovery
- Drizzle ORM: https://orm.drizzle.team/
- Better Auth: https://better-auth.com/docs/installation
- D&D SRD licensing: https://www.dndbeyond.com/srd

---

**Schema rule:** The database holds the truth; the server enforces permissions and game rules; the browser renders only authorized projections of that truth.
