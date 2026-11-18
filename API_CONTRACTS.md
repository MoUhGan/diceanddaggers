# API_CONTRACTS.md — REST and HTTP API Specification

> **Project:** Custom D&D Virtual Tabletop (VTT)  
> **Document version:** 1.0 — design specification, **not implemented or tested**  
> **Prepared:** 2026-11-09  
> **Local development:** Next.js web at `http://localhost:3000`, Fastify game API at `http://localhost:4000`, **local PostgreSQL**, private local S3-compatible object storage  
> **Approved final hosting:** Railway `web` + `game-api` + isolated Railway PostgreSQL + private Railway Bucket per environment (staging and production)  
> **Release sequence:** Build and test locally → owner-approved remote Git push → owner-approved Railway staging → owner-approved Railway production  
> **Prohibited:** Supabase database/Auth/Storage/Realtime, premature Git pushes, hosted provisioning before Phase 8 approval  
> **Related specifications:** [`MASTER_PLAN.md`](./MASTER_PLAN.md), [`ARCHITECTURE.md`](./ARCHITECTURE.md), [`DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md), [`AUTH_AND_PERMISSIONS.md`](./AUTH_AND_PERMISSIONS.md), [`REALTIME_PROTOCOL.md`](./REALTIME_PROTOCOL.md), [`PHASES.md`](./PHASES.md), [`TASKS.md`](./TASKS.md), [`CLAUDE.md`](./CLAUDE.md), [`RAILWAY_DEPLOYMENT.md`](./RAILWAY_DEPLOYMENT.md)

## 1. Purpose, authority, and implementation rules

This document is the **implementation contract for HTTP/REST routes** used by the web dashboard and game API. Claude should use it to create shared runtime schemas, handlers, authorization tests, generated OpenAPI documentation, and typed clients **only as the corresponding development phase begins**.

- **Authoritative documents:** `DATABASE_SCHEMA.md` defines tables; `AUTH_AND_PERMISSIONS.md` defines exact identity and permissions; `REALTIME_PROTOCOL.md` defines live commands/event fanout; `PHASES.md` and `TASKS.md` define ordering and gate checks. This file defines HTTP routes, request/response shape, pagination, errors, and REST-to-realtime interactions. If a discrepancy arises, **stop, document the conflict, and reconcile before coding**. Do not create a competing data model.
- **No code or service is claimed to exist.** Endpoint names and example bodies below are proposed v1 contracts, not evidence of a running API.
- **Build locally first.** Phases 0–7 and Phase 8 Gate A use only local PostgreSQL and a private local S3-compatible bucket (SeaweedFS (ADR-026)). No Railway or external Git actions until separately authorized in Phase 8. The very same Drizzle migrations and typed service code later run against Railway PostgreSQL.
- REST handles **account/session exchange, campaign administration, querying and editing content, assets, character preparation, and history**. Socket.IO handles **live token movement, dice, combat, fog changes, scene activation, live chat, in-session journal publication and quest updates**, according to `REALTIME_PROTOCOL.md`. Do not create uncoordinated REST and socket write paths for the same live operation.
- Game API is **server-authoritative**. Every campaign-scoped endpoint validates current user identity, active session, membership, role/grants, target ownership, target campaign ancestry, and data visibility. Never expose a complete DM object and hide fields only in the browser.
- Do not implement a separate account table or custom password API. Better Auth owns its generated user/session/account/verification tables, and app profiles link through `profiles.auth_user_id`.
- Rollout by phase; a route in this design does not authorize Claude to implement all future capabilities during Phase 0.

### 1.1 Service and URL ownership

| Owner | Local base | Responsibility |
|---|---|---|
| `apps/web` (Next.js) | `http://localhost:3000` | Better Auth, secure cookie session, protected dashboard, short-lived game token issuance |
| `apps/game-api` (Fastify) | `http://localhost:4000` | Bearer-auth REST API, game-domain services, snapshots, asset access, AV token grants |
| Socket.IO | `http://localhost:4000/socket.io` | Authenticated live commands and authorized events; **not REST** |
| S3-compatible storage | Private configured local endpoint | Actual asset byte transfer via short-lived checked URLs or backend proxy; **not a public file library** |
| LiveKit | Configured media service | WebRTC audio/video; neither REST upload nor game socket carries audio/video |

**HTTP route prefix:** `/api` is canonical for `game-api` v1 to remain consistent with existing plans. Document API revision as `v1` in contracts/types and OpenAPI metadata. A future breaking revision may use `/api/v2`, but **do not silently rename all paths to `/api/v1`**. Better Auth has its independent default `/api/auth/[...all]` prefix on the web service.

**Important difference:** `POST /api/game-access` on **web** is the canonical token exchange used for *both* `game-api` REST requests and Socket.IO authentication. Older master-plan examples such as `/api/campaigns/:id/socket-token` are **illustrative**, not a second required issuer. Implement one audited issuer and reconcile examples as documents are revised. Campaign membership is checked by the game API at the target resource, not assumed by having a token.

### 1.2 HTTP versus live commands

| Use HTTP | Use Socket.IO (`REALTIME_PROTOCOL.md`) |
|---|---|
| Campaign create/list/rename/archive/soft-delete | `campaign.join`, `campaign.leave`, `scene.activate` |
| Membership, invitations and role/grant administration | `token.create`, `token.move`, `token.update`, `token.delete` |
| Character sheet creation/editing outside live conflict paths | `roll.request`, combat start/end/turn/HP/initiative |
| Scene setup, map configuration, upload asset metadata | `fog.reveal`, `fog.hide`, `drawing.create/delete` |
| Journal draft editing, DM prep, session summary/history | `chat.send/edit/delete`, presence, ping, drag previews |
| Read player-safe snapshot, history, inventories and compendium | `journal.publish`, `quest.update` in live gameplay |
| Private file upload/download intent, LiveKit token request | Fanout of committed changes and safe resynchronization |

When a REST administrative mutation affects current live state, the **same application service** performs permissions, transactional DB changes, version increments and post-commit authorized notifications. Never broadcast before database commit. If socket fanout fails, clients converge through a safe fresh snapshot/version refresh. For live commands explicitly owned by Socket.IO, do **not** expose a parallel REST mutation route without a recorded architecture change and tests.

## 2. Common protocol conventions

### 2.1 Media, authentication and headers

- JSON request/response: `Content-Type: application/json`, `Accept: application/json`.
- Browser authenticates to Better Auth with its **same-origin, HttpOnly web session cookie**. Cookie protections and CSRF checks are handled by Better Auth and the web server.
- Browser obtains a **short-lived asymmetric game-access JWT** via `POST /api/game-access` on web, then calls game-api with `Authorization: Bearer <JWT>`; token held in **memory only**. Web issuer must include `sub`, `sid`, `iss`, `aud`, `iat`, `nbf`, `exp`, `jti`, and recognized signing `kid`; game-api enforces all claims and current session validity as specified by `AUTH_AND_PERMISSIONS.md`.
- Cross-origin browser calls use an explicit allowlist of web origins, not `*`; CORS does not grant access. Never use hosted database credentials or signing secrets in client-side environment variables.
- `X-Request-Id`: an optional client correlation ID (UUID); server always records/generates a safe internal ID and echoes `requestId` in responses. Do not log tokens, private message bodies, signed URLs or hidden DM data.
- `Idempotency-Key`: required on designated non-idempotent create/operation endpoints. Use an opaque UUID; scope to actor, route/action and request hash; response replay is allowed only for identical authorized requests, not changed content.
- `If-Match`: use strong entity revision ETags for editable HTTP resources, e.g. `If-Match: "7"`. Return `412 PRECONDITION_FAILED` on stale revisions. The realtime protocol uses its own `expectedVersion`/campaign state version and `409 STATE_CONFLICT` for live commands; do **not** confuse these version scopes.
- All API paths take **UUIDs** for game-domain resource IDs. Better Auth user IDs are adapter-defined and are not interchangeable with `profiles.id` UUIDs. Never use client-supplied user identifiers for caller identity.
- Stored UTC `timestamptz` serializes to ISO 8601 with UTC `Z`. Player-facing locale/timezone conversion happens in the UI.

### 2.2 Response envelope

One consistent response format keeps generated TypeScript clients simple. These are **proposed** response shapes; implement the exact selected shape and test it.

Success, single resource:

```json
{
  "data": {
    "id": "9f6d6bb0-bdb7-4dda-99ab-8bc0132eb603",
    "name": "The Worst Heroes in History"
  },
  "meta": { "requestId": "6e9c89b6-02b9-4320-a508-8fb0cad8dca5" }
}
```

Success, list:

```json
{
  "data": [{ "id": "9f6d6bb0-bdb7-4dda-99ab-8bc0132eb603", "name": "The Worst Heroes in History" }],
  "page": { "limit": 25, "nextCursor": null },
  "meta": { "requestId": "6e9c89b6-02b9-4320-a508-8fb0cad8dca5" }
}
```

Error (never echo internal stack traces or secret resource names):

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "You cannot perform this action.",
    "details": []
  },
  "meta": { "requestId": "6e9c89b6-02b9-4320-a508-8fb0cad8dca5" }
}
```

For `204 No Content`, return **no body**. For authorized binary/S3 redirects, the body and response headers are content-specific; the JSON envelope does not apply. Keep all errors indistinguishable where needed to prevent discovering hidden resources.

### 2.3 HTTP status and error codes

| HTTP | Machine code | Meaning / client reaction |
|---|---|---|
| `200` | — | Successful read/update |
| `201` | — | Resource created; `Location` where meaningful |
| `202` | — | Accepted async operation **only if** a durable job/status API exists; do not misuse for committed synchronous writes |
| `204` | — | Successful operation without body |
| `400` | `BAD_REQUEST` / `INVALID_INPUT` | Malformed JSON, unacceptable parameters, invalid field types |
| `401` | `UNAUTHENTICATED` / `TOKEN_EXPIRED` | No valid identity; refresh game token through web, then retry **only** safe/replayable operations |
| `403` | `FORBIDDEN` | Authenticated but insufficient role, grant or ownership |
| `404` | `NOT_FOUND` | Missing, wrong-campaign or deliberately concealed resource; avoid information leaks |
| `409` | `CONFLICT`, `INVITE_EXHAUSTED`, `INVALID_STATE` | Target is in an incompatible current state |
| `410` | `INVITE_EXPIRED` | Only when the caller is permitted to know this; otherwise use generic invalid invitation response |
| `412` | `PRECONDITION_FAILED` | Entity ETag/version mismatch for REST editing; reload and merge |
| `413` | `FILE_TOO_LARGE` | Upload exceeds configured limit |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | Upload/MIME not allowed |
| `422` | `VALIDATION_FAILED` | Well-formed but semantically invalid operation; keep distinct from syntax `400` |
| `429` | `RATE_LIMITED` | Temporary throttling; include `Retry-After` when appropriate |
| `500` | `INTERNAL_ERROR` | Generic error; full details remain server-only |
| `503` | `SERVICE_UNAVAILABLE` | Unavailable database/object store/media provider; do not claim mutation committed |

**Validation policy:** Zod or Fastify validation runs at request entry, followed by role/ownership/resource checks in the service layer; serialize only allowlisted fields. Avoid returning verbose Fastify validation stack/schema paths that disclose internal fields.

### 2.4 Filtering, sorting and cursor pagination

- Lists use `?limit=25&cursor=...` with default `25`, max `100`; cursor is an opaque, integrity-protected representation of server sort keys. Do not accept raw SQL fragments or arbitrary order columns.
- Stable sort defaults: `(created_at DESC, id DESC)` for content/history; lists sorted by `sort_order` and `id` for scenes/objectives. Additional sort keys require explicit allowlisting.
- Add `?q=...`, `?kind=...`, `?status=...`, `?visibility=...` only where specified, with strict length/enum limits and visibility-filtered search indexes.
- `nextCursor: null` means no more data. Pagination boundaries must be scope-checked on every page; a cursor from one campaign cannot access another.
- Lists must not include unrevealed objects, hidden counts, inaccessible titles, file object keys or secret text, even as pagination metadata. A filtered result count can reveal hidden objects; omit counts unless computed solely over visible rows.
- All personalized or campaign-sensitive responses: `Cache-Control: private, no-store` by default. Never use a shared cache for DM/whisper data. If using ETags, they are **per authorized view**, not the global raw secret object.

### 2.5 API errors, retries and transactional integrity

- Safe GET may be retried with backoff. POST/PATCH/DELETE retries require operation-specific idempotency guarantees; never assume a network timeout means failure. For admin create operations requiring `Idempotency-Key`, store an equivalent server-side request/receipt record or a clearly documented transactional uniqueness strategy.
- Do **not** reuse `game_events` or `command_receipts` blindly for HTTP CRUD without reconciling transaction and replay semantics; `command_receipts` in the domain schema is the authoritative log for realtime durable commands. REST idempotency uses the approved `http_idempotency_keys` table (ADR-034, `DATABASE_SCHEMA.md` §3.8): scoped to profile + route + key, request-hash checked (same key, different body → `422 IDEMPOTENCY_KEY_REUSED`), stored responses never contain secrets.
- Cross-campaign FK/ownership checks happen within the same transaction as the write. On unsuccessful validation, do not partially persist a campaign change.
- Do not return a successful mutation response until persistence is committed. Post-commit fanout may fail; authoritative REST read/snapshot still reflects the change.

## 3. Endpoint index and milestone ownership

The list below is a **target API catalog**, not an instruction to build every endpoint in Phase 0. All `:id` parameters in the catalog are UUIDs unless noted.

| Phase | Method | Route | Responsibility |
|---|---|---|---|
| 0 | GET | `/health/live` | Liveness, safe for probe |
| 0 | GET | `/health/ready` | DB/dependency readiness, sanitized |
| 0 | GET/POST | `web /api/auth/[...all]` | Better Auth native handlers |
| 1 | POST | `web /api/game-access` | Authenticated short-lived game JWT exchange |
| 1 | GET/PATCH | `/api/me` | Safe profile and preferences |
| 1 | GET/POST | `/api/campaigns` | List owned/member campaigns; create |
| 1 | GET/PATCH/DELETE | `/api/campaigns/:campaignId` | Safe detail; rename/archive/soft-delete |
| 1 | POST | `/api/campaigns/:campaignId/restore` | Owner restore within retention |
| 1 | GET | `/api/campaigns/:campaignId/members` | Allowed members |
| 1 | PATCH/DELETE | `/api/campaigns/:campaignId/members/:profileId` | Role/grants, remove member |
| 1 | GET/POST | `/api/campaigns/:campaignId/invites` | List safe invite metadata; issue invite |
| 1 | DELETE | `/api/campaigns/:campaignId/invites/:inviteId` | Revoke invite |
| 1 | POST | `/api/invites/redeem` | Redeem opaque invite after login |
| 2 | GET | `/api/campaigns/:campaignId/snapshot` | Current personalized safe resync state |
| 2 | GET/POST | `/api/campaigns/:campaignId/scenes` | List visible scenes; create scene |
| 2 | GET/PATCH/DELETE | `/api/campaigns/:campaignId/scenes/:sceneId` | Safe scene read; DM configuration |
| 2 | GET | `/api/campaigns/:campaignId/assets` | List filtered metadata; not binary uploads |
| 2 | POST | `/api/campaigns/:campaignId/assets/upload-intent` | Authorize/reserve private upload |
| 2 | POST | `/api/campaigns/:campaignId/assets/confirm` | Validate uploaded object, persist asset |
| 2 | GET | `/api/campaigns/:campaignId/assets/:assetId/access` | Authorized short-lived download URL/proxy |
| 2 | DELETE | `/api/campaigns/:campaignId/assets/:assetId` | Safe soft-delete if not referenced |
| 3 | GET/POST | `/api/campaigns/:campaignId/actors` | List visible actor summaries; create actor |
| 3 | GET/PATCH | `/api/campaigns/:campaignId/actors/:actorId` | Owner/DM sheet read/write with ETag |
| 3 | GET | `/api/campaigns/:campaignId/encounters` | Visible encounter summaries and DM templates |
| 3 | POST | `/api/campaigns/:campaignId/encounters` | Create **template**; not live combat start |
| 3 | GET/PATCH | `/api/campaigns/:campaignId/encounters/:encounterId` | Edit saved template or authorized view |
| 3 | GET | `/api/campaigns/:campaignId/dice-rolls` | Visibility-filtered dice history |
| 4 | GET/POST | `/api/campaigns/:campaignId/sessions` | Session history; schedule/create session |
| 4 | GET/PATCH | `/api/campaigns/:campaignId/sessions/:sessionId` | View summary; edit notes/status within policy |
| 4 | GET/POST | `/api/campaigns/:campaignId/journals` | Visible journal search; create draft |
| 4 | GET/PATCH/DELETE | `/api/campaigns/:campaignId/journals/:entryId` | ACL-safe read/draft editing/soft delete strategy |
| 4 | GET | `/api/campaigns/:campaignId/quests` | List visible quests and objectives |
| 4 | GET | `/api/campaigns/:campaignId/chat/channels` | Channels authorized for viewer |
| 4 | GET | `/api/campaigns/:campaignId/chat/channels/:channelId/messages` | Authorized cursor-paged message history |
| 4 | POST | `/api/campaigns/:campaignId/media-token` | Role-scoped LiveKit token, when enabled |
| 5 | GET/PATCH | `/api/campaigns/:campaignId/scenes/:sceneId/geometry` | DM setup of walls, doors, lights, terrain, props |
| 6 | GET | `/api/rulesets` | Ruleset options and attribution |
| 6 | GET | `/api/compendium` | Licensed public searchable compendium |
| 6 | GET | `/api/compendium/:entryId` | Licensed entry detail |
| 6 | GET/POST | `/api/campaigns/:campaignId/homebrew` | Campaign homebrew discovery and authoring |
| 6 | GET/PATCH/DELETE | `/api/campaigns/:campaignId/homebrew/:entryId` | ACL-safe homebrew editing |
| 6 | GET/POST | `/api/campaigns/:campaignId/stashes` | Shared party stash |
| 6 | GET | `/api/campaigns/:campaignId/shops` | Visible shop catalog/stock |
| 6 | POST | `/api/campaigns/:campaignId/shops` | DM defines shop |
| 6 | GET/PATCH | `/api/campaigns/:campaignId/shops/:shopId` | Shop read/settings; no parallel live transfer |
| 7 | GET/POST | `/api/campaigns/:campaignId/ai-drafts` | Authorized DM-only draft listing/creation |
| 7 | GET/PATCH/DELETE | `/api/campaigns/:campaignId/ai-drafts/:draftId` | Inspect, approve/discard draft (no auto-publish) |

**Omissions are intentional:** user passwords/session management are Better Auth endpoints; token movement, fog, public/secret dice, HP, combat, live chat sends, initiative, quest updates and in-session publication are **Socket.IO commands**. A scene geometry REST edit is an **offline/DM setup operation** and must reject or route through the live-authoritative service if an active scene is being edited. API catalog growth requires shared schema, ACL, milestone and realtime impact review.

**Amendment Set 2 (ADR-040, 2026-11-11):** PC actor routes move from Phase 3 to **Phase 2**: `GET/POST …/actors`, `GET/PATCH …/actors/:actorId` (sheet-field allowlist; `If-Match`; status/review/waiver/owner never writable). Phase 2 also adds `POST …/actors/:actorId/submit`, `POST …/actors/:actorId/review` (DM; co-DM with new grant `characters.review`), `POST …/actors/:actorId/select`, `GET …/character-readiness`, and `POST/DELETE …/waivers` ("bypass" renamed waiver). Exact shapes: §8.0 (T2.02). Upload intents use the `asset_upload_intents` table (ADR-043).

## 4. Authentication and identity routes

### 4.1 Better Auth routes (web only, Phase 0/1)

Mount Better Auth using its supported Next.js integration at `/api/auth/[...all]`; it owns registration, email/password sign-in, sign-out, password reset, session checks and account functionality according to the **installed version**. Do not hard-code custom password hashing or duplicate arbitrary Better Auth handler paths here. See its generated OpenAPI/SDK facilities if chosen. Apply same-origin cookies and CSRF/origin defenses.

**Web protection:** Never treat an optimistic client cookie-presence check as proof of authentication. Every protected Next.js route/action validates the server-side session. Next.js version changes (e.g. `proxy.ts` naming) must be handled according to the actual installed version rather than copied blindly.

### 4.2 `POST /api/game-access` (web, Phase 1)

**Auth:** Valid Better Auth web session (cookie); CSRF and Origin/Referer safeguards. **Result:** Short-lived scoped bearer JWT for the game API; not a role grant. **Rate limit:** Default target 10/min/account, adjustable.

Request body:

```json
{ "audience": "dnd-vtt-game-api" }
```

The only accepted audience is the server allowlisted game-api audience. Do not accept arbitrary `userId`, session ID, campaign role, signing algorithm or `expiresIn`. The body can be omitted when the server has one fixed audience.

Response `200`:

```json
{
  "data": {
    "accessToken": "<short-lived-JWT-redacted>",
    "tokenType": "Bearer",
    "expiresInSeconds": 300
  },
  "meta": { "requestId": "6e9c89b6-02b9-4320-a508-8fb0cad8dca5" }
}
```

In real responses the token is opaque. Never log or persist it in localStorage. Revalidate Better Auth session before issuing. The JWT issuer maintains private signing key; game-api verifies trusted public key(s) and current session from PostgreSQL.

### 4.3 `GET /api/me` and `PATCH /api/me` (game-api, Phase 1)

- `GET /api/me`: Return only own `profiles.id`, public display name, sanitized preferences, and associated Better Auth identity fields strictly needed by the UI. Never return password/session tokens or provider credentials.
- `PATCH /api/me`: Updatable allowlist: `displayName` (1–80 chars), safe `preferences` fields under a versioned schema; prevent editing `auth_user_id`, `profileId`, permissions, or campaign memberships.
- Account deletion/email/password management remains Better Auth account workflow with separate privacy/data lifecycle decision.

**As implemented (T1.10, 2026-11-11; contracts in `packages/shared/src/me.ts`):**

- Identity comes only from the verified game token; the routes take no user/profile identifier.
- `GET` `data`: `profileId`, `displayName`, `email`, `emailVerified`, `preferences`, `updatedAt`. This is a strict schema, so any extra field fails the server's own output check. The response also carries `ETag: "<revision>"` and `Cache-Control: private, no-store`.
- **Display name:**
  - Normalized to NFC, trimmed, and inner whitespace collapsed.
  - 1–80 Unicode code points, the same count as the DB CHECK.
  - Control, bidi-override/isolate and zero-width characters are rejected.
  - Sign-up applies the same rules but strips those characters instead of failing.
- **Preferences v1:**
  - Fields: `theme` (system/light/dark), `reducedMotion`, `diceAnimation`, `mapQuality` (low/medium/high), `distanceUnits` (feet/meters), plus `version: 1`.
  - PATCH merges them partially and atomically in one SQL statement.
  - Stored values are sanitized on read: unknown or invalid fields fall back to defaults.
- **PATCH body:**
  - Strict allowlist. Unknown, identity or permission fields return `422 VALIDATION_FAILED`, and nothing changes.
  - Each `details` entry is `{ field, message }` and names only fields the client sent.
  - An empty body is `422`.
- **`If-Match`:**
  - Optional. A stale, weak or malformed value returns `412 PRECONDITION_FAILED`; `*` matches any value.
  - The web form always sends it, so a save from another tab is never silently overwritten.

Example:

```json
{ "displayName": "Dungeon Master", "preferences": { "diceAnimation": true } }
```

## 5. Campaigns, roles and invitations (Phase 1)

### 5.1 `GET /api/campaigns`

Return only campaigns where caller currently has active membership or is the owner, excluding soft-deleted rows. Query: `?status=active|draft|archived&limit=25&cursor=...`. The owner and role are resolved by the server; never accept `role` from query as an access grant.

`CampaignSummary` fields: `id`, `name`, `description` (safe only), `status`, `rulesetId`, `updatedAt`, `myRole`, `canEdit`, optional `activeSceneId` only if the viewer may know that scene. No hidden scene titles or private notes.

**As implemented (T1.11, 2026-11-11, read-only; contracts in `packages/shared/src/campaigns.ts`):**

- **Which campaigns appear:** those you own or have an **active** membership in. Soft-deleted campaigns never appear.
- **Fields:** `isOwner` is added so the UI can show "Owner DM". `canEdit` is true only for the owner: rename, archive, delete and settings are owner-only in the AUTH §5.2 matrix, and no grant changes that. `activeSceneId` is omitted until Phase 2.
- **Sort and query:**
  - Sorted by `(updated_at DESC, id DESC)`. `limit` defaults to 25, max 100.
  - The query string is strict: unknown keys such as `role` or `profileId`, or bad values, return a generic `400`.
- **Cursor:**
  - `nextCursor` is opaque base64url and is **not signed**. The caller's membership filter is re-applied on every page, so a forged cursor can only move the position within campaigns the caller can already see. This meets the §2.4 scope-check requirement.
  - Revisit signing if cursors ever encode more than a sort position.

### 5.2 `POST /api/campaigns`

**Auth:** Any valid user creates a campaign they **own**. `Idempotency-Key` required. **DB:** Create `campaigns`, owner `campaign_members` (`dm`, active), and `campaign_state` atomically.

```json
{
  "name": "The Worst Heroes in History",
  "description": "An extremely questionable heroic adventure",
  "rulesetId": null,
  "settings": { "gridDistanceUnit": "ft" }
}
```

Ruleset is allowed to remain `null` until edition is chosen; validate settings keys via allowlist, not arbitrary nested objects. Return `201` with owner-safe `CampaignDetail`, `Location` header. Do not create global `isDM` account flags.

### 5.3 `GET /api/campaigns/:campaignId`

Return a role-projected `CampaignDetail` and safe campaign settings. DM gets owner/editor controls; players/spectators receive a strictly published subset. Secret adventure plot, DM-only notes, hidden scenes, and unrevealed enemy data are absent.

### 5.4 `PATCH /api/campaigns/:campaignId`

**Auth:** Owner DM. **Required:** `If-Match` for campaign config version. **Allowlist:** `name`, `description`, `status` transitions `draft→active`, `active→archived`, and safe ruleset/settings changes only when approved by affected game state. Archive and unarchive must not silently discard session data.

```json
{ "name": "The Worst Heroes in History — Chapter Two", "status": "active" }
```

**Schema note (ADR-035):** `campaigns.version` (`bigint`) is created by the Phase 1 migration and incremented on every update; the ETag is `"<version>"` and a mismatch returns `412 PRECONDITION_FAILED`.

### 5.5 `DELETE /api/campaigns/:campaignId` and `POST /restore`

**Auth:** Owner DM only. DELETE is **soft deletion** (`deleted_at`) with recovery window as adopted in the data retention policy. Return `204` and invalidate active membership/sockets for further game writes. `POST /restore` validates owner and approved recovery window; returns `200` restored summary. Do not permanently delete assets/database rows in the request path; cleanup is a separate controlled lifecycle task.

**As implemented (T1.12, 2026-11-11; contracts in `packages/shared/src/campaigns.ts`, routes in `apps/game-api/src/campaigns/`):**

- **Visibility and error codes:**
  - Visibility: owner or **active** member; soft-deleted campaigns are invisible.
  - `404` for non-members, lapsed members, unknown ids and malformed ids. The bodies are identical, so they don't reveal whether a campaign exists.
  - `403` for a member attempting an owner-only action: PATCH, DELETE or restore. Co-DMs are included: the AUTH §5.2 matrix keeps these owner-only.
- **Create:**
  - `POST` requires `Idempotency-Key` (UUID), otherwise `400`.
  - New campaigns start as `draft`.
  - One transaction writes the campaign, the owner `dm` membership, `campaign_state`, the `audit_log` row `campaign.create` and the idempotency record.
  - The response is `201` with `Location` and `ETag`.
  - A replay returns the stored `201` with `Idempotent-Replayed: true`. The same key with a different body returns `422 IDEMPOTENCY_KEY_REUSED`. Keys are scoped per profile and route.
- **`settings` v1** (strict, partial patches merged): `gridDistanceUnit` (`ft`|`m`) and `characters.*` holding the seven CHARACTER_SHEETS §3.4 switches, plus `schemaVersion: 1`. `rulesEngine` arrives with its own phase.
- **`PATCH`:**
  - `If-Match: "<version>"` is required. Missing returns `428 PRECONDITION_REQUIRED`, but only after the visibility and owner checks pass. A stale or malformed value returns `412`.
  - Allowed fields: `name`, `description`, `status`, `rulesetId`, `settings`.
  - Status moves: `draft→active`, `active→archived`, `archived→active`. Anything else returns `409 INVALID_STATE`.
  - Archived campaigns are read-only apart from unarchive (`409`). `rulesetId` changes only while the campaign is `draft` (`409`), and an unknown ruleset returns `422`.
  - Each update increments `version`. Audit actions: `campaign.update`, `campaign.activate`, `campaign.archive`, `campaign.unarchive`. Metadata records the changed **field names only**.
- **`DELETE`:**
  - Soft delete (`deleted_at`) returns `204`. Optional `If-Match`. Rows, memberships and data are kept.
  - Socket eviction for campaign rooms is part of T1.17.
- **Restore:**
  - `POST …/restore` is owner only, within **30 days**, and returns `200` with the detail.
  - Not deleted, or outside the window, returns `409`.
  - `GET /api/campaigns?view=deleted` lists the caller's own restorable campaigns, with `deletedAt` set.
- **`GET /api/campaigns/:id`** returns `CampaignDetail`: the summary fields plus `settings`, `version`, `createdAt` and `archivedAt`. The settings are non-secret workflow switches, so every member sees them. DM-only content will never be stored in this object.

### 5.6 `GET /api/campaigns/:campaignId/members`

Authorized active members may view minimal published profile details: `profileId`, `displayName`, campaign role and allowed online status. The owner/co-DM member manager may also see grants and administrative fields. Never expose Better Auth email, session IDs, invite secrets or private user preferences to other members.

### 5.7 `PATCH /api/campaigns/:campaignId/members/:profileId`

**Auth:** Owner, or narrowly granted co-DM member manager acting only on allowed player/spectator accounts. **Body:**

```json
{
  "role": "player",
  "permissions": { "schemaVersion": 1, "grants": {} },
  "isActive": true
}
```

Do not permit normal route to transfer ownership, remove/downgrade owner, self-promote co-DM or grant unknown capabilities. Require `If-Match` against `campaign_members.version` (ADR-035). On changes, force token/socket permission refresh and invalidate restricted subscriptions.

### 5.8 `DELETE /api/campaigns/:campaignId/members/:profileId`

Owner or specifically granted co-DM for removable lower-role accounts; a player's self-leave can use a separate explicit endpoint/policy but must never remove owner DM. **Deactivate membership** (`is_active=false`) rather than deleting historical actor/audit references. Return `204`, revoke current campaign subscriptions and issue no more resource URLs.

**As implemented (T1.13, 2026-11-11; contracts in `packages/shared/src/members.ts`, policy in `apps/game-api/src/campaigns/member-policy.ts`):**

- **`GET …/members`:**
  - Active members see active members only: `profileId`, `displayName`, `role`, `isOwner`, `isSelf`, `canManage`, with `admin: null`. No emails, preferences or sessions are ever included.
  - Member managers (the owner, or a co-DM with `members.manage_limited`) also see inactive members and `admin` (`isActive`, effective `permissions`, `joinedAt`, `version`).
  - Non-members and inactive members get `404`.
  - Sorted by role, then name. Capped at 500 members, with no pagination (campaigns are small).
- **Grants:**
  - The twelve allowlisted names from AUTH §5.3, stored as a full v1 document.
  - Only grants that apply to the member's role count: co-DM grants for `co_dm`, `spectator.*` for `spectator`, none for players or the owner.
  - Stored values are re-filtered on every read, so a hand-edited or unknown grant grants nothing.
  - A role change resets grants.
- **`PATCH …/members/:profileId`:**
  - Allowlist: `role` (`co_dm` | `player` | `spectator`, never `dm`), a partial `permissions.grants` change, and `isActive`.
  - `If-Match` against `campaign_members.version` is required: missing returns `428`, stale returns `412`.
  - A grant that doesn't fit the role returns `422`.
  - Owner: any non-owner member. Limited co-DM: players and spectators only, between those two roles, `spectator.*` grants only.
  - Changing your own membership is `403`. The owner's membership can never be changed (`403`).
  - Archived campaign: `409`.
- **`DELETE …/members/:profileId`:**
  - **Deactivates** (`is_active=false`, the row is kept) and returns `204`. Repeating it is a no-op that also returns `204`.
  - Targeting yourself means **leave**: allowed for every non-owner, even in archived campaigns. The owner gets `403` ("cannot leave").
  - Removing someone else follows the PATCH rules.
- **Cross-campaign and audit:**
  - The actor and target rows are always looked up by `(campaign_id, profile_id)`, so ids from another campaign return `404`.
  - Audit actions: `member.role_change`, `member.permissions_change`, `member.deactivate`, `member.reactivate`, `member.leave`. Metadata holds roles and grant names only. Denied attempts are recorded as `denied`.
- **Revocation:** takes effect on the next request (tested). Evicting sockets from rooms is part of T1.17.

### 5.9 `GET/POST /api/campaigns/:campaignId/invites`

- `GET`: Authorized inviter lists metadata only: invitation ID, `invitedRole`, `expiresAt`, `usesCount`, `maxUses`, `revokedAt`, creator display name. **Never return original codes** after creation.
- `POST`: Owner DM or co-DM with explicit invite grant (limited to safe roles). Required `Idempotency-Key`. Generate a cryptographically random opaque code; persist `token_hash` only; return code or short URL **once** over HTTPS to its creator. Enforce expiration, use count, role limits, CSRF protections for web initiator, audit and rate limits.

```json
{ "invitedRole": "player", "expiresInHours": 48, "maxUses": 1 }
```

Successful `201`:

```json
{
  "data": {
    "id": "ec2c1730-780d-46c0-95c4-1b413b01966c",
    "invitedRole": "player",
    "expiresAt": "2026-11-11T16:00:00Z",
    "inviteCode": "<redacted-one-time-code>",
    "inviteUrl": "<derived-from-approved-web-origin>"
  },
  "meta": { "requestId": "6e9c89b6-02b9-4320-a508-8fb0cad8dca5" }
}
```

Do not accidentally persist a plaintext invite in idempotency receipt/logs; a one-time code is returned only once. If response is lost, creator **generates a new invite** rather than retrieving a supposedly recoverable raw token. For this route, if a retried idempotency key already succeeded, return sanitized metadata (no code) and a documented `codeUnavailable: true`; never promise byte-for-byte replay of unpersisted secret material. This is a deliberate exception to ordinary idempotent response replay.

- `DELETE /.../invites/:inviteId`: revoke, never reveal raw code; owner or granted inviter under appropriate constraints. Return `204`.

**As implemented (T1.14, 2026-11-11; contracts in `packages/shared/src/invites.ts`, routes in `apps/game-api/src/campaigns/invite-*.ts`):**

- **The code:** 32 random bytes, base64url (43 characters). Only its SHA-256 hex is stored, in `token_hash`. The plaintext never reaches the database, idempotency receipts, audit rows or logs (verified by test). Log redaction also covers `inviteUrl` and `code`.
- **`inviteUrl`** is `<WEB_ORIGIN>/join#<code>`. Because the code is in the URL **fragment**, browsers never send it to any server, so it can't leak through logs or the Referer header. The `/join` page is a placeholder until T1.15.
- **`POST` body** (strict; an empty `{}` uses the defaults): `invitedRole` (`player` default | `spectator` | `co_dm`), `expiresInHours` (1–720, default 168), `maxUses` (1–20, default 1).
  - `Idempotency-Key` is required.
  - The response is `201` with `Cache-Control: no-store`.
  - A replay returns `201` with metadata, `inviteCode: null`, `inviteUrl: null`, `codeUnavailable: true` and the header `Idempotent-Replayed: true`.
  - The same key with a different body returns `422 IDEMPOTENCY_KEY_REUSED`.
