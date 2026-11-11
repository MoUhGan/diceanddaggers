# Contract Amendment Set 2: before Phase 2 coding

> **Status:** **APPROVED by the owner 2026-11-11 ("Approve all")**, recorded as ADR-040…ADR-050 and applied to the owning specs. The new tables and columns are created by Phase 2 migrations.
> **Prepared:** 2026-11-11 by Claude
> **Why now:** `IMPLEMENTATION_PLAN.md` §5 and its Phase 2 section require these conflicts, gaps and decisions to be settled before Phase 2 (maps, tokens, live rooms, character onboarding). Phase 2 database migrations and routes depend on every item below.
> **How to approve:** reply "approve Set 2" (everything as recommended), or name items to change (e.g. "approve all, but D-4: players can see other sheets"). After approval I record each item as an ADR, edit the owning documents **one file at a time**, expand Phase 2 into tasks in `TASKS.md`, and only then start coding.

## Summary

| ID | Topic | Recommendation | Owning document(s) to edit |
|---|---|---|---|
| B-01 (C-03) | Character routes move to Phase 2 | PC create/list/get/edit in Phase 2, plus 6 readiness routes | `API_CONTRACTS.md` §3 + new §7.x, `CHARACTER_SHEETS.md` §7 |
| B-02 (C-09) | One character lifecycle | `draft → ready` (review OFF) or `draft → pending_review → approved` (review ON), plus `changes_requested`, `rejected`, `retired` | `CHARACTER_SHEETS.md` §3.3, `TEST_PLAN.md` FX-08, `UI_UX_SPEC.md` |
| B-03 (G-01) | Safe readiness storage | Server-only columns and tables; the player's sheet JSON can never set status, review or waiver | `DATABASE_SCHEMA.md` §4.4 + new §4.x |
| B-04 (G-04) | Upload intents | New table `asset_upload_intents` | `DATABASE_SCHEMA.md`, `ASSET_STORAGE.md` §7.3, `API_CONTRACTS.md` |
| B-05 (C-07) | `scene_objects` timing | Simple table in Phase 2, extended in Phase 5 | `DATABASE_SCHEMA.md` §11 |
| B-06 (C-08) | `game_sessions` timing | Create the **table** in Phase 2 (nullable references); session UI stays Phase 4 | `DATABASE_SCHEMA.md` §11 |
| D-1 (OPEN-002) | DM approval of new characters | Per-campaign switch, **default OFF** (already the default of the T1.12 setting) | `DECISIONS.md` |
| D-2 (NEW-C) | Token position convention | **Center anchor** in grid units, `positionAnchorVersion = 1` | `MAP_ENGINE.md` §5.3 |
| D-3 (NEW-D) | Map secrecy | Visual fog over a player-safe image; secret rooms need spoiler-safe art; tiled secrecy deferred | `MAP_ENGINE.md`, `ASSET_STORAGE.md` |
| D-4 (NEW-E) | Seeing other players' sheets | **Summary only** (name, portrait, rough health); the full sheet is visible only to its owner and the DM | `CHARACTER_SHEETS.md`, `AUTH_AND_PERMISSIONS.md` §8 |
| L-1 | New libraries | `pixi.js@8` (map), `sharp` (image checks on upload) | `DECISIONS.md` |

---

## B-01: Character routes in Phase 2 (C-03)

**Conflict.** `API_CONTRACTS.md` §3 schedules the actor routes for **Phase 3**. But `PHASES.md` v1.2 (P2-10…P2-12) requires players to create, autosave, submit and select a character **in Phase 2**, before live play. The readiness routes exist only as "proposed" in `CHARACTER_SHEETS.md` §7.

**Recommendation.** Move these into Phase 2, with strict allowlists:

