# CHARACTER_SHEETS.md — Character Creation, Sheets & Pre-Game Readiness

> **Document version:** 1.0 — implementation specification for Claude / Claude Code  
> **Prepared:** 2026-11-09  
> **Status:** Design only. No UI, migrations, tests, or deployment are claimed to exist.  
> **Reference supplied by project owner:** `Character-Sheet(1).pdf`, a two-page Dungeons & Dragons character sheet (2024). This specification maps its *functional fields*, not its protected typography, branding, ornamental layout, or artwork.  
> **Required delivery order:** Build + verify locally → owner-approved Git push → owner-approved Railway staging → owner-approved Railway production.  
> **Local infrastructure:** local PostgreSQL + private local S3-compatible storage. **Hosted infrastructure (after approval):** Railway PostgreSQL + private Railway Buckets. **No Supabase.**

## 1. Why this file exists

The original product scope already includes editable character sheets in **Phase 3**, and the guided character-creation wizard in **Phase 6**. The owner has added a stronger product requirement: **after a player logs in and joins a campaign, they must create or select a valid character sheet BEFORE participating in live gameplay**, subject to an explicit DM waiver. This is a flow-level requirement, not merely another character-sheet tab.

**Important plan reconciliation:** `PHASES.md` currently begins the full editable-sheet implementation in Phase 3 and places guided creation in Phase 6. To make pre-game creation possible before the map is fully playable, this file proposes a *narrow Phase 2 onboarding slice* without moving the advanced wizard forward. The actual authoritative `PHASES.md`, `TASKS.md`, `MASTER_PLAN.md` and API/schema contracts must be explicitly updated in later **one-file-at-a-time** edits; do not silently treat this document as if those changes have already been applied. Preserve their existing task IDs and phase gates.

### 1.1 Product objectives

1. Each player signs in, joins or selects a campaign, creates or selects a **campaign-owned PC**, and completes the required fields before joining an active game as a participant.
2. The player can save a partially completed sheet, leave, return days later, and resume the same draft; previously accepted progress survives server restart.
3. DM/co-DM can review appropriate sheet information and optionally approve the character; the DM can expressly allow a temporary freeform/unfinished-character override.
4. Players have an editable, readable, responsive sheet before, during, and after sessions, with explicit ownership and field-level editing rules.
5. Rolls, inventory, HP, spell slots, level-ups, and token representation derive from a **single canonical actor state**, never competing browser-only copies.
6. Use the 2024 PDF's field taxonomy as the reference, but stay **edition-neutral by default**. Rules automation is optional; manual edits and DM house rules are first-class.
7. Preserve all existing campaign members, characters, combat history, and sheets when rule toggles or compatible ruleset settings change.

### 1.2 Source-of-truth document boundaries

| File | Authority / integration |
| --- | --- |
| `CLAUDE.md` | Claude conduct, quality gates, owner approvals, no speculative progress |
| `MASTER_PLAN.md` | Selected feature scope and milestone sequencing |
| `PHASES.md`, `TASKS.md` | Authoritative phase/task IDs; future narrow update required for early onboarding |
| `DATABASE_SCHEMA.md` | Canonical PostgreSQL tables, columns, relationships and migration decisions |
| `AUTH_AND_PERMISSIONS.md` | Actor ownership, campaign roles, DM-only protection |
| `API_CONTRACTS.md` | REST request/response patterns and actor CRUD; amendments require separate review |
| `REALTIME_PROTOCOL.md` | Authorized, durable live actor updates and reconnect behavior |
| `GAME_RULES.md` | Campaign-selectable ruleset, ON/OFF/WARN/ENFORCE choices, pack capability detection |
| `MAP_ENGINE.md` | Actors vs. tokens, movement, portraits, in-game sheet panels |
| `ARCHITECTURE.md` | Web/game-api boundaries, Better Auth, Drizzle, Socket.IO, asset access |
| `RAILWAY_DEPLOYMENT.md` | Local-first, Git approval, staged Railway promotion and recovery |

**Conflict handling:** If this design proposes a new field, route, or task not present in the canonical file, flag a *proposed change*, document it in a later targeted revision, and avoid secretly diverging implementations.

## 2. What is on the owner's supplied PDF

The owner supplied a **two-page, blank 2024 character sheet** (not a filled-out character), so this document describes the UI fields that must be supported. The reference does not establish a selected rules edition or permission to rehost official D&D Beyond content.

### 2.1 Page 1 — identity, abilities, defense, attacks, traits