- **Who may invite:**
  - The owner: any of `co_dm`, `player`, `spectator`.
  - A co-DM with `invites.manage_limited`: `player` and `spectator` only. Asking for `co_dm` returns `403`.
  - Everyone else: `403`. Non-members: `404`.
  - Archived campaigns: `409`.
  - Denied attempts are audited.
- **Limits**, counted inside the create transaction behind a per-person advisory lock and the campaign row lock:
  - 20 creations per person per rolling hour, then `429` with `Retry-After`. Tested: with 15 already used, 10 concurrent requests give exactly 5 successes.
  - 25 **open** invitations per campaign, then `409 TOO_MANY_OPEN_INVITES`. Revoked, expired and used-up invitations don't count.
- **`GET`** returns `InviteSummary[]`: `id`, `invitedRole`, `status` (`open`|`expired`|`revoked`|`used_up`), `expiresAt`, `maxUses`, `usesCount`, `revokedAt`, `createdAt`, `createdBy {profileId, displayName}`. Never a code or hash.
  - The owner sees all of them. A limited co-DM sees only player and spectator invitations.
  - Newest first, max 200.
- **`DELETE`** sets `revoked_at` and returns `204`; repeating it is idempotent with no extra audit row.
  - A limited co-DM gets `404` for co-DM invitations, so it doesn't learn they exist.
  - An invitation id from another campaign returns `404`.
  - Revoking is allowed while the campaign is archived.