| Route | Who | Notes |
|---|---|---|
| `GET /api/campaigns/:id/actors?kind=pc` | Members | Your own PCs in full; others as the D-4 summary |
| `POST …/actors` | Members who may create (campaign setting `creationAllowed`), DM | Creates a **draft PC owned by the caller**. `Idempotency-Key` required |
| `GET …/actors/:actorId` | Owner, DM; co-DM with `actor.manage_all` | Others get the summary or `404` |
| `PATCH …/actors/:actorId` | Owner (draft or changes requested), DM | `If-Match` required. **Sheet fields only.** Status, reviewer, waiver and owner can never be set here |
| `POST …/actors/:actorId/submit` | Owner | Validates the **stored** revision against the campaign's completeness profile. Result: `ready` or `pending_review`, or `422` listing missing fields |
| `POST …/actors/:actorId/review` | DM; co-DM with a review grant | `approve` / `request_changes` / `reject`, with a note. Writes `character_reviews` |
| `POST …/actors/:actorId/select` | Owner | Chooses the player's single active PC for the campaign |
| `GET …/character-readiness` | Members | The DM sees everyone. A player sees their own detail plus a safe "who is ready" summary |
| `POST …/waivers`, `DELETE …/waivers/:waiverId` | DM | A scoped, expiring, revocable permission for one player to play with an unfinished sheet. Audited |

"Bypass" in older text is renamed **waiver** everywhere (TASKS T2.12 already uses that name). The co-DM review power would be a **new allowlisted grant `characters.review`** (default off), added to the AUTH §5.3 list.

## B-02: One character lifecycle (C-09)

**Conflict.** `CHARACTER_SHEETS.md` uses `draft/ready/approved/changes_requested/rejected/retired`. `TEST_PLAN.md` FX-08 adds `submitted`. The UI shows "Awaiting Approval". With review ON, `ready` is ambiguous.

**Recommendation.** One enum: `draft`, `ready`, `pending_review`, `approved`, `changes_requested`, `rejected`, `retired`.

- **Review OFF:** `draft → ready`. `ready` can play.
- **Review ON:** `draft → pending_review → approved` (can play), or `→ changes_requested → (edit) → pending_review`, or `→ rejected`.
- `retired` comes from the owner or DM, and the character can't be selected again.
- **Editing after a character is ready or approved:** an edit sends it back to `draft` only when the campaign's "re-review after major edit" setting is on, for the fields that setting covers. Otherwise it stays eligible.
- **UI labels:** Draft, Ready, Awaiting Approval (`pending_review`), Approved, Changes Requested, Rejected, Retired.

## B-03: Readiness stored safely (G-01)

**Gap.** `CHARACTER_SHEETS.md` §3.3 suggests keeping status and approval inside `actors.sheet_data.creation`. That's the same JSON the player edits, so forging `approved` would only be prevented by filtering JSON paths correctly, forever. There's also no storage for the selected PC or for waivers.

**Recommendation.** Server-only storage, in Phase 2 migrations:

- **`actors.creation_status`** (`text`, CHECK = the B-02 enum, default `draft`), **`actors.creation_profile`** (e.g. `tabletop-basic-v1`), and **`actors.submitted_revision`** (the `actors.version` that was validated).
- **`character_reviews`**: `id`, `campaign_id`, `actor_id`, `actor_revision`, `decision` (`approve|request_changes|reject`), `reviewer_profile_id`, `note`, `created_at`. Append-only.
- **`character_waivers`**: `id`, `campaign_id`, `profile_id`, `actor_id NULL`, `reason`, `issued_by_profile_id`, `expires_at`, `revoked_at NULL`, `revoked_by_profile_id NULL`, `created_at`.
- **`campaign_members.selected_actor_id`**: a composite foreign key that guarantees it's an actor in the **same campaign**. The server also checks the actor is a PC owned by that member and not retired.
- **Enforcement:** these fields are written only by the submit/review/select/waiver services. They're never accepted in a PATCH body, and the tests try exactly that.

## B-04: Upload intents (G-04)

**Gap.** `API_CONTRACTS.md` leaves upload-intent storage open. `ASSET_STORAGE.md` §7.3 recommends a table.

