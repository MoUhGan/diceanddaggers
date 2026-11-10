# ARCHITECTURE.md — Custom D&D Virtual Tabletop

> **Document version:** 1.0 — architecture specification; not an implementation report  
> **Prepared:** 2026-11-09  
> **Audience:** Claude / Claude Code, project owner, future contributors  
> **Project status:** Planning only. No running application, passed tests, Git remote push, Railway resources, or deployment are asserted.  
> **Required workflow:** Build and verify locally → owner-approved Git push → owner-approved Railway staging → owner-approved Railway production.  
> **Local persistence:** local PostgreSQL and a private local S3-compatible object store (SeaweedFS (ADR-026)).  
> **Hosted persistence (final release only):** **Railway PostgreSQL** and **Railway private S3-compatible Buckets**.  
> **Non-negotiable:** **NO Supabase** database, authentication, storage, realtime, SDK, or hosting.

## 1. Purpose, scope, and authority

This document defines **how the pieces of the selected 55-feature virtual tabletop fit together**: application boundaries, network communication, authentication, permissions, rendering, durable game state, realtime consistency, storage, integrations, and scaling. It deliberately does **not** create a competing database schema, granular task list, or deployment runbook.

Read it with the six established files:

| Document | Source of truth for |
|---|---|
| [`CLAUDE.md`](./CLAUDE.md) | Claude's operating rules, reporting, approvals, and quality gates |
| [`MASTER_PLAN.md`](./MASTER_PLAN.md) | Product vision, **all 55 selected features**, milestones, and scope |
| [`PHASES.md`](./PHASES.md) | Phase 0–8 order, phase exit criteria, deployment gates A–D |
| [`TASKS.md`](./TASKS.md) | Task IDs, granular checklist, current work package and real progress |
| [`DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md) | Canonical table names, relationships, constraints, SQL, migrations |
| [`RAILWAY_DEPLOYMENT.md`](./RAILWAY_DEPLOYMENT.md) | Local prerequisites; later Git, Railway, secrets, backup, restore and release runbook |
| **`ARCHITECTURE.md` (this file)** | Component ownership, communication and application-level design |

**Conflict rule:** Follow the latest owner decision and the document explicitly authoritative for the subject. The owner's **local-first** rule supersedes historical references to Phase 0 Railway provisioning in older prose. Record any remaining contradictions in a decision log or ask for a targeted document correction; do **not** silently deploy or rewrite unrelated documents.

**Phase discipline:** Claude begins at **P0-01 locally** and changes one verified work package at a time. An architecture drawing is not permission to build later-phase features or start external services.

### 1.1 Design objectives

1. One DM can own multiple independent campaigns and invite 4–5 players to each; co-DM and spectator roles are supported.
2. The group can finish a session, close browsers, stop the local server, and resume the **last committed campaign state** weeks later.
3. Accepted game commands are authenticated, permission-checked, validated, persisted, and then broadcast to authorized viewers.
4. Secrets stay secret: unrevealed enemies, DM notes, private dice rolls, whispers, restricted files and fog data must **not** be transmitted to unauthorized browsers.
5. The exact same game code and committed Drizzle migrations should work against local PostgreSQL now and Railway PostgreSQL later.
6. Render and animate maps efficiently without putting gameplay authority in the browser or requiring a GPU for server-side rules.
7. Optional AV and AI integrations must never prevent core map, character, chat and dice gameplay.
8. Avoid premature microservices. Initially deploy only **`web`** and **`game-api`** app services, with a single `game-api` replica and private state services.

### 1.2 Initial scale and non-goals

**Initial target:** One private gaming group, around 1 DM plus 4–5 concurrent players; multi-campaign support; browser-based desktop UX; synthetic test accounts. Higher throughput is an architectural growth path, **not** a Phase 0 requirement.

**Not in initial scope:** public campaign marketplace, payments, native mobile apps, official D&D Beyond account/content sync, built-in video recording, full official proprietary compendium, automatic enforcement of every possible D&D edition. The campaign rules edition remains undecided and is a versioned configuration setting.

## 2. Architecture at a glance

```mermaid
flowchart TB
    subgraph Browser[DM / co-DM / player / spectator browsers]
      UI[Next.js / React UI]
      CANVAS[PixiJS map canvas]
      MEDIA[LiveKit client - optional]
    end
    subgraph App[Local Node.js processes / future Railway app services]
      WEB[web: Next.js + Better Auth]
      GAME[game-api: Fastify REST + Socket.IO]
      ENGINE[Pure game engine / permissions / visibility]
      STORAGE[Asset storage adapter]
    end
    subgraph State[Local services / future Railway state services]
      PG[(PostgreSQL: canonical state)]
      OBJ[(Private S3-compatible bucket: file bytes)]
    end
    AV[LiveKit media service - optional]
    AI[AI provider - optional, DM-only]

    UI -->|HTTPS: login, session, app routes| WEB
    UI -->|HTTPS: access-controlled REST| GAME
    CANVAS <-->|WSS: commands, authorized events| GAME
    WEB -->|private DB connection| PG
    GAME --> ENGINE
    ENGINE -->|transactions, events, snapshots| PG
    GAME --> STORAGE
    STORAGE --> OBJ
    GAME -->|optional token grants| AV
    MEDIA <-->|WebRTC via LiveKit| AV
    GAME -.->|optional server-side prompts| AI
```

**Important transport distinction:** The browser can connect to public web/API origins, but it can **never** connect directly to the database, object-store credentials, or private Railway service DNS. The PixiJS canvas is a view/controller, not a database or rules engine.

### 2.1 Local development topology (Phases 0–7 and Phase 8 Gate A)

```text
Browser
  ├── http://localhost:3000  → apps/web (Next.js, Better Auth)
  └── http://localhost:4000  → apps/game-api (Fastify, Socket.IO)
                                         │
                          ┌──────────────┴─────────────────┐
                          ▼                                ▼
             local PostgreSQL (127.0.0.1)       local private S3 endpoint
             persistent data folder             (SeaweedFS locally, ADR-026), data folder

Optional, explicitly configured: local/test LiveKit and AI provider.
Default startup requires neither paid AV nor paid AI keys.
Local Git initialization and local commits are permitted.
NO remote Git push and NO Railway services, database, bucket, or credentials yet.
```

Local **test** PostgreSQL and local test bucket must be isolated from the developer's working campaign data. `pnpm services:stop` should preserve data folders; destructive `down -v`, data resets, and restores need clear safeguards.

### 2.2 Final hosting topology (only after distinct owner approvals)

```text
                      Public HTTPS / WSS
                              │
                         Game browsers
                        /             \
       Railway web public domain     Railway game-api public domain
          Next.js + Better Auth       Fastify + Socket.IO (1 replica)
                        \             /
                     Railway private network
                               │
               Railway PostgreSQL (private/default)
               Railway private S3-compatible Bucket

LiveKit Cloud: separate managed AV service, optional.
AI provider: separate server-side integration, optional.
```

Railway staging and production get **separate** app services, PostgreSQL databases, credentials and private bucket instances. Private networking is per environment. A browser cannot resolve `*.railway.internal`; if it calls the API directly the API needs an authenticated **public HTTPS/WSS endpoint**. No private database/public DB proxy is needed for normal app traffic.

**Future simplification option:** place an approved reverse proxy/gateway in front of the two services for a same-origin `/api` and `/socket.io` UX. Do not assume Next.js rewrites can reliably proxy Socket.IO WebSocket upgrades without implementation and deployment tests. The initial design uses explicit API and web origins and narrowly scoped tokens.

## 3. Fixed technology decisions

| Layer | Choice | Architecture responsibility |
|---|---|---|
| Codebase | TypeScript, `pnpm` monorepo | Shared schemas, types, reproducible dependency graph |
| UI | Next.js + React | Dashboards, accessible forms, sheet editor, player controls |
| Identity | Better Auth + PostgreSQL | User registration, password/session lifecycle, protected web routes |
| API | Node.js + Fastify | REST queries/commands, authorization, upload-intent and media-token endpoints |
| Realtime | Socket.IO | Room join, commands, acknowledgements, authorized state-change events |
| Validation | Zod in `packages/shared` | Runtime validation at all untrusted boundaries, protocol versioning |
| Canonical state | PostgreSQL; Drizzle ORM/Kit | Durable relations, transactions, command receipts, events, snapshots |
| Map | PixiJS | Client-only scene graph, camera, textures, tokens, visuals and overlays |
| Rules/game logic | `packages/game-engine` | Pure deterministic movement, grids, dice rules, combat transitions |
| File content | Private S3-compatible adapter | Local S3-compatible store now, Railway private Bucket at final deployment |
| Audio/video | LiveKit, optional | WebRTC voice/video; backend-issued campaign/room-scoped grants |
| DM AI | Optional LLM provider adapter | Private draft generation, cost limits, explicit publish step |
| Testing | Vitest, API/integration tests, Playwright | Permissions, transactions, multiplayer, persistence, UI |
| Hosting | Local processes first; Railway later | `web` and `game-api` plus PostgreSQL and private Bucket per environment |

**No Supabase** is allowed anywhere in these dependencies. Do not secretly replace Railway PostgreSQL with a third-party database. Use a single **PostgreSQL dialect and migration history** locally and when hosted.

## 4. Monorepo structure and code ownership

```text
/
├── CLAUDE.md
├── MASTER_PLAN.md
├── PHASES.md
├── TASKS.md
├── DATABASE_SCHEMA.md
├── RAILWAY_DEPLOYMENT.md
├── ARCHITECTURE.md
├── .env.example                     # placeholder values only
├── .gitignore
├── scripts/local/              # local Postgres + private S3 emulator
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
├── apps/
│   ├── web/
│   │   ├── app/                      # Next.js routing / Better Auth handler
│   │   ├── components/               # DM/player/spectator interface
│   │   └── lib/                      # browser API client, auth, socket hooks
│   └── game-api/
│       ├── src/http/                # Fastify REST, auth checks, validation
│       ├── src/realtime/            # Socket.IO rooms and handlers
│       ├── src/domain/              # application services / use cases
│       ├── src/security/            # ACL and visibility projections
│       ├── src/assets/              # storage adapter / file validation
│       └── src/integrations/        # LiveKit, AI, future integrations
├── packages/
│   ├── db/                           # Drizzle schema, migration files, client
│   ├── shared/                       # Zod contracts, permissions, game DTOs
│   ├── game-engine/                  # pure grid, dice, combat, turn logic
│   ├── map-renderer/                # PixiJS renderer / camera / overlay math
│   └── ui/                           # shared accessible React primitives
├── tests/
│   ├── integration/
│   └── e2e/
└── docs/                             # future focused specifications
```

These directories describe a **target layout**, not files claimed to already exist. Start with the minimal Phase 0 scaffold; add modules as their phases activate.

### 4.1 Dependency direction (enforced)

```text
apps/web ────────> packages/shared, packages/ui, packages/map-renderer
apps/game-api ───> packages/shared, packages/db, packages/game-engine
packages/game-engine ──> packages/shared (pure types only)
packages/map-renderer ──> packages/shared (public scene DTOs only)
packages/db ─────> database driver, Drizzle and schema
```

- **Never** import `packages/db`, database clients, object-store secrets, or Better Auth server secrets into browser bundles.
- `packages/game-engine` does not depend on Next.js, Fastify, Socket.IO, PixiJS, Railway, or database drivers. Keep it deterministic/testable.
- The renderer consumes **viewer-safe** scene DTOs, not raw database entities. A client-side `visible: false` flag is not an acceptable secrecy control.
- Avoid circular imports. The API composes domain services and adapters; the engine does not call HTTP or SQL.
- The web server may use the shared PostgreSQL connection for Better Auth, but ordinary gameplay writes go through **`game-api`**; do not implement competing game mutations in Next.js server actions.

### 4.2 Modules inside `game-api`

| Module | Owned responsibility | Main authoritative entities |
|---|---|---|
| Identity bridge | Verify game access tokens, user identity, current session status | Better Auth user/session + `profiles` |
| Campaign service | CRUD, membership, invite redemption, roles, status | `campaigns`, `campaign_members`, `campaign_invites` |
| Session service | Start/end sessions, resume, recap record | `campaign_state`, `game_sessions` |
| Scene service | Scene CRUD, active scene, grid definition, layers | `scenes`, `scene_layers`, `scene_objects` |
| Token/actor service | Ownership, positions, movement, sheets, attachments | `actors`, `tokens`, actor detail tables |
| Combat service | Initiative, turn advancement, HP, conditions, dice | `encounters`, `encounter_combatants`, `dice_rolls` |
| Vision service | Fog masks, reveal grants, walls, doors, LOS, lights | `fog_regions`, `scene_walls`, `scene_lights` |
| Lore/quest service | Journals, visibility grants, objectives, handouts | `journal_entries`, `journal_grants`, `quests`, objectives |
| Chat service | Public/group/private messages and history | `chat_channels`, `chat_messages` |
| Asset service | Upload intents, metadata, validation, safe retrieval | `assets` + private object store |
| Shop/loot service | Currency, inventory transfers, shared loot | Relevant actor/item/shop tables from schema |
| Realtime coordinator | Join, fanout, command receipts, resync and presence | `game_events`, `command_receipts`, `game_snapshots` |
| Media adapter | Room grants and revocation | `media_rooms` / campaign membership |
| AI adapter | DM-only prompts, drafts, explicit approval/publish | AI draft tables from schema |

Use the **exact** table names and key types in `DATABASE_SCHEMA.md`. The module ownership list is explanatory; it is **not** authorization to add duplicate tables.

## 5. Identity, sessions and service-to-service trust

### 5.1 One canonical authentication provider

- Better Auth, configured with the **same PostgreSQL instance as the game domain**, owns auth `user`, `session`, `account`, verification, and applicable plugin tables. Generate schema using Better Auth's supported adapter/CLI.
- `profiles.auth_user_id` maps to the real generated Better Auth user key. Confirm type before migrations; do not assume UUID for auth-owned tables.
- Mount Better Auth's supported Next.js route in `apps/web` (recommended `/api/auth/[...all]`). Apply its login/registration/password-reset flows server-side.
- Keep auth cookies HttpOnly, Secure in hosted HTTPS environments, and SameSite configured deliberately. Use CSRF protections and origin checks for cookie-backed mutations.
- Account-level login does **not** imply campaign access; every campaign operation resolves current membership and permissions.

### 5.2 Browser-to-API authentication (initial design)

The `web` and `game-api` endpoints may be on different public origins after Railway deployment. Therefore **do not depend on cross-site sharing of Better Auth session cookies** as the game-api's main identity mechanism.

1. User logs into `web` with Better Auth and obtains an HttpOnly web session cookie.
2. Browser calls a protected `web` endpoint (example `/api/game-access`) with its normal same-origin web session.
3. The **web server** validates that session, then signs a **short-lived, audience-restricted game access token** using a backend-only signing key (or private-key/JWKS arrangement). Include minimally `sub`, `iss`, `aud`, `exp`, `iat`, `jti`; do **not** trust role claims as current authorization.
4. Browser holds that token **only in memory** (never localStorage or a URL), sends it as `Authorization: Bearer ...` to the public `game-api` REST endpoint and as a Socket.IO `auth` field during socket handshake.
5. `game-api` validates signature, issuer/audience/expiration and current identity/session-revocation policy. It checks **current campaign membership and resource permissions** for each sensitive request or command.
6. When the token expires, obtain a fresh token from the same-origin `web` endpoint and reauthenticate the socket; denied/revoked users cannot continue receiving restricted events. Stop sending data and disconnect immediately upon known revocation, not merely at token expiration.
7. Restrict game-api HTTP CORS to approved web origins and expected headers/methods. CORS is not authentication; the server still validates every bearer token.

**Implementation decision before Phase 1:** Specify token signature/key rotation, allowed clock skew, revocation strategy, token renewal, CSRF, and issuer/audience values in `AUTH_AND_PERMISSIONS.md`. The above is the default design; do not quietly swap in unaudited session-cookie forwarding or public shared secrets.

**Transport safety:** Use TLS (`https://` and `wss://`) for hosted endpoints. Avoid secrets in query strings or logs. Rate-limit token issuance and reject expired/malformed tokens.

### 5.3 Role- and ownership-based access

Membership roles are scoped to each campaign: `dm`, `co_dm`, `player`, `spectator`. The campaign owner DM has protected ownership. Co-DM rights can have explicit grants; player actor control depends on ownership/assignment; spectator access is narrowly read-only.

Permission checks need **two dimensions**:

- **Action permission:** Can this actor invoke `scene.activate`, `token.move`, `combat.advance`, `asset.read`, etc.?
- **Data visibility:** Is this exact note, hidden token, unrevealed space, dice result, message, asset, or scene detail permitted for this particular viewer?

**Never** use a global `isDM` account flag as authorization. Every query, snapshot, resource download and socket fanout must be campaign-scoped and visibility-filtered. DM/co-DM controls are still subject to explicit grants where required.

### 5.4 Invitations

Invitations are created by authorized members, stored as **hashes** (not reusable plaintext), assigned role/limits/expiration, and redeemed transactionally. Rate-limit guessing, enforce expiry/revocation and idempotent member joins. Invite links contain opaque single-use or bounded-use codes; do not include privileged API or storage credentials.

## 6. API/REST and realtime boundaries

### 6.1 When to use REST versus Socket.IO

| Action | Transport | Why |
|---|---|---|
| Sign up/in/out, password reset | Better Auth HTTPS routes on `web` | Cookie-based user session |
| List/create/manage campaigns and invites | Authorized REST on `game-api` | CRUD/query, durable request/response |
| Read character sheets, journals, session history | Authorized REST | Pagination, caching policy, ACL |
| Request upload/read intent, confirm asset upload | Authorized REST | Validation and private object access |
| Issue LiveKit tokens | Authorized REST | Short-lived, role-scoped AV grant |
| Join game room, move tokens, change turns, roll dice | Socket.IO command + ack | Immediate synchronized game activity |
| Push committed updates, scene changes, chat | Socket.IO room events | Low-latency multi-user fanout |
| Upload/download large binary files | Authorized presigned URL or backend proxy | Keep files out of Socket.IO and PostgreSQL |
| Voice/video | LiveKit WebRTC | Media does not transit through our game state socket |

The client should have **one API client abstraction** for REST and one realtime client abstraction for live game activity. Avoid two independent write paths for the same game state. A REST admin change still goes through an application service with the same validation, DB transaction and event-publication policy.

### 6.2 Example REST surface (illustrative, not final contract)

```text
GET    /health/live
GET    /health/ready
POST   /api/campaigns
GET    /api/campaigns
PATCH  /api/campaigns/:campaignId
DELETE /api/campaigns/:campaignId                 # soft delete
POST   /api/campaigns/:campaignId/invites
POST   /api/invites/redeem
GET    /api/campaigns/:campaignId/snapshot
GET    /api/campaigns/:campaignId/sessions
POST   /api/campaigns/:campaignId/assets/upload-intent
POST   /api/campaigns/:campaignId/assets/confirm
GET    /api/campaigns/:campaignId/assets/:assetId/access
POST   /api/campaigns/:campaignId/media-token
```

The `web` app additionally hosts Better Auth routes and `/api/game-access` for token exchange. The `game-api` must validate campaign membership and object-level access on **every** route including snapshots, signed-file access and media tokens.

### 6.3 Canonical command envelope

```json
{
  "protocolVersion": 1,
  "commandId": "client-generated-uuid",
  "campaignId": "campaign-uuid",
  "sceneId": "scene-uuid",
  "expectedVersion": "7",
  "payload": {"tokenId":"token-uuid","destination":{"x":6,"y":3},"snapToGrid":true}
}
```

The event name (`token.move`) is the Socket.IO event, not a payload field. `expectedVersion` is the version of the **resource being changed** (here `tokens.version`; `actors.version` for sheet/HP edits, `encounters.version` for turn changes) — ADR-029; `REALTIME_PROTOCOL.md` §6.1 is the wire-contract authority. Versions are represented as decimal strings over the wire to avoid JavaScript integer precision loss if a PostgreSQL `bigint` grows beyond the safe integer range. All externally supplied IDs and payloads are validated against Zod schemas. `sceneId` is optional only for legitimately campaign-wide actions; validate it belongs to the stated campaign when present.

**Acknowledgement example:**

```json
{
  "ok": true,
  "commandId": "client-generated-uuid",
  "committedVersion": "185",
  "resourceVersion": "8"
}
```

**Rejected/conflicting command example:**

```json
{
  "ok": false,
  "commandId": "client-generated-uuid",
  "error": { "code": "STALE_VERSION", "message": "That token moved; showing its current position.", "retryable": false }
}
```

Never expose stack traces, private entity details, hidden combat state, or other players' messages in error responses. Version scope (ADR-029): conflicts are detected per resource; `campaign_state.state_version` is the monotonic per-campaign **commit order** used for events, receipts and snapshots, and is not exposed raw to players (they receive an opaque `viewCursor`).

### 6.4 Transactional command pipeline

```mermaid
sequenceDiagram
  participant C as Player browser
  participant S as Socket.IO handler
  participant A as AuthZ + domain service
  participant P as PostgreSQL
  participant V as Viewer-specific projection
  participant O as Other authorized browsers
  C->>S: token.move(commandId, expectedVersion, position)
  S->>A: validate identity, membership, role, token ownership
  A->>P: BEGIN; lock state, check receipt and version
  A->>P: update token + campaign version + game event + receipt
  P-->>A: COMMIT (canonical state)
  A-->>C: ack accepted / existing receipt for retry
  A->>V: select recipients and redact per viewer
  V-->>O: versioned token-moved event
  V-->>C: versioned state update
```

Implementation requirements:

1. **Authenticate** socket and command actor. Verify current membership/permissions *again*, not only at socket join.
2. **Validate** Zod payload; campaign/scene/actor membership, current encounter movement constraints and resource visibility.
3. Look up `command_receipts` using a unique idempotency scope (for example, campaign + actor + command ID). A duplicate must return the prior decision rather than applying damage or spending gold twice.
4. In one PostgreSQL transaction, **serialize conflicting mutations** (row lock and/or optimistic version check), validate state, update relevant tables, increment `campaign_state.state_version`, append `game_events`, and store `command_receipts`.
5. **Commit before notifying others.** Never broadcast an uncommitted move/roll. Return an acknowledgement carrying the accepted version and event identity.
6. Broadcast **per-viewer authorized projections** to applicable room recipients. If fanout fails after commit, clients still reconcile from saved events or a fresh snapshot on reconnect. A separate reliable outbox/dispatcher is an optional future improvement if tested broadcast reliability demands it; do not claim transactional exactly-once network delivery.
7. On version conflict, send a safe `STALE_VERSION` rejection (REALTIME_PROTOCOL.md §6.2) and trigger canonical resync. Do not apply stale client state as an overwrite.

**High-frequency exception:** cursor positions, transient token drag previews, hover, ping animation and presence may use ephemeral throttled messages without committing each frame. The final accepted token position **must** use the durable command path.

### 6.5 Room names and fanout

Conceptual room namespaces:

```text
campaign:<campaignId>             # membership-scoped participation
scene:<sceneId>                   # currently viewed authorized scene
campaign:<campaignId>:dm         # DM/co-DM-approved recipients only
user:<userId>                    # authenticated personal notices/whispers
```

Room names are internal routing hints, **not access control**. Before joining and before each emitted event, verify access; for any event with private content, compute an allowed recipient set and a **different sanitized payload** for each visibility class/user as needed. Never broadcast a full DM object to a public room with `visibility: hidden` merely for the UI to ignore it.

### 6.6 Reconnection and weeks-later resume

Socket.IO delivery is not a durable event log by itself. Treat loss, duplicate sends and delayed acknowledgements as routine:

1. Client reconnects and obtains a valid fresh game access token if needed.
2. Server authenticates, checks campaign membership and current view authorization.
3. Client supplies its last committed `stateVersion`, protocol version and the active scene/campaign it intends to view.
4. Server checks whether it can replay **authorized and safely reprojected** missed events. If event retention, role change, fog change, protocol change, gap or ambiguity makes replay unsafe, return a fresh viewer-specific snapshot.
5. Client replaces canonical state, drops stale optimistic edits, and recovers only still-valid local UI intent. Duplicated `commandId` retries cannot duplicate authoritative state changes.
6. On logout or membership revocation, close active sockets, invalidate ongoing access and clear sensitive in-memory state.

A **weeks-later return** always reloads the saved PostgreSQL state, rather than trusting a browser cache or old Socket.IO recovery window.

### 6.7 Presence

Presence is **ephemeral**: socket connection IDs, heartbeat, disconnect grace period and possibly a short-lived in-memory map. It can be reconstructed on reconnect; do not confuse "online" state with campaign membership. A DM may see whether players are online, but session persistence must not depend on presence being saved.

## 7. Persistence and schema integration

**`DATABASE_SCHEMA.md` owns the complete relational model.** Architecture code references those existing tables instead of redefining them. Typical relationships:

```text
Better Auth user/session
    └── profiles
        ├── campaigns (owner)
        └── campaign_members (per-campaign role)

campaigns
    ├── campaign_state [active scene + monotonic state_version]
    ├── campaign_invites, game_sessions
    ├── assets [bucket, object_key, metadata; NOT raw file bytes]
    ├── scenes ─ scene_layers / tokens / scene_objects / walls / lights / fog_regions
    ├── actors ─ items / spells / conditions / attributes / companion relations
    ├── encounters ─ encounter_combatants; dice_rolls
    ├── journal_entries / journal_grants / quests / quest_objectives
    ├── chat_channels / chat_messages
    ├── game_events / command_receipts / game_snapshots
    └── optional media and AI records
```

### 7.1 Write authority and data ownership

- Only the backend executes writes and membership-scoped queries to PostgreSQL. Browser state is a projection/cache.
- Every durable campaign record must be owned directly or transitively by a `campaign_id`, with cross-campaign FK/authorization checks.
- Authoritative changes update real relational entities **and** durable command/event state in consistent transactions; snapshots accelerate restore but do not replace relational integrity.
- Use UTC timestamps; store campaign-world time separately if needed. `jsonb` can hold versioned ruleset extras, never replace essential ownership/visibility indexes and FKs.
- Roll results originate on the server using an appropriate cryptographically secure random source. A roll's visibility, actor, notation, modifier and result are saved and disclosed only to allowed viewers.
- Use `numeric`/suitable precise representations for scene coordinates according to `DATABASE_SCHEMA.md`; do not use browser screen pixels as DB geometry.
- Apply Drizzle migrations locally to both clean and populated isolated test DBs. Hosted migrations happen only at approved Railway stages, by **one designated migrator**.

### 7.2 Automatic saving means committed writes

The term "autosave" must not imply periodic snapshots are the only persistence mechanism:

- Every accepted action that matters after a session — movement, HP, initiative, inventory, journal publish, scene activation, fog reveal — commits its canonical change immediately.
- Periodic/incremental `game_snapshots` are an optimization for faster reads/resume.
- Transient pointer position, animation particles, video frames and typing indicators are not written as ordinary gameplay events.
- On API restart, reconstruct from PostgreSQL, then issue current safe snapshots to reconnecting clients.
- Hard campaign deletion, data purges and restoration need explicit owner-controlled safeguards and retention decisions.

### 7.3 Local data versus future hosted data

There is **no automatic transfer** of local campaign records or uploaded assets into Railway when code is deployed. The normal staging/production release creates separate databases, runs reviewed migrations and creates necessary safe seed data. If the owner later wants their existing local campaign copied, treat it as a **separately approved data migration** with player consent/appropriate handling, DB export, asset copy, object key verification, referential checks, and rollback.

## 8. Private asset storage architecture

### 8.1 S3-compatible adapter

Provide an interface such as:

```ts
interface AssetStore {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  head(key: string): Promise<{ size: number; contentType?: string } | null>;
  remove(key: string): Promise<void>;
  createAuthorizedReadUrl(key: string, ttlSeconds: number): Promise<string>;
  createUploadIntent(key: string, constraints: UploadConstraints): Promise<UploadIntent>;
}
```

The actual production API/types should be adjusted after testing the SDK and its presigned POST/PUT support. The example is **conceptual**, not a claim of an already implemented interface.

**Development:** private local S3-compatible bucket (SeaweedFS), persistent local data folder. **After release approval:** Railway private S3-compatible Bucket in staging and a separate private bucket in production. The `assets` table stores logical bucket/object keys and metadata, not a permanent public download link.

### 8.2 Upload flow

1. Browser requests an upload intent (`campaignId`, intended use, MIME, size, relevant owner/visibility). Server authenticates and authorizes.
2. Server generates an unguessable object key, validates file-type and size limits, and creates a **short-lived**, constrained presigned upload (or controlled server upload). Avoid user-supplied arbitrary object paths.
3. Browser uploads directly to the local/hosted bucket when supported by policy/CORS.
4. Browser submits completion; server verifies object existence, size, type, ownership, and any required scanning/processing before marking asset usable.
5. Metadata goes to PostgreSQL. File keys are private; an incomplete/failed upload is cleaned up by a safe maintenance process.

**Rule:** Never expose S3 access keys, `DATABASE_URL`, bucket credentials, or privileged file inventory to the browser.

### 8.3 Authorized downloads and secret handouts

On every request to view a map, token image, private handout, or attachment, the API validates campaign membership **and visibility/recipient grants**. Then it either:

- issues a very short-lived signed **single-object** read URL, or
- streams/proxies the file for particularly sensitive or quickly revocable content.

A signed URL can remain usable until expiry after a member is revoked; use a short TTL or proxy for highly sensitive DM/private files and refresh authorized URLs on demand. Never embed long-lived signed links in persistent chat messages or publish hidden asset identifiers in public scene payloads.

### 8.4 Provider differences and backups

S3 compatibility is **not** identical lifecycle/backup behavior. Re-test CORS, multipart upload, URL style, presigning, MIME, object deletion and permissions in Railway staging. Railway's bucket documentation currently lists **no native object versioning, object lock, lifecycle configuration or server-side encryption**; do not design restore guarantees based on those unsupported capabilities. Maintain a separately verified **asset-copy/archive and restoration strategy**, alongside PostgreSQL backups. See `RAILWAY_DEPLOYMENT.md`.

## 9. Map renderer and game geometry

### 9.1 Responsibilities

**PixiJS (`packages/map-renderer`) owns visual display only:**

- Scene background texture and asset loading.
- Camera translation, scale/zoom, pan, fullscreen, resize/DPR.
- Square and hex grid overlays, alignment guides and snapping previews.
- Token sprites/portraits, rotation, selectable highlights and conditions.
- World object and environmental art layers, visual weather, visual spell templates.
- Rendered fog masks, lighting effects and view transitions.
- Accessible UI overlays in DOM for keyboard movement, tooltips, chat, sheet panels and DM controls.

**Game engine/backend owns truth:**

- Grid/hex coordinate transforms, measured distance and movement acceptance.
- Actor-token ownership, movement limits and turn state.
- Scene/layer ownership, hidden-object filtering, fog reveal rights and sight visibility.
- Wall/door collision or line-of-sight policy (manual DM overrides as required).
- Scene version and accepted movement; never treat PixiJS sprite coordinates as committed state.

### 9.2 World coordinates and grids

Store geometry in **scene-world coordinates** and stable grid metadata. Maintain distinct transforms:

```text
client pointer pixel → inverse camera transform → scene-world coordinate
scene-world coordinate → square/hex logical grid coordinate → optional snap
logical grid coordinate → server validation → persisted scene position
persisted scene position → per-viewer projected DTO → renderer transform
```

For **square grids**, store cell width/height, origin offset, orientation/alignment and display units. For **hex grids**, choose axial `(q,r)` or cube coordinate internally, clearly record pointy/flat orientation and use one canonical conversion/distance library in `packages/game-engine`. Grid configuration must be versioned and not destroy existing tokens when visually re-aligned without DM confirmation.

### 9.3 Layer and visibility ordering

Recommended conceptual rendering order (adjust to scene contents):

1. Map background.
2. Grid overlay and terrain.
3. Environmental/interactive objects.
4. Tokens/creatures and statuses.
5. User drawings and spell templates.
6. Fog/lighting/masks and presentation effects.
7. UI selection, ruler/ping and accessibility overlays.

**DM-only layers are separately authorized data, not merely higher z-index.** A player snapshot contains no DM-hidden layer definitions, hidden enemy token rows, unrevealed object metadata, private journal text, or confidential asset URLs. Spectator projections may be stricter than player projections.

### 9.4 Fog, walls, lighting and line of sight

Phase 3 begins with **manual DM fog reveal** and player-safe scene projection. Phase 5 adds walls, doors, line of sight, vision sources, torches/darkvision, and dynamic lighting. Keep the visibility model independent of render effects:

```text
Server truth:   visibility/ownership rules + scene geometry + reveal grants
Server output:  authorized entities and coarse visibility regions per viewer
Browser view:   draw masked/illuminated map using only authorized details
```

Do not leak the unrevealed room layout, hidden walls, enemies, or object names via scene serialization, search, autocomplete, event replay, asset requests, or direct APIs. If a DM's background image itself reveals secrets under merely visual fog, enforce the product's spoiler expectations: visual fog can block the viewport, but downloaded whole-image assets are potentially inspectable. For high-secrecy maps, use pre-revealed/segmented tiles or separated DM vs player backgrounds as needed; define the accepted threat model before claiming full map secrecy.

### 9.5 Editing and visual extras

- Draw/ruler/ping tools begin as minimal shared interactions in Phase 3; persist only drawings intended to survive sessions.
- Phase 5: shape geometry (cone, circle, line), props, LOS, hex, lighting.
- Phase 6: built-in dungeon/map editor and reusable templates.
- Phase 7: animated dice, weather, particle effects with accessibility/motion settings.
- Visual effects should degrade gracefully on slower hardware without breaking the accepted authoritative state.

## 10. Characters, dice and combat architecture

### 10.1 Ruleset-neutral core

The project owner has **not picked a D&D rules edition**. Separate game data and calculations from edition-specific content:

```text
RulesetDefinition (id, version, license/source, supported mechanics)
Actor (campaign-scoped identity, owner/permissions, shared numeric stats)
ActorRulesData (versioned structured fields and custom/homebrew properties)
GameEngine (pure actions and validation)
UI sheets (renders editor appropriate to selected ruleset)
```

Support manual DM overrides for HP, rolls, conditions, initiative and rules exceptions. Never ship paid/proprietary compendium text or graphics without licensing; permitted SRD packs require provenance and attribution.

### 10.2 Dice service

Supported dice include **d4, d6, d8, d10, d12, d20, d100**, modifiers, advantage/disadvantage and public/private/DM-only visibility.

- Client sends dice **intent/notation**, not fabricated authoritative outcomes.
- Server parses an allowlisted, bounded grammar; limits roll count, dice sides, expressions and rate.
- Server draws random values and records the roll context/result under visibility rules.
- Only allowed recipients get a roll event; a hidden roll is not later leaked in combat audit/API responses unless deliberately revealed.
- 3D dice are optional **presentation**; they visually replay an already committed server result, never determine it.

### 10.3 Combat commands

Use one canonical encounter/turn state in PostgreSQL. Typical actions:

```text
encounter.create / encounter.start / encounter.pause / encounter.resume
combat.advanceTurn / combat.applyDamage / combat.applyHealing
combat.setInitiative / combat.setCondition / combat.moveToken
roll.request / attack.request / save.request
```

For a mutation: check actor ownership/co-DM permissions, encounter phase, current turn/movement ruleset, current state version and relevant conditions; use a PostgreSQL transaction; broadcast only safe changed fields. Reusable encounters are templates or copied instances, not a mutable shared encounter that unexpectedly changes previous sessions.

### 10.4 Character lifecycle and party resources

- Actors are independent from map tokens (the same character/NPC may appear as a token in multiple scenes).
- Character sheets include stats, AC/HP/speed, skills, equipment, inventory, spells/slots, conditions and attachments in Phase 3.
- XP/milestones, level progression, guided creation and familiars/companions arrive in Phase 6.
- Party loot and shops use **server-side atomic item/currency transfers**, not two independent edits. Currency uses normalized integer smallest units, not floating point.
- Encounter difficulty estimator must name the ruleset/assumptions and permit DM adjustment. Do not silently pretend edition-neutral formulas are universal.

## 11. Campaign content, chat, AV and AI

### 11.1 Journals, quests and handouts

Campaign lore, locations, NPC notes, quest objectives and recaps persist in PostgreSQL. Journal/handout access uses explicit **visibility grants** and owner permissions:

- DM-private note: available only to DM and explicitly granted co-DM.
- Party entry: readable by authorized campaign players, subject to publication state.
- Custom private handout: delivered to specifically granted users; not leaked to everyone in the room.
- Spectator: only the deliberate spectator subset of published records.

An unpublished draft must not appear in search indexing, previews, socket events, asset links or player-facing query endpoints.

### 11.2 Text chat and whispers

Store durable chat with sender, campaign/channel and recipient authorization. Keep public/group/DM whisper messages in separate audience projections. Validate membership at send and retrieval time, rate-limit spam, escape rich text safely, and never include confidential message bodies in general logs. Rejoining after a month loads permitted history without exposing someone else's whispers.

### 11.3 Voice/video via LiveKit

- Keep voice/video **out of Socket.IO gameplay payloads**. The browser's LiveKit client connects directly to the managed/self-hosted LiveKit service using WebRTC.
- The game API checks current campaign membership and role before issuing a **short-lived LiveKit token** containing only that user's scoped room grants.
- Use opaque room and participant identifiers (avoid email/PII in names), configurable mute/camera controls, visible participant state, and clear disconnect UX.
- Revocation policy: immediately deny **new** tokens, and use LiveKit server-side participant removal/permission revocation for already connected members when supported/tested. Token expiration alone is not an instant kick.
- Local default: mock/disabled AV, or approved LiveKit local/test environment in Phase 4. Deployment on Railway does **not** imply that WebRTC media servers run inside the `game-api` process. LiveKit Cloud is the initial hosted recommendation; approval/costs required before enabling.
- If media is unavailable, maps, chat, saving, combat and journals still work.

### 11.4 Optional DM AI assistance

AI is a **Phase 7 opt-in service** for draft NPCs, encounters, recap suggestions and prep material. Provide a provider adapter and server-only secret. Never send private player/campaign text externally without explicit owner-approved data handling and opt-in; do not auto-publish AI content. Track cost/limits and mark drafts as unreviewed. An AI outage cannot interrupt a running session.

## 12. Infrastructure, releases and secrets

### 12.1 Local environment requirements (now)

- Local `apps/web` and `apps/game-api` run as normal developer processes; local service scripts (`pnpm services:*`) hosts **PostgreSQL** and private S3-compatible **asset storage**.
- Keep database and object-store ports bound to localhost unless a test explicitly requires more; use persistent **data folders** for working data and disposable test volumes separately.
- Use `.env.example` with names/placeholders only. Keep actual `.env.local` or equivalent ignored; validate required configuration at startup.
- Separate server-only env (`DATABASE_URL`, auth signing credentials, S3 secret, AI/media service API secrets) from explicitly public browser config (`NEXT_PUBLIC_GAME_API_URL`, etc.).
- No hosted Railway URLs, accounts, resources, keys, or public Git remote are required during Phases 0–7.
- Seed only disposable synthetic demo content for tests, including DM, co-DM, players, spectator, hidden tokens and whispers.

### 12.2 Railway deployment (only Phase 8, approvals A–D)

1. **Gate A — local release candidate:** full local integration/regression tests, 1 DM + 4–5 browsers, save/restart/resume, data restore and owner signoff.
2. **Gate B — Git promotion:** explicit approval, private remote, secret scan, push tested commit, clean-checkout/CI checks. A remote push is not deployment approval.
3. **Gate C — Railway staging:** explicit approval, separate staging `web`, `game-api`, **Railway PostgreSQL**, **Railway private Bucket**, run reviewed migration exactly once, synthetic tests, hosted DB and asset recovery exercise.
4. **Gate D — Railway production:** explicit approval, isolated production equivalents, deploy reviewed SHA, smoke test and monitor; preserve documented rollback/forward-fix options.

Use service references and private network for server-to-server Postgres access. Keep the `game-api` public domain because browser REST/WSS needs it in the initial two-origin design. HTTPS, CORS, session cookies, WSS upgrade handling and signed storage URLs must be revalidated in Railway staging.

**Hosted migrations:** Railway supports pre-deploy commands with runtime private-network access, but **only one designated migrator** may run them. Avoid running DB migrations from every `web`/`game-api` instance; do not run DB migrations during build time. Review the deployment behavior, rollback plan and operator approval in `RAILWAY_DEPLOYMENT.md`.

**Bucket limitations:** Railway private Buckets are S3-compatible and separate by environment, but do not assume object versioning or built-in object recovery/backups. Verify and test an independent asset-backup process.

### 12.3 Threat model and operational guardrails

| Threat / failure | Required control |
|---|---|
| Player guesses campaign/scene ID | Membership-scoped queries and authorization for every API/socket action |
| Player inspects network for invisible monster | Per-viewer projections; never serialize hidden entities to player |
| Role changes mid-session | Recheck commands, sever affected room access, revoke/reissue tokens |
| Stale duplicate damage command | Idempotent command receipt and one committed mutation |
| Two players move same token simultaneously | Serialized state/version conflict; one canonical winner and resync |
| Server crashes after DB commit | Durable receipt/event + reconnect snapshot, no uncommitted broadcast |
| Asset URL copied to another person | Short TTL; authorization on issuance; proxy highly sensitive assets |
| Uploaded SVG/HTML/XSS or oversized file | Allowlisted MIME/types, size/content validation, safe serving headers |
| Chat/journal HTML injection | Safe rich-text rendering, escaping/sanitization and CSP |
| Invite brute-force or auth abuse | Rate limit and hashed expiring invitations |
| One campaign sees another's data | Campaign-bound FKs and authorized filter on all collections |
| DB saved but images missing after restore | Independent database **and object asset** recovery verification |
| LiveKit unavailable | Graceful media-only degradation; tabletop remains playable |
| Local development accidentally uses production DB | Startup configuration guardrails; isolated environment variables |
| Railway auto-deploys before approval | Explicitly disable/control automatic deploy until owner authorization |
| Secrets exposed in browser/logs/Git | Server-only env; redact logs; secret scanning; rotate on exposure |

### 12.4 Health, logs and observability

- `/health/live`: process is alive; do not make it fail due to a brief DB outage.
- `/health/ready`: verify the game API can serve canonical actions, including DB connectivity; report only safe diagnostics.
- Structured JSON logs with correlation/request ID, command ID, campaign ID **when safe** and status/duration, never sensitive payloads.
- Track socket connected/disconnected, event replay/snapshot resync, command conflict rate, transaction latency, upload failures and AV connection failures.
- Graceful shutdown: stop admitting commands, let in-flight DB transactions settle, close sockets, then exit. Any committed-but-unbroadcast action is corrected by resync.
- Define retention and data deletion policies before production. Observability data must not expose hidden DM content or personal player information.

### 12.5 Performance goals (targets, not benchmarks already passed)

- Typical room: **1 DM + 4–5 players**, around 100 map tokens.
- Responsive visual pan/zoom at typical laptop frame rates with scalable effects quality; test without assuming high-end GPU.
- Gameplay command acknowledgement target near **500 ms** under healthy ordinary conditions; real latency depends on network/hosting and must be measured, not guaranteed.
- Reduce bandwidth with scene-level subscriptions, coarse presence updates, event deltas and short-lived image caching when authorized.
- Start with one `game-api` replica. Only later consider Redis/shared Socket.IO adapter, sticky sessions and multi-replica coordination when evidence justifies them. PostgreSQL remains canonical if scaling occurs.

## 13. Testing and acceptance architecture

The following are **required future tests**; none are marked complete by this document.

| Layer | Required tests | Earliest phase |
|---|---|---|
| Monorepo | clean local install/build, lint, format, typecheck | 0 |
| PostgreSQL | migrations fresh/populated; transactions; campaign boundaries; data survives restart | 0–2 |
| Assets | private local upload/read/delete; signed URLs; persistence; independent restore | 0–2 |
| Auth | login/logout, expiration, invitation, role changes, identity bridge | 1 |
| API security | player cannot mutate DM-only endpoints; unauthorized GET doesn't leak metadata | 1–4 |
| Realtime | ordered broadcast, duplicate ID handling, concurrent move conflict, ack after commit | 2–3 |
| Recovery | disconnect/reconnect; restart API; active scene/HP/turn survives | 2–4 |
| Map engine | square/hex conversion, snapping, transform, LOS, fog viewers, DM layer hiding | 2–5 |
| Game rules | dice ranges, roll visibility, damage, spells/slots, inventory transaction | 3–6 |
| Communication | whispers, handout ACL, journal search, AV token grants/revocation | 4 |
| Advanced VTT | dynamic lighting, wall/door behavior, areas, saved editor output | 5–6 |
| Optional features | AI drafts DM-only; animated dice match canonical roll | 7 |
| End-to-end | DM plus 4–5 player browsers; resume campaign weeks later | 2–8 |
| Hosted readiness | Git SHA, Railway staging/production isolation, hosted restore and rollback | 8 only |

**Minimum important multi-user security scenarios:**

1. A player opens devtools: no unrevealed enemy data appears in scene snapshots, REST responses, Socket.IO messages or signed file links.
2. Spectator cannot move tokens, advance initiative or download DM-private handouts.
3. Co-DM without a particular grant cannot exercise owner-only controls.
4. Two users move the same token with the same expected version: one update commits, the other receives a conflict and canonical resync.
5. A roll with DM-only visibility is persisted but never appears in public roll history or other players' events.
6. A member is revoked during a session: further commands and restricted snapshots fail, relevant sockets are disconnected, and new AV grants are denied.
7. Kill/restart `game-api` mid-encounter; all committed HP, initiative, scene state, notes and inventory restore from PostgreSQL.
8. Reset a **disposable** local environment from a separate DB dump and object-store backup; confirm both metadata and actual map/handout bytes work.
9. Test another campaign's IDs in endpoints: authorization and tenant isolation prevent reads/writes across campaigns.
10. No remote Git push or Railway service was required to pass the local Phase 0–7 tests.

### 13.1 Testing responsibility by module

- **Game engine:** pure unit tests with deterministic seeds/test RNG injection; real dice production RNG remains secure.
- **DB/domain:** integration tests with disposable local PostgreSQL, assert transaction rollback and constraints.
- **HTTP/socket:** route and room-level authorization tests and malformed payload fuzz cases.
- **Rendering:** geometry tests plus browser visual snapshots for representative scenes; verify accessibility fallback controls.
- **Whole app:** Playwright multi-context sessions for DM/player/spectator and reconnect scenarios.
- **Operations:** recovery scripts and later Railway staging verification with **recorded actual results**.

## 14. Architecture-to-phase implementation map

| Phase | Primary architectural output | No early shortcuts |
|---|---|---|
| **0** | Local monorepo, Next/Fastify skeleton, Drizzle and Better Auth skeleton, local PostgreSQL + SeaweedFS, test harness | No Railway, no hosted credentials, no remote push |
| **1** | Identity bridge, campaign domain, role ACL, invite service, dashboards | No client-trusted roles |
| **2** | Pixi basic maps, square grid, token commands, Socket.IO, transactional events/snapshots, reconnect | No browser-as-source-of-truth |
| **3** | Sheets, dice, combat, DM fog, ruler/drawing | No client-generated authoritative rolls |
| **4** | Journals, quests, handouts, private chat, session history, optional local/test LiveKit | No private message/asset broadcast |
| **5** | Hexes, walls, doors, LOS, dynamic lighting, templates, props | No hidden map/entity leaks |
| **6** | Map editor, guided creation/leveling, licensed compendium, pets, loot and shops | No unlicensed premium content |
| **7** | Animated 3D dice, weather effects, optional private AI draft assistant | No AI auto-publication |
| **8 Gate A** | Full local release candidate/rehearsal/recovery, owner approval | No remote push yet |
| **8 Gate B** | Explicitly approved private Git push/CI | No Railway deployment without Gate C approval |
| **8 Gate C** | Approved Railway staging, independent Postgres/bucket, migration and restore proof | No production data copy by default |
| **8 Gate D** | Approved Railway production and monitored launch | No unapproved destructive changes |

`PHASES.md` and `TASKS.md` remain the exact authorities for the subtask breakdown and checkboxes. This is a dependency map, not a second progress tracker.

## 15. Architecture decisions and unresolved questions

These questions do not block starting **P0-01**. Resolve them through owner decisions, record consequences, and adjust the relevant future docs before implementation of affected phases:

| Question | Default until decided | Decision needed by |
|---|---|---|
| D&D rules edition | Versioned ruleset-neutral foundation, manual DM override | Before deep combat automation (Phase 3/6) |
| Game access token format | Short-lived signed issuer/audience-bound token, kept in memory | Phase 1 |
| Campaign spectator chat/AV | Denied by default unless DM grants access | Phase 1/4 |
| Map secrecy threat model | Server filters entities; particularly sensitive assets use safe segmentation/proxy | Phase 2/5 |
| D&D compendium content | Homebrew + explicitly licensed SRD resources with attribution | Phase 6 |
| Undo/redo of canonical events | No generic rewind; explicitly authorized compensating commands | Phase 3–6 |
| Local AV testing | Disabled by default; approved local/test LiveKit only | Phase 4 |
| AI provider, privacy and cost | Disabled until owner opts in | Phase 7 |
| Local campaign data import to hosted | Clean hosted DB by default; separate approved import if needed | Phase 8 |
| Game API scaling | One process/replica; PostgreSQL authoritative | After performance evidence |

## 16. Claude's first implementation instruction (do not skip ahead)

> **Current work starts at local Phase 0 / P0-01 only.** Read the six companion files and this architecture specification. State which exact task IDs and source files are being addressed. Create the smallest pnpm + strict TypeScript monorepo skeleton and required empty package boundaries; stub health checks and Zod/Drizzle interfaces as specified in `TASKS.md`. The next Phase 0 packages introduce local PostgreSQL and private local object storage. Run actual checks, record observed outcomes, and update task/phase status only after verification. **Do not push to a remote, use any Supabase component, create Railway services, connect to Railway PostgreSQL, provision a Railway Bucket, purchase AV/AI services, or move into Phase 1 without the required gate.**

At end of every Claude work session report: current phase/task ID, files changed, tests actually run/passed/failed, any migrations, risks and blockers, next smallest local task, and whether any external approval is needed. Use `CLAUDE.md`'s established handoff template.

## 17. Reference documentation (re-check at implementation time)

- Better Auth for Next.js: https://better-auth.com/docs/integrations/next
- Better Auth installation/schema: https://better-auth.com/docs/installation
- Socket.IO delivery guarantees: https://socket.io/docs/v4/delivery-guarantees/
- Socket.IO connection-state recovery: https://socket.io/docs/v4/connection-state-recovery
- PixiJS architecture: https://pixijs.com/8.x/guides/concepts/architecture
- LiveKit access tokens and grants: https://docs.livekit.io/frontends/reference/tokens-grants/
- Railway PostgreSQL: https://docs.railway.com/databases/postgresql
- Railway private networking: https://docs.railway.com/networking/private-networking
- Railway private S3-compatible Buckets: https://docs.railway.com/storage-buckets
- Railway file upload/serving patterns: https://docs.railway.com/storage-buckets/uploading-serving
- Railway pre-deploy commands: https://docs.railway.com/deployments/pre-deploy-command
- SeaweedFS (local S3-compatible store, ADR-026): https://github.com/seaweedfs/seaweedfs

---

**Change control:** Preserve all **55 selected features** and the local-first → approved Git → approved Railway staging → approved Railway production order. Changes to stack, external services, visibility/privacy rules, schema authority or deployment timing require explicit owner approval and corresponding document updates. **No Supabase.**
