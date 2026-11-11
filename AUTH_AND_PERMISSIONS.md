# AUTH_AND_PERMISSIONS.md — Identity, Campaign Access & Data Visibility

> **Version:** 1.0 — design and implementation specification, **not** an implementation report  
> **Prepared:** 2026-11-09  
> **Audience:** Claude Code, project owner, implementers and reviewers  
> **Current status:** Planning only. No code, tests, cloud accounts, deployments or completed phase gates are implied by this file.  
> **Development:** Next.js + Better Auth + Fastify/Socket.IO with **local PostgreSQL** and local private S3-compatible storage  
> **Release target (after approval only):** Railway `web` + `game-api` + **Railway PostgreSQL** + private Railway Bucket, separately for staging and production  
> **Provider restriction:** **NO SUPABASE** — not for authentication, PostgreSQL, storage, realtime, SDKs or hosting.

## 1. Purpose, document authority and implementation timing

This file is the **canonical security and access specification** for:

- Authentication and account/session lifecycle.
- Browser-to-game API trust and short-lived access tokens.
- Campaign membership, owner protection, co-DM grants, player character ownership and spectator restrictions.
- Secure invitations, redemption, removal and role changes.
- Authorization of REST requests, Socket.IO commands, room membership and event delivery.
- Object-level privacy for fog of war, notes, NPCs, dice, chat, snapshots, handouts and uploaded files.
- Voice/video access grants, reconnection behavior, rate limits, error handling and audit trails.
- Automated verification that one campaign or role cannot see or modify another's data.

**Read alongside:**