| PDF section | Fields our sheet must support | Canonical storage / handling |
| --- | --- | --- |
| Character header | Character name; background; class; subclass; species; level; XP | `actors.name`, `actors.level`, `actors.experience_points`; remaining fields in versioned `sheet_data.identity` |
| Armor & shields | Armor Class; shield indicator | `actors.armor_class`; equipment/proficiency/shield metadata |
| Vitality | Current HP; max HP; temporary HP | `actors.hp_current`, `actors.hp_max`, `actors.temp_hp` |
| Hit dice | Total/max and spent | `actors.resource_state.hitDice` with declared rule interpretation |
| Death saves | Successes and failures | `actors.resource_state.deathSaves` (player/DM editable per policy) |
| Core metrics | Proficiency bonus; Heroic Inspiration; initiative; speed; size; passive Perception | Derived or explicit override fields in validated `sheet_data`, `resource_state` and `actors.speed` |
| Six abilities | Strength, Dexterity, Constitution, Intelligence, Wisdom, Charisma; each score and modifier | `actors.ability_scores` stores source scores; modifiers are derived where rule module permits; save explicit overrides separately |
| Saves and skills | All 6 saving throws; Athletics; Acrobatics; Sleight of Hand; Stealth; Arcana; History; Investigation; Nature; Religion; Animal Handling; Insight; Medicine; Perception; Survival; Deception; Intimidation; Performance; Persuasion | `actors.skills` or versioned proficiency/override metadata; store trained/expertise and explicit bonuses, **not** only a flat displayed number |
| Attacks | Weapons and damage cantrips: name; attack bonus/DC; damage/type; notes | Attack definitions in `sheet_data.attacks`, cross-linked to items/spells where applicable; prevent dual sources of truth |
| Features | Class features; species traits; feats | `actor_abilities` and/or structured sheet note blocks, without proprietary rules text unless licensed |
| Training | Armor training (light/medium/heavy/shields), weapon training, tool training | Structured proficiency records within `sheet_data.proficiencies` / `actor_abilities`, with manual overrides |

**Page-1 visual note:** The source PDF's groupings are useful to users; design an original, legible layout rather than copying its specific artwork or boxes.

### 2.2 Page 2 — magic, equipment, money, personality

| PDF section | Fields our sheet must support | Canonical storage / handling |
| --- | --- | --- |
| Spellcasting header | Spellcasting ability; spellcasting modifier; spell save DC; spell attack bonus | Validated `sheet_data.spellcasting`, derived when rules support it, manually overridable |
| Spell slots | Levels 1–9, total and expended | `actor_spell_slots` (`current_slots`, `max_slots`), with UI expressing `expended = max - current` and validating ranges |
| Cantrips and spells | Spell level/name/casting time/range; concentration, ritual and required-material flags; notes; known/prepared status | `actor_spells` rows, optional licensed compendium references, non-proprietary user text |
| Appearance | Freeform description | `sheet_data.profile.appearance` |
| Backstory and personality | Notes plus alignment | `sheet_data.profile.backstory`, `personality`, `alignment` |
| Languages | Known languages | `sheet_data.languages` array |
| Equipment | Freeform/equipment list; magic item attunement | `actor_items` (equipment canonical); `attuned` flag/slots and supplemental notes, not duplicate separate item lists |
| Coins | CP, SP, EP, GP, PP | Validated currency balances in `sheet_data.currency` until/if normalized per `DATABASE_SCHEMA.md` commerce conventions; value calculations use exact integer units |

**PDF-specific conditional sections:** A non-spellcaster may not need spell slots. An edition not using Heroic Inspiration or a particular rule term should hide or rename that field based on installed ruleset capabilities while retaining saved information. Players can always open a full manual sheet with all permissible sections if the DM enables it.

### 2.3 Copyright and references

- Treat the owner's PDF as a **field-coverage reference**. Do **not** bundle the original PDF into the shipped application by default, redraw the official sheet's decorative art, include D&D Beyond/Wizards trademarks as app branding, or copy proprietary rules text.
- Build an independent React sheet with a distinct visual design and original icons/layout. Functional labels such as `Armor Class`, `Hit Points` and `Saving Throw` may be used as ordinary field descriptors.
- If future export/import from this PDF is desired, add that as a separately approved feature after reviewing licensing and technical constraints. The source appears to be a **blank layout PDF**, not a pre-filled form; do not assume AcroForm data or reliable automatic extraction.
- Ruleset packs, spells, features, species, and character options must come from properly licensed SRD/homebrew data or player-authored notes, not scraped commercial D&D Beyond accounts.

## 3. User journey — the character-before-game gate

### 3.1 Default player journey

```text
Sign up / log in (Better Auth)
  → accept campaign invitation or select joined campaign
  → fetch my existing campaign PCs
  → one of:
       (a) create new PC from a blank campaign-compatible sheet
       (b) resume a saved draft
       (c) select an existing approved/ready PC
  → complete required sections (autosaved locally to server PostgreSQL)
  → review validation summary
  → click "Mark Character Ready" / "Submit for DM Review"
  → if campaign requires approval: await DM decision
  → select playable PC and enter live map/session
```

**Do not require a sheet before login or before joining a campaign**; sheet ownership and allowed rules depend on authenticated campaign membership. Do not force spectators to create a character. A co-DM joining only to manage the campaign does not require a player PC.

### 3.2 Routing and screens

Suggested UI routes (subject to actual Next.js conventions):

