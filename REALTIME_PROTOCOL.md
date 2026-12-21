# REALTIME_PROTOCOL.md — Custom D&D Virtual Tabletop

> **Document version:** 1.0 — implementation specification, not an implementation report  
> **Prepared:** 2026-11-09  
> **Audience:** Claude / Claude Code and project maintainers  
> **Status:** Planning only. Nothing in this document asserts that services, tests, Git remotes, or Railway resources exist.  
> **Workflow:** Build and test locally → obtain owner approval → push to Git → obtain owner approval → Railway staging → obtain owner approval → Railway production.  
> **Persistence:** local PostgreSQL + private local S3-compatible storage for development; **Railway PostgreSQL + private Railway Buckets only after approved deployment**.  
> **Forbidden:** Supabase database, Auth, Realtime, Storage, hosting or SDKs.

## 1. Purpose and document authority

Specify a secure, durable, versioned **Socket.IO application protocol** for the VTT: connected players, token moves, scene changes, dice, initiative/combat, chat/whispers, fog, drawing, presence, reconnect, and resuming a campaign weeks later. The **game server is authoritative**. The browser sends *intents*, not database patches or declared dice outcomes.

Read alongside the existing eight documents:

| Document | Authority |
|---|---|
| [`CLAUDE.md`](./CLAUDE.md) | Agent operating rules, approvals and scope discipline |
| [`MASTER_PLAN.md`](./MASTER_PLAN.md) | All 55 selected features and milestone assignments |
| [`PHASES.md`](./PHASES.md) | Phase 0–8 ordering, test gates and release approvals |
| [`TASKS.md`](./TASKS.md) | Concrete task IDs, current work package and actual progress |
| [`DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md) | Canonical table/column names, Drizzle migrations and relationships |
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | Two-service architecture, boundaries and data flows |
| [`AUTH_AND_PERMISSIONS.md`](./AUTH_AND_PERMISSIONS.md) | Identity, JWT bridge, ACL, exact role/capability rules and privacy |
| [`RAILWAY_DEPLOYMENT.md`](./RAILWAY_DEPLOYMENT.md) | Local setup and eventual Git/Railway deployment/recovery gates |
| **This document** | Realtime **wire contract**, delivery, reconnection, idempotency and realtime tests |

**Conflict rule:** Do not redefine database tables or grant more permission than `AUTH_AND_PERMISSIONS.md`. If implementation requires a new persistent table/column, propose an explicit migration and amendment to `DATABASE_SCHEMA.md`, rather than silently adding it. If an example below disagrees with a newer owner decision, report the conflict before implementing it.

**Implementation discipline:** This is a planning artifact for later Phase 1–7 work. Claude must not skip to Socket.IO gameplay tasks while earlier prerequisites in `TASKS.md` are not met. Writing this specification does **not** authorize deployment or remote Git actions.

## 2. Non-negotiable guarantees

1. **Commit before broadcast.** A successful, durable game command commits its domain rows, `campaign_state.state_version`, `game_events` and `command_receipts` **atomically** in PostgreSQL, then notifies authorized clients.
2. **No client authority.** The client cannot choose dice results, grant itself permissions, reveal fog, update another person's actor, move a hidden monster, or bypass a turn rule.
3. **Idempotent mutations.** Every durable command has a client-generated UUID `commandId`; retrying the same command by the same actor in the same campaign never applies its effect twice.
4. **Versioned conflict detection.** Writes against stale target versions are rejected (or safely merged only under explicit, tested policy); no silent last-write-wins on HP, tokens, turn counters or inventory.
5. **Least-privilege projection.** An ordinary player never receives secret monster data, unrevealed geometry, hidden tokens, DM notes, GM layers, unauthorized whisper bodies, secret dice, private asset keys, or other users' protected sheets.
6. **Database-backed resume.** Socket.IO's connection state recovery is optional convenience, **not** the basis of durability. Refresh, restart or a weeks-long gap reloads PostgreSQL.
7. **Truthful delivery semantics.** Socket.IO preserves order of events that arrive but defaults to **at-most-once delivery**; use acknowledgements, receipts and resync. A socket acknowledgement is not proof all other clients received the event.
8. **Reconnect requires fresh authorization.** Revalidate identity, Better Auth session, campaign membership, current permissions and visibility; never trust client-cached role or previously joined rooms.
9. **One API process initially.** Start with one `game-api` Socket.IO instance, default adapter and no Redis. Multi-replica fanout needs an explicit architecture decision and new integration tests.
10. **Core gameplay works without media/AI.** LiveKit handles voice/video; no video/audio frames go through the game socket, and AI drafts never publish themselves.

## 3. Topology and service ownership

```text
PLAYER / DM BROWSER
  │
  ├─ Next.js web (local http://localhost:3000)
  │     Better Auth session; short-lived game-access JWT issuance
  │
  ├─ Fastify REST (local http://localhost:4000)
  │     Initial authorized snapshots, history, uploads, private file access
  │
  ├═ Socket.IO to game-api (local http://localhost:4000/socket.io)
  │     Authoritative commands, ACKs, recipient-safe events, presence
  │
  └─ LiveKit WebRTC (optional and separate)

GAME-API (single process for initial group)
  ├─ Auth/session + campaign ACL + Zod protocol validator
  ├─ Game command handler / transaction coordinator
  ├─ Durable PostgreSQL models (Drizzle ORM)
  ├─ Per-viewer visibility and privacy projection
  └─ Socket room subscription / post-commit fanout

LOCAL ONLY through Phases 0–7:
  local PostgreSQL + private local S3-compatible object store

ONLY AFTER OWNER-APPROVED PHASE 8 GATES:
  Railway web + Railway game-api + Railway PostgreSQL + private Railway Bucket
  Independent staging and production resources and credentials
```

Do not expose PostgreSQL connection strings, S3 credentials, LiveKit secrets or signing private keys to the browser. Browser-to-game-api connections use the explicitly configured public API URL when hosted; `*.railway.internal` is never a browser URL.

## 4. Authentication, join, lifecycle

### 4.1 Identity bridge

Use the exact contract from `AUTH_AND_PERMISSIONS.md`:

- The **web** service authenticates via Better Auth and provides a short-lived, **asymmetrically signed** game-access JWT through the same-origin protected endpoint `POST /api/game-access` on web — the single issuer for both REST and Socket.IO (ADR-028). The token is campaign-agnostic; campaign membership is checked by game-api on every join and command.
- The game API verifies fixed `iss`, `aud`, `sub`, `sid`, `iat`, `nbf`, `exp`, allowed signing algorithm and recognized `kid`; reject wrong environment, unsigned, expired or malformed tokens.
- Target defaults: **5-minute JWT**, refresh around one minute before expiry, maximum 30-second skew. Token is kept **in memory only** in the browser.
- `sub` resolves to a Better Auth account, then its `profiles` row. **Never accept a user ID/profile ID or role supplied in a command as identity.**
- Verify the Better Auth session is still active for sensitive commands and socket operations. Revalidate idle sockets roughly every **15 seconds** and force reauthentication/disconnect by JWT expiry; handle immediate revocation signals where available.
- Permission checks are made from **current** `campaign_members` and resource ownership, never from JWT role claims. Token validity does not guarantee campaign access.
- Configure narrowly scoped CORS origins; production requires HTTPS/WSS. No auth tokens in query strings, log lines, localStorage or long-lived browser caches.

### 4.2 Connect and subscribe flow

1. Browser obtains a fresh game-access JWT from its existing authenticated web session.
2. Open Socket.IO with `auth: { token, protocolVersion: 1 }` (not a URL query parameter).
3. Socket.IO connection middleware verifies token and active identity session. Reject with a generic `connect_error` on failure.
4. Client emits `campaign.join` with its desired `campaignId`, optionally its currently selected `sceneId` and **last known view cursor**. Joining is never automatic merely because it possesses a campaign ID.
5. Server validates active `campaign_members`, campaign status, permissions to view the requested scene, then registers only authorized subscriptions and sends a safe snapshot/resume response.
6. Client emits `scene.view` as needed when viewing a different allowed scene. `scene.activate` is a **DM-authorized durable** command that changes the *campaign's active scene* for the group; do not confuse this with locally changing one's viewed map.
7. On `campaign.leave`, disconnect, logout, membership removal or account ban, unsubscribe. Remove any cached privileged view and pending private payloads on role loss.

**Security:** Socket.IO middleware runs on connection, not on every event. **Every command handler** re-checks session/membership/capability/object ancestry. Room membership is a transport optimization, not security.

### 4.3 Socket lifecycle and token refresh

- On approaching JWT expiration, client obtains a new token through the web session and reconnects through the full authentication/authorization/resync flow. Do not silently extend the original socket's auth forever.
- If logout/session revocation or member removal is detected, reject subsequent commands, remove room subscriptions, disconnect affected sockets, and clear sensitive client state.
- `socket.id` is ephemeral; it may change on reconnect or in another browser tab. **Never use it as durable user, session or command identity.**
- `connect`, `disconnect`, `connect_error` and other reserved Socket.IO event names are *transport* events; application event names below use distinct dot-separated strings.

## 5. Room model and audience fanout

| Internal room | Membership | Intended traffic |
|---|---|---|
| `campaign:<campaignId>` | Active members viewing/participating in campaign | **Only** payloads safe for every member, or per-view recipient delivery instead |
| `scene:<sceneId>` | Members currently authorized to view that scene | Shared scene notifications; never unrevealed entities |
| `campaign:<campaignId>:dm` | Owner DM + co-DMs explicitly granted DM view capability | DM-only information, when same permission is valid for every recipient |
| `user:<authUserId>` | Authenticated sockets of that user | Targeted notices; private deliveries additionally check active channel/campaign access |
| `chat:<channelId>` | Members authorized for that channel | Channel-specific chat notifications, after live authorization checks |

**Never broadcast an entire private or GM entity to `campaign:<id>` with `hidden: true` and expect the UI to conceal it.** Use server-side projection first. Certain objects require a **per-user** payload because ownership, fog, handouts, whispers and view permissions differ. Room names are not authorization tokens; never let clients choose arbitrary rooms.

### 5.1 Reprojection is required

For each outgoing packet, compute allowed recipients and a viewer-safe DTO using the *same* policies used by REST. A player-visible token DTO may include safe ID, published label, position, approved icon and visible conditions, but not a full `actors.sheet_data`, secret HP, unrevealed actor details or asset storage keys. Hidden objects must be **absent**, not present with a flag.

A visibility change (fog reveal/hide, role downgrade, secret note publish/retract, scene change) may require a **fresh full projected snapshot** for affected viewers. Do not rely on subtractive diffs alone to remove previously cached secrets. A previously disclosed downloaded image cannot be made unseen; issue short-lived authorized URLs and account for revocation delay.

## 6. Protocol envelopes and validation

Shared Zod schemas live in `packages/shared/src/realtime/`; server uses the same versioned validators, and each client consumes the corresponding generated/inferred TypeScript types. No `any` command payloads. The field names below are **normative v1 examples**; if implementation modifies them, version the contract and update this file.

### 6.1 Durable command envelope (client → server)

```ts
interface GameCommand<TPayload> {
  protocolVersion: 1;
  commandId: string;           // UUID v4, generated once per user intent
  campaignId: string;          // UUID; validated against authenticated membership
  sceneId?: string;            // UUID, if relevant and campaign-scoped
  expectedVersion?: string;    // Decimal bigint *resource* version, see below
  payload: TPayload;
}
```

**Version semantics are explicit:** `campaign_state.state_version` is the monotonically increasing **commit order** in the campaign. For a token move, `expectedVersion` refers to `tokens.version`; for a sheet edit it refers to `actors.version`; for an initiative advance it refers to `encounters.version`; for `scene.activate`, use the current `campaign_state.state_version` as specified by its handler. Unrelated private chat/roll events must not make every token move stale merely because they advanced the campaign's global sequence. If a command coordinates multiple resources, document and verify all relevant preconditions transactionally.

Use decimal strings for `bigint` versions over JSON; JavaScript Number is not safe for arbitrary 64-bit values. All IDs validate as UUIDs, lengths and arrays have bounded maximums, coordinates are finite and within scene bounds, and `payload` is a discriminated per-command schema. Do not accept arbitrary field names or JSON merges into server records.

### 6.2 Authoritative acknowledgement (server → sender)

```ts
type GameAck<TData = unknown> =
  | {
      ok: true;
      commandId: string;
      committedVersion: string;       // campaign state commit version
      resourceVersion?: string;       // new target entity version
      data?: TData;                   // already projected for this sender
      wasDuplicate?: boolean;
    }
  | {
      ok: false;
      commandId?: string;
      error: {
        code: string;
        message: string;              // safe, no hidden game details
        authoritativeVersion?: string; // only if safe to disclose
        retryable: boolean;
        correlationId?: string;       // opaque support/debug ID
      };
    };
```

An ACK confirms **server acceptance and committed persistence** (or a recognized exact duplicate), **not** delivery to other clients. Never acknowledge success before the transaction commits. Use `socket.timeout(...).emitWithAck(...)` or equivalent ACK callbacks on the client; distinguish timeout/unknown outcome from explicit rejection.

Recommended initial error codes: `UNAUTHENTICATED`, `SESSION_EXPIRED`, `FORBIDDEN`, `CAMPAIGN_UNAVAILABLE`, `NOT_FOUND`, `INVALID_PAYLOAD`, `VALIDATION_FAILED`, `STALE_VERSION`, `CONFLICT`, `RATE_LIMITED`, `UNSUPPORTED_PROTOCOL`, `READ_ONLY`, `TEMPORARILY_UNAVAILABLE`, `INTERNAL_ERROR`. Prefer `NOT_FOUND`/generic errors for secret entities to avoid existence leaks. Do not send internal stacks, secrets, current private monster positions or SQL errors.

### 6.3 Committed event envelope (server → authorized viewer)

```ts
interface ProjectedGameEvent<TPayload> {
  protocolVersion: 1;
  eventId: string;             // persisted game_events.id, where authorized
  campaignId: string;
  eventType: string;           // e.g. "token.moved"
  stateVersion: string;        // global commit version, not a global public log
  sceneId?: string;
  occurredAt: string;          // ISO 8601 UTC
  payload: TPayload;           // strictly view-specific, never raw DB payload
}
```

`eventId` and `stateVersion` are **not** permission to fetch raw `game_events`. Events can be omitted for a viewer because they are secret. Thus **gaps in global stateVersion alone are not an error** and must not trigger secret-event enumeration or forced replay. For detecting missing *publicly delivered* packets, maintain a per-subscription/view stream cursor or use a resync-on-uncertainty algorithm. A stable, view-specific cursor is a server-issued opaque token; it cannot be invented by clients or treated as authority.

**Privacy consideration:** A publicly displayed global counter can reveal the count of hidden mutations. If this matters to the threat model, do not expose that counter to non-DM clients; expose an opaque viewer-scoped cursor, while retaining `stateVersion` internally and for explicitly authorized command ACKs. Decide and test this before exposing raw global versions through public dashboards.

### 6.4 Ephemeral event envelope

```ts
interface EphemeralEvent<TPayload> {
  protocolVersion: 1;
  campaignId: string;
  sceneId?: string;
  payload: TPayload;
  // No commandId, stateVersion or promise of persistence
}
```

Use for cursors, intermediate token drag previews, transient pointer ping effects, typing indicators and heartbeats. Validate and throttle. Prefer `socket.volatile.emit` for events that should be dropped rather than queued if the connection is slow.

### 6.5 Command response lifecycle

```text
Browser: user intends to move a token
  ↓ generate UUID commandId once, remember the intent in memory
socket.emit("token.move", validatedCommand, ackHandler)
  ↓ game-api checks JWT session, campaign membership and token ownership
  ↓ Zod + rules/scene bounds + expectedVersion validation
  ↓ DB transaction: lock required rows; dedupe command receipt
  ↓ UPDATE tokens; increment token.version and campaign_state.state_version
  ↓ INSERT one canonical game_events row for committed version
  ↓ INSERT command_receipts success row; COMMIT
  ↓ ACK sender (new version and safe target projection)
  ↓ post-commit projected broadcasts only to currently authorized viewers
Other browser: receives "token.moved" and updates its safe view
```

**Post-commit fanout reliability:** There is a crash window between committing and broadcasting. At initial single-process scale, reconnect/snapshot and periodic sanity resync ensure convergence even if an event isn't emitted. Do not claim exactly-once cross-client event delivery. If eventual requirements demand guaranteed fanout without reconnection, design a transactional outbox/dispatcher as an **explicit database-schema change**, not a hidden extra table.

## 7. Supported Socket.IO commands (v1 registry)

Names in this section are application-level event names, not Socket.IO reserved lifecycle events. All commands require a valid authenticated identity; those touching a campaign require active membership and resource-level permission. `commandId` applies to **durable** mutations; read/subscribe and ephemeral operations do not need a receipt.

| Client command | Persistence / phase | Permission / key rules | Expected server result |
|---|---|---|---|
| `campaign.join` | Subscription, M2 | Active member; permitted scene | `campaign.joined` with safe snapshot/cursor |
| `campaign.leave` | Ephemeral, M2 | Current subscriber | Unsubscribe + ACK |
| `scene.view` | Subscription, M2 | Scene visible to actor | `scene.viewed` safe scene snapshot |
| `scene.activate` | Durable, M2 | DM or permitted co-DM | `scene.activated`, view resets |
| `scene.patch` | Durable, M2/M5 | DM or permitted co-DM | `scene.updated` safe views |
| `token.create` | Durable, M2 | DM or explicit token-create grant | `token.created` visible subset |
| `token.move` | Durable, M2 | Token/actor owner or DM grant | `token.moved` visible subset |
| `token.update` | Durable, M2/M3 | Owner for allowed fields; DM for privileged fields | `token.updated` |
| `token.delete` | Durable, M2 | Authorized editor | `token.deleted` when viewer knew it |
| `fog.reveal` / `fog.hide` | Durable, M3 | DM or explicit fog-editor grant | `scene.visibilityChanged` and safe resync |
| `drawing.create` / `drawing.delete` | Durable, M3/M5 | Scene drawing grant; layer restricted | `drawing.created` / `.deleted` |
| `roll.request` | Durable, M3 | Rolling rights; server RNG | `roll.recorded` only to permitted audience |
| `combat.start` / `combat.end` | Durable, M3 | DM or combat grant | `combat.started` / `.ended` |
| `combat.nextTurn` | Durable, M3 | DM or combat grant | `combat.turnAdvanced` |
| `combat.applyDamage` / `combat.applyHealing` | Durable, M3 | Actor owner where allowed or combat grant | `combat.hpChanged` safe view |
| `combat.setInitiative` | Durable, M3 | DM/combat grant | `combat.initiativeUpdated` safe view |
| `chat.send` | Durable, M4 | Authorized channel member with can_post | `chat.messageCreated` to channel members |
| `chat.edit` / `chat.delete` | Durable, M4 | Author/moderation grant, within policy | `chat.messageUpdated` / `.Deleted` |
| `journal.publish` / `quest.update` | Durable, M4/M6 | Authored/DM capabilities | Authorized publication/quest events |
| `ping.emit` | Ephemeral, M3 | Scene viewer, throttled | `ping.shown` to authorized viewers |
| `token.dragPreview` | Ephemeral, M2 | Same mover rights, throttled | `token.dragPreviewed` authorized viewers |
| `presence.heartbeat` | Ephemeral, M2 | Authenticated active member | `presence.updated` after aggregation |
| `cursor.update` | Ephemeral, optional M2 | Scene viewer, throttled | `cursor.updated` authorized scene |

**Phase scope:** Do not implement M3–M7 registry entries before their corresponding tasks. Scene walls, light sources, props, AoE effects, weather, inventories and advanced combat can extend the same versioned command/event pattern in their assigned milestones. Avoid publishing speculative schemas as already implemented.

## 8. Concrete payloads and validation rules

### 8.1 Join and snapshot

```json
// Client → `campaign.join` (subscription request; no durable commandId)
{
  "protocolVersion": 1,
  "campaignId": "11111111-1111-4111-8111-111111111111",
  "sceneId": "22222222-2222-4222-8222-222222222222",
  "resumeCursor": null
}
```

```json
// Server → ACK / `campaign.joined` (illustrative: real payload is per-viewer)
{
  "ok": true,
  "campaignId": "11111111-1111-4111-8111-111111111111",
  "sceneId": "22222222-2222-4222-8222-222222222222",
  "snapshotSchemaVersion": 1,
  "viewEpoch": "new-opaque-per-authorization-view-epoch",
  "resumeCursor": "opaque-server-issued-cursor",
  "snapshot": {
    "grid": {"type": "square", "cellSizePx": 70, "offsetX": 0, "offsetY": 0},
    "visibleTokens": [],
    "visibleObjects": [],
    "publishedCombat": null
  }
}
```

Illustrative identifiers are **not** production secrets or usable fixtures. Real join logic derives the scene's canonical transform, rules and visibility server-side. A DM's returned snapshot may contain more **authorized** content; ordinary player snapshots must be sanitized and should not include private raw `game_snapshots.snapshot_data`.

**Race-free synchronization:** Join the authorized subscription while **buffering** outgoing committed packets for that subscriber, read a consistent projected snapshot and its version, send that snapshot, then deliver/dedupe only buffered later commits. Alternatively use a proven subscribe+replay cursor strategy. Test a move committed during the snapshot request; it must not be silently lost. The server may choose a full snapshot on every reconnection at initial group scale.

**As implemented (T2.32, Phase 2).** Contracts: `packages/shared/src/realtime.ts`. Server: `apps/game-api/src/realtime/live-rooms.ts` and `apps/game-api/src/live/scene-commands.ts`.

- **Requests and ACKs:**
  - `campaign.join` and `scene.view` answer with `SnapshotAck` (`{ok, snapshot}`, the per-viewer snapshot from `API_CONTRACTS.md` §6.1). The ACK is the snapshot; there is no separate `campaign.joined` event.
  - `campaign.leave` answers with `{ok}`.
  - `scene.activate` answers with `GameAck` only after commit.
- **Subscription:**
  - One campaign per socket; joining another campaign leaves the first. Rooms are `campaign:<id>`, and managers also join `campaign:<id>:dm`.
  - Room membership is the subscription marker. The T1.17 revocation hub empties these rooms, so eviction stops delivery, and a later `scene.view` gets `NOT_SUBSCRIBED`.
  - A refused `scene.view` keeps the current subscription.
- **Every request** re-checks the Better Auth session and resolves campaign access from the database. Requests on one socket run in arrival order. A request with no ACK callback is ignored.
- **Buffering:**
  - The socket enters the room and buffers deliveries before its snapshot is read.
  - The ACK is sent first; then only buffered deliveries newer than the snapshot's commit are sent.
  - Both orders are tested: a commit landing before the read is included and not repeated; one landing after the read follows the ACK.
- **`scene.activate`:**
  - Owner, or co-DM with `scene.manage`. Members get `FORBIDDEN`, which is audited; non-members get `NOT_FOUND`.
  - One transaction: lock `campaign_state` FOR UPDATE, receipt dedupe, optional `expectedVersion` (the campaign `state_version`), target scene in the same campaign and not archived, pointer update + `state_version++`, one `game_events` row and one `command_receipts` row.
  - The same `commandId` returns the stored result with `wasDuplicate: true` and is not fanned out again. The same id with a different body → `INVALID_PAYLOAD`.
  - `sceneId: null` clears the table.
  - Fan-out after commit sends `scene.activated` with a FULL fresh snapshot per subscriber, built under that subscriber's current access. A subscriber whose access is gone gets `campaign.access_changed` instead.
- **Single API replica assumed:** room iteration uses the local adapter.

### 8.2 Move token — canonical durable example

```json
// Client → `token.move`
{
  "protocolVersion": 1,
  "commandId": "33333333-3333-4333-8333-333333333333",
  "campaignId": "11111111-1111-4111-8111-111111111111",
  "sceneId": "22222222-2222-4222-8222-222222222222",
  "expectedVersion": "7",
  "payload": {
    "tokenId": "44444444-4444-4444-8444-444444444444",
    "destination": {"x": 6, "y": 4},
    "snapToGrid": true
  }
}
```

Server derives grid settings from `scenes` and validates token campaign, scene, layer, ownership, `is_locked`, fog/collision where applicable, turn restrictions when enabled, bounds and exact expected `tokens.version`. Server quantizes square grid or validates pointy/flat axial hex coordinates; **do not trust two conflicting client coordinate systems**. It writes the authoritative `tokens.position_x/y`, optional `grid_q/r`, `tokens.version`, and campaign global version atomically with event and receipt.

```json
// Sender ACK (illustrative only)
{
  "ok": true,
  "commandId": "33333333-3333-4333-8333-333333333333",
  "committedVersion": "108",
  "resourceVersion": "8",
  "data": {"tokenId": "44444444-4444-4444-8444-444444444444", "x": 6, "y": 4}
}
```

`token.moved` has a viewer-safe token projection; for a hidden token **send nothing** to unauthorized players, including movement traces, name, coordinates, audio cues and associated asset IDs. A DM override is a separate audited authorized option, never a client-set `ignoreRules: true` flag.

### 8.3 Dice — server controls results and audience

```json
// Client → `roll.request`
{
  "protocolVersion": 1,
  "commandId": "55555555-5555-4555-8555-555555555555",
  "campaignId": "11111111-1111-4111-8111-111111111111",
  "payload": {
    "expression": "2d6+3",
    "reason": "Shortsword damage",
    "actorId": null,
    "rollMode": "public",
    "whisperToProfileId": null
  }
}
```

- Parse only an allowlisted, bounded dice grammar. Support d4/d6/d8/d10/d12/d20/d100, modifiers and validated advantage/disadvantage semantics when the chosen ruleset specifies them.
- Generate **all faces on the server** with cryptographically secure randomness; persist expression, dice terms, modifiers, total and visibility to `dice_rolls`.
- `public`: safe campaign viewers; `dm_only`: DM and only granted co-DMs; `self_only`: roller alone by default; `whisper`: roller plus specified authorized recipient. Consult `AUTH_AND_PERMISSIONS.md` before granting DMs visibility into player-private rolls.
- Never leak a private roll in a general notification, action summary, game log, analytics metric, initiative side channel or duplicated command receipt given after role revocation.
- A client can request a roll, but never submit `faces`, `total`, or `result` as authoritative.

### 8.4 Combat — transactional turn, damage and healing

Representative commands:

```json
// `combat.nextTurn`: expectedVersion is encounters.version
{
  "protocolVersion": 1,
  "commandId": "66666666-6666-4666-8666-666666666666",
  "campaignId": "11111111-1111-4111-8111-111111111111",
  "expectedVersion": "12",
  "payload": {"encounterId": "77777777-7777-4777-8777-777777777777"}
}
```

```json
// `combat.applyDamage`: expectedVersion is actors.version
{
  "protocolVersion": 1,
  "commandId": "88888888-8888-4888-8888-888888888888",
  "campaignId": "11111111-1111-4111-8111-111111111111",
  "expectedVersion": "3",
  "payload": {
    "encounterId": "77777777-7777-4777-8777-777777777777",
    "targetActorId": "99999999-9999-4999-8999-999999999999",
    "amount": 5,
    "sourceActorId": null
  }
}
```

Validate game/encounter status, which actors belong to campaign, current turn where enforced, permitted actor controls, numerical limits and ruleset defaults. Lock the relevant encounter/actor row(s) transactionally; update **`actors.hp_current`** (not a duplicate HP field on combatant), `encounters` / `encounter_combatants` as relevant, related versions and one canonical event. A hidden enemy's HP or identity is **not** exposed to players unless published by the DM. The encounter difficulty estimator is a separate computed aid, not authority to change combat without a DM command.

### 8.5 Chat and whispers — durable, exact recipients

```json
// Client → `chat.send`
{
  "protocolVersion": 1,
  "commandId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "campaignId": "11111111-1111-4111-8111-111111111111",
  "payload": {
    "channelId": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    "body": "We should check that door.",
    "attachmentAssetId": null
  }
}
```

Server verifies `chat_channels.campaign_id`, explicit `chat_channel_members` with `can_post`, channel kind, author account, allowed attachment **and referenced handout visibility**. Store in `chat_messages`, optionally increment global committed state/event as defined by the unified mutation transaction. Broadcast only to current authorized channel subscribers. `whisper` and DM-only messages **must never** be sent to the ordinary campaign room. Support safe history pagination through REST; deletions/edits must be reflected in history and resync without reviving old bodies. Sanitize display/markup and apply limits on length, attachment count and send frequency. Spectators cannot post by default.

Use server-derived author ID and timestamp. Treat recipient-side acknowledgement of a chat notification as transport only; its persisted message record is the source of truth.

### 8.6 Fog, drawing and map tools

- `fog.reveal` / `fog.hide`: command specifies scene and bounded shape or region; server enforces DM/fog grant and writes `fog_regions` plus versions/events. Fog operations may trigger **full viewer-specific scene projection**, not public shapes of unrevealed walls.
- `drawing.create`: validate scene/layer, size, count, shape type and author permission; persist in `scene_objects` or documented existing geometry table. GM-only drawings never broadcast to players.
- `ping.emit`: validate permitted scene and position; transient, throttled, no saved event.
- `token.dragPreview`: temporary, rate-limited, authorized for **moving that token**. Other browsers can display a ghost/preview but must not commit movement or spend movement resources. Commit only with `token.move`.
- Spell area templates, wall/door edits, lights, map builder props and weather effects use the same **validated command → committed event → filtered view** pattern in later phases; raw vision maps and secret geometry stay server-controlled.

## 9. Idempotency, retries, ordering and concurrency

### 9.1 Canonical transaction pseudocode

```ts
async function applyDurableCommand(principal, command) {
  // Decode and validate protocol + payload before any access to target records.
  // Verify Better Auth session, active membership and precise permission.
  return db.transaction(async (tx) => {
    // Lock campaign/state and relevant resource rows in deterministic order.
    // Check command_receipts UNIQUE(campaign_id, submitted_by_profile_id, command_id).
    // If exact retry: return original success safely reprojected for CURRENT permissions.
    // If commandId reused with different operation/payload: reject as invalid conflict.
    // Compare expectedVersion with the authoritative RESOURCE version.
    // Apply domain rows and increment resource version(s).
    // Atomically increment campaign_state.state_version.
    // Insert exactly one canonical game_events record for this commit version.
    // Insert a success command_receipts row (no client-exposed secret contents).
    // COMMIT, then notify allowed subscribers outside the transaction.
  });
}
```

In real code the `receipt` lookup/lock and domain mutation must be made race-safe under concurrent identical requests. A unique constraint and retry-safe conflict handler are mandatory. Lock ordering prevents common deadlocks; timeout/retry only safe SQL failures, with bounded attempts and no duplicate game effect.

**As implemented (T2.33, Phase 2).** Pipeline: `apps/game-api/src/live/command-pipeline.ts`. Socket wiring: `defineLiveCommand` and `publish` in `apps/game-api/src/realtime/live-rooms.ts`.

- **Steps in one transaction:**
  1. Access: campaign row FOR SHARE and current membership. Non-member → `NOT_FOUND`. Member without permission → `FORBIDDEN`, audited with the commandId as request id. Archived campaign → `READ_ONLY`.
  2. `campaign_state` FOR UPDATE.
  3. Receipt lookup:
     - The same body returns the stored result with `wasDuplicate`, but only after step 1 re-authorized the caller.
     - The same id with another body or command type → `INVALID_PAYLOAD`.
  4. The command's `execute`. It locks its rows only through `lockRows` (whitelisted tables, one campaign, `ORDER BY id FOR UPDATE`), checks per-resource versions with `versionMatches`, and writes or rejects.
  5. `state_version++`, one `game_events` row, one `command_receipts` row (request hash, result data, resource version), then COMMIT.
- **Lock order:** campaigns (share) → `campaign_state` → resource rows by ascending id.
- **Failure handling:**
  - Any rejection or throw rolls back everything.
  - A receipt unique-violation resolves as a duplicate.
  - Only `40001`/`40P01` are retried, at most 3 attempts.
- **After commit:** the ACK is sent first, then `fanout` (never for duplicates) calls `publish(campaignId, committedVersion, projector)`.
  - The projector runs per subscriber at delivery time, against that socket's current access and viewed scene. It returns an event, a fresh snapshot, or nothing.
  - Each socket has an ordered output chain.
  - A re-syncing socket buffers deliveries, drains its chain, reads the snapshot, ACKs it, and then delivers only newer buffered commits.
- **Rejections are not stored as receipts:** a retry of a rejected command is evaluated again.

### 9.2 Unknown outcome versus failure

- **ACK received `ok:true`:** commit succeeded; clear pending intent.
- **ACK received `ok:false`:** no successful new mutation; show actionable error or resync on `STALE_VERSION`.
- **ACK timed out / connection dropped:** outcome is **unknown**. Reconnect, reauthenticate and *retry the same `commandId` with identical payload* or query its receipt through an authorized endpoint; never generate a fresh ID for the same original intent.
- **User changed intention:** create a **new** command ID only after the UI explicitly chooses a new operation, not as an invisible second execution of the first.
- **Receipt exists but actor is now forbidden:** deny disclosure of old private data; do not reapply. Internal reconciliation can still mark intent settled without leaking a secret prior outcome.

For non-mutating and ephemeral signals, occasional packet loss is acceptable. Avoid building an unbounded offline command queue. On reconnection, discard stale ephemeral packets and revalidate durable pending commands against current campaign state.

### 9.3 Race and consistency rules

- Same token moved twice simultaneously: only one command with the old `tokens.version` succeeds; second gets `STALE_VERSION` and may rebase after displaying current location.
- Two damage commands against same HP: use row locks / serialized updates and their own version checks. Never overwrite HP from two stale browser copies. A DM may intentionally apply a second damage operation using updated version.
- Two co-DMs advancing initiative: `encounters.version` makes only one accepted advance per expected turn state.
- Public chat posted concurrently with token movement: both can commit; their global state versions advance, but they do not spuriously conflict if resource preconditions are independent.
- Scene activation while a token moves: handler must verify token belongs to the intended scene and honor documented campaign/scene policy. A move on the now-inactive scene is either explicitly allowed for scene editors or rejected with `CONFLICT`; no silent unintended cross-scene movement.
- Moving/unhiding a previously secret token: build recipient-safe event independently for each audience; require a clean snapshot if users must start seeing newly disclosed fields.
- Client animations may be optimistic but are **reconciled to ACK/broadcast authority** and rolled back on reject/timeout/resync.

### 9.4 Event and snapshot storage

Keep existing canonical tables from `DATABASE_SCHEMA.md`:

| Table | Realtime role |
|---|---|
| `campaign_state` | Active session/scene/encounter pointers and global monotonic `state_version` |
| `tokens`, `actors`, `scenes`, `encounters`, etc. | Canonical actual game data with relevant resource versions |
| `game_events` | Durable canonical commit history, **one row per global stateVersion** under present unique constraint |
| `command_receipts` | Deduplication keyed by campaign + authenticated profile + command UUID |
| `game_snapshots` | Private, versioned, periodic load-optimization snapshots **not** sent raw to clients |
| `dice_rolls` | Actual server-generated roll results and strict roll visibility |
| `chat_messages` | Durable messages and edit/delete metadata, recipient authorization |
| `campaign_members` | Role/capability source of truth, rechecked on access |

Because `game_events` has `UNIQUE(campaign_id, state_version)`, a single command that changes multiple rows should store **one aggregate commit event** containing a schema-versioned list of logical changes, rather than attempting several `game_events` rows with the same version. Broadcast projections may split that aggregate into **multiple viewer-safe transport events**, but keep version/cursor semantics consistent. For chat, keep the actual body in `chat_messages` and avoid duplicating private text in broad event payloads.

**No periodic-only saving.** Each accepted durable command commits immediately. Snapshots are optional read acceleration; if none exists, rebuild from relational canonical rows. Event/audit retention must be specified; snapshots alone must not be assumed sufficient for forensic recovery or replay beyond retention. Do not claim that PostgreSQL backups also contain S3 object bytes.

## 10. Reconnect and weeks-later restoration

### 10.1 Reconnect state machine

```text
CONNECTED
  → network failure / server restart → DISCONNECTED
  → obtain current short-lived access token → AUTHENTICATING
  → verify session + membership + role → SUBSCRIBING
  → join safe view, request projected snapshot/resume → SYNCING
  → replace canonical view, reconcile receipts → CONNECTED
  → revoked / expired without refresh → ACCESS_REVOKED (clear state)
```

Do not replay optimistic drag previews or stale movement commands blindly. If the client falls out of sync, prefer a **full safe snapshot**; initial scale is only 1 DM + 4–5 players. Delta replay is an optimization after proving it cannot leak data under changes to roles, fog, channels or visibility.

### 10.2 Full snapshot resync (baseline)

1. Client reconnects; obtains a valid JWT via Better Auth, then authorizes campaign and scene afresh.
2. Server derives visibility from the **current** role, grants, fog, scene and published data; it does **not** trust a cached player entitlement.
3. Create a viewer-specific snapshot from current PostgreSQL state (including active scene, authorized tokens, published combat/sheets, quests and correct chat cursors or authorized history endpoints).
4. Deliver snapshot with snapshot schema version and an opaque **new view epoch**. Replace, rather than merge, old privileged client state.
5. During snapshot creation handle post-snapshot events with the buffering/replay rule in §8.1. Discard stale duplicates; if uncertain, snapshot again.
6. For pending durable commands, use stable command IDs and authoritative receipts; recheck current permissions and versions before retrying.
7. Display a clear disconnected/reconnecting state; do not pretend a local token drag is saved before ACK.

**As implemented (T2.36, Phase 2).** Client: `apps/web/src/features/live/use-campaign-live.ts` (states `connecting → syncing → live`, `reconnecting` on transport loss; every (re)connect fetches a fresh token, rejoins and replaces local state with the projected snapshot). Durable commands go through `sendReliably` (`apps/web/src/features/live/reliable-command.ts`): one `commandId` per intent, a lost ACK is retried after re-sync with the same id and body (max 3 attempts, then the outcome is reported as unknown), and an explicit refusal is never retried. A held command waits up to 45 s for the view to be live again. That is longer than the client's worst-case way back: an 8 s connect timeout, up to 10 s back-off and a 10 s join (`apps/web/src/features/live/reconnect-timing.ts`, T2.37 fix). The server answers a retried id from its receipt, so a retry after later changes still gets the original result. Tests: `realtime/reconnect.int.test.ts`, `test-support/live-restart.int.test.ts` (graceful restart and SIGKILL-after-commit of a real API process) and `tests/e2e/reconnect.spec.ts`.

### 10.3 Optional delta replay (after privacy audit)

Support only if:

- Retained events exist for the requested range, the cursor is from the same authorized view epoch/schema, and **every event** can be reprojected under **current** permissions.
- A secret mutation is never exposed by sending its raw event. A version gap due solely to hidden updates is treated as normal.
- The server can prove no missed visible mutations between snapshot and live subscription; otherwise fall back to full snapshot.
- Any change in DM grants, fog, private message channel membership, a character's owner, audience policy, or protocol version triggers a **full reset** instead of delta replay.

Do not assume Socket.IO connection-state recovery works across process restart, long offline periods or every adapter. Treat automatic retries and recovery as transport conveniences only. **Authoritative weeks-later resume is a database read.**

### 10.4 Disconnect and presence

- Track ephemeral member presence using authenticated socket-user mappings, optional per-scene participation, heartbeat and expiry. Multiple tabs belonging to one member should aggregate to one presence entry, not two party members.
- Example initial tuning: client presence signal every ~15 seconds, mark stale/away after ~45 seconds without refreshed activity and disconnected after the transport closes and a short reconnection grace period. Keep these values configurable and test with fake clocks.
- Do not write every heartbeat or cursor move to PostgreSQL. `campaign_members.last_seen_at` may update at a low rate for a useful historical display, not as the authoritative online indicator.
- Player status is not a campaign permission and is not proof of action delivery. Handle tab suspension and mobile sleep gracefully.

**As implemented (T2.37, Phase 2).**
- **Tracker:** `apps/game-api/src/live/presence.ts`, in memory, single API process.
  - One entry per (campaign, person), counting every tab.
  - `online` while some tab sent a heartbeat (or joined) within 45 s; `away` after that while still connected.
  - Offline after the last tab's transport closes plus a 10 s grace period (a reconnect inside it shows no change).
  - Offline at once when the last tab leaves the campaign room while connected: `campaign.leave`, switching campaigns, or an access-change eviction (Socket.IO adapter `leave-room`).
  - Timings are configurable (`LiveDeps.presence.timing`); a 5 s sweep applies the time-based changes.
- **Wire** (`packages/shared/src/realtime.ts`):
  - Client → server: `presence.heartbeat {protocolVersion, campaignId}`, no ACK. Ignored unless the socket has joined and been authorized in that campaign.
  - To the joiner: `presence.state` (full list) right after a successful `campaign.join`.
  - To subscribers: `presence.updated {profileId, status: online|away|offline}`, sent only to sockets subscribed AND authorized in that campaign.
  - Only profile ids are sent; names come from the member roster.
- **Client:** heartbeats every 15 s only while the tab is visible (a hidden tab turns `away`); the list is cleared on disconnect or an access change.
- **`last_seen_at`:** written when a person comes online, at most once a minute while online, and when they go offline. `version` is not bumped and inactive members are skipped.
- **Not done:** per-scene participation, and coordination across several API replicas.

## 11. Security specification and abuse controls

### 11.1 Enforced on every command

1. Zod-validated protocol version, event type, payload size and semantic field limits.
2. Verified JWT and still-active Better Auth session, matching account/profile.
3. Active campaign membership, campaign not unavailable/archived for writes.
4. Fine-grained role/capability/actor ownership, not just `role==='co_dm'`.
5. Every referenced entity belongs to this campaign/scene/channel; prevent cross-campaign ID confusion.
6. Object visibility and fog policy both on read **and outgoing event projection**.
7. Expected resource version, game rules, bounded values and SQL concurrency conditions.
8. Rate-limit budget keyed by authenticated user, campaign and operation; bound per-socket buffered output.
9. Appropriate audit entry/structured correlation ID without private body/secret leakage.

### 11.2 Initial tunable rate limits (proposals, not verified platform defaults)

| Action | Starting per-member policy | Handling |
|---|---|---|
| `token.dragPreview`, `cursor.update` | Max 10–15 updates/second | Throttle / drop newest, no persistence |
| `token.move` committed | Max ~10/second | Reject abusive burst, never lose accepted ACK |
| `ping.emit` | Max 3/5 seconds | Drop excess |
| `chat.send` | Max 5/10 seconds, message size max ~4 KiB | `RATE_LIMITED` or `INVALID_PAYLOAD` |
| `roll.request` | Max 10/10 seconds | Throttle without biasing results |
| `campaign.join`, failed auth | Low bounded rate by user/IP | Generic errors and security logs |

Tune after real local tests. DM commands may need different legitimate-use limits but must not be unlimited by default. No client should exhaust a process's memory by flooding large packets or queued acknowledgements.

**As implemented (T2.38, Phase 2).**
- **Limiter:** `apps/game-api/src/realtime/rate-limits.ts`, in-memory token buckets, one API process. Memory is bounded (refilled buckets are pruned; a full table refuses new keys). Defaults (`DEFAULT_LIVE_RATE_LIMITS`, configurable):

| Traffic | Key | Limit | Over the limit |
|---|---|---|---|
| `token.move` | person | 10/s, burst 20 | `RATE_LIMITED` ACK (retryable) |
| other durable commands, DM included | person | 10/s, burst 30 | `RATE_LIMITED` ACK |
| `token.dragPreview` | person, all tabs | 15/s (plus the 66 ms per-socket throttle) | dropped; end-of-drag `null` never dropped |
| `campaign.join`, `scene.view` | person | burst 10, then 1 per 2 s | `RATE_LIMITED` ACK; the table tries again by itself |
| `presence.watch` (every campaign page) | person, counted apart from joins | burst 10, then 1 per 2 s | `RATE_LIMITED` ACK |
| `presence.heartbeat` | socket | 1/s, burst 5 | dropped |
| unanswered requests | socket | 32 | `RATE_LIMITED` ACK at once |
| failed socket handshakes | client address | burst 10, then 1 per 6 s | generic `UNAUTHENTICATED`, token not verified |

- **Order:** limits are checked before a request is queued or touches the database. A refused command commits nothing, so the same `commandId` can be sent again and applies once.
- **Logs:** refusals are logged at most once per 10 s per key, with no payloads or tokens.
- **Keys:** commands are keyed by person, not by the campaign id a client sends, so invented ids cannot create unlimited keys.
- **Gate C:** behind a proxy, the handshake address must come from a trusted forwarded header.

**Play gate (T2.15).** A player needs an eligible character (API_CONTRACTS §8.0 F) to join, view scenes or send commands.
- Refusals use the error code `CHARACTER_REQUIRED`.
- Losing eligibility sends `campaign.access_changed {reason: "play_eligibility"}` and leaves the rooms, immediately on review/selection/waiver events and otherwise at the periodic recheck (default 15 s).

**Placing my character (T2.17).** `token.place_own` (durable; ACK + `token.created` fan-out): a player puts their chosen, playable PC on the scene in play, at most once per scene. Command and event type names are lowercase `snake_case` (a database constraint enforces it).

### 11.3 Sensitive flows requiring negative tests

- Unauthorized player guesses another campaign UUID, token ID, encounter ID or private channel ID.
- Spectator attempts `token.move`, `roll.request`, `chat.send`, `scene.activate` or combat write.
- Co-DM without a specific grant tries to reveal fog, access private character whispers or delete a campaign.
- Player tries to drag a hidden token, move a different player's actor or request monster-only sheets.
- DM-only/self-only/whisper dice are not exposed through campaign room, event replay, ACKs, logs or snapshot.
- Private channel message remains inaccessible after leaving channel or losing membership; direct REST history access also fails.
- Fog/hidden walls do not leak through event metadata, map geometry, error messages or private object asset URLs.
- Reconnect after role downgrade clears formerly privileged local state, and fresh snapshot contains no old secrets.
- Revoked account with unexpired JWT cannot mutate after server detects revocation; socket is disconnected promptly.
- Socket disconnect happens between commit and broadcast: command effect persists exactly once and peers converge after resync.
- Old receipt replay after membership removal does **not** disclose the old authorized response body.

### 11.4 Observability without secret disclosure

Log `correlationId`, safe command type, campaign/actor pseudonymous IDs as appropriate, outcome code, latency, retry count and server commit version in **server-only** structured diagnostics. Never log full JWTs, invite tokens, private message bodies, secret dice faces, DM note contents, object storage credentials, unredacted snapshots or presigned URLs. Separate security/audit retention from player-facing history. Metrics can include socket connection count, handshake failures, ACK latency, command conflict rates, database commit latency, message-queue pressure and reconnect snapshot success rate.

## 12. Real-time behavior by feature and roadmap

| Phase | Required behavior | Proof before next phase |
|---|---|---|
| **0 — Local setup** | Socket.IO/Fastify skeleton; shared Zod and env validation; local PostgreSQL | Local startup, isolated DB migrations, health checks |
| **1 — Identity** | JWT bridge, membership and role-check foundation; authorized socket handshake/joins | Anonymous, revoked and cross-campaign joins rejected |
| **2 — Live maps** | Scene/tokens, drag, snap, ACKs, versioned movement, presence, snapshots and restart recovery | 1 DM + 4–5 clients; conflicts, disconnects, restart, saved scene |
| **3 — Playable tabletop** | Server dice, combat state, HP, initiative, fog and ruler/drawing tools | Private rolls, turn collision, hidden-token privacy, mid-combat restart |
| **4 — Communication** | Party/private chat, session history/handouts, quest events, LiveKit scoped access | Message/history isolation, channel revocation, media disabled fallback |
| **5 — Advanced map** | Hex, walls/doors/LOS, lighting and complex layers | Geometry consistency, hidden-map secrecy, performance |
| **6 — Rules/content** | Search/compendium permissions, leveling, shops and item transfers | Atomic item/currency transfers, correct visibility |
| **7 — Polish** | Spell effects, weather, animations and optional AI outputs | Effects do not create unauthorized durable changes |
| **8 — Release** | Local final audit; separate approved Git, staging and production gates | Staging/production E2E, reconnect, backups and **separate DB/assets restores** |

**Local-first means every feature and its tests are developed against local PostgreSQL and a local private S3-compatible store.** Railway PostgreSQL is not used as a routine development DB. The same Drizzle migration chain must pass on clean and populated local databases before any approved hosted rollout. No remote Git push, Railway provisioning or deployment is authorized by this document.

## 13. Example automated test matrix

Use Vitest for pure/handler logic, integration tests against **isolated local PostgreSQL**, real Socket.IO client instances for protocol tests and Playwright for browser flows. Fixtures must be synthetic and private, not real player records.

| Test ID | Scenario | Required result |
|---|---|---|
| RT-001 | Two members join same campaign and scene | Both receive proper viewer-safe snapshots |
| RT-002 | DM moves a visible token | Other client updates after DB commit; position survives reload |
| RT-003 | Player moves another player's token | `FORBIDDEN`; no DB mutation or broadcast |
| RT-004 | Concurrent moves share old token version | Exactly one succeeds; one `STALE_VERSION`; no split brain |
| RT-005 | ACK lost after successful commit; client retries same UUID | One DB mutation, one durable event, same committed receipt |
| RT-006 | Same command UUID with different payload | Reject, no second mutation |
| RT-007 | Disconnect between commit and fanout | Final canonical state loads correctly on resync |
| RT-008 | Game API process restarts mid-session | Clients re-authenticate, snapshot, recover scene/HP/turn |
| RT-009 | Simulate several weeks offline | New browser loads saved state from PostgreSQL, not socket cache |
| RT-010 | Player joins fogged scene | No secret tokens, rooms, geometry, names or asset URLs |
| RT-011 | DM privately rolls, self-only player roll, whisper roll | Only explicitly authorized recipients observe each result |
| RT-012 | Cross-campaign UUID injection in token/chat request | Rejected as forbidden/not found; nothing leaks |
| RT-013 | Co-DM grant revoked during active socket | Privileged future commands rejected; view reset/disconnect |
| RT-014 | Member removed with still-unexpired JWT | Session/membership check rejects new operations |
| RT-015 | Two co-DMs advance one turn concurrently | Exactly one current-turn progression |
| RT-016 | Two damage intents with stale actor versions | No lost HP update; explicit conflict and resync |
| RT-017 | Whisper to unauthorized recipient/channel | No delivery, no authorized history access |
| RT-018 | Delete/edit chat then reconnect | Historical old content does not reappear |
| RT-019 | Race: scene snapshot while token commits | No lost or duplicated visible action |
| RT-020 | 1 DM + 4–5 players, high cursor traffic | Functional UI; preview drops don't lose durable moves |
| RT-021 | Refresh client when JWT expires | Reacquire in-memory token; reauthenticate/resync safely |
| RT-022 | Spectator action permission matrix | Read-only by default; specifically granted chat only |
| RT-023 | Server rejects malformed/huge payload or flood | Safe error/rate limit; no crash or secret data |
| RT-024 | Local PostgreSQL backup and restore with saved combat | Restored state is consistent; objects restored independently |
| RT-025 | Role change after secret event, reconnect with old cursor | Full new sanitized snapshot; no private event replay |
| RT-026 | Duplicate browser tabs for one user | No duplicate membership, idempotency still per profile+UUID |
| RT-027 | Hidden event changes global version | No hidden body or metadata leak; clients remain consistent |

**Exit criterion for each phase:** Passing automated tests plus an owner-observable local demo; preserve commands, assertion output, screenshots only where safe, and known limitations in task notes. Do not mark a test passed just because the specification exists.

## 14. Claude implementation checklist (when corresponding phase starts)

- [ ] Verify task IDs and prerequisites in `TASKS.md`; work on only the currently authorized task.
- [ ] Define Zod discriminated command and ACK/event schemas in `packages/shared` with explicit protocol version.
- [ ] Reuse Better Auth session/JWT + permission middleware from `AUTH_AND_PERMISSIONS.md`.
- [ ] Require membership and exact target ownership/visibility on every Socket.IO command.
- [ ] Use DB transactions, resource versions, per-profile command receipts, and one canonical `game_events` commit row.
- [ ] Build server-side per-viewer DTO projection; no raw ORM snapshots/events sent to clients.
- [ ] Add a robust join/snapshot buffer or verified cursor handoff that passes race tests.
- [ ] Implement reconnect with full viewer-safe snapshot first; optimize delta replay only with privacy coverage.
- [ ] Persist accepted moves, HP, fog, dice, chat, scene and turn actions before ACK/broadcast.
- [ ] Implement safe retry after unknown ACK outcome using same immutable `commandId`.
- [ ] Separate ephemeral previews/presence from durable game mutations.
- [ ] Validate 1 DM + 4–5 browsers, two tabs, cross-campaign isolation, revocation and process restart.
- [ ] Check types, lint, tests, migration consistency and local backup/restore as required by the current phase.
- [ ] Update only designated task progress with proof; stop at next approval gate.
- [ ] **Never** deploy, provision Railway, push remote Git or substitute Supabase without explicit owner authorization.

## 15. Open decisions (do not silently hard-code)

1. **D&D edition:** `ruleset_id` remains configurable; ability/combat specifics must not assume 2014 or 2024 rules yet.
2. **Dice privacy policy:** Whether DM can audit another player's `self_only` rolls and whisper contents (default: **no**, unless expressly agreed and disclosed).
3. **Replay retention:** How long private chat, receipts and `game_events` remain; define archival/retention before public release.
4. **Private global version leakage:** Whether player-facing views can expose numeric global commit counts; prefer opaque view cursor if sensitive.
5. **Cross-scene edits:** Whether player movement on an inactive scene is ever allowed; default deny unless the player is viewing/authorized and rule explicitly permits.
6. **Socket.IO transport:** WebSocket preferred, allowed fallback and health/load behavior verified locally; choose one configured policy and test it.
7. **Multi-replica scaling:** Remain single process until required; shared adapter, sticky sessions and guaranteed fanout require separate decision/tests.
8. **Offline mode:** Local optimistic interactions only; do not promise offline multiplayer or offline command execution.
9. **LiveKit media policy:** Audio/video joins and moderator grants belong to `AUTH_AND_PERMISSIONS.md`, not this game socket. Do not silently stream media over Socket.IO.

## 16. References — verify against installed versions when coding

These are developer reference URLs, not proof that code has been implemented:

- Socket.IO v4 delivery guarantees (ordered delivery, at-most-once default): <https://socket.io/docs/v4/delivery-guarantees/>
- Socket.IO connection-state recovery (temporary interruptions, not guaranteed durable replay): <https://socket.io/docs/v4/connection-state-recovery/>
- Socket.IO disconnections and resynchronization: <https://socket.io/docs/v4/tutorial/handling-disconnections>
- Socket.IO middlewares (handshake-only execution): <https://socket.io/docs/v4/middlewares/>
- Socket.IO rooms (server-side routing, not authorization): <https://socket.io/docs/v4/rooms/>
- Socket.IO adapters and scaling: <https://socket.io/docs/v4/adapter/>
- Socket.IO client socket lifecycle: <https://socket.io/docs/v4/client-socket-instance/>
- Socket.IO server API: <https://socket.io/docs/v4/server-api/>
- PostgreSQL transactions and concurrency control: <https://www.postgresql.org/docs/current/transaction-iso.html>

---

**Success definition:** On a developer machine, a DM and 4–5 players can join authorized sessions, receive appropriate scene views, move tokens, roll dice, run combat and chat with immediate committed persistence; duplicate sends do not duplicate effects; hidden game content never reaches unauthorized browsers; and all clients restore the same permitted state after refresh, network loss, server restart or a weeks-long break. Git and Railway come **only after** the separate Phase 8 approvals.