| Document | Owns |
|---|---|
| [`CLAUDE.md`](./CLAUDE.md) | Coding behavior, change limits, approvals, security standards |
| [`MASTER_PLAN.md`](./MASTER_PLAN.md) | Product scope, roles and all 55 selected VTT features |
| [`PHASES.md`](./PHASES.md) | Phases 0–8, local-first order, gates A–D |
| [`TASKS.md`](./TASKS.md) | Current task IDs, evidence and tracked progress |
| [`DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md) | **Canonical table definitions, column names and migration order** |
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | Service boundaries, token bridge, command/event architecture |
| [`RAILWAY_DEPLOYMENT.md`](./RAILWAY_DEPLOYMENT.md) | Local setup; eventual Git → Railway staging → production process |
| **`AUTH_AND_PERMISSIONS.md`** | Permission checks and private-data delivery rules |

If a data change becomes necessary, **propose it in `DATABASE_SCHEMA.md` separately**. This file must not silently redefine the database. If another document conflicts on access rules, flag the conflict before implementation; no permission should become more permissive just because a UI is easier to build.

**When:** Phase 0 establishes the auth/database foundation. Phase 1 implements account, membership and invitation policy. Later phases implement feature-specific access rules as they ship. Build and run all tests **locally** through Phase 7 and Phase 8 Gate A. Do **not** push to a Git remote or provision Railway until the separately approved Phase 8 gates.

## 2. Core security invariants — never compromise

1. **Deny by default.** No missing role, policy, visibility rule or grant is an allow.
2. **One identity provider:** Better Auth on `apps/web` backed by PostgreSQL. No parallel homegrown password store, Supabase Auth or shared client-side admin flag.
3. **Campaign isolation:** A signed-in account has no campaign privileges until a valid active membership has been checked for that specific campaign.
4. **Object-level authorization:** Check campaign, resource ancestry, action, character ownership, scene visibility and audience — not just an endpoint or room name.
5. **Server-only secrets:** Credentials, auth signing keys, game access signing keys and bucket access keys never reach the browser or repository.
6. **Never send forbidden content:** Do not deliver hidden NPC data, DM notes, unrevealed fog/terrain, private rolls, whispered chat or secret handout bytes to unauthorized clients. CSS or a `hidden` boolean is not a privacy control.
7. **Server-authoritative mutations:** All real gameplay changes and access-control changes are validated and committed by the backend; never trust a role, owner, allowed-recipient list or dice result asserted by the browser.
8. **Revocation works:** Membership/role/session changes stop future authorized commands and deliveries, cancel media grants where practical, and force clients to discard stale private state.
9. **No cross-campaign references:** Every linked actor, token, scene, journal, asset, encounter, recipient and membership must belong to the expected campaign before it can be used.
10. **Least privilege, auditability and testability:** Sensitive operations have explicit policies, safe audit metadata and negative tests.

## 3. User identities and session lifecycle

### 3.1 Canonical identity tables

Better Auth generates/manages its own user, session, account, verification and enabled-plugin tables. Generate these with the supported Better Auth/Drizzle integration **at implementation time**; do not hand-create duplicate auth tables.

`profiles` in `DATABASE_SCHEMA.md` is the VTT user profile:

- `profiles.id` — domain UUID used by gameplay and campaign records.
- `profiles.auth_user_id` — uniquely references the real Better Auth user ID; confirm generated type before FK/mapping migration.
- `profiles.display_name`, `avatar_asset_id`, `preferences` — display data only, **not** permissions.
- `campaign_members(campaign_id, profile_id)` — the campaign-scoped roles and allowed grants.

**Profile creation (ADR-033):** a Better Auth `databaseHooks.user.create.after` hook on web inserts the matching `profiles` row (`INSERT … ON CONFLICT (auth_user_id) DO NOTHING`, display name = sign-up name trimmed to 80 characters). `POST /api/game-access` performs the same idempotent upsert before issuing a token, so a profile is never missing at game time.

No global `is_dm`, `is_admin`, `can_see_fog` flag in `profiles` determines game authorization. A person can own one campaign, play in another and spectate in a third.

### 3.2 Required authentication journeys

| Journey | Required behavior | Security requirement |
|---|---|---|
| Sign up | Create Better Auth user and matching profile | Validate input; no implicit campaign role |
| Sign in | Verify credentials; create Better Auth session | Generic errors; throttle abuse; secure cookie |
| Sign out | End session and invalidate gameplay access | Close sockets, clear in-memory state, stop token refresh |
| Password reset | Use Better Auth's supported verified recovery flow | Single-use/expiring recovery link; revoke other sessions as policy requires |
| Reauthentication | Confirm fresh session for sensitive account operations | Never rely on stale browser UI state |
| Session expiry | Return unauthenticated status and login prompt | No stale access to cached DM resources |
| Disabled/deleted account | Reject all new access; close existing channels | Controlled data-retention and campaign ownership handling |

**Initial implementation defaults (review before release):** require verified email before invitation redemption or joining a real campaign if an email delivery service is configured; otherwise do not present an unverified verification flow as secure. Require sensible password policy and breached-password protection if supported. Enable verified password reset; do not log reset links or passwords. Optional MFA may be added later without replacing Better Auth.

**Cookie policy:** Better Auth session cookie is HttpOnly, Secure on HTTPS, appropriately scoped by host/path, and SameSite `Lax` or stricter unless a demonstrated use case needs otherwise. Host-only cookies are preferable to wide domain cookies. The `web` authentication routes use CSRF defenses and trusted-origin checking for cookie-backed writes. Never place the Better Auth session cookie/token in localStorage.

**Immediate-revocation policy:** Prefer database-backed session verification for security-critical actions. If Better Auth cookie caching is enabled, ensure that stale cached sessions cannot authorize `/api/game-access` after logout/revocation (disable cache or force a fresh server-side check on issuance). Authentication is checked again by the `game-api` as described next.

## 4. Two-service browser authentication contract

The local app has `web` at `http://localhost:3000` and `game-api` at `http://localhost:4000`. In Railway staging/production, these may be on different public HTTPS origins. **Do not assume cross-origin Better Auth cookies work as the game's API credential.**

### 4.1 Agreed request flow

```mermaid
sequenceDiagram
  participant Browser as Player browser
  participant Web as Next.js + Better Auth
  participant API as Fastify + Socket.IO
  participant DB as PostgreSQL
  Browser->>Web: Sign in (cookie-backed)
  Web->>DB: Verify/create auth session
  Browser->>Web: POST /api/game-access (same-origin)
  Web->>DB: Fresh session validation
  Web-->>Browser: Short-lived game access JWT
  Browser->>API: REST Bearer JWT or Socket.IO auth JWT
  API->>API: Verify signature, audience, time, type
  API->>DB: Check session active + current campaign membership
  API-->>Browser: Only authorized response/snapshot/events
```

The `web` endpoint is a **token exchange**, not an endpoint for arbitrary user-supplied role grants. Accept no `userId`, `role`, `sid` or audience from the browser as trusted authority.

### 4.2 Game access JWT profile (explicit design choice)

Use a dedicated, asymmetrically signed, short-lived JWT for the VTT backend. The web service owns the private signing key; `game-api` verifies through its known public key/JWKS. Never share a symmetric signing secret with client code. The app can implement this as a thin, auditable game-access issuer or use a carefully configured Better Auth JWT integration; **either way it must enforce the exact claim, audience and revocation contract below**. Do not assume a default Better Auth JWT is automatically safe for every relying service.

| Field | Requirement |
|---|---|
| `iss` | Exact environment-specific web issuer URL, configured server-side |
| `aud` | Exact game API audience string (for example, `dnd-vtt-game-api`) |
| `sub` | Better Auth user ID, matched to `profiles.auth_user_id` on server |
| `sid` | Current Better Auth session identifier as generated by the installed adapter |
| `jti` | Random unique token identifier for diagnostics/optional revocation |
| `iat`, `nbf`, `exp` | Issued/not-before/expiry, all enforced |
| JWT header | Explicit allowed asymmetric algorithm and known key identifier (`kid`) |
| Optional | Protocol/token version; **no campaign role or DM capability as authorization** |

**Chosen implementation (ADR-032):** library `jose`; algorithm **EdDSA (Ed25519) only** — the verifier rejects every other `alg`; `aud` = `dnd-vtt-game-api`; `iss` = the environment's web origin. Configuration: `GAME_ACCESS_JWT_PRIVATE_KEY` (PKCS#8 PEM) and `GAME_ACCESS_JWT_KID` on web only; `GAME_ACCESS_JWT_PUBLIC_KEYS` (JWKS: current + optional previous key) on game-api; `GAME_ACCESS_JWT_ISSUER` / `GAME_ACCESS_JWT_AUDIENCE` on both. Local keys are generated by `pnpm services:bootstrap` into `C:\vtt-data\secrets` and written only to git-ignored env files.

**Defaults to implement:** 5-minute lifetime; refresh around 60 seconds before expiry; maximum 30-second clock skew. Reject missing, invalid, wrong-type, wrong-environment, wrong-issuer, wrong-audience, expired, not-yet-valid or unsigned tokens. No `alg=none`, untrusted `jku`, arbitrary key fetching, algorithm confusion or token data logging.

**Session revocation:** On sensitive REST commands and Socket.IO commands, `game-api` must verify the underlying `sid` is still an unexpired active Better Auth session belonging to `sub` (via the same PostgreSQL instance or an explicitly tested revocation service). At the initial small-group scale, a direct indexed DB check is preferred to a long-lived, hard-to-invalidate session cache. Revalidate idle sockets periodically (target every 15 seconds), force socket reauthentication at JWT expiry and disconnect immediately on known logout/session or membership revocation. Never rely on JWT expiry alone for campaign role removal.

**Key rotation:** Signing keys are environment-specific; store private keys in ignored local env files now and Railway server secrets only after approval. Support a current `kid` plus temporarily accepted previous public keys for bounded rotation. New tokens use the current key; old keys are retired only after all tokens signed by them have expired. Document and test rotation. Do not fabricate real key values in Markdown or `.env.example`.

**Browser storage:** JWT lives in memory only, not in a URL, localStorage, persistent client store, crash report or analytics payload. Reacquire from the same-origin web endpoint after reload. CORS on the public API allows only explicitly configured frontend origins, expected methods and `Authorization` headers; CORS never replaces JWT verification. Host over TLS after Railway approval.

**Optional simplification at implementation time:** A carefully audited same-origin backend-for-frontend gateway is possible, but changing from the token bridge requires a recorded architecture decision and identical security tests. Do not silently implement both competing authentication paths.

## 5. Campaign roles and ownership

### 5.1 Role definitions

- **Owner DM (`dm`)** — exact `campaigns.owner_profile_id` and an active `campaign_members.role='dm'`. May manage membership, campaign, game state, and hidden information. One protected owner per campaign by default.
- **Co-DM (`co_dm`)** — active member who assists the DM with **explicit granted privileges**. Never inherits owner-only membership or destructive campaign operations merely because the word "DM" is in the role.
- **Player (`player`)** — active member who sees revealed/player-published information, controls owned/assigned actors, and participates in public gameplay and permitted private communications.
- **Spectator (`spectator`)** — active member with a sanitized, read-only view by default; optional **explicit** permissions for public chat and AV participation. No dice, character editing, token movement, or secret content by default.

A guest without an active membership has **no campaign access** even if they know a UUID, invite URL or Socket.IO room name. An invite code is permission to **attempt to join**, not a bypass of account login or membership checks.

### 5.2 Action permission matrix

Legend: **A** = allowed by role, subject to normal object/scene restrictions; **G** = only with explicit server-validated grant; **O** = owned/assigned resource only; **V** = viewer-safe published subset only; **—** = denied. All permissions are campaign-scoped.

| Operation | Owner DM | Co-DM | Player | Spectator |
|---|:---:|:---:|:---:|:---:|
| Create new campaign in own account | A | A | A | A |
| Rename, archive, soft-delete this campaign | A | — | — | — |
| Transfer campaign ownership | Reserved workflow | — | — | — |
| Create/revoke invite or change member role | A | G* | — | — |
| Remove another member | A | G* | — | — |
| Access DM-only dashboard/notes/hidden objects | A | G | — | — |
| Create/edit scenes and layers | A | G | — | — |
| Reveal/hide fog, edit walls/lighting | A | G | — | — |
| Activate scene/start/end session/advance combat | A | G | — | — |
| Place/move any token | A | G | — | — |
| Move owned/assigned character token | A | A | O | — |
| View/edit owned character sheet and inventory | A | A | O | V** |
| Modify other character, monster or HP | A | G | — | — |
| Roll public dice | A | A | A | — |
| Roll DM-only or see unrevealed roll data | A | G | — | — |
| View party-visible notes and quests | A | A | A | V |
| Publish/edit DM handout or secret journal | A | G | — | — |
| Send public party chat | A | A | A | G |
| Send authorized private messages/whispers | A | A | A | — |
| Join campaign voice/video | A | A | A | G |
| Moderate AV participants | A | G | — | — |
| View campaign settings and own membership | A | A | V | V |
| Access private asset/file by link alone | — | — | — | — |

`*` Co-DM grants must **never** allow promoting themselves, granting/revoking the owner, transferring ownership, creating a new owner, or deleting the campaign; member-management powers should default off and be constrained to player/spectator management unless the owner specifies a narrower safe policy.

`**` A spectator may view **only explicitly published/allowed character summaries**, not full editable sheets or unrevealed stats. Default is no character details unless the DM publishes them. A co-DM's `A` for their **own** character does not confer unfettered access to other characters.

**Creating a different campaign** is an account-level action available to any authenticated user, not a privilege inside somebody else's campaign. Owners of different campaigns do not automatically see each other's data.

### 5.3 Fine-grained grants (`campaign_members.permissions jsonb`)

`campaign_members.permissions` is the existing JSONB column, **not a new table**. Implement a typed, versioned, allowlisted set of capabilities validated by Zod and stored/edited only through owner-authorized endpoints. Suggested capabilities:

```json
{
  "schemaVersion": 1,
  "grants": {
    "dm_notes.read": false,
    "dm_notes.write": false,
    "scene.manage": false,
    "fog.manage": false,
    "combat.manage": false,
    "actor.manage_all": false,
    "invites.manage_limited": false,
    "members.manage_limited": false,
    "handouts.publish": false,
    "media.moderate": false,
    "spectator.chat_public": false,
    "spectator.media_join": false,
    "characters.review": false // Amendment Set 2 (ADR-040), implemented T2.11: a co-DM may approve / request changes / reject PCs (never their own)
  }
}
```

This is an **illustrative payload stored in the existing JSONB field**, not a separate schema or a copy of the current deployed state. Ignore/reject unsupported privilege names, invalid types and extra keys; a value supplied by the browser does not self-grant permission. Only capabilities applicable to the member's role may be considered. **Default co-DM sensitive grants to `false`.** Explicit denies, campaign suspension, archive state, resource visibility and ownership restrictions override any broad allow. Review new capabilities before implementation; never create a wildcard `*` permission that bypasses checks.

**Ownership invariant:** The campaign owner's active DM membership cannot be removed, downgraded or deactivated by a normal role-edit or leave operation. If transfer is ever required, add a separate verified, audited, dual-confirmation ownership-transfer workflow and corresponding data migration/transaction test; it is **not** authorized by this planning document.

### 5.4 Character and companion ownership

The `actors.owner_profile_id` in `DATABASE_SCHEMA.md` is the canonical player assignment. The `tokens.actor_id` links a scene token to that actor. A player may edit their actor and move its eligible token only after the server confirms:

1. The player has active membership in the actor's campaign.
2. `actor.owner_profile_id == requester.profile_id` (or an **explicitly modeled and approved** assignment policy in a later schema revision).
3. Actor and token are in the same campaign; token scene belongs to it.
4. Current scene, token lock, visibility, active turn, movement limits and campaign rules allow the action.
5. The operation does not expose private data or alter a privileged NPC/monster.

Companions/familiars may be controlled through the owner of a parent actor (`actors.parent_actor_id`) **only if** validated by the campaign's ruleset/DM policy. This should be explicit, not inferred for every arbitrary `parent_actor_id`.

## 6. Invitation security and membership changes

Use existing `campaign_invites` columns: `id`, `campaign_id`, `created_by_profile_id`, `token_hash`, `invited_role`, `expires_at`, `max_uses`, `uses_count`, `revoked_at`, `created_at`. `campaign_members` stores resulting membership.

### 6.1 Create invitation

1. Owner (or appropriately granted co-DM) requests an invite for an **allowlisted role**.
2. Generate >= 256 bits of cryptographically secure randomness; encode as URL-safe opaque code.
3. Store only a one-way cryptographic hash (e.g. SHA-256 with high-entropy secrets) in `token_hash`; do not persist plaintext secret.
4. Default role = `player`, default expiration = 7 days, default `max_uses = 1`. Multi-use invitation must be deliberately configured, bounded and auditable.
5. Return code/link **once** to the authorized creator; display a shareable link but warn that anyone holding it can attempt redemption while valid.
6. Do not expose campaign roster, private campaign name, map metadata or hidden content to an unverified invite viewer.

Co-DM with `invites.manage_limited` may issue **player/spectator** invitations only unless owner approves a future stricter audited delegation; never co-DM/owner invites through this limited grant. Rate-limit invite creation and set reasonable per-campaign outstanding-invite limits.

### 6.2 Redeem invitation (single DB transaction)

```text
Receive opaque invite code + authenticated session
  -> validate/normalize code and size before hashing
  -> rate-limit by account + IP (with privacy-safe limits)
  -> lookup hash; SELECT invite row FOR UPDATE
  -> verify active campaign + expiration + revoked_at NULL
  -> verify uses_count < max_uses and invited_role is valid
  -> verify identity requirements; lookup existing campaign_members row
  -> if already active, do not silently overwrite role or grant more power
  -> insert or reactivate membership safely under approved policy
  -> increment uses_count only for a successful new redemption
  -> COMMIT; emit membership event to authorized recipients
```

On concurrent redemption, **only authorized uses** may succeed; use a unique `(campaign_id, profile_id)` membership constraint and transaction lock. Retry after timeout must not issue extra memberships or consume another use unexpectedly. A reused invite for an already active member should return a safe "already joined" result **without elevation or extra consumption**. Do not let a spectator/player upgrade into a co-DM by presenting another invite; require owner-controlled role change.

### 6.3 Revoke or change membership

- Owner may revoke invites, remove active non-owner members, and set member roles via audited, authenticated operations.
- Limited co-DM member management (if granted) may only manage players/spectators within explicitly approved bounds; never itself, the owner or another co-DM.
- Role changes and member deactivation must take effect on the next authorization check, trigger socket room reevaluation/eviction, and revoke or update media participation. Do not send a complete campaign-wide roster or secret permissions document to non-DMs.
- An archived campaign is normally readable to its existing members according to visibility but rejects gameplay mutations; a soft-deleted campaign is not accessible to ordinary members until restored by its owner.
- The campaign owner cannot leave through a normal member self-removal endpoint.

## 7. Authorization engine: one policy layer

Implement permission checks in `apps/game-api/src/security/` and reuse the **same policy functions** from REST handlers, Socket.IO handlers, background jobs, asset access and viewer projections. Keep policy types in `packages/shared` without shipping secret implementation details to browsers.

Suggested server-side API (names illustrative):

```ts
// Pseudocode: no implementation is claimed.
type Principal = {
  authUserId: string;        // Better Auth user ID
  profileId: string;         // Domain UUID
  sessionId: string;         // Verified current auth session
};

type AuthorizationContext = {
  principal: Principal;
  campaignId: string;
  membership: { role: 'dm' | 'co_dm' | 'player' | 'spectator'; permissions: unknown };
};

async function requireCampaignAccess(
  principal: Principal,
  campaignId: string,
  action: Capability,
  target?: { kind: ResourceKind; id: string }
): Promise<AuthorizationContext> {
  // 1. Verify current auth session and account status.
  // 2. Read active membership scoped to campaignId.
  // 3. Check role + allowlisted grants + campaign status.
  // 4. Resolve target inside this campaign (same-campaign FK chain).
  // 5. Check ownership, visibility, locked/turn state and policy.
  // 6. Throw sanitized 401/403/404 on failure; default deny.
  throw new Error('Illustrative contract only');
}
```

**Mandatory database query convention:** resolve `resource_id` **and** `campaign_id`; do not fetch a token/journal by globally unique `id` and then assume the requester's campaign. Use composite FK protections where feasible and join all referenced relationships within the authorization/transaction boundary. Never authorize from a UI-provided `ownerProfileId`.

**Errors:**

- `401 UNAUTHENTICATED` for absent/invalid/expired credentials.
- `403 FORBIDDEN` for denied actions on already-known resources where it is safe to disclose their existence.
- `404 NOT_FOUND` for inaccessible or unknown campaign-scoped resources when revealing existence would leak private details.
- `409 CONFLICT` for optimistic-version, duplicate, expired-state or unauthorized-state transition conflicts as applicable.
- `429 RATE_LIMITED` for abuse; generic user-facing message and server-side diagnostic code.

Do not include hidden NPC names, dice totals, secret journal titles, full database rows or stack traces in error bodies.

### 7.1 As implemented (T1.16, 2026-11-11)

The policy layer lives in `apps/game-api/src/security/`:

- **`capabilities.ts`:** the single evaluator `can(standing, capability)` for the §5.2 matrix as built so far.
  - Capabilities: `campaign.read`, `campaign.update`, `campaign.delete`, `campaign.restore`, `members.read`, `members.manage`, `members.manage_any_role`, `invites.manage`, `invites.manage_any_role`.
  - There is no wildcard.
  - Grants count only for the role they belong to (`hasGrant` re-filters stored JSON on every call). A table-driven unit test covers every capability against owner, co-DM (with and without grants), player, spectator, and a player whose stored JSON claims co-DM grants.
- **`campaign-access.ts`:** the one resolver of a caller's standing in a campaign.
  - `loadCampaignAccess` covers the owner or an **active** member of a live campaign, with optional `FOR SHARE` / `FOR UPDATE`. `accessFromRow` applies the same rules to rows a store has already joined.
  - `requireCampaignAccess` gives **401 → 404 → 403**, default deny. Unknown, malformed and soft-deleted campaigns all look the same as campaigns you're not a member of.
- **`resource-ancestry.ts`:** `resolveInCampaign(db, campaignId, kind, id, columns)`.
  - Resources are fetched only together with their campaign id, using an allowlisted (table, id column) map. Kinds today: `invite`, `member`.
  - Column names are validated, and table names never come from input.
- **`route-access.ts`:** every `/api/*` route must declare `config.access` (`self` | `account` | `{ campaign: capability }`). An undeclared route makes the server **refuse to start**.
  - Campaign declarations are enforced before the handler by `requireCampaignAccess`.
  - A 403 can be written to `audit_log` as `denied` through `deniedAudit`.
  - A unit test pins the reviewed table of all 15 current routes and their declarations.
- **Stores** still re-check with `loadCampaignAccess`/`accessFromRow` + `can()` inside their transactions, under row locks. That keeps them race-safe and handles target-specific rules such as owner protection, co-DM limits and invite roles. Deleted-campaign restore is `account`-level at the route, with the owner check (`campaign.restore`) in the store, because deleted campaigns are invisible to the shared resolver.
- **Behavior change:** a 403 refusal on an owner/manager-only route is now always audited, including revoke attempts by players.

### 7.2 Revocation and account audit as implemented (T1.17, 2026-11-11)

- **REST:** every request re-checks the Better Auth session (T1.08) and the caller's current membership (T1.16). Sign-out, removal, demotion or a removed grant therefore take effect on the **next** request (tested).
- **Idle sockets:**
  - Each socket joins `profile:<id>` and `session:<sid>` at handshake.
  - Every **15 s** one batched query re-checks all connected sockets' sessions (`createActiveSessionsQuery`). Sockets whose session ended get `session.revoked { reason: 'SESSION_ENDED' }` and are disconnected.
  - The web client then drops its in-memory token and stays disconnected.
  - E2E: signing out in one tab ends another tab's live connection in about 6 s, with no reload.
- **Post-commit eviction (`realtime/revocation-hub.ts`):**
  - After a member's role, grants or active state change, or after they leave, that person's sockets leave `campaign:<id>` and `campaign:<id>:dm` and receive `campaign.access_changed { campaignId, reason: 'membership_changed' }`.
  - Archive and delete notify the campaign room, then empty both rooms.
  - The notice carries no role or campaign data; clients re-read through authorized paths.
  - Rooms are joined from Phase 2 (`campaign.join`); eviction is already wired and tested.
- **Account audit** (web, Better Auth hooks): `account.create`, `account.sign_in` (`method`: password/sign_up/email_verification/…), `account.sign_out`, `account.session_end`, `account.email_verified`, `account.password_reset` (via `onPasswordReset`) and `account.password_change` (after-hook, success only).
  - Rows hold the profile id and safe facts only: never email, IP, password, token or link (verified by test).
  - An audit failure never blocks authentication.
- **Gate C note:** the attempt limiter and the revalidation loop run in a single process, which matches the one game-api replica planned. Multiple replicas would need the Socket.IO adapter and a shared store.

## 8. Data visibility and audience-specific projections

**Authorization of an action** and **authorization to view data** are different decisions. Even a member allowed to request a scene snapshot may see only a fraction of that scene.

### 8.1 Classes of content

> **Amendment Set 2 (ADR-049):** another player's PC is visible to players/spectators only as a published summary (name, portrait, health band, never exact numbers); the full sheet is owner + DM + co-DM with `actor.manage_all`.

| Content | Default rule | Explicit exception |
|---|---|---|
| Public/revealed map background | Active member sees permitted scene image | Spectator sees only DM-approved player-facing view |
| GM scene layer / unrevealed object | Owner only | Co-DM with `dm_notes.read` / relevant scene grant |
| Hidden/conditional token and NPC stats | Owner only until revealed | Co-DM with relevant grant; viewers get sanitized revealed representation |
| Fog/vision data | Server projects viewer's allowed regions | Per-viewer `fog_regions.viewer_profile_id` and trusted campaign reveal policy |
| Player actor full sheet | Owner DM, actor owner | Co-DM if explicitly delegated relevant control; shared summary if published |
| NPC/monster private stat block | Owner DM | Co-DM with actor/DM-read grant |
| Journal with `visibility='dm'` | Owner DM only | Co-DM with `dm_notes.read` as appropriate |
| `visibility='owner'` journal | Its author/owner, plus owner DM where campaign policy explicitly permits | Do not treat as public; define ownership semantics before using the kind |
| `visibility='party'` journal | Active players/DMs | Spectator only if explicitly spectator-published |
| `visibility='custom'` journal | Only explicit `journal_grants` with `can_view` | Editor requires `can_edit` and base role authority |
| `game_sessions.dm_private_notes` | Owner DM | Co-DM only with explicit DM-notes read grant |
| Public dice | Relevant campaign viewers | Spectator may view public results in its allowed stream |
| `dice_rolls.roll_mode='dm_only'` | Rolling DM/owner | Authorized co-DM DM-read grant; never ordinary players |
| `dice_rolls.roll_mode='self_only'` | Roller only | No DM access by default unless policy explicitly requires auditing, separate from gameplay display |
| `dice_rolls.roll_mode='whisper'` | Roller and selected recipient | No campaign-wide broadcast |
| Public chat channel | Active channel members | Spectator sees only a DM-approved public channel view |
| Whispers and DM-only chat | Exact `chat_channel_members` and policy | No implicit spectator or room-wide fanout |
| Private handout/file | Underlying journal/object permission | Single-object temporary access after authorization |
| AI drafts | Owner/authoring DM only | Explicit co-DM grant for approved drafts; never auto-published |

**Privacy principle:** In general, even the campaign owner DM does **not** automatically get the private contents of another player's self-only dice or one-to-one whispers unless the group chooses an explicitly documented moderation/audit policy. Avoid advertising private messages or rolls as private if their actual audience is broader. Keep the distinction between server audit metadata and user-visible content.

### 8.2 Projection algorithm (mandatory)

For `GET /api/campaigns/:campaignId/snapshot`, new scene loads, reconnection, cached snapshot replay and every realtime broadcast:

1. Verify current session, active membership and campaign status.
2. Determine the viewer's role, grants, actor ownership, active scene and fog/vision policy.
3. Fetch or derive **viewer-safe DTOs**, not database rows with private fields attached.
4. **Omit** hidden tokens, GM drawings, unrevealed names/stats, secret layers, note bodies, private chat, private rolls and asset keys/URLs. Do not merely set `visible:false`.
5. Include only the allowed map geometry/derived vision output. No raw GM wall geometry, lighting blockers or fog masks if they reveal secret layout to players.
6. Re-check visibility when an event is emitted and after role changes. Use per-user payloads where necessary.
7. Never hand raw `game_snapshots.snapshot_data` or unfiltered `game_events.payload` to a browser. Historical events are **reprojected under current permissions** or replaced by a fresh safe snapshot.

If a player loses a DM/co-DM grant or switches campaign, reset their client state from a new sanitized snapshot; do not attempt a subtractive diff while privileged data might be cached. Player-visible `stateVersion` may be supplied to support resync but never include hidden event bodies or use secret event metadata as an oracle.

### 8.3 Field-level examples

A player-facing token may contain `id`, label only if revealed, visible sprite/asset access, position, allowed condition icons and only stats the DM has published. **It must not include** an entire `actors.sheet_data` object, private monster HP, notes, or concealed metadata. An authorized owner/co-DM token may have richer fields through a separate GM DTO. Use separate Zod response schemas and serialization tests, not generic ORM JSON.

## 9. Socket.IO security and instant multiplayer

- **Handshake:** Verify game JWT signature/claims/session; reject anonymous sockets before event subscription.
- **Join:** Require current campaign membership **each time** the client joins `campaign:<id>`, `scene:<id>` or `campaign:<id>:dm`. The room string is a routing hint, never permission.
- **Every command:** Validate Zod payload, verified principal, active session, membership, capability, cross-campaign references and current state version. Apply transactional domain writes before broadcasting.
- **Events:** Compute audience-specific payloads. Never emit GM payloads into a broad campaign room, even when some recipients would ignore them.
- **Whispers:** Deliver only to verified `user:<authUserId>` / recipient sockets with appropriate channel membership; validate recipient belongs to the intended campaign/channel.
- **Disconnect/revocation:** On logout, member removal, role downgrade or campaign archive/delete, evict the appropriate sockets from rooms and force authorized resync, then close when access is gone. Periodic session revalidation protects against missed invalidations.
- **Token expiry:** At latest when JWT expires, close/re-authenticate socket; a connected socket is **not** indefinitely authorized because its initial handshake passed. Account for heartbeat/presence separately.
- **Reconnection:** Always reauthenticate and reauthorize; if visibility changed, send a new projected snapshot instead of unsafe raw event replay. Do not trust an old client `role` or cached invite.
- **Rate limits:** Throttle joins, movement commands, messages, dice rolls, uploads and repeated auth failures. Throttle ephemeral pings/drag previews and cap request sizes.

**Socket.IO middleware runs at handshake; it is not a substitute for checks on every event.** Never rely on room membership alone for long-lived private access.

## 10. REST, assets, handouts and uploads

REST routes with private campaign identifiers must use `requireCampaignAccess` and resource ancestry checks even if the web dashboard hides controls. Important routes include:

```text
POST   /api/campaigns
GET    /api/campaigns
PATCH  /api/campaigns/:campaignId
DELETE /api/campaigns/:campaignId
POST   /api/campaigns/:campaignId/invites
POST   /api/invites/redeem
GET    /api/campaigns/:campaignId/snapshot
GET    /api/campaigns/:campaignId/sessions
POST   /api/campaigns/:campaignId/assets/upload-intent
POST   /api/campaigns/:campaignId/assets/confirm
GET    /api/campaigns/:campaignId/assets/:assetId/access
POST   /api/campaigns/:campaignId/media-token
```

File rules:

1. All working assets use a **private local S3-compatible store**; Railway staging/production will use separate **private Railway Buckets** only after Phase 8 approvals.
2. Authorize the **underlying object** (scene, token portrait, note, handout) before issuing any read URL. A campaign membership alone is not sufficient for DM-only handouts.
3. Derive server-controlled object keys; validate size, MIME, extension, actual content and intended campaign. Require ownership and appropriate role to upload/attach content.
4. Issue object-scoped, short-lived URLs (suggest 30–60 seconds) or proxy especially sensitive content. Signed URLs remain valid until expiry even after a membership is revoked; use a backend proxy where near-immediate revocation is required.
5. Never reveal storage credentials, bucket-wide listings, hidden filenames, arbitrary object keys, long-lived public URLs or direct database connection strings.
6. Prevent assets from becoming a cross-campaign leak via reused `asset_id`, `journal_entry_id` or leaked presigned URLs. Asset metadata and its actual reference must both pass the authorization check.
7. Sanitize rich-text journal/chat HTML; avoid unrestricted arbitrary embedded remote resources in secret notes/handouts.

## 11. Chat, private messages, dice, combat and AV

### 11.1 Text chat and whispers

Use existing `chat_channels`, `chat_channel_members`, `chat_messages`. Public party chat is allowed for players; spectators post only with `spectator.chat_public`. DM-only channels and whispers require **explicit authenticated channel membership**, with recipient lookup constrained to the campaign. A whisper request may not self-create membership to unrelated users. Store messages durably in PostgreSQL after validation and distribute only to authorized subscribers. Deleted messages and edited messages must not reappear as unfiltered history after reconnect.

### 11.2 Dice and encounters

- Server uses cryptographically secure dice results and writes `dice_rolls` with the specified `roll_mode`; a browser may request a roll but not choose its outcome or audience arbitrarily.
- A player can roll public/self-only dice and participate in permitted encounter actions. A player cannot invoke the DM-only `combat.advance`, enemy edit, GM reveal or hidden-roll view without explicit ownership/role authority.
- HP or inventory changes require actor ownership or DM/co-DM capability and a committed, version-checked transaction.
- Encounter templates and private monster statistics must not leak through participant summaries, initiative views, errors, event replay or `game_snapshots`.

### 11.3 Voice/video with LiveKit

`game-api` authenticates and authorizes `POST /api/campaigns/:campaignId/media-token` against active campaign membership and `media_rooms`. Create short-lived, **single-room**, per-participant tokens; sign only server-side with LiveKit API credentials. Use opaque participant identifiers and room names, not email addresses or real names. Suggested starting TTL <= 10 minutes, and verify LiveKit's currently supported revocation semantics during implementation.

| Role | Default audio/video grant |
|---|---|
| Owner DM | Join, publish mic/camera, subscribe; moderator controls as configured |
| Co-DM | Join, publish, subscribe; moderation only with `media.moderate` |
| Player | Join, publish mic/camera, subscribe |
| Spectator | No access by default; explicit `spectator.media_join` may allow join, typically subscribe-only |

Upon membership revocation: stop issuing tokens, invoke LiveKit participant removal/update permissions where available, and disconnect the game socket. Token revocation behavior differs between LiveKit Cloud and self-hosted local/test configurations; **do not claim provider-side immediate revocation without verifying it**. Keep media optional so the local VTT works without a third-party AV account.

### 11.4 Optional DM AI

Only explicitly authorized DMs/co-DMs may submit AI preparation prompts. AI drafts remain private in `ai_drafts` until an approved publish action. Prompts may contain campaign secrets; do not send private journal or chat content to an external model by default. Never allow an AI response to create member grants, disclose hidden content or execute unrestricted game commands.

## 12. Abuse prevention, logging and audit requirements

- **Rate-limit:** Login, reset, token exchange, invite lookup/redemption, member edits, chat, rolls, upload intents, read-link generation and socket commands. Use per-account and privacy-conscious per-IP limits; local in-process limiters are adequate only for the initial single API replica.
- **Sanitize and validate:** Zod schema checks for IDs, payload size, commands, visibility and capability names. Escape/sanitize player-generated text; bound names, file sizes, rich text and dice expressions.
- **Protect write paths:** Better Auth endpoints enforce CSRF/trusted origins; game API authenticates bearer tokens, uses approved CORS origins and prevents confused-deputy cross-campaign mutations.
- **Structured audit:** Record safe metadata for sign-ins, invite creation/redemption/revocation, membership changes, campaign archival, GM override, protected asset access and authorization failures. Gameplay audits stay in `game_events`; account, membership and security events go to the append-only `audit_log` table (ADR-036, `DATABASE_SCHEMA.md` §3.9), which stores safe facts only — never codes, tokens or request bodies.
- **Don't log:** Raw auth cookies, Bearer tokens, invite codes, password/reset tokens, signed asset URLs, private chat text, secret roll results, DM notes or LiveKit secrets.
- **Least-privileged environment:** Distinct local-dev vs automated-test credentials; separate Railway staging and production credentials/buckets/DBs later. Do not use production secrets locally.
- **Dependency and config hygiene:** Pin packages with `pnpm-lock.yaml`; inspect updates and secret scan before approved Git promotion. HTTPS/WSS after deployment.
- **Security incident response:** On suspected token/signing-key compromise, rotate credentials, invalidate sessions as needed, revoke active media participants, and document scope of potential exposure. Do not delete logs or evidence as a quick fix.

## 13. Required automated tests (positive and negative)

Use **local PostgreSQL** and an isolated local test bucket with synthetic users and campaigns. Do not run permission tests against working player data or Railway production.

### 13.1 Test fixture

Create synthetic identities:

- Alice: owner DM of Campaign A; player in Campaign B.
- Bob: player of Campaign A, owner of Actor B1; owner DM of Campaign B.
- Carmen: co-DM of Campaign A with no sensitive grants initially.
- Drew: spectator in Campaign A with no extra grants.
- Erin: no Campaign A membership; possibly active in Campaign B.

Seed Campaign A with a public scene, hidden scene, revealed token, GM token, private NPC sheet, DM note, journal custom grant, self-only roll, whisper, handout asset, active encounter and session history. Seed Campaign B with similarly named but different IDs to catch accidental cross-tenant joins.

### 13.2 Acceptance checklist

**Identity and sessions**

- [x] Signup/login/logout and verified recovery flows use Better Auth-generated schema. *(Phase 1: `auth.int`, `email.int`, `account-audit.int`, E2E `auth`/`account`)*
- [x] Invalid/expired/wrong audience/wrong issuer/wrong `kid`/wrong signature game JWT is rejected. *(Phase 1: `authorization-matrix.int` API-003, `game-access.test`)*
- [x] Removed/expired Better Auth session cannot obtain new game JWT or invoke existing game API/socket commands. *(Phase 1: E2E `game-access`, `authorization-matrix.int` API-003, `revocation.int`)*
- [x] Rotation accepts only the intended current/previous keys within the documented grace window. *(Phase 1: `key-rotation.test` + live drill, T1.09)*
- [x] JWT/token is not persisted in localStorage, URL, logs, browser error payloads or analytics. *(Phase 1: E2E `realtime`, `game-access-client.test`, `logging.test`)*

**Roles and membership**

- [x] User can have different roles in two campaigns without privilege spillover. *(Phase 1: `authorization-matrix.int`)*
- [x] Alice's Campaign A owner permissions do not apply to Campaign B. *(Phase 1: `authorization-matrix.int`)*
- [x] Carmen has no DM-only abilities before explicit grants; enabling one does not enable unrelated abilities. *(Phase 1: `authorization-matrix.int`, for the Phase 1 capabilities)*
- [ ] Drew cannot roll, move, see GM layer or DM notes, edit a sheet or publish chat by default.
- [x] Owner cannot be removed or demoted by any normal membership operation. *(Phase 1: `authorization-matrix.int` API-008, `members.int`)*
- [x] Co-DM limited role management cannot grant owner/co-DM roles, remove owner or promote self. *(Phase 1: `authorization-matrix.int` API-008 (denied + audited))*
- [x] All inaccessible resource IDs return sanitized denials without leaking existence. *(Phase 1: `authorization-matrix.int` API-006 — for campaigns, members, invites)*

**Invitations**

- [x] Hashed invite code, expiration, revocation, bounded uses and code-length validation work. *(Phase 1: `invites.int`, `redeem.int`, `authorization-matrix.int` API-007)*
- [x] Two simultaneous redemptions cannot exceed `max_uses`. *(Phase 1: `redeem.int` (10 vs 3), `authorization-matrix.int` (2 vs 1))*
- [x] Repeated redemption doesn't duplicate membership, consume extra uses or elevate role. *(Phase 1: `redeem.int`, `authorization-matrix.int`)*
- [x] Invite links alone do not disclose private campaign content. *(Phase 1: `redeem.int`, `authorization-matrix.int`, E2E `join`)*
- [x] Rate limits apply to invite guessing and creation. *(Phase 1: `invites.int` (create 429), `redeem.int` (account/IP 429))*

**Scene and data secrecy**

- [ ] Bob cannot fetch Campaign B resources through Campaign A IDs or vice versa.
- [ ] Hidden actor/GM token/secret layer is **absent**, not merely marked hidden, in Bob/Drew snapshots.
- [ ] Fog/wall data cannot be used to infer hidden spaces by player clients.
- [ ] Private DM note, custom-grant journal, unrevealed encounter data and handout bytes are not accessible to unauthorized identities.
- [ ] Raw `game_snapshots` and raw `game_events` cannot be downloaded through player APIs.
- [ ] Player-facing serialized DTOs contain none of the GM-only schema fields or privileged asset keys.
- [ ] A previously authorized user loses access to future asset URL issuance after role removal; sensitive proxy downloads stop immediately.

**Commands, messages and realtime**

- [ ] Bob can move his own eligible actor, but not a monster, someone else's actor or a locked token.
- [ ] Carmen's private grant controls scene/fog/initiative operations individually.
- [ ] Player cannot impersonate a GM by editing role claims, request body, socket room or forged owner ID.
- [ ] Invalid/stale commands cannot persist changes or trigger privileged broadcasts.
- [ ] Public chat reaches authorized members; whispers and self-only/DM-only dice rolls never reach broad rooms.
- [ ] Logout, role downgrade, revocation, token expiry and reconnect invalidate stale socket access and force safe snapshot resync.
- [ ] Client caches clear privileged state after a role change, new login or campaign switch.

**Media, file access and release**

- [ ] Media token endpoint returns role-scoped single-room grants; spectators are blocked by default.
- [ ] Private bucket read/upload attempts validate campaign, underlying reference, content type and ownership.
- [ ] Local e2e tests verify at least two browsers; hosted grant, cookie, HTTPS/WSS, signing-key and bucket behavior are **retested in Railway staging only after approval**.
- [ ] Tests pass on a fresh local DB and a populated test DB; no production or staging environment was altered.

A checkbox is completed **only when the test really ran and passed**. Failed tests, unresolved authorizations and unverified revocation behavior block the affected phase's exit criteria.

## 14. Implementation order and Claude deliverables

| Phase | Implement here | Evidence before advancing |
|---|---|---|
| **0 (local only)** | Better Auth schema, profile mapping, typed env/config, safe auth stubs, integration fixture foundation | Valid local sessions and isolated test DB; no Railway or remote Git |
| **1 (local only)** | Sign-up/login, game-access token bridge, four roles, capability grants, campaign membership, invites, API & socket auth | Role matrix and invitation tests; owner protection; negative API tests |
| **2 (local only)** | Scene/token authorization, filtered snapshots, room subscriptions, active-session/presence and reconnection security | Multi-browser hidden-token/cross-campaign tests |
| **3 (local only)** | Character ownership, dice visibility, encounter/HP edit rules, combat permissions, fog-of-war checks | Private roll/combat/visibility tests |
| **4 (local only)** | Journal grants, private chat/whispers, handout access, optional AV token issuance | Secret note/chat/asset/media tests |
| **5 (local only)** | Wall/vision/lighting projections and scene-object permission checks | LOS/fog inference leak tests |
| **6 (local only)** | Character creator, progression, licensed compendium, shop/loot permissions | Inventory transfer/owner/role tests |
| **7 (local only)** | Animated/effects content and opt-in AI DM draft permissions | AI privacy and GM-only write tests |
| **8 Gate A** | Full local security regression, reconnect/revocation, backup/restore | Owner approval before any remote Git push |
| **8 Gates B/C/D** | Approved Git promotion, Railway staging security testing, then production | Separate owner approval at each gate; no early deployment |

**Claude's required implementation outputs for any auth/permissions work package:**

1. Code and schema changes tied to the *currently active* task, not the whole future design at once.
2. One permission check library with reusable tested policies and a clearly reviewed list of capabilities.
3. Runtime Zod validation for request, grant and public-response shapes.
4. Security tests including a **denied-path test** for every new privileged action.
5. Actual commands executed with results; update task completion only when verified.
6. A short report of unresolved security choices and a safe default that remains deny-by-default.

## 15. Open decisions (do not silently invent policy)

- **Invitation access:** Must email verification always be mandatory, or only when outgoing mail is configured? Until decided, prevent unverified accounts from joining real campaigns where verification is available.
- **Spectator visibility:** Which public chat, actor summaries, map regions or audio tracks may a spectator see? Default to the most restricted player-safe view, and no AV/chat privileges.
- **Co-DM authority:** Which exact grants should the owner enable for a specific co-DM? Default to only ordinary participant capabilities until authorized.
- **Player editing:** Are players always allowed to adjust their own HP/inventory, or will the DM lock some fields? Start with owned-character edits and server-side campaign/ruleset constraints.
- **Self-only rolls/whispers:** Should DMs have moderation/audit access to contents? Default to sender/recipient-only user-visible content; log safe metadata, and revisit with informed player expectations.
- **Campaign ownership transfer:** Out of scope for first release unless separately specified with schema and audit design.
- **Media policies:** Spectator camera/mic permissions, moderation roles and handling of LiveKit Cloud vs local revocation need explicit testing.
- **JWT issuer/JWKS and key storage:** Select concrete library/config during Phase 1; maintain dedicated audience, short expiry and robust revocation. Do not mix generic Better Auth session JWT and game API access JWT without checking their purpose/audience.

## 16. Security references (verify again at implementation time)

- Better Auth sessions: <https://www.better-auth.com/docs/concepts/session-management>
- Better Auth cookies: <https://www.better-auth.com/docs/concepts/cookies>
- Better Auth JWT integration: <https://www.better-auth.com/docs/plugins/jwt>
- Socket.IO middleware: <https://socket.io/docs/v4/middlewares/>
- OWASP Authorization Cheat Sheet: <https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html>
- LiveKit token grants/revocation: <https://docs.livekit.io/frontends/reference/tokens-grants/>

**Final instruction to Claude:** Treat this document as the authorization design, not permission to start implementing future phases. The next active code task remains **P0-01**, as tracked by `TASKS.md`. Work locally with local PostgreSQL and local private assets. **Never use Supabase.** Remote Git push and Railway hosting/database/buckets remain gated in Phase 8. Never mark a requirement verified unless corresponding tests actually ran and passed.