- `/login` — existing Better Auth flow.
- `/campaigns` — list campaigns and invitation onboarding.
- `/campaigns/:id/characters` — owned characters, draft status, "Create character", "Continue", and optional DM review queue.
- `/campaigns/:id/characters/new` — saveable entry wizard/simple sheet. **Phase 2:** basic form; **Phase 6:** upgraded guided creator.
- `/campaigns/:id/characters/:actorId` — full editable sheet with permissions.
- `/campaigns/:id/lobby` — connected players, character readiness, and waiting controls; no hidden DM campaign details.
- `/campaigns/:id/play` — only available to an authorized participant with a selected ready/approved PC, or an explicit audited DM bypass.

The server must enforce the play gate; a client-side redirect by itself is not security or data validation.

### 3.3 Character state machine

Recommended canonical concept: `draft → ready → approved` with optional `changes_requested`, `rejected`, `retired`; `approved` is only required if the campaign setting enables DM review.

| State | Who can cause it | Game entry | Notes |
| --- | --- | --- | --- |
| `draft` | Player or authorized DM | No (unless DM grants explicit bypass) | Incomplete sheet; server autosave is allowed |
| `ready` | Owner player after validation | Yes if approval OFF; otherwise waiting | Submit timestamp, validation/ruleset version |
| `approved` | DM / authorized co-DM reviewer | Yes | Record approver and approval event |
| `changes_requested` | DM / reviewer | No until resubmitted, unless bypass | Explanation visible only to character owner/reviewer |
| `rejected` | DM | No | Retain history; do not destroy draft automatically |
| `retired` | Owner/DM according to policy | No new selection | Preserve historical campaign/encounter associations |

State metadata may initially live in **versioned `actors.sheet_data.creation`** to respect the existing canonical schema. Any new normalized table, constraint, index, or status column must be added by explicit, separately reviewed `DATABASE_SCHEMA.md` amendment and Drizzle migration; no undocumented schema invention.

> **Superseded by Amendment Set 2 (ADR-041/ADR-042, 2026-11-11):** the lifecycle enum is `draft`, `ready`, `pending_review`, `approved`, `changes_requested`, `rejected`, `retired` (review OFF: draft → ready; review ON: draft → pending_review → approved). Status, review and waiver data are **server-only** columns/tables (`actors.creation_status`, `creation_profile`, `submitted_revision`, `character_reviews`, `character_waivers`, `campaign_members.selected_actor_id`) — never stored in player-editable `sheet_data`.

### 3.4 Campaign setup controls (owner DM)

- `characterRequiredBeforePlay` — **ON by default** for players.
- `characterApprovalRequired` — OFF by default unless owner enables it; ON creates DM review queue.
- `characterCreationAllowed` — ON by default; may be restricted to DM-precreated PCs.
- `allowMultiplePlayerCharacters` — ON by default, but **one active controlled PC** per player by default unless DM grants more.
- `minimumCharacterFields` — validated preset and ruleset capability; DM may add required sections, never weaken security checks.
- `allowTemporaryIncompleteCharacterOverride` — OFF by default; if enabled, DM gives a named, scoped, reversible exception with audit reason. Do not allow the player to self-grant it.
- `allowHomebrewAndManualEntries` — ON in freeform, optional in a ruleset pack.
- `requireReviewAfterMajorEdit` — OFF by default; optional for level/species/class changes after approval.

These are **product workflow settings**, not game mechanic rules. Store validated namespaced config under `campaigns.settings` pending a reviewed schema/API amendment, rather than unscoped arbitrary JSON.

### 3.5 Entering a session: server-side check

The game server must verify all of the following on every participant join/reconnect and when switching the selected actor:

1. Authenticated Better Auth identity and active campaign membership.
2. Membership role and the ability to participate (player vs. co-DM/DM vs. spectator).
3. Chosen actor `kind = pc`, same campaign, and owned by that user or explicitly delegated through the canonical permission policy.
4. Creation state is `ready` (approval OFF) or `approved` (approval ON), or a valid audited DM bypass exists.
5. Actor hasn't been deleted/retired/invalidated by a reviewed ruleset change; check relevant character version and campaign readiness revision.
6. A selected actor is associated with the connection/session for gameplay commands, without trusting arbitrary `actorId` supplied later.

Read-only lobby and campaign-safe planning features may remain available while a character is incomplete. **Do not block login, campaign membership, or DM review access simply because a sheet is incomplete.**

## 4. Character creation UX — from basic entry to advanced wizard

### 4.1 Phase 2 — minimal pre-game sheet and readiness

A narrow Phase 2 slice, once `PHASES.md`/`TASKS.md` are formally updated, includes:

- Create/resume an owned character record (actor) in a campaign.
- Name, optional portrait, class/role label, species/ancestry label, background, level and editable ability scores where configured.
- A minimal HP/AC/speed panel to support first map play and token linking.
- Clear draft/ready state, friendly missing-field errors, and secure server-side gate.
- Server-persisted autosave and reload across tabs/browser/server restart, plus one owned active PC selection.
- DM view of readiness and a controlled explicit bypass/approval action.
- Freeform/manual defaults if no licensed ruleset has been selected; do not hard-code 2024 calculation rules.

This early slice is intentionally **not** the complete guided class/race/spell/feat builder and must not delay Phase 2's core map objective.

#### 4.1.1 Phase 2 field set — owner-confirmed 2026-11-11 (T2.01)