**Recommendation.** Table **`asset_upload_intents`** as in ASSET_STORAGE §7.3: `id`, `campaign_id`, `created_by_profile_id`, `intended_use`, `kind`, `object_key`, expected size/MIME/hash, `status`, `expires_at`, `confirmed_asset_id NULL`, timestamps and idempotency scope. Upload flow: intent → direct upload to private storage → confirm (the server checks the real file and creates exactly one `assets` row). Expired intents are cleaned up by a job that reports before it deletes.

## B-05: `scene_objects` in Phase 2 (C-07)

**Conflict.** MAP_ENGINE/REALTIME keep Phase 2 "objects layer" items and Phase 3 drawings in `scene_objects`, but `DATABASE_SCHEMA.md` §11 creates that table in **M5**.

**Recommendation.** Create a **simple** `scene_objects` table in Phase 2 (id, campaign, scene, layer, kind, geometry, image asset, visibility, version), and extend it in Phase 5.

## B-06: `game_sessions` table in Phase 2 (C-08)

**Conflict.** `game_sessions` is scheduled for M4, but Phase 2's `game_events.game_session_id` and Phase 3's `dice_rolls.game_session_id` reference it.

**Recommendation.** Create just the **table** in Phase 2, with those references nullable. Scheduling, session UI and notes remain Phase 4.

---

## D-1: DM approval of new characters (OPEN-002)

**Recommendation.** A per-campaign switch, **default OFF**. With it off, a validated character is `ready` and can play. Turn it on to review every new character. This is the `characters.approvalRequired` setting already built in T1.12, so no new setting is needed.

## D-2: Token position convention (NEW-C)

**Recommendation.** Store each token's **center** in grid units, named `positionAnchorVersion = 1`:
- A 1×1 token in cell (2,3) sits at (2.5, 3.5).
- A 2×2 token covering cells 2–3 × 3–4 sits at (3, 4).

The same pure functions snap and convert positions in the browser and on the server, so they can't disagree. No database change is needed.

## D-3: Map secrecy (NEW-D)

**Recommendation.** In Phases 2–3, fog is drawn **over** the map image. A determined player can still open the image file itself, so **anything truly secret should be on spoiler-safe art**, or on a separate scene revealed later. The DM upload screen will say this plainly. Tiled or server-masked secrecy is deferred and can be revisited in Phase 5. Hidden **tokens and objects** are a different matter: they are never sent to players at all (the "canary" leak tests prove this).

## D-4: Seeing other players' sheets (NEW-E)

**Recommendation.**
- Other players and spectators see a **published summary**: name, portrait and a rough health band ("Healthy / Wounded / Critical"), never exact numbers.
- The full sheet is visible to its **owner and the DM**, and to a co-DM with `actor.manage_all`.
- The DM can choose to share more later (Phase 3+).

## L-1: New libraries

- **`pixi.js` 8.x:** the map canvas, already chosen in CLAUDE.md §4. It's loaded only on the play page.
- **`sharp`:** checks uploaded images server-side (real type, dimensions and size limits) before they're accepted.
- Both are widely used and MIT/Apache licensed. Exact versions get pinned in the lockfile when added.

---

## How Phase 2 would be delivered (for your awareness)

Phase 2 is the largest phase, so it would be built in **four demoable milestones**, each with its own tests and a short demo:

1. **2A, Assets and scenes:** private map uploads; create, edit and switch scenes; grid settings.
2. **2B, Live map:** PixiJS canvas, tokens, layers with a DM-only layer, live moves over Socket.IO with saving, reconnect, restart safety and presence.
3. **2C, Characters and the play gate:** the minimum sheet with autosave, submit, optional review, select, waivers, and the rule that nobody plays without an eligible character (checked on page, REST, sockets and reconnect).
4. **2D, Hardening:** a 1 DM + 5 players + spectator browser test, a "one week later" resume, bypass attempts, leak (canary) tests, then the Phase 2 gate with your demo.

After approval, P2-01…P2-09 become task checkboxes `T2.24+` in `TASKS.md`. The existing `T2.01`…`T2.23` keep their IDs.