- **`CampaignDetail.canInvite`** tells the UI whether to show the invitation tools. The server re-checks on every call.

### 5.10 `POST /api/invites/redeem`

**Auth:** Valid logged-in account, not an anonymous link visit. **Body:** `{ "inviteCode": "..." }` plus a fresh `Idempotency-Key`. Always resolve invite by hash; verify not expired, revoked or exhausted, confirm owner-approved role, and create/activate `campaign_members` atomically while incrementing `uses_count` **once** under concurrency locking. Existing active member redemption must not silently consume a use or elevate their role. Use a generic failure for invalid/guessable codes. Rate-limit by user and IP without leaking invite existence.

Successful `200`:

```json
{
  "data": {
    "campaignId": "9f6d6bb0-bdb7-4dda-99ab-8bc0132eb603",
    "myRole": "player",
    "joined": true
  },
  "meta": { "requestId": "6e9c89b6-02b9-4320-a508-8fb0cad8dca5" }
}
```

**As implemented (T1.15, 2026-11-11; `apps/game-api/src/campaigns/redeem-{routes,store}.ts`):**

- **Order of checks:**
  1. Signed in (`401`).
  2. Attempt limits: per account (10 per 10 min) and per IP (30 per 10 min). Over the limit returns `429` with `Retry-After`, even for a valid code. The counters are in memory, which suits the single game-api instance; multiple replicas need a shared store (Gate C note).
  3. `Idempotency-Key` (`400`).
  4. Body is `{ inviteCode }` only; any other field returns `422`.
  5. **Confirmed email** (NEW-B): otherwise `403 EMAIL_NOT_VERIFIED`. This is checked *before* the code is looked up, so an unconfirmed account learns nothing.