The owner's PDF (`reference/Character-Sheet.pdf`, two blank pages) was checked against §2.1/§2.2: every section on it is listed there, with no gaps. From that inventory the Phase 2 sheet edits only these fields. All are entered manually, and nothing is calculated in Phase 2.

| Field | Counts toward "ready" (`tabletop-basic-v1`) | Storage |
| --- | --- | --- |
| Character name | Yes | `actors.name` |
| Class / role (free text) | Yes | `sheet_data.identity.classLabel` |
| Species (free text) | No | `sheet_data.identity.speciesLabel` |
| Background (free text) | No | `sheet_data.identity.backgroundLabel` |
| Level | Yes | `actors.level` |
| Six ability scores (scores only) | Yes | `actors.ability_scores` |
| Current / max HP | Yes | `actors.hp_current`, `actors.hp_max` |
| Temporary HP | No | `actors.temp_hp` |
| Armor Class | Yes | `actors.armor_class` |
| Speed | Yes | `actors.speed` (JSON, e.g. `{ "walk": 30 }`) |
| Size | No | `sheet_data.combat.size` |
| Portrait | No (placeholder until art uploads) | `actors.portrait_asset_id` |
| Appearance (plain text, length-limited) | No | `sheet_data.profile.appearance` |
| Backstory & personality (plain text, length-limited) | No | `sheet_data.profile.backstory` |

- **Default readiness profile:** `tabletop-basic-v1` (§5.2). The DM may switch a campaign to `freeform-minimal-v1`. The optional fields never block readiness.
- **Deliberately deferred to Phase 3:**
  - Calculated fields: initiative and passive Perception. A manual value entered now would become an override that hides the Phase 3 calculation.
  - The rest of Page 1: subclass, XP, hit dice, death saves, proficiency bonus, Heroic Inspiration, saves, skills, attacks, features, traits, feats, training.
  - All of Page 2 except appearance and backstory.
- **Known doc mismatches for T2.02** (not changed here):
  - §6.2 shows readiness under `sheet_data.creation`. The implemented schema (ADR-042) uses server-only columns: `creation_status`, `creation_profile`, `submitted_revision`.
  - `actors.speed` is JSON, not a single number.

### 4.2 Phase 3 — complete editable digital sheet

Implement all page-1 and page-2 functional sections listed in §2 and connect to existing authoritative actor, inventory, spell, currency, and resource storage. Add:

- Sheet navigation with logical tabs/sections (not copyrighted PDF layout): **Overview · Abilities & Skills · Combat · Features · Spells · Inventory · Story**.
- Numeric, enum, checkbox, list, and rich-text controls with validation and accessibility labels.
- Automatic calculations **only** where the selected enabled rules module provides them; manual overrides remain visible, reversible, and audited.
- Save-on-change with explicit "Saved" / "Saving" / "Conflict" status; do not claim saving before server acknowledgement.
- Player-safe sharing summaries; hide secret DM/NPC and player-private fields from others.
- Dice/attack/skill/saving-throw action buttons that call the server and respect public/private/DM-only roll modes.
- In-game compact sheet drawer; no need to leave battle map to view HP, ability modifiers, spell slots, or conditions.

### 4.3 Phase 6 — guided character wizard

Upgrade the same storage model with an optional ruleset-aware, step-by-step wizard:

1. Campaign ruleset / mode and starting level.
2. Character identity, portrait, and concept.
3. Species/ancestry and background options supported by installed licensed pack.
4. Class/subclass and associated option picks **where legally available**, otherwise manual entry.
5. Ability scores with chosen generation policy (manual, standard array, point buy, rolled) **only if implemented and enabled**.
6. Skills, saves, proficiencies, features, and feats.
7. Starting equipment, money, and spells, where supported.
8. Backstory, personality, appearance and languages.
9. Review, correct warnings, choose manual overrides, and submit for readiness/approval.

Wizard steps are skippable if the DM allows freeform play; the complete manual sheet remains accessible. **Do not discard an existing draft when a new wizard version ships.**

## 5. Validation, formulas and rule toggle integration

### 5.1 Validation philosophy

- **Always enforce:** types, numeric safety bounds, membership/ownership, resource non-negativity, campaign isolation, known section keys, conflict/version handling, sanitized rich text and validated asset IDs. Security cannot be toggled OFF.
- **Rule-enabled:** ability modifiers, proficiency bonus, armor class formulas, initiative, spell DC, spell slot use, encumbrance, leveling requirements, concentration, hit dice and death saves. Respect `GAME_RULES.md` toggles and installed pack capability.
- **Rule-disabled:** accept valid manual values and display them without trying to force 2024/2014 defaults. Distinguish `computed`, `manual` and `override` sources in the view model.
- **Warn mode:** show the rule issue and allow a permitted user or DM to continue; do not silently enforce.
- **Enforce mode:** block a violating state change only when the rule module exists, is enabled, and applies to that actor/campaign.

### 5.2 Minimum completeness profiles

Define explicit versioned profiles instead of a one-off `isCharacterComplete` boolean:

- `freeform-minimal-v1` — character name, campaign owner, actor kind, and valid selected PC; all six ability values may be optional if the DM intentionally enables this profile.
- `tabletop-basic-v1` — name, level, six ability scores, HP maximum/current, AC, speed, and a class-or-role label. Source ruleset may refine required entries.
- `ruleset-pack-v1` — schema-aware requirements declared by an installed licensed pack, including class options/spells when relevant.

**Default suggested profile for this project:** `tabletop-basic-v1`, with a DM-selectable `freeform-minimal-v1` override per campaign. Complete sheets remain available even if not every spell, feature, or backstory field is filled in. Do not require irrelevant spellcasting fields from characters who cannot cast spells.

### 5.3 Calculations and examples (not hard-coded global law)

Where a compatible selected rule module explicitly supplies the relevant convention, the client may display derived examples such as:

```ts
interface CalculationResult<T> {
  value: T;
  source: "ruleset" | "manual" | "override";
  rulesetVersion?: string;
  canOverride: boolean;
  warning?: string;
}

// Illustrative only; call the chosen ruleset module in production.
function abilityModifierExample(score: number) {
  return Math.floor((score - 10) / 2);
}
```

Do **not** make this example a universal mandatory formula. 2014, 2024, freeform, and house-rule packs may use different defaults or available fields. Do not assume a subclass must be selected at level 1. For spell slots, the canonical table stores remaining/current values even if the sheet displays total/expended.

### 5.4 Optional character-sheet gameplay toggles

Use validated settings integrated with `GAME_RULES.md`, such as:

| Option | Enabled behavior | Disabled behavior |
| --- | --- | --- |
| Derived modifiers | Calculate supported bonuses | Allow manual fields and labels |
| Enforce character creation legality | Block incompatible ruleset selections | Accept documented homebrew/freeform entries |
| Enforce spell preparation/slots | Validate known/prepared and resources | Track manually without blocking use |
| Enforce attunement limit | Apply pack-defined limit | Allow manual attunement entries |
| Encumbrance checks | Compute against pack formula | Show inventory with no weight gate |
| Require level-up choices | Validate pack-required selections | Permit DM/manual advancement |
| Automate death-save counters | Apply pack-supported transitions | Players/DM edit counters manually |
| Auto HP effects | Apply valid server-side changes | Manual HP edits still persist |

Turning a rule OFF must **never erase saved spells, features, proficiencies, or equipment**. Record old and new configurations in audited events as described by `GAME_RULES.md`.

## 6. Data model and ownership mapping

### 6.1 Existing canonical tables (DO NOT redefine here)

- `actors`: owns the persistent PC sheet. Required columns already planned: `campaign_id`, `owner_profile_id`, `kind`, `name`, `level`, `experience_points`, `hp_current`, `hp_max`, `temp_hp`, `armor_class`, `speed`, `ability_scores`, `skills`, `sheet_data`, `resource_state`, `version`, `ruleset_id`, `portrait_asset_id`.
- `actor_abilities`: class features, feats, traits, and abilities.
- `actor_items`: equipment, quantities, cost, equipped/attuned state.
- `actor_spells` and `actor_spell_slots`: spell entries and resource usage.
- `actor_conditions`: tracked conditions.
- `actor_level_history`: later leveling progression.
- `tokens`: per-scene visual placement; references `actors.id`, does not duplicate sheet state.
- `campaigns`, `campaign_members`, `campaign_state`, `game_sessions`: scope, role, campaign settings and session state.
- `assets`: portraits and token art metadata; file bytes live in a private bucket.
- `game_events` and current versioned state: historical provenance and durable updates per existing schema/protocol.

For a field already supported by a normalized table (`actor_items`, `actor_spells`, `actor_spell_slots`), **do not also independently edit a JSON copy**. Any JSON in `sheet_data` should contain form layout/prose/extra custom values or references only.

### 6.2 Recommended versioned `actors.sheet_data` slice

> **Corrected by T2.02 (2026-11-11):**
> - The `creation` block below is **not used**. Readiness lives in server-only columns and tables (ADR-042).
> - `actors.speed` is JSON (`{walk, fly, swim, climb, burrow}`).
> - The Phase 2 editable fields, bounds and routes are in `API_CONTRACTS.md` §8.0. In Phase 2, `sheet_data` holds `identity`, `combat.size` and `profile.appearance/backstory`.
> - The rest of this example is the Phase 3 direction.

Proposed structure, to be aligned with `DATABASE_SCHEMA.md` before implementation:

```json
{
  "schemaVersion": 1,
  "identity": {
    "classLabel": "Fighter",
    "subclassLabel": null,
    "speciesLabel": "Human",
    "backgroundLabel": "Guard"
  },
  "creation": {
    "status": "draft",
    "completenessProfile": "tabletop-basic-v1",
    "validationRevision": 1,
    "rulesetVersionAtSubmission": null,
    "submittedAt": null,
    "approvedAt": null,
    "approvedByProfileId": null,
    "reviewNotes": null
  },
  "profile": {
    "appearance": "",
    "personality": "",
    "backstory": "",
    "alignment": ""
  },
  "languages": [],
  "proficiencies": {
    "armor": [],
    "weapons": [],
    "tools": [],
    "savingThrows": [],
    "skills": []
  },
  "combat": {
    "initiativeOverride": null,
    "passivePerceptionOverride": null,
    "size": "Medium",
    "attacks": []
  },
  "spellcasting": {
    "ability": null,
    "modifierOverride": null,
    "spellSaveDcOverride": null,
    "spellAttackBonusOverride": null
  },
  "currency": {
    "cp": 0,
    "sp": 0,
    "ep": 0,
    "gp": 0,
    "pp": 0
  },
  "customSections": []
}
```