- **One transaction:**
  - The idempotency claim is keyed by a hash of the code's hash. The code itself is never stored.
  - The invite is fetched by hash with `FOR UPDATE`.
  - The owner, or an active member, gets `200 { joined: false }` with their **current** role. No use is consumed and nothing changes, even if the link has since expired or been used up.
  - Otherwise the invite must be open and the campaign live and not archived. The membership is inserted, or reactivated for a former member, with the invited role and **no grants**. `uses_count` goes up by 1, and the `invite.redeem` audit row is written.
- **Generic failure:** unknown, malformed, revoked, expired, used-up, archived-campaign and deleted-campaign codes all get the identical `404 INVITE_INVALID` with one message.
- **Response:** `{ campaignId, campaignName, myRole, joined }`.
- **Concurrency (tested):** 10 users racing for a 3-use invite give exactly 3 joins. One user's 5 parallel attempts give one join and one use consumed.
- **Web `/join`:**
  - It takes the code from `#fragment`, removes it from the address bar, and keeps it in localStorage for at most 1 hour so it survives sign-in, sign-up and email confirmation (`?next=/join`; the confirmation email returns to `/join`).
  - Joining needs an explicit "Join campaign" click.
  - The code is cleared after use, after rejection, and at sign-out.
  - The browser test confirms the code travels only in the body of the redeem request to game-api.

## 6. Scenes, current snapshot and map setup (Phase 2, extensions Phase 5)

### 6.1 `GET /api/campaigns/:campaignId/snapshot`

**Purpose:** Authoritative resynchronization after initial load, reconnect, process restart, or weeks offline. **Auth:** Active member with specific scene/actor visibility, even for spectators. Query supports optional `sceneId` (must be viewer-accessible); do **not** accept client-supplied role or secret visibility overrides.

Response returns role-projected state, not `game_snapshots.snapshot_data` raw:

```json
{
  "data": {
    "campaignId": "9f6d6bb0-bdb7-4dda-99ab-8bc0132eb603",
    "viewCursor": "<opaque-viewer-scoped-cursor>",
    "activeScene": {
      "id": "59fc2c1d-6191-4851-83fe-63914adb0f83",
      "name": "Cave Entrance",
      "grid": { "type": "square", "cellPixels": 50, "originX": 0, "originY": 0, "unitsPerCell": 5, "unitLabel": "ft" }
    },
    "tokens": [{ "id": "8fa0b404-217a-4de6-bc05-202d293648c6", "label": "Sir Clumsy", "position": { "x": 2, "y": 4 } }],
    "combat": null,
    "viewerPermissions": { "canMoveOwnedTokens": true },
    "visibleFog": []
  },
  "meta": { "requestId": "6e9c89b6-02b9-4320-a508-8fb0cad8dca5" }
}
```

`campaign_state.state_version` is a **decimal string** whenever returned over JSON to avoid JavaScript `bigint` precision loss. However, revealing its raw global value to players may disclose how many private DM actions occurred. This player-view example therefore uses an **opaque viewer-scoped `viewCursor`**; a DM-authorized snapshot may additionally include `stateVersion` as a decimal string. Agree on the shared snapshot DTO and replay policy alongside `REALTIME_PROTOCOL.md` before implementation. Visibility projections include only active authorized scene data and minimal tokens; no hidden actor HP, unknown token counts, unrevealed geometry, private asset keys, `game_events` canonical payloads, or DM notes. Return `Cache-Control: private, no-store`.

**As implemented (T2.31, Phase 2).** The example above is illustrative; the shipped contract is `packages/shared/src/snapshot.ts` (`SnapshotResponse`). Combat and fog fields arrive with Phase 3.