**Illustrative example only:** all labels/defaults are placeholders, not user facts, not official 2024 required values, and not a live database insertion. Avoid manually stamping server-controlled reviewer/approval IDs into client-provided JSON. Sensitive audit metadata must be changed only by trusted server actions. Prefer structured, ruleset-scoped custom keys for additions.

### 6.3 Suggested `resource_state` categories

```json
{
  "hitDice": [{ "die": "d10", "max": 1, "spent": 0 }],
  "deathSaves": { "successes": 0, "failures": 0 },
  "heroicInspiration": false,
  "customResources": []
}
```

Use numeric/boolean bounded validation. These are **examples**, not grounds to require heroic inspiration or `d10` for every character. Spell slots remain in the dedicated `actor_spell_slots` table.

### 6.4 Ownership, privacy, and concurrency

1. Actor owner is derived from session and membership; clients **cannot** set `owner_profile_id` to another player.
2. Only a player who owns a PC or has an explicit scoped delegation may edit it; DM/co-DM access follows the permission matrix; spectators are read-only where authorized.
3. A player's full private sheet is never returned to unrelated campaigns or other players by default. Expose player-safe summaries with a distinct DTO.
4. DM-owned NPC/monster entries must never leak via sheet autocomplete, compendium search, asset URLs, actor lists or socket snapshots.
5. Every edit carries an expected `actors.version`/`If-Match`; concurrent updates return conflict details instead of last-write-wins overwriting a newer sheet.
6. Readiness and approvals are **server-side transitions** in transactions with audit events. A user cannot forge an `approved` state in their draft payload.
7. New/switching actors must be checked against the campaign, not merely the user’s global ID.
8. Server side constraints protect HP ranges, nonnegative coins/quantities, spell-slot ranges, bounded string lengths, and sane dice notation; house rules should adjust validations only when safe.

### 6.5 Autosave and updates

- Use a short client debounce for ordinary text edits, but **persist via REST to local PostgreSQL**; display saving status based on server response.
- Stage incoming changes through validated narrow patch shapes, not arbitrary `JSONB` overwrites. Merge only the allowed section in the database transaction.
- Combat-triggered changes (HP, conditions, spell slots, reactions) go through the authoritative game API/Socket.IO command path per `REALTIME_PROTOCOL.md`; the sheet receives a sanitized refreshed state, not another conflicting write.
- Before marking ready, flush pending edits, validate the persisted snapshot, record readiness state and revision, and return authoritative result.
- On reconnect, reauthenticate, get authorized latest actor revision and game snapshot; reconcile pending unsent edits without silently overwriting accepted changes.
- No reliance on browser localStorage as sole persistence. Optional temporary unsaved-edit recovery must be privacy-aware and must not pretend to be durable server saving.

## 7. REST and realtime contracts — integration proposal

**Existing routes** in `API_CONTRACTS.md` include actor creation/list/get/update. Extend them *in a separately approved API_CONTRACTS.md edit* with the exact route shapes below or equivalent names consistent with existing conventions. Do not implement undocumented endpoint aliases.

| Suggested method/route | Purpose | Authorization |
| --- | --- | --- |
| `GET /api/campaigns/:id/actors?kind=pc` | Get only visible PCs; owner includes full own draft summaries | Campaign member, visibility filtered |
| `POST /api/campaigns/:id/actors` | Create PC draft under signed-in owner | Player with create grant or DM |
| `GET /api/campaigns/:id/actors/:actorId` | Load current authorized sheet | Owner or delegated DM; redacted viewer DTO otherwise |
| `PATCH /api/campaigns/:id/actors/:actorId` | Update specific allowed sheet fields with `If-Match` | Owner/delegated DM, version check |
| **Proposed:** `POST /api/campaigns/:id/actors/:actorId/submit` | Flush and validate readiness | Owner with campaign membership |
| **Proposed:** `POST /api/campaigns/:id/actors/:actorId/review` | Approve/request changes/reject with reason | DM / authorized co-DM |
| **Proposed:** `POST /api/campaigns/:id/actors/:actorId/select` | Choose player's active PC; enforce readiness | Authenticated owner/member |
| **Proposed:** `GET /api/campaigns/:id/character-readiness` | Safe campaign lobby status | DM full; player own and public-ready aggregate only |
| **Proposed:** `POST /api/campaigns/:id/actors/:actorId/bypass` | DM override with reason/expiry | Owner DM; explicit audit |

**Socket.IO** remains authoritative for combat updates and multi-user state sync, not routine text entry. If readiness changes are broadcast, send **minimal member-safe events** (e.g. ready boolean and display name only to allowed users); do not broadcast entire sheets, review messages, private stats, or DM notes.