- **Two strict shapes, chosen by the server** (`view` discriminator):
  - `manager`: owner DM, or a co-DM with `scene.manage`. Fields: `stateVersion` (decimal string), `activeSceneId`, `scene` (the requested scene, any of the campaign's scenes) and every token on it. Tokens include `actorId`, `visibility`, `isLocked` and `version`.
  - `member`: players, spectators, and co-DMs without the grant. Fields: `scene` (the active, unarchived scene or `null`), its non-`dm` layers, and only `visibility='party'` tokens on those layers.
    - Member tokens carry geometry (`position` is the grid-unit centre, ADR-047), `label`, `imageAssetId` and `controlledByViewer`.
    - `version` appears only on tokens the viewer controls: their own PC's token, not locked.
- **Common fields:** `campaignId`, `snapshotSchemaVersion: 1`, `viewCursor`, `viewer {role, canManageScenes, canMoveOwnedTokens}`.
- **Query:**
  - Only `sceneId` (UUID) is accepted; any other parameter is a 400.
  - A member naming any scene other than the active one gets the same 404 as a nonexistent scene.
  - Non-members get 404.
- **`viewCursor`:** `v1.` followed by an AES-256-GCM sealed `{view epoch, stateVersion, sceneId}`.
  - It is bound to campaign + profile.
  - The view epoch is a digest of role, ownership and grants, so any permission change invalidates the cursor.
  - The key is random per API process. After a restart, old cursors stop opening and the client takes a full snapshot.
- **Consistency:** all reads happen in one `REPEATABLE READ, READ ONLY` transaction, so the version in the cursor matches the rows returned.

**Reconnect:** After token refresh and membership revalidation, use `/snapshot` or Socket.IO `campaign.join` safe snapshot; do not rely solely on Socket.IO's short-lived connection-state recovery. The game may have been inactive for weeks.

### 6.2 `GET/POST /api/campaigns/:campaignId/scenes`

`GET` lists only viewer-accessible scenes, names and minimal visual metadata; concealed future maps are **absent**. `POST` owner DM or co-DM with `scene.manage`; validates dimensions, grid type (`square|hex`), hex orientation (`pointy|flat`), adjustable cell size, alignment offsets, background asset from the same campaign, and size limits.

```json
{
  "name": "The Goblin Hideout",
  "backgroundAssetId": null,
  "grid": {
    "type": "hex",
    "hexOrientation": "pointy",
    "cellPixels": 64,
    "originX": 0,
    "originY": 0,
    "unitsPerCell": 5,
    "unitLabel": "ft"
  },
  "dimensions": { "widthPixels": 2048, "heightPixels": 1536 }
}
```

Map-grid/geometry must map to existing `scenes.grid_type`, `hex_orientation`, `grid_cell_px`, `grid_offset_x/y`, `grid_units_per_cell`, `width_px/height_px`, etc. Return `201` plus scene ID and ETag based on `scenes.version`.

### 6.3 `GET/PATCH/DELETE /api/campaigns/:campaignId/scenes/:sceneId`

`GET` returns safe scene configuration; only DMs with explicit access see hidden layers, DM notes/objects, or unrevealed plans. `PATCH` owner/granted co-DM changes scene setup using `If-Match` against `scenes.version`; enforce same-campaign assets/layers and validated settings. `DELETE` archives the scene (`is_archived=true`) to preserve historical tokens/events; refuse deleting the last active scene while a live game is in progress unless the DM switches first. Do not cascade-delete actors and history.

**Scene switching and live placement are Socket.IO `scene.activate`, `token.*` commands**, not HTTP PATCH shortcuts.

**As implemented (T2.26, 2026-11-11; `packages/shared/src/scenes.ts`, `apps/game-api/src/scenes/`):**

- **Visibility:**
  - New capability `scenes.manage` (the owner, or a co-DM with `scene.manage`).
  - Managers see every scene; archived ones appear with `?includeArchived=true`.
  - Players and spectators see **only the active, unarchived scene**. Prepared maps are absent, and a direct `GET` returns the same `404` as a nonexistent id.
  - The `gm` layer is stripped for non-managers.
- **`POST`:**
  - `Idempotency-Key` required. A rejected create does not use up the key.
  - Body `{ name, backgroundAssetId?, grid{ type, cellPixels 8–512, originX/Y ±512, unitsPerCell, unitLabel? }, dimensions?, sortOrder? }`.
  - **Hex grids are refused** with `422` until Phase 5.
  - The background must be a live `map` asset of the same campaign. Its image size fills in `dimensions` when omitted; otherwise `dimensions` is required (≤ 16384 px per side).
  - `unitLabel` defaults to the campaign's `gridDistanceUnit`.
  - Creates the layers `background` (locked), `objects`, `tokens` and `gm` (DM-only).
  - Returns `201` with `Location` and `ETag`.
- **`PATCH`:**
  - `If-Match` required (`428` / `412`). Grid fields merge.
  - An archived scene accepts only `{ archived: false }`; anything else returns `409`.
- **`DELETE`:** archives the scene and returns `204`; repeating it is idempotent. The **active** scene can't be archived (`409`, "Switch to another scene first").
- Switching the active scene is the live `scene.activate` command (T2.32).

### 6.4 `GET/PATCH /api/campaigns/:campaignId/scenes/:sceneId/geometry` (Phase 5)

DM scene-editor bulk geometry for `scene_walls`, `scene_lights`, `scene_objects`, `scene_effects` and scene layer configuration. Validate transforms, coordinate bounds, collision/visibility defaults, shape count and payload limits. Treat this REST route as **offline/setup edits only**; if the scene is active with participants, reject `409 INVALID_STATE` or use a **single approved live command service** with authoritative versioning and safe fanout. Never send hidden wall/door/light geometry or DM-only props to unauthorized players. Batching is transactional and revision-controlled; a failed batch commits nothing.

## 7. Private assets and uploads (Phase 2+)

**Never** let a client choose the permanent S3 `object_key`, bucket, ACL or storage provider. The API creates opaque, campaign-scoped keys, validates identity and metadata, and keeps the bucket private in both local development and Railway. Media bytes are not sent through Socket.IO or inserted into PostgreSQL.

### 7.1 `GET /api/campaigns/:campaignId/assets`

Return only **resource-authorized, viewer-visible** metadata. A player cannot enumerate all uploads just because they belong to the campaign; assets linked to hidden DM notes or unrevealed monsters must be absent. Allowed filter `kind=map|token|portrait|handout|prop|other`; pagination per Section 2.4. Do not expose bucket/object key, raw storage endpoint, internal checksum if sensitive, or unrevealed filenames.

### 7.2 `POST /api/campaigns/:campaignId/assets/upload-intent`

**Auth:** Owner/granted co-DM for maps and DM handouts; actor owner for explicitly allowed portrait/token uploads. Validate file `kind`, declared MIME, byte size, intended usage/target and access rules. Rate-limit and quota per campaign. Required `Idempotency-Key` or documented equivalent nonce.

```json
{
  "kind": "map",
  "fileName": "cave.png",
  "mimeType": "image/png",
  "byteSize": 1248932,
  "sha256": "<64-hex-character-sha256>",
  "intendedUse": { "type": "sceneBackground", "sceneId": "59fc2c1d-6191-4851-83fe-63914adb0f83" }
}
```

Response, `200` or `201` based on whether a persisted upload intent is used (choose and test one):

```json
{
  "data": {
    "uploadId": "b6fe2b26-2a45-4ffc-9503-6c7443c6c751",
    "method": "PUT",
    "uploadUrl": "<short-lived-private-presigned-url>",
    "headers": { "Content-Type": "image/png" },
    "expiresAt": "2026-11-09T17:00:00Z"
  },
  "meta": { "requestId": "6e9c89b6-02b9-4320-a508-8fb0cad8dca5" }
}
```

**Schema design gap to resolve before implementing:** `DATABASE_SCHEMA.md` defines completed `assets` rows but no dedicated `upload_intents` table. The service may (a) create pending metadata in an explicitly added `asset_upload_intents` table with TTL, or (b) use an authenticated signed, short-lived upload receipt with enough server-side state to prevent orphan/adversarial confirmation. Select and document one design/migration, and test replay/cleanup. Do not invent production tables silently. In either approach, place the opaque storage key only on the trusted server/storage layer, not in player-accessible lists.

### 7.3 Upload bytes and confirmation

1. Browser sends bytes **directly** to the local private S3-compatible store using the signed URL, or through an authenticated backend proxy if the local/provider capabilities require it.
2. Browser calls `POST /api/campaigns/:campaignId/assets/confirm` with `{ "uploadId": "..." }`; server verifies intent ownership, object existence via trusted HEAD/read, declared and actual size/type/checksum as supported, image decoding/dimensions where applicable, malware policy, and acceptable formats.
3. Server inserts a completed `assets` record exactly once; associates it with allowed target in a transaction, if this association is part of the confirmed intent. Return `201 AssetSummary` with an asset ID; revoke/expire intent, handle abandoned objects with controlled cleanup.
4. If validation fails, reject, quarantine/delete the untrusted object according to policy, and never expose it through access endpoint. Database and object storage are not one atomic transaction; implement compensating cleanup/reconciliation.
5. Presigned URLs are bearer capabilities; do not log them, embed them into public objects, or use long expirations. **Verify Railway Bucket provider behavior in staging** rather than assuming every S3 feature is identical.

### 7.4 `GET /api/campaigns/:campaignId/assets/:assetId/access`

**Auth:** Verify direct permission to view the *actual linked resource* (for example journal visibility, scene reveal or actor portrait), not just campaign membership. Return `200 { data: { url, expiresAt } }` for a very short-lived signed GET URL, or stream through an authorized proxy. `Cache-Control: private, no-store` for the authorization response. Never expose a stable public URL or raw object key.

### 7.5 `DELETE /api/campaigns/:campaignId/assets/:assetId`

Authorized owner/editor only; mark `assets.deleted_at`, ensure no active references (or replace/relink them in a reviewed transaction). Physical deletion is async controlled garbage collection after backup/retention window, not an immediate destructive URL operation. Return `204` on accepted logical deletion.

**As implemented (T2.25, 2026-11-11; `packages/shared/src/assets.ts`, `apps/game-api/src/assets/`):**

- **Uploads allowed:** kinds `map` (≤ 25 MiB, intended use `sceneBackground`) and `token` (≤ 5 MiB, `tokenImage`). PNG, JPEG and WebP only. Portraits arrive with T2.07 and handouts in Phase 4.
- **`upload-intent`:**
  - Capability `assets.manage` (the owner, or a co-DM with `scene.manage`). `Idempotency-Key` required.
  - Returns `201` with `Cache-Control: no-store` and `{ uploadId, method: PUT, uploadUrl (5 min), headers, expiresAt }`. The intent expires after 15 min.
  - Retrying with the same key and the same file returns the same intent with a **fresh** URL. A different file returns `422 IDEMPOTENCY_KEY_REUSED`; a completed intent returns `409`.
  - Quotas: 10 pending uploads per person per campaign, and 1 GiB per campaign. Over the limit is `409 QUOTA_EXCEEDED`.
  - Archived campaign: `409`.
- **`confirm`:**
  - Only the intent's creator can confirm; anyone else gets `404`.
  - The server reads the stored bytes and verifies the exact size, the SHA-256, the magic-byte type matching the declared type, and a full `sharp` decode within ≤ 8192 px per side and ≤ 40 MP.
  - A failure returns `422 UPLOAD_REJECTED`, deletes the object and marks the intent `failed`.
  - Success creates exactly one `assets` row and returns `201 AssetSummary`. A retry returns `200` with the same asset.
  - Not yet uploaded, or expired: `409`.
- **`GET …/assets/:id/access`:**
  - Linked-resource rule: managers can read any live image of the campaign. Everyone else can read **only the background of the active, unarchived scene**; token images join in T2.34.
  - Returns a 60-second signed GET URL with `Cache-Control: private, no-store`. An invisible asset gives the same `404` as a nonexistent one.
- **`GET …/assets`:** the same visibility rule. Bucket, object key and checksum are never returned.
- **`DELETE …/assets/:id`:** `assets.manage`. An image used by a scene or object returns `409 ASSET_IN_USE`. Otherwise it's a logical delete (`deleted_at`) returning `204`.
- **Abandoned uploads:** `pnpm uploads:cleanup` reports them; adding `-- --apply` deletes their objects and marks them expired.

## 8. Characters, equipment, spells and progression (Phases 3 and 6)

### 8.0 Phase 2 player-character routes (T2.02 — APPROVED by owner 2026-11-11)

Implements Amendment Set 2 B-01…B-03, D-1 and D-4 (ADR-040…ADR-042) for the owner-confirmed Phase 2 field set (`CHARACTER_SHEETS.md` §4.1.1). Phase 2 handles **player characters only** (`kind = 'pc'`); NPCs, monsters and companions keep §8.1/§8.2 in Phase 3. **No database migration is needed**: every column and table below was created by T2.29 (`0005_phase2_actors_tokens_live`). Shared Zod schemas will live in `packages/shared/src/characters.ts`.

**A. Sheet fields (the only editable fields).** The `CharacterFields` object is strict: an unknown key, like any invalid body, is `422 VALIDATION_FAILED` with field details (as in the other REST routes). All fields are optional in a patch.

| Field | Type and bounds | Column |
| --- | --- | --- |
| `name` | trimmed text, 1–80 | `actors.name` |
| `classLabel`, `speciesLabel`, `backgroundLabel` | trimmed text, ≤ 60, or `null` | `sheet_data.identity.*` |
| `level` | integer 1–30, or `null` | `actors.level` |
| `abilityScores` | `{str,dex,con,int,wis,cha}`, each an integer 1–30 or `null`; partial objects merge | `actors.ability_scores` |
| `hpMax` | integer 1–9999 | `actors.hp_max` |
| `hpCurrent` | integer 0–9999, never above `hpMax` (checked after merge) | `actors.hp_current` |
| `tempHp` | integer 0–9999 | `actors.temp_hp` |
| `armorClass` | integer 0–99, or `null` | `actors.armor_class` |
| `speed` | `{walk, fly, swim, climb, burrow}`, each an integer 0–999 or `null`; partial objects merge | `actors.speed` |
| `size` | `tiny\|small\|medium\|large\|huge\|gargantuan`, or `null` | `sheet_data.combat.size` |
| `appearance` | plain text, ≤ 4,000 | `sheet_data.profile.appearance` |
| `backstory` | plain text, ≤ 8,000 | `sheet_data.profile.backstory` |
| `portraitAssetId` | uuid of a same-campaign `portrait` asset, or `null` (T2.07) | `actors.portrait_asset_id` |

**Never accepted in any body:**
- `id`, `campaignId`, `ownerProfileId`, `kind`, `version`
- `creationStatus`, `creationProfile`, `submittedRevision`
- review or waiver fields, `selected`

All of these are refused by the strict schemas, and tests send each one. Unrelated `sheet_data` keys are preserved on every write.

**B. Views.**
- **`CharacterSheet`** (full): `id`, `campaignId`, `ownerProfileId`, `ownerDisplayName`, every field in A, `status`, `completenessProfile`, `submittedRevision`, `version`, `isSelected`, `latestReview` (`{decision, note, createdAt}` or `null`), `updatedAt`.
  - Sent to the owner and the DM, and to a co-DM with `actor.manage_all`.
  - `latestReview.note` goes only to the owner and to reviewers.
- **`CharacterSummary`** (D-4): `id`, `ownerProfileId`, `ownerDisplayName`, `name`, `portraitAssetId`, `healthBand` (`healthy` > 50 %, `wounded` 1–50 %, `down` at 0 HP), `classLabel` and `isSelected` (owner decision 2026-11-18: the class, and which character a player plays, are shared with the table; HP stays a band).
  - Sent to other players and spectators.
  - Never includes exact numbers, labels, status or text fields.

Responses wrap each entry as `{ "view": "full", "sheet": CharacterSheet }` or `{ "view": "summary", "summary": CharacterSummary }`. A full sheet carries `ETag: "<version>"`. All responses are `Cache-Control: private, no-store`.

**C. Routes** (all under `/api/campaigns/:campaignId`; non-member, other-campaign or hidden ids → indistinguishable `404`; archived campaign → `409 INVALID_STATE` for writes; a write without `If-Match` where required → `428 PRECONDITION_REQUIRED`)

| Route | Who | Request → response |
| --- | --- | --- |
| `GET /actors` (no `kind`) | scene managers | Unchanged T2.34 token-assignment picker: id, name, kind, owner only. Other members → `403`. Any `kind` other than `pc` → `400`. |
| `GET /actors?kind=pc` | any member | The caller's own PCs, plus every PC for DM/co-DM with `actor.manage_all`, as `CharacterSheet`; everyone else's as `CharacterSummary`. Retired PCs are listed only to their owner and the DM. |
| `POST /actors` | DM; a player when `characters.creationAllowed` | `Idempotency-Key` required. Body: `CharacterFields` with `name` required. Creates `kind='pc'`, owner = caller, status `draft`, profile = the campaign's current profile. → `201 CharacterSheet`. If `allowMultiplePlayerCharacters` is OFF and the caller already has a non-retired PC → `409 INVALID_STATE`. Spectators → `403`. |
| `GET /actors/:actorId` | see B | `CharacterSheet` or `CharacterSummary`. |
| `PATCH /actors/:actorId` | owner; DM; co-DM with `actor.manage_all` | `If-Match` required; body `{ "changes": CharacterFields }`. Stale → `412 PRECONDITION_FAILED`. → `200 CharacterSheet`. See D for status effects. |
| `POST /actors/:actorId/submit` | owner | `If-Match` required: the version the player saw, which must be the stored one. Validates the **stored** row against its profile (E). Missing fields → `422 VALIDATION_FAILED` with `details: [{field, code: "required"}]` and no change. → `200 CharacterSheet`. |
| `POST /actors/:actorId/review` | DM; co-DM with new grant `characters.review` | Body `{ decision: "approve"\|"request_changes"\|"reject", note?: ≤1000, revision }`. Only in `pending_review` and only if `revision === submittedRevision`; otherwise `409 INVALID_STATE`. Appends `character_reviews`, sets the status, audits. → `200 CharacterSheet`. |
| `POST /actors/:actorId/select` | owner | No body. Sets `campaign_members.selected_actor_id`. Allowed for the owner's PC in any status except `rejected`/`retired`; selecting does **not** make a character eligible (F). Re-selecting is a no-op. → `200 CharacterSheet`. |
| `DELETE /actors/:actorId` | owner; DM (`characters.manage_all`) | Owner decision 2026-11-18: delete a character for good (any status). `If-Match` required (428/412). Not in an archived campaign (409). In one transaction: clears `selected_actor_id`, unlinks its tokens (`actor_id` NULL) and child actors, deletes its reviews and waivers, retires its sheet PDF asset, deletes the row, audits `character.delete`. Others → 403 (audited); outsiders → 404. → `204`. |
| `POST /actors/import` | a member who may create characters | Owner decision 2026-11-18: body `{ sourceActorId }` — one of the CALLER'S OWN player characters in another, not-deleted campaign. Copies name, level, ability scores, HP max, AC, speed and `sheet_data` (builder choices, level history) plus `importedFrom`; the copy is a `draft`, not selected, with no portrait/PDF/tokens/pending level-up. Spectators and players without `creationAllowed` → 403 (audited); someone else's character, the same campaign or unknown → 404. → `201 CharacterSheet`. |
| `GET /character-readiness` | any member | The campaign's profile and `approvalRequired`, plus one row per active player. DM/co-DM: `{profileId, displayName, selectedActor {id,name}\|null, status \| "not_started", eligible, waiver \| null}`. A player sees their own full row; for others only `{displayName, eligible}`. |
| `POST /waivers` | DM | Only when `characters.allowTemporaryIncompleteOverride` is ON; otherwise `409 INVALID_STATE`. Body `{profileId, actorId?: uuid\|null, reason: 1–500, expiresAt}` with an expiry in the future and ≤ 30 days ahead; the target must be an active player and the actor theirs. Audited. → `201 {waiver}`. |
| `DELETE /waivers/:waiverId` | DM | Sets `revoked_at` and `revoked_by_profile_id` (never deletes). Audited. → `204`. Revoking an expired or revoked waiver is a `204` no-op. |

**D. Status transitions** (only the server writes `creation_status`; ADR-041 enum). Every transition runs in the same transaction as its row lock and audit entry.

| From | Event | To |
| --- | --- | --- |
| `draft`, `changes_requested` | owner submits; profile satisfied; approval OFF | `ready` |
| `draft`, `changes_requested` | owner submits; profile satisfied; approval ON | `pending_review` |
| `pending_review` | review `approve` / `request_changes` / `reject` | `approved` / `changes_requested` / `rejected` |
| `ready`, `approved` | any `PATCH` when `requireReviewAfterMajorEdit` is ON and a **required** field (E) changed | `draft` |

Every other PATCH leaves the status alone. A PATCH by the DM or a co-DM with `actor.manage_all` while the PC is `pending_review` (the owner is locked out then) keeps the status but moves `submittedRevision` to the new version, so a review still naming the old revision gets `409` and nobody approves content they did not see (T2.21).

Owner PATCH is refused with `409 INVALID_STATE`:
- while `pending_review`: wait for the review;
- in `rejected` or `retired`.

The DM may always PATCH. Submit from any other state is `409 INVALID_STATE`. Retiring a character is deferred (Phase 3); no route exists in Phase 2.

**E. Completeness profiles** (`creation_profile`, copied from the campaign at create and submit time)
- `tabletop-basic-v1` (default) requires: `name`, `classLabel`, `level`, all six `abilityScores`, `hpMax`, `armorClass`, `speed.walk`.
- `freeform-minimal-v1` requires: `name` only.

**F. Play eligibility** (one shared server function, used by T2.14/T2.15)
- DM, co-DM and spectators are always eligible in their own role, without a PC (T2.16).
- If `requiredBeforePlay` is OFF, every active player is eligible.
- Otherwise a player is eligible only when all of these hold:
  - membership is active;
  - `selected_actor_id` is set to their own PC that is neither `retired` nor `rejected`;
  - the PC is **`approved`**, or **`ready` while `approvalRequired` is OFF**, **or** the player has a valid waiver: not expired, not revoked, and either not tied to an actor or tied to the selected one.

**G. Contract changes this needs (no migration):**
1. Campaign setting `characters.completenessProfile`: `"tabletop-basic-v1" | "freeform-minimal-v1"`, default `tabletop-basic-v1`. **Implemented (T2.08):** set by the owner through `PATCH /api/campaigns/:id` `settings.characters`; copied onto a character at create and at submit. It goes in the existing `campaigns.settings` JSON, and the sanitize/merge logic is extended for this one enum.
2. Co-DM grant `characters.review`, default off, added to the AUTH §5.3 allowlist. **Implemented (T2.11).**

**As implemented (T2.11), refinements to B and C:**
- A reviewer (owner DM, or co-DM with `characters.review`) also gets the **full** sheet: they cannot review what they cannot see.
- A co-DM may not review their **own** character (`403`, audited); the campaign owner may.
- `latestReview.note` goes to the owner and to reviewers only; an empty note is `null`.
- `CampaignDetail.canReviewCharacters` tells the client whether to show the review queue and panel.
- Concurrent reviews: the actor row is locked, so exactly one decision lands; the other gets `409`.

**As implemented (T2.12), waivers:**
- Owner only, through capability `characters.waive` in the shared policy layer (a co-DM never issues waivers, whatever their grants); denials audited.
- Addition: `GET …/waivers` (owner only) lists the campaign's waivers, newest first, each with `active` (not revoked and not expired), so the DM can see what to revoke.
- `expiresAt` is an ISO date-time with offset; it must be in the future and at most 30 days ahead → otherwise `422`.
- The target must be an active **player**; `actorId`, if given, must be their own PC and not rejected or retired → otherwise `422`.
- `DELETE` of an expired or already-revoked waiver is a `204` no-op (not re-audited).

**As implemented (T2.13), readiness:**
- Rule F lives in ONE function, `apps/game-api/src/actors/eligibility.ts` (`decideEligibility` + `loadReadiness`); the play gate (T2.14/T2.15) reuses it.
- `GET …/character-readiness` → `{view: "manager", completenessProfile, requiredBeforePlay, approvalRequired, players: Row[]}` for the owner and co-DMs with `characters.review` or `actor.manage_all`; otherwise `{view: "member", …rules, me: Row | null, party: [{displayName, eligible}]}`.
- Row: `{profileId, displayName, selectedActor {id, name, status} | null, ownCharacters, eligible, blocker, viaWaiver, waiver}`. `waiver` (id, expiry, actor) is shown to managers only; a player only sees `viaWaiver`.
- `blocker` ∈ `no_character | not_selected | needs_ready | needs_approval | unplayable` (replaces the earlier `status | "not_started"` idea).
- Only players are listed; DM, co-DMs and spectators never need a character.

**As implemented (T2.14), the HTTP play gate:**
- Routes declare `config.access.play: true`; the shared policy layer then requires a PLAYER to be eligible (rule F, one function) after the capability check. Otherwise → `403 CHARACTER_REQUIRED`: "Your character is not ready for play yet. Open the lobby to see what is missing."
- DM, co-DMs and spectators pass in their own role. Outsiders still get `404`.
- Gated: `GET …/snapshot`, `GET …/scenes`, `GET …/scenes/:sceneId`, `GET …/assets`, `GET …/assets/:assetId/access`.
- Never gated: campaign, members, lobby/readiness, characters, editor, submit, select — a player must be able to get ready without being ready.
- Re-checked on every request, so a status change, an approval or a revoked waiver applies at once.
- The reviewed route-policy table marks gated routes `+play`.
- **Socket.IO (T2.15):**
  - `campaign.join` and `scene.view` refuse a non-eligible player with live error `CHARACTER_REQUIRED`. The join adds no room; a scene view also evicts.
  - Every durable command re-checks inside its transaction, so nothing commits.
  - Eligibility lost while connected → `campaign.access_changed` with reason `play_eligibility`, rooms left:
    - **immediately** after a review decision, an edit that sends the PC back to draft, a new selection, or a waiver revocation (revocation hub `playChanged`);
    - **within ~15 s** for everything else (waiver expiry, campaign rule changes) via a periodic recheck of subscribed players.
  - The client shows a "not ready yet → lobby" screen (`LiveStatus` `not-ready`).

**As implemented (T2.17), my character on the map:**
- Live command `token.place_own {position?}` (players only): the server places the member's selected, playable PC on the scene in play.
  - It sets the label to the character's name and the size from the sheet (large 2, huge 3, gargantuan 4, otherwise 1); the default position is the scene centre.
  - At most one token per character per scene: a second request → `VALIDATION_FAILED`. A same-id retry → duplicate ACK. Concurrent requests serialize on the campaign_state lock.
- Snapshot `viewer.character` = the viewer's own chosen, playable PC `{id, name}` or `null`.
- `MemberToken.actorId` is present **only** on tokens the viewer controls (with `version`). Other players never receive anyone else's character id, and token payloads never carry sheet data.

### 8.1 `GET/POST /api/campaigns/:campaignId/actors`

List only allowed actors, with `kind=pc|npc|monster|companion` filter **applied after permission scoping**. A player's view has owned/full character entries and published safe summaries of others; hidden monsters/NPC sheets are never returned. `POST` accepts `kind`, `name`, safe ruleset fields and an allowlisted initial sheet model. Owner DM can create NPC/monster; players may create their own PCs when campaign settings allow; companions require parent ownership and current campaign verification.

```json
{
  "kind": "pc",
  "name": "Sir Clumsy",
  "rulesetId": null,
  "initialSheet": {
    "level": 1,
    "hpMax": 12,
    "abilityScores": { "str": 12, "dex": 10, "con": 14, "int": 8, "wis": 10, "cha": 13 }
  }
}
```

Client **cannot** set `ownerProfileId` arbitrarily; derive from authenticated identity or DM-approved assignment. Stage `rulesetId` nullable until D&D edition is chosen. Values/level/ability scores have schema and rules validation where applicable.

### 8.2 `GET/PATCH /api/campaigns/:campaignId/actors/:actorId`

- `GET`: Owner/DM gets allowed character sheet; co-DM only with respective grant; other players/spectators get a **different published summary DTO**, not the full `sheet_data` or owner-only inventory. Cross-campaign guess returns indistinguishable `404`.
- `PATCH`: `If-Match` against existing `actors.version`; allowlist character prep fields, spells/slots, inventory and planned progression as enabled in current phase. Damage, healing, conditions and combat turn resources are **Socket.IO** when live. Return `200` with updated view and `ETag`.
- Spellbooks, inventories, actor abilities and conditions map to existing `actor_spells`, `actor_spell_slots`, `actor_items`, `actor_abilities`, `actor_conditions`, `actor_level_history`, not a second data store. Large inventories may use nested endpoints or paginated reads later, but **do not permit two conflicting mutation paths**.
- A spell/level wizard may call this HTTP API, but must not silently change active encounter state. If actor is actively engaged in combat, restrict fields or route through authoritative game service with a documented command.

## 9. Encounters, dice, and saved sessions (Phases 3–4)

### 9.1 Encounters: `GET/POST .../encounters`, `GET/PATCH .../encounters/:encounterId`

List active encounters only to authorized viewers, hiding secret enemy details. DMs may search saved templates. `POST` makes a **template** (`encounters.status='template'`), not a live encounter. `PATCH` changes template metadata and config; reject mutations to a live encounter unless routed via the approved live command. Starting/ending active combat, initiative changes and HP are exclusively the Socket.IO commands in `REALTIME_PROTOCOL.md`.

Use `encounter_combatants` for instantiated combatants; never duplicate actor HP in template rows. When reusing a template, clone into a distinct live encounter instance with new IDs through the `combat.start` game service.

### 9.2 `GET /api/campaigns/:campaignId/dice-rolls`

Paged roll history from `dice_rolls`, scope to current permission: `public` visible to party where allowed; `dm_only` owner/granted co-DM; `self_only` roller; `whisper` only designated recipients and permitted DM access according to policy. Do not expose hidden roll totals **or the fact a private roll exists** in unauthorized counts, event history or pagination. Rolling itself uses Socket.IO `roll.request`, which generates server RNG.

### 9.3 `GET/POST /api/campaigns/:campaignId/sessions`

- `GET`: Campaign membership and visibility-filtered history (title, number, date, public summary) with pagination; player response excludes `dm_private_notes` and unreleased summaries.
- `POST`: Owner/granted co-DM schedules a **tabletop game session** (`game_sessions`, not Better Auth auth session), status `planned`; optional `sessionNumber`, title and intended start time. Return `201`. Use `Idempotency-Key`.
- Start/end current live game session should be handled by the single authoritative state service and only where defined in the realtime protocol; **no alternate unsynchronized REST status toggle**. If needed, add explicit `session.start` / `session.end` realtime commands with a reviewed protocol revision before implementation.

### 9.4 `GET/PATCH /api/campaigns/:campaignId/sessions/:sessionId`

`GET`: published summary plus permitted DM-only preparation sections; **no raw `game_sessions.dm_private_notes` for player roles**. `PATCH`: owner/granted co-DM edits session title, public summary, and private prep notes when authorized. Do not allow `status='live'|'ended'` through free-form PATCH. Return updated safe view, with ETag strategy documented when adding a `game_sessions.version` column or transactional compare-and-set.

## 10. Journals, quests, handouts and chat history (Phase 4)

### 10.1 `GET/POST /api/campaigns/:campaignId/journals`

`GET`: Filter `?kind=lore|location|npc_note|session_note|handout|dm_note|other&q=...` over **authorized visible** rows. For players, unpublished `dm_note`/handout drafts are completely absent, including search snippets and counts.

`POST`: Create draft journal entry with owner/grant/actor-ownership authorization. Body: `kind`, `title`, `body` (validated structured rich text), `visibility` (restricted by role), optional valid same-campaign linked IDs. Default new DM-created notes and handouts to `visibility='dm'`; player-authored notes default `owner` unless explicitly published/allowed. Do not allow a player to create unrestricted `dm` content they later read without grant.

### 10.2 `GET/PATCH/DELETE /api/campaigns/:campaignId/journals/:entryId`

`GET`: Owner/authorized grants/owner visible view; hidden DM draft is `404` to unauthorized callers. `PATCH`: draft-only edits with `If-Match` against `journal_entries.version`, sanitize rich text for display. The **live publication transition** uses `journal.publish` Socket.IO, with audited audience-specific notification. `DELETE`: must implement approved soft deletion, either via a **documented column migration** (schema currently lacks `deleted_at`) or controlled redaction/archive rule; **do not actually delete history/asset links without a lifecycle policy**. If no safe deletion model exists by Phase 4, defer DELETE and document why rather than destructive hard delete.

### 10.3 `GET /api/campaigns/:campaignId/quests`

Return only the current viewer's disclosed quest summaries and objectives. `quest.update` is a Socket.IO durable command for active gameplay; a future quest-authoring REST API requires an explicit distinction between unpublished draft and live quest state. Do not reveal secret objectives via list counts, ETags or responses.

### 10.4 `GET /api/campaigns/:campaignId/chat/channels`

Return only channels the member has explicit access to: public party channel, authorized DM-only channel, and exact private/whisper channels listed in `chat_channel_members`. Include viewer's `canPost` flag and safe metadata. Never include unauthorized whisper names, participant lists or counts.

### 10.5 `GET /api/campaigns/:campaignId/chat/channels/:channelId/messages`

Require membership in `chat_channel_members` and channel-level read permission **on every paginated request**. Query `limit`, `cursor` only. Return messages with safe author display name, timestamps, visible attachments, edit/deletion markers. Use tombstone/omitted body for deleted messages; never revive removed bodies from cached snapshots. A former recipient whose channel permission was revoked must not read messages via saved URLs or cursors. Sending/editing/deleting live chat is Socket.IO, not REST.

### 10.6 `POST /api/campaigns/:campaignId/media-token`

Owner/co-DM/player with campaign AV permission; spectators only if explicitly granted. Verify active Better Auth session, campaign membership, selected `media_rooms` context and LiveKit role privileges. Issue a **short-lived** LiveKit access token via server-side secrets; no long-lived moderator credential to a regular player. Do not expose arbitrary room names or permit unapproved room selection.

```json
{ "gameSessionId": "7374bcc4-8e33-431f-932e-c26e69cd873f", "capabilities": { "canPublishAudio": true, "canPublishVideo": true } }
```

Requested media permissions are bounded **downward** by server grants. In local development without media credentials, use a documented local LiveKit service/test harness or an explicit disabled/mocked capability; **do not block the rest of the app or incur cloud costs**. Return `503 SERVICE_UNAVAILABLE` if real AV is required but not configured. No game audio/video payloads flow through the Socket.IO game channel.

## 11. Licensed rules, homebrew, shops and shared loot (Phase 6)

### 11.1 `GET /api/rulesets` and `GET /api/compendium`

`/api/rulesets` lists configured ruleset IDs, names/edition tags, version and attribution. `/api/compendium` offers `q`, `kind`, `rulesetId`, `limit`, `cursor` and only **licensed/public** entries from `compendium_sources` and `compendium_entries`. `/api/compendium/:entryId` returns the authorized licensed content and publisher/attribution metadata. No scraping private D&D Beyond content or bundling unlicensed monster/spell text. Do not assume 2014 vs 2024 edition until owner chooses; ruleset-neutral baseline must work.

### 11.2 `GET/POST/PATCH/DELETE` homebrew

Campaign-scoped `homebrew_entries`. `GET` filters by visibility and author; `POST` creates permitted homebrew; `PATCH` edits only author/DM-authorized entry with an approved concurrency policy; `DELETE` archives/removes under an explicit history retention rule. If the schema lacks `version`/`deleted_at`, add them in a **reviewed migration** before claiming ETag/soft-delete semantics. Secret homebrew monsters stay hidden from players until revealed.

### 11.3 `GET/POST /.../stashes`, `GET/POST/PATCH .../shops`

Expose safe public party-stash and shop views based on campaign roles, with DM-authorized creation/editing. Use `party_stashes`, `party_stash_items`, `shops`, `shop_items`, `item_transfer_events` as the schema specifies. Stock, item transfers, purchase spending and loot distribution **must** go through one transactional game-domain service with audited server-calculated totals, row locks and command IDs; do not expose a naive `PATCH quantity` endpoint to players. If implementing live shop transactions, add a reviewed Socket.IO command contract before starting implementation.

## 12. AI DM preparation (Phase 7; optional)

`GET /api/campaigns/:campaignId/ai-drafts` returns creator-/DM-authorized drafts only. `POST /api/campaigns/:campaignId/ai-drafts` requests a draft with typed `kind` (`session_outline|npc|encounter|recap|other`), user-approved context scope, bounded input and output budgets, and no automatic publishing or game mutation. `GET/PATCH/DELETE .../:draftId` allows review, explicit approval or discard, and safe retention policy.

**Privacy:** Never send hidden campaign notes, player data, credentials or private chat transcripts to an external model without specific authorized disclosure. Server provider credentials are environment secrets. If no provider is configured locally, return a clear disabled response or allow a deterministic mock for tests. AI provider costs and capabilities must be owner-approved; no background paid calls at startup.

## 13. Authorization and response projection requirements

Implement a shared, tested capability evaluator used by REST and Socket.IO. **Authorization is not only a boolean**: a DM, granted co-DM, player, and spectator receive different serializations of the *same* logical resource.

| Resource | Owner DM | Co-DM | Player | Spectator |
|---|---|---|---|---|
| Campaign setup | Full | Safe subset unless granted | Published fields | Published fields |
| Campaign membership/admin | Full | Limited with grant | Safe roster | Safe roster if allowed |
| Secret invite code | One-time on issue | One-time with grant | None | None |
| Scene/grid | Full incl. secret layers | Full only with relevant grant | Revealed scene | Revealed read-only view |
| Token/actor | All | Granted + owned | Owned sheet / published others | Explicitly published subset only |
| DM journals / handout drafts | Full | `dm_notes.*` or `handouts.publish` grants | None until published | None unless explicitly published |
| Dice history | All allowed by roll policy | Granted DM scope | Public and self/recipient | Public only if spectator allowed |
| Whisper messages | Only if channel member under chosen policy | Only if channel member | Only if channel member | None by default |
| Asset access | Resource-authorized | Resource-authorized | Specific published/owned targets | Specific published targets only |
| LiveKit join | Full authorized session | Granted controls | Allowed session | Explicitly granted only |

**Security invariants:** A user who belongs to Campaign A cannot retrieve B's resources by guessing IDs; an owner DM from A has no implicit access to B; revocation invalidates resource reads/asset grants and reconnect privileges; hidden objects must not appear in API JSON, search results, pagination counts or signed links. Per-resource authorization is mandatory even when the parent campaign ID is already in the URL.

## 14. Contract examples, schema shape and route implementation pattern

### 14.1 Shared TypeScript/Zod definitions

At implementation time, place reusable input, response and enum schemas in `packages/shared` (not duplicated across Next.js and Fastify). Illustrative implementation pattern, subject to tested actual library versions:

```ts
import { z } from "zod";

export const Uuid = z.string().uuid();
export const CampaignCreate = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(5000).default(""),
  rulesetId: Uuid.nullable().optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
}).strict();

export const CursorQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(2048).optional(),
}).strict();

export const ErrorResponse = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.array(z.unknown()) }),
  meta: z.object({ requestId: z.string() }),
});
```

**Hardening:** The `settings` schema above is only a placeholder for Phase 0 skeleton typing. Before exposing campaign creation, replace permissive `z.record(... unknown)` with an explicit supported `settings` version/schema. Input/response `z.strictObject` vs `.strict()` and other API differences should be checked against the actual installed Zod version. Validate both request *and outgoing response* projections to catch accidental DM data leakage in development/testing.

### 14.2 Fastify handler responsibility order

```text
1. Parse route params / query / JSON body / size and content-type limits.
2. Authenticate bearer JWT (signature, iss/aud/exp, sid, current session).
3. Resolve current profile and campaign membership from PostgreSQL.
4. Check exact action capability + resource ancestry + ownership + visibility.
5. Check If-Match / Idempotency-Key / valid operation state where relevant.
6. Execute one authoritative domain service (and transaction for mutations).
7. Commit authoritative database writes before emitting notifications.
8. Project caller-safe DTO; validate DTO schema; apply no-store headers.
9. Return safe status/envelope; log redacted request ID, outcome, timing.
```

**Never** rely on a route-level role check alone to read `assets` or `journal_entries`. Authorization must look through the actual target and its published/owned linkage.

### 14.3 HTTP access and realtime publication

Example campaign configuration edit:

```text
Browser ─ PATCH /api/campaigns/C + Bearer JWT + If-Match ──► game-api
       └─ game-api checks identity/session, membership, ownership, version
          └─ PostgreSQL transaction commits campaign revision/event
             └─ game-api emits viewer-safe 'campaign.updated' notification
Browser ◄─ 200 safe CampaignDetail / ETag ─────────────────── game-api
```

**Race condition:** If HTTP succeeds but fanout fails due to a crash, the next authorized GET or `campaign.join` snapshot must still return the correct state. Do not invent exactly-once message delivery; `REALTIME_PROTOCOL.md` defines a durable recovery strategy.

## 15. Testing and acceptance checklist

All tests first run **locally** against isolated local PostgreSQL and private test buckets. No production data, external Railway credentials or hosted services are required for Phases 0–7.

### 15.1 Minimum tests by category

| ID | Phase | Required test | Passing result |
|---|---|---|---|
| API-001 | 0 | Health endpoints on local web/API | Process/database readiness separated; no sensitive version/URL leak |
| API-002 | 1 | Unauthenticated request to any protected route | `401`, no data |
| API-003 | 1 | Invalid/wrong-issuer/expired JWT, logged-out session | Rejected; no stale access |
| API-004 | 1 | Valid user creates campaign with retry key | One campaign, one owner membership, state row |
| API-005 | 1 | Player PATCH/DELETE another DM's campaign | `403` or concealment `404`, no DB mutation |
| API-006 | 1 | Guessed Campaign B IDs while member only of A | No cross-campaign data, asset, member or activity disclosure |
| API-007 | 1 | Invite expiry, revocation, max-use concurrency | Exactly permitted joins, no role escalation |
| API-008 | 1 | Co-DM self-promotion/owner removal attempt | Denied and audited |
| API-009 | 1 | Account logout/revoked member refresh attempt | Token/read access blocked promptly |
| API-010 | 2 | Private map upload intent / confirm | Correct asset metadata and checked bytes only |
| API-011 | 2 | Unauthorized asset URL request and hidden handout | No signed URL, object key or metadata leakage |
| API-012 | 2 | Invalid/mismatched upload MIME/size/checksum | Rejected, no published asset, cleanup scheduled |
| API-013 | 2 | Player asks for hidden scene or raw snapshot | Hidden entries entirely absent, not only flagged |
| API-014 | 2 | Current snapshot after restart / weeks-later simulation | Correct persisted map and safe state version |
| API-015 | 2 | Stale ETag on scene PATCH | `412`, original state preserved |
| API-016 | 3 | Player updates owned vs unowned actor | Owned permitted; foreign denied |
| API-017 | 3 | Player lists monsters/secret dice | No hidden result or count/metadata leakage |
| API-018 | 3 | REST change to active combat HP | No bypass around Socket.IO rules |
| API-019 | 4 | Player reads DM-only journal/session notes | Hidden, no indexed snippets |
| API-020 | 4 | Whisper history after channel revocation | Denied on every page, including cached cursors |
| API-021 | 4 | Spectator requests LiveKit moderator token | Denied |
| API-022 | 5 | Unauthorized wall/light/hidden geometry read | No secret geometry or object counts |
| API-023 | 6 | Compendium licensed metadata/edition filtering | Only permitted sources, attribution intact |
| API-024 | 6 | Shop transaction bypass / negative stock | Rejected; transactional balances preserved |
| API-025 | 7 | AI route without permission/provider | No leak, no unapproved external call |
| API-026 | 0–8 | Invalid input/payload over limit/unknown fields | Safe deterministic 400/413/415/422; no partial DB update |
| API-027 | 1–8 | Two identical creation retries | One committed resource; documented replay behavior |
| API-028 | 1–8 | API response schema fuzz/negative permission assertions | No `dm_private_notes`, `object_key`, secret rolls or private messages |
| API-029 | 1–8 | Migration against clean and populated **local** PostgreSQL | Both paths preserve data, tests pass |
| API-030 | 8 | Approved Railway staging smoke test | Same contracts/permissions/asset checks on staged stack |
| API-031 | 8 | Owner-approved Railway production release test | No staging secrets, no prod mutation via staging, restored access |

### 15.2 Definition of done per endpoint

- [ ] Registered in endpoint index with phase and exact verb/path.
- [ ] Shared Zod input/output schemas and typed client generated/maintained.
- [ ] Live vs REST mutation ownership confirmed with `REALTIME_PROTOCOL.md`.
- [ ] Caller identity, Better Auth `sid`, active membership, role grants, object ancestry and visibility enforced server-side.
- [ ] Cross-campaign and hidden-entity tests added, not only happy-path tests.
- [ ] Safe cursor-pagination, errors, no-store headers and logging applied as appropriate.
- [ ] Transactional writes/expected revisions/retry behavior tested for mutations.
- [ ] DTO projection does not expose DM secrets or private asset URLs/keys.
- [ ] E2E UI and local API tests run; actual results recorded in `TASKS.md`.
- [ ] Documentation/table migrations changed **only after** reviewing conflicts with schema and phase plan.
- [ ] No remote Git push or Railway action until Phase 8's separately approved gates.

## 16. Known design decisions and gaps requiring explicit review

1. **REST origin strategy:** `web` has Better Auth cookie sessions; `game-api` uses Bearer JWT through a short-lived exchange. Later same-origin gateway is optional; do not silently switch approaches.
2. **Campaign revision:** `campaigns.version` not yet in the database spec. Add explicitly or document a safe alternative before using strict ETags.
3. **Session/membership/homebrew revision & delete columns:** Several tables do not yet have `version`/`deleted_at`; don't imply they exist. Use reviewed migrations at the relevant milestone.
4. **Upload intents:** Need an explicit pending-upload strategy (table or cryptographically signed receipt) and cleanup lifecycle before implementing private S3 uploads.
5. **HTTP idempotency receipts:** Decide safe persistence for retry keys without exposing one-time invite codes or duplicating real-time `command_receipts` use.
6. **Session start/end:** Agree on realtime commands before implementing live session status transitions; current registry does not define them.
7. **AV offline tests:** Choose local LiveKit or mocked token issuer strategy without requiring paid accounts during baseline development.
8. **Rules edition:** No edition has been selected; licensed rules only, clear version identification, avoid assuming official unlicensed assets.
9. **Asset access to indirectly linked objects:** Define strict direct-resource linkage rules to prevent asset guessing, orphaned object access, and disclosure through generic asset lists.
10. **Version serialization:** Choose one safe decimal-string representation for SQL `bigint` `stateVersion` across HTTP/Socket.IO and shared DTO types. Verify against existing realtime protocol's numeric examples before code generation.
11. **Compendium and content versioning:** Keep published license attribution and existing owned actor snapshots stable as ruleset content changes.
12. **Game state event fanout for REST config changes:** Reuse the authoritative mutation service; don't insert realtime events with payloads that conflict with the v1 committed-event envelope.

Document adopted resolutions in `DECISIONS.md` once that file is created, and reconcile the source documents rather than allowing Claude to guess.

## 17. Claude implementation order

1. **Read `CLAUDE.md`, `PHASES.md`, `TASKS.md` before changes.** Check the current assigned task ID; start at **local Phase 0 / P0-01**, not by implementing every endpoint here.
2. Set up only the local repository, apps, shared schema package, and local services as the assigned Phase 0 tasks permit.
3. Implement Better Auth-generated schema and secure token exchange in Phase 1; then campaign/member/invitation routes with negative authorization tests.
4. Implement safe scene/snapshot/asset CRUD in Phase 2; actor/encounter/roll-read APIs in Phase 3; journals/chat history/media in Phase 4; scene geometry in Phase 5; licensed content/loot in Phase 6; AI drafts in Phase 7.
5. For each route: define Zod schema → validate bearer + current session → authorize campaign/resource → execute transactional service → safe projection → test success/denials/concurrency → record task evidence.
6. Complete all local smoke, multi-user, reconnect, security, backup and release-candidate checks before any remote Git push. Obtain separate user approvals for Git, Railway staging, and Railway production as required by Phase 8.
7. Regenerate typed OpenAPI artifacts and clients from **actual implemented routes**; never mark an endpoint shipped merely because it appears in this plan.

## 18. Reference documentation (verify against installed versions)

- Better Auth Next.js integration: <https://www.better-auth.com/docs/integrations/next>
- Better Auth server-side APIs: <https://www.better-auth.com/docs/concepts/api>
- Fastify validation/serialization: <https://fastify.dev/docs/latest/Reference/Validation-and-Serialization/>
- Socket.IO delivery and reconnect semantics: <https://socket.io/docs/v4/delivery-guarantees/> and <https://socket.io/docs/v4/connection-state-recovery/>
- HTTP semantics, status codes, and retries: <https://www.rfc-editor.org/rfc/rfc9110.html>
- S3 presigned URL upload/download security and checksums: <https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html>
- Railway deployment details and bucket capabilities: <https://docs.railway.com/> — re-check when approved Phase 8 begins.

**End of API_CONTRACTS.md — planning document only.**