> **Amendment Set 2 (ADR-040, ADR-049):** the "Proposed" routes above are accepted for Phase 2; `…/bypass` becomes `POST/DELETE …/waivers`. Other players and spectators see only a published summary of a PC (name, portrait, health band); the full sheet is owner + DM (+ co-DM with `actor.manage_all`).

### 7.1 Example submit request / response (proposal)

```json
{
  "expectedActorVersion": 18,
  "completenessProfile": "tabletop-basic-v1"
}
```

```json
{
  "actorId": "00000000-0000-4000-8000-000000000001",
  "status": "ready",
  "approvalRequired": false,
  "canEnterGame": true,
  "actorVersion": 19,
  "warnings": []
}
```

**Examples are fictitious contract sketches, not endpoints known to exist.** Validate actor ownership, campaign settings, feature availability and rule set on the server; never trust a client assertion like `canEnterGame`.

## 8. DM dashboard and player dashboard

### 8.1 Player view

- After choosing a campaign, prominently show **"Your Character"** with: `Not started`, `Draft`, `Ready`, `Awaiting DM approval`, or `Approved`.
- "Continue Character Sheet" saves the player's draft and returns to the correct tab.
- "Join Game" disabled with a precise explanation until server confirms readiness, except where the DM deliberately authorizes a bypass.
- Active character can be opened in the map as a drawer; portrait/HP/proficiencies and prepared spells are quick-access but not editable by another player.
- For beginner players, explain required inputs in plain language and allow **manual / I don't know yet** only where campaign completeness policy permits it.
- Respect keyboard navigation, screen readers, sufficient contrast, reduced motion, responsive widths and draft recovery cues.

### 8.2 DM and co-DM view

- Campaign setup → Character Requirements with toggles and validation profile selector.
- Player Roster showing joined / not started / draft / ready / awaiting approval / approved / overridden.
- Review an owned player's sheet; optionally leave actionable feedback or approve.
- Create pregenerated PCs for players, then explicitly assign/reassign ownership through a permission-checked transfer; no silent reassignment.
- Allow temporary participation via named, time-limited, logged waiver without exposing DM-only content.
- DM controls for field locks/manual edits follow `AUTH_AND_PERMISSIONS.md`; don't make one indiscriminate `canEditAll` flag.

## 9. Character sheets during active sessions

- One actor may have zero or more scene tokens, but they all display the same **actor HP and conditions**; token position and vision are token-specific.
- The owner can roll an authorized attack, ability check, save or skill from the sheet. The game server performs dice/roll visibility handling and records result as permitted; browser cannot invent official rolls.
- HP, temp HP, death saves, hit dice, spell slots, equipped/attuned items, features and conditions update after accepted server commands.
- If a rule is OFF, the sheet shows manual fields rather than hiding or deleting underlying character data.
- In the middle of a session, important identity/level changes may trigger review if the DM enabled the relevant setting. Routine HP/inventory edits should not unnecessarily block gameplay.
- Reconnect returns the last committed actor state and active campaign/session pointers; clients resolve optimistic edits against authoritative versions.
- Session history displays recorded changes where authorized; never reconstruct secret DM dice or hidden actor state for unauthorized clients.

## 10. Phased implementation and required follow-up document edits

| Phase | Character-sheet deliverable | Pass condition |
| --- | --- | --- |
| **0** | Typed actor schema interface, local PostgreSQL migrations aligned with canonical plan; no advanced UI | Clean local migration/seed/test smoke passes |
| **1** | Secure invite/role flow and campaign settings placeholders | Player can join; no sheet or private data leaks |
| **2 — proposed narrow amendment** | Create/resume draft, edit minimum fields, character readiness, secure game-entry gate, optional DM override, portrait placeholder | Player blocked from participating without ready/approved PC; completed sheet survives restart; DM waiver auditable |
| **3** | Full PDF field coverage in original UI; skills/attacks/spells/inventory/coins; sheet-backed dice/combat | All section updates persist and correctly sync in multiplayer |
| **4** | Integrate with session/quest/journal flows and roster feedback | No data loss across session transitions |
| **5** | Sheet-based vision/size/speed fields connect with advanced maps and configurable rules | View/permission and movement tests pass |
| **6** | Guided pack-aware creator, leveling and advancement, licensed compendium choices, companions | Legal options, versioned ruleset data, safe migration of existing drafts |
| **7** | UI accessibility, responsive polish, performance and convenience | Accessibility/performance regression suite passes |
| **8** | Full local game-night rehearsal → **owner-approved Git push → Railway staging → production** | Character readiness, save/reload, private fields and cross-env migrations verified |

**Explicit follow-up edits (separate future requests):**

1. `PHASES.md`: Insert scoped pre-game character onboarding into Phase 2 and reflect dependencies; keep Phase 3 complete sheet and Phase 6 advanced wizard.
2. `TASKS.md`: Add detailed Phase 2 readiness work with stable IDs and preserved existing tasks; do not mark done before tests.
3. `MASTER_PLAN.md`: Add "player character required before gameplay" user journey/acceptance requirement without deleting features.
4. `API_CONTRACTS.md`: Review and formalize submit/review/select/readiness/waiver endpoints or agreed equivalents.
5. `DATABASE_SCHEMA.md`: Decide whether versioned `sheet_data.creation` is sufficient or introduce dedicated normalized statuses, approvals, exceptions and selection records; do not silently change tables.
6. `AUTH_AND_PERMISSIONS.md`, `REALTIME_PROTOCOL.md`, `GAME_RULES.md`: Add small, explicit cross-references only if a concrete contradiction is discovered.

**Only create/edit this `CHARACTER_SHEETS.md` in the current file-generation task.** Do not change other project Markdown documents without the owner's next instruction.

## 11. Acceptance tests Claude must run locally

### 11.1 Onboarding and persistence

- [ ] New player registers and accepts invite, sees a clear "Create Character" next step.
- [ ] Without a selected ready PC, player cannot enter the active game through UI, direct URL, REST API, or Socket.IO join.
- [ ] Draft can be partially completed, saved, browser closed, and resumed with fields identical.
- [ ] After local API and local PostgreSQL restart, draft and approved sheet reload correctly.
- [ ] Required-field validation is based on the selected completeness profile and version; missing fields return actionable errors.
- [ ] Player submits a valid character, sees server-confirmed Ready status, and joins when approval is OFF.
- [ ] With approval ON, submitting enters awaiting-review state and cannot bypass review unaided.
- [ ] DM requests edits; player corrects and resubmits; approval then grants play access.
- [ ] Explicit DM waiver works only for named character/user/campaign with reason, scope, and expiry/revocation; it is audit logged.
- [ ] Spectator can join a permitted spectator view without creating a PC; no hidden character material leaks.

### 11.2 Sheet-field coverage (owner PDF)

- [ ] Every page-1 field category in §2.1 is editable or safely derived; proficiencies and saving throws are represented without losing source/override state.
- [ ] Every page-2 field category in §2.2 is supported; spell slots 1–9 are conditional on capability; no spell slots required for non-spellcasters.
- [ ] All 18 named skills, 6 ability scores, and 6 saving throws are present and correctly named.
- [ ] Hit point, temporary HP, hit dice, death saves, inspiration and currency values validate under the relevant mode.
- [ ] Equip, unequip, attune and inventory transfers use canonical item records, not contradictory JSON arrays.
- [ ] Spell known/prepared toggles and slot changes persist, with licensed compendium references where available.
- [ ] User portrait upload goes to private local object store; access expires and is scoped to campaign permissions.
- [ ] Responsive mobile-width sheet, keyboard navigation and screen reader labels work without the PDF artwork.

### 11.3 Authorization, rules and concurrency

- [ ] Player A cannot get/edit/submit/approve Player B's private sheet by changing URL, actor ID or socket payload.
- [ ] A user in Campaign A cannot access any actor in Campaign B even if the actor UUID is known.
- [ ] Co-DM only sees/edits sheets covered by explicit policy; spectators cannot mutate anything.
- [ ] Player cannot self-approve, assign an arbitrary owner, or grant an incomplete-sheet bypass via manipulated JSON.
- [ ] Rules OFF/WARN/ENFORCE produce the expected validation behavior; toggling OFF does not destroy character values.
- [ ] Freeform/no-ruleset campaigns work without assuming 2024 class/spell or feat legality.
- [ ] Concurrent browser edit of same actor yields a clean conflict and safe recovery, not lost writes.
- [ ] Two simultaneous submit/review requests do not create inconsistent statuses or duplicate audit events.
- [ ] Game state and character values reconcile after disconnect/reconnect and restart.
- [ ] No copied Wizards/D&D Beyond artwork, trademarks-as-branding, PDF assets or unlicensed rulebook content appear in distributed UI bundles.

### 11.4 Deployment gate

- [ ] Feature suite passes with disposable local PostgreSQL and private local S3-compatible storage first.
- [ ] No automatic remote Git push, Railway provisioning or deployment happens during Phases 0–7.
- [ ] After explicit owner approval, identical Drizzle migrations run safely in separate Railway staging and production databases; no local test points at production.
- [ ] Staging data/asset restore verified before promoting; final rollout follows `RAILWAY_DEPLOYMENT.md`.

## 12. Definition of done

Claude may mark the character-sheet feature complete only when:

1. A newly invited player **must create/select and submit a ready character before participating in live play**, unless the DM grants a scoped waiver.
2. The player's entire digital sheet matches the owner's two-page PDF **functionally**, with an independent, accessible interface.
3. Every accepted edit persists to PostgreSQL, survives restart, and is permission-safe.
4. Gameplay updates correctly modify the same actor state used by the sheet and tokens; reconnects are consistent.
5. Rules are configurable by the DM without compromising basic safety, ownership or stored character data.
6. All relevant local acceptance tests pass and evidence is recorded in `TASKS.md` at the appropriate phase.
7. No Git push, Railway staging, or Railway production occurs without explicit approval.

**Future note:** This file is intended to be packaged alongside all existing project Markdown files in the final ZIP. Its creation does not create the ZIP or modify any other project file.
