# GAME_RULES.md — Configurable D&D-Style Rules Engine & House Rules

> **Document version:** 1.0 — technical specification; no implementation claimed  
> **Prepared:** 2026-11-09  
> **For:** Claude Code — custom multiplayer virtual tabletop (VTT)  
> **Primary decision:** The Dungeon Master (DM) can **turn individual gameplay rules ON or OFF**, choose an automation mode, and save different configurations for different campaigns.  
> **Edition decision:** **SRD 5.2.1 is the default rules pack** (ADR-052, 2026-11-11; CC-BY-4.0). Freeform/`manual-core` remains selectable. Sections below still describe the edition-neutral framework; the `srd-5.2.1` specifics are written into this file when P3-10 starts.  
> **Development order:** Fully build/test on local machine with local PostgreSQL and local private S3-compatible storage → owner-approved Git push → owner-approved Railway staging → owner-approved Railway production.  
> **Provider constraint:** Railway is the eventual hosting, PostgreSQL and private object-storage provider; **no Supabase**.  
> **Status:** Design only; do not mark milestones, integrations, or tests complete by creating this file.

## 1. Purpose and document authority

Define an **edition-aware, opt-in, modular, server-authoritative** rules engine that powers D&D-style character creation, dice, movement, combat, spells, leveling, creatures, and encounter estimates **without forcing a particular playing style**. A DM may run a traditional rules-driven session, a rules-light story, or a freeform tabletop in the same platform. Rule automation must help, never make manual DM decisions impossible.

**Read this with the existing project files, in their established precedence:**

| Existing document | Contract we must honor |
|---|---|
| [`CLAUDE.md`](./CLAUDE.md) | Claude execution discipline, approvals, scope, source-of-truth hierarchy |
| [`MASTER_PLAN.md`](./MASTER_PLAN.md) | User-selected features, milestones M0–M8, versioned rulesets |
| [`PHASES.md`](./PHASES.md) and [`TASKS.md`](./TASKS.md) | Phase 0–8 order, currently active Phase 0, testing gates |
| [`DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md) | Exact existing tables/relations, migrations, optimistic versions |
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | `packages/game-engine`, server boundaries, actor/ruleset architecture |
| [`AUTH_AND_PERMISSIONS.md`](./AUTH_AND_PERMISSIONS.md) | Permissions: DM, co-DM, player, spectator; non-bypassable secrecy |
| [`REALTIME_PROTOCOL.md`](./REALTIME_PROTOCOL.md) | Canonical Socket.IO event model, commit-before-broadcast, projections |
| [`API_CONTRACTS.md`](./API_CONTRACTS.md) | Canonical REST routes, auth, schemas, conditional updates |
| [`MAP_ENGINE.md`](./MAP_ENGINE.md) | PixiJS map, geometry, fog, grids, wall/lighting and AoE phases |
| [`RAILWAY_DEPLOYMENT.md`](./RAILWAY_DEPLOYMENT.md) | Local-first environments, Git/Railway approval gates |

**This file owns game-rule semantics and toggle resolution, not database schema, REST route namespaces, or existing Socket.IO command names.** If a new endpoint, message, table, or column is required, propose an explicitly reviewed coordinated update to the owner documents when that feature's phase begins. Do **not** quietly modify the other 11 Markdown files or existing database schema in this file's creation task.

### 1.1 Immutable principles

1. **All gameplay enforcement is configurable; all platform security is mandatory.** A DM can switch off attack-roll automation, turn restrictions, encumbrance, spell-slot consumption, etc. A DM cannot switch off authentication, access-control checks, tenant isolation, dice integrity for server-authoritative rolls, rate limits, validation, privacy projections, transactional saves or backups.
2. **OFF means the game stays usable.** Show and manually edit the underlying facts; do not lock players out of rolling, moving, chatting, or maintaining character sheets merely because a rule is disabled.
3. **DM owns the campaign settings.** Co-DM can configure only with a specific administrative grant; players may inspect only the approved, non-secret configuration and can never write it. Spectators are read-only.
4. **Versioned and reproducible.** Store a ruleset identifier/version, resolved toggle settings, effective revision for each accepted action, and any manual override reason where appropriate.
5. **Server validates actions and effects.** UI hints are helpful, but client-side calculators, 3D dice, PixiJS hit tests, or sheet formulas never determine authoritative outcomes.
6. **Never assume an edition.** The initial foundation must support a `NULL` `campaigns.ruleset_id`, freeform manual play, and later installable licensed ruleset definitions.
7. **Preserve weeks-long campaigns.** A rules change cannot silently overwrite HP, class features, spell slots, progression, inventory, an active encounter, fog or existing rolled outcomes.
8. **No unsafe user-written code.** House rules use bounded typed settings and a safe formula grammar or a curated rules module. Do not evaluate arbitrary JavaScript, SQL, shell commands, or untrusted plugins.

## 2. Experience: how the DM turns rules on/off

Add a **Campaign Settings → Game Rules** dashboard (not yet implemented) with:

- A **Ruleset** chooser: **Freeform (no edition)**, or a separately installed licensed edition pack (`srd-5.1`, `srd-5.2.1`, homebrew pack, etc.). Display source, license/attribution, version and known limitations. An edition does **not** turn all automation on automatically.
- A **Preset** chooser: **Freeform**, **Rules-Light**, **Standard**, **Strict**, **Custom**. The latter four are *configuration presets*, not promises of official D&D rules compliance until an edition pack is selected and tested.
- Category tabs: Dice, Combat & Turns, Movement, Damage/Conditions, Spellcasting, Character Sheets, Advancement, Equipment/Economy, Encounters, and Optional Map Rule Interactions.
- Every rule displays a switch **ON/OFF**, short explanation, edition support, any dependencies/conflicts, effective scope, and whether ON will `advisory` warn or `enforced` block/automate. Keep an **Automation** control separate from the simple switch when relevant.
- **Preview changes**, a list of conflicts/dependencies, who is affected, optional *defer until the current encounter ends*, **Save**, and **Restore Previous Settings** (via authorized compensating change, not tampering with event history).
- A player's **Rules Summary** showing only published settings, e.g. “Encumbrance OFF”, “Spell slot tracking ON”, without private DM notes or GM-only house rule notes.
- Accessible keyboard-controlled switches, plain-language help, and confirmation for changes that affect an active combat or character progression.

**Minimum behavior:** The DM can set **Encumbrance OFF** without losing item weights, and set **Turn-order enforcement OFF** while retaining the initiative tracker and manual Next Turn button. Different campaigns owned by the same DM keep independent preferences across restarts.

### 2.1 Toggle states, separate from enforcement

| Effective state | Meaning | Example |
|---|---|---|
| `enabled: false` | Rule is not applied; related fields stay editable and visible. Security still enforced. | Movement allowance does not reject a token drag. |
| `enabled: true, mode: "advisory"` | Server computes/checks when possible and **warns**, but authorized action can proceed. | DM/player sees “This exceeds 30 ft.”; movement can be accepted with a recorded warning. |
| `enabled: true, mode: "enforced"` | Server applies the rule and rejects/adjusts noncompliant actions according to its defined policy. | Enforce available movement allowance; prevent overspending spell slots. |

Some switches are binary-only (`enabled` without `mode`), e.g. whether to display an optional combat countdown. Modules must explicitly declare supported modes. Disabling a rule is never a shortcut to disable its security checks, visibility checks or persistence.

### 2.2 Starter presets (proposed defaults, not edition mechanics)

| Preset | Experience | Suggested automation defaults |
|---|---|---|
| **Freeform** | Run a tabletop with almost no mandatory math. | Dice/manual HP available; rules OFF; DM may manually advance turns. **Default until edition selected.** |
| **Rules-Light** | Some helpers without getting in the way. | Initiative tracker ON; attack/save hints advisory; spell-slot and movement warnings advisory; encumbrance OFF. |
| **Standard** | Most edition-supported checks automated. | Validated dice, turn and resource checks enforced where supported; hidden rolls still protected. |
| **Strict** | Strong guardrails for tables that want them. | Turn/movement, resource spending, supported conditions enforced; all unsupported edition-specific rules flagged rather than invented. |
| **Custom** | DM sets every available rule independently. | Persist individual selections; distinguish manually changed settings from preset-inherited settings. |

Preset switching is a **reviewed bulk change**, not a reset of character or encounter facts. Only the owner/authorized co-DM may apply it, using an expected revision. Warn for unresolved feature dependencies and unsupported rules.

## 3. Scope, precedence, and ruleset selection

Resolution order for a gameplay action:

1. **Platform invariants**: login, active campaign membership, actor ownership, secret-data permissions, input limits, integrity, rate limits, access to scene/encounter. **Always apply.**
2. **Ruleset capability**: installed `rulesets` row + immutable versioned definition. `NULL` means manual/freeform edition-neutral mode.
3. **Campaign settings**: `campaigns.settings.rulesEngine` is the main persisted source for ON/OFF values and preset.
4. **Optional encounter-specific overrides**: only for rules explicitly marked `allowEncounterOverride`; persist in existing `encounters.settings.rulesEngineOverrides`. DM-only permission and audit required. Must **not** override security or change campaign's selected edition.
5. **Rule capability/default**: module-declared default for the selected pack, but the campaign's explicit choice wins when compatible. If unsupported/unavailable, report `unsupported`, not a fake answer.
6. **DM manual adjudication**: explicit authorized override command or manual edit, recording source/reason, never a forged client-computed outcome. Overrides cannot access secret data without authorization.

**Player-wide preferences** (map quality, animation, display units, reduced motion) are presentation settings in `profiles.preferences`; they do not override authoritative game mechanics. **Scene-level rules** (grid geometry, scale, movement units) belong in `scenes`/map settings, and must resolve through shared `MAP_ENGINE.md` conventions. A scene may have optional ruleset-compatible environment modifiers, but its camera/grid alignment is not a campaign rule toggle.

Changing an installed ruleset pack, particularly between 2014- and 2024-style mechanics, is a **separate, reviewed migration operation**, not an innocuous preset switch. Preserve legacy actor data and snapshots; preview feature/resource conversions; ask the owner/DM to confirm after tests. Never mutate existing campaigns when a shared pack is updated.

## 4. Extensible rule registry

Implement typed declarations in `packages/game-engine`. The **registry** is code-reviewed, deterministic, serializable, and keyed by stable rule IDs. It does **not** contain UI text or executable logic fetched unsafely from user content.

```ts
export type RuleMode = "advisory" | "enforced";
export type RuleState = {
  enabled: boolean;
  mode?: RuleMode;
  params?: Record<string, unknown>;
};

export type RuleDefinition = {
  key: string;                    // stable, namespaced key e.g. "combat.turnOrder"
  category: string;
  description: string;
  supportedModes: readonly RuleMode[];
  defaultState: RuleState;
  supportedRulesetTags?: readonly string[];
  dependencies?: readonly string[];
  conflicts?: readonly string[];
  allowEncounterOverride: boolean;
  settingsSchemaVersion: number;
  // Params are validated with a typed allowlist/Zod schema supplied by code.
};

export type ResolvedRule = {
  key: string;
  state: RuleState;
  source: "encounter" | "campaign" | "preset" | "ruleset" | "fallback";
  supported: boolean;
  notes?: string[];
};
```

- Unknown rule IDs/versions or invalid parameter shapes must **reject updates**. At read time, unknown legacy keys are quarantined/warned, not executed. Handle missing installed modules without silently changing enabled behavior.
- Each mechanical module has pure testable calculators (`validateAction`, `preview`, `apply`) and a registered capability. A rule may require another (e.g. reaction spending requires a compatible action economy module). Validate dependencies with actionable error messages before saving.
- Use deterministic calculators for checks and fixed random inputs for test cases. **Only the server-authoritative dice service** chooses actual random outcomes.
- A rule ON in `advisory` must not mutate resources implicitly. A rule OFF must not deduct, expire, or block due to that rule. Explicit manual actions remain allowed with normal ownership/role validation.
- Avoid one giant `if (edition === "5e")` switch. Use ruleset definitions plus keyed modules and documented capability checks.

## 5. Toggle catalog — selected and planned capabilities

The following keys are a **proposed rule-setting registry**, not a declaration that these rules have been coded. The user can independently toggle items in a campaign once implemented. `M3`, `M5`, `M6` denote the milestone in `MASTER_PLAN.md`/`PHASES.md`. At M3, support edition-neutral primitives plus selected manual/advisory behavior; only implement edition-specific enforced behavior after the owner chooses and licenses the pack.

### 5.1 Dice and checks (M3)

| Rule ID | Default freeform | If enabled | If disabled |
|---|---|---|---|
| `dice.modifiers` | OFF | Apply authorized attack/check/save modifiers from selected pack or approved custom data. | Roll raw dice or manually enter a modifier. |
| `dice.advantage` | OFF | Compute selected-edition advantage/disadvantage behavior where supported. | Ordinary requested rolls remain usable. |
| `dice.criticalSuccess` | OFF | Apply versioned critical success behavior to supported actions. | No automatic critical outcome; DM adjudicates. |
| `dice.criticalFailure` | OFF | Apply selected-version natural-failure behavior when actually supported. | Do not impose special failure. |
| `checks.autoResolve` | OFF | Optional compare against target/DC with visibility policy. | Show roll and leave result to DM. |
| `saves.autoResolve` | OFF | Resolve saving throws using supported defenses/conditions. | Roll saves manually; no auto effect. |

**Never permit a toggle to bypass the server's RNG, receipt, recipient visibility, rate limit, or grammar bounds.** Public, self-only, whisper and DM-only dice visibility modes are authorization/privacy settings, **not toggleable cheats**.

### 5.2 Combat and turn economy (M3)

| Rule ID | Default freeform | If enabled | If disabled |
|---|---|---|---|
| `combat.initiativeOrder` | OFF | Calculate/sort and optionally enforce active combatant. | DM can arrange/advance turns manually. |
| `combat.turnOrderEnforcement` | OFF | Reject out-of-turn restricted actions except permitted DM overrides. | Players with actor permissions can act without turn lock. |
| `combat.actionEconomy` | OFF | Track supported action/bonus/reaction spending. | No automated action expenditure. |
| `combat.movementAllowance` | OFF | Warn/reject movement above remaining allowance. | Dragging tokens is not distance-limited by this rule. |
| `combat.opportunityAttacks` | OFF | Provide eligible trigger prompts/automations when supported. | No auto-trigger; DM adjudicates. |
| `combat.concentration` | OFF | Track concentration and supported interruptions. | No auto concentration break. |
| `combat.deathSaves` | OFF | Offer edition-specific death save tracking/automation. | DM manually manages downed actors. |
| `combat.encounterRound` | OFF | Record rounds and turn timing where appropriate. | Encounter may remain active without automatic round increments. |

**Core combat still exists when every rule is OFF:** create encounters, maintain HP, manually set initiative/conditions, roll dice, start/pause/resume/end, and use the turn tracker. Turn tracker display and permission to **control** it do not depend on enforcing action economy.

### 5.3 Damage, healing, conditions, rest (M3/M6)

| Rule ID | Default freeform | If enabled | If disabled |
|---|---|---|---|
| `health.damageAutomation` | OFF | Authorized accepted damage adjusts HP and relevant modifiers. | DM/player enters HP changes manually. |
| `health.healingAutomation` | OFF | Apply supported healing calculations and caps. | Manual HP adjustments. |
| `health.temporaryHp` | OFF | Use selected-ruleset temporary HP handling. | Store/display temporary HP manually without auto-priority. |
| `conditions.automation` | OFF | Apply supported condition effects to checks, movement, etc. | Keep condition markers/notes with no mechanical penalties. |
| `conditions.durationExpiry` | OFF | Expire time/round-limited effects according to ruleset. | Effects remain until manually changed. |
| `rest.resourceRecovery` | OFF | Use selected ruleset short/long rest recovery. | Manually edit resource state. |

Manual HP/condition edits must be first-class authorized commands, not browser DB patches. Keep audit history and do not apply an effect twice on retries.

### 5.4 Spellcasting and abilities (M3 baseline, M6 deeper)

| Rule ID | Default freeform | If enabled | If disabled |
|---|---|---|---|
| `spells.slotTracking` | OFF | Warn/block when no slot available; spend after committed cast. | Casting does not automatically use slots. |
| `spells.preparationLimits` | OFF | Validate known/prepared limits from chosen pack. | DM/player edits spell lists freely within ownership. |
| `spells.components` | OFF | Offer component requirements and consumable tracking if supported. | No component enforcement. |
| `spells.range` | OFF | Compare canonical map distance with selected spell range. | Map template may still display; no range block. |
| `spells.aoeTargeting` | OFF | Preview eligible targets from authoritative scene geometry. | AoE is a visual template; DM selects affected targets. |
| `spells.concentration` | OFF | Link to concentration module only when supported. | No automated concentration limit. |
| `abilities.resourceTracking` | OFF | Spend/restore feature charges when supported. | Ability annotations and manual counts remain. |

If a spell uses AoE, walls, or line-of-sight features that are not yet implemented, treat its automated targeting as **unsupported** (or advisory with explicit limitations); never pretend a PixiJS visual shape proves a legal hit. Never publish hidden enemy targets through a spell preview to unauthorized players.

### 5.5 Character growth and equipment (M6)

| Rule ID | Default freeform | If enabled | If disabled |
|---|---|---|---|
| `creation.validation` | OFF | Apply selected pack's character-creation prerequisites. | DM/player may create custom/homebrew characters. |
| `advancement.experience` | OFF | Track XP and supported thresholds. | XP stays optional; milestone/manual leveling works. |
| `advancement.milestones` | OFF | Track DM milestones and supported level advancement. | Manual level updates remain permitted. |
| `advancement.featurePrerequisites` | OFF | Validate versioned class/feat requirements. | DM can grant homebrew abilities manually. |
| `equipment.encumbrance` | OFF | Calculate weight and selected carrying thresholds. | Inventory/weights persist, but no burden penalty. |
| `equipment.attunement` | OFF | Enforce applicable limits when pack supports them. | DM can mark items manually. |
| `economy.purchaseLimits` | OFF | Check funds, stock and allowed buy transactions. | DM may allow free acquisition, but transactional accounting and non-negative inventory constraints still apply. |
| `encounters.difficultyEstimate` | OFF | Display versioned encounter estimate with assumptions. | DM builds any encounter without a difficulty rating. |

**Economy safety invariant:** Turning off a *gameplay* gold-cost rule cannot allow negative shop stock, duplicate items, cross-campaign transfers, unauthorized actor edits, or race conditions. For “free items,” use a clearly authorized zero-price transfer through the same transaction-safe inventory pathway.

### 5.6 Map/rules interactions (M3/M5/M6)

| Rule ID | Default freeform | If enabled | If disabled |
|---|---|---|---|
| `movement.diagonalDistance` | OFF | Apply edition/DM-selected square-grid diagonal policy. | Use scene measurement without enforcing an edition metric. |
| `movement.difficultTerrain` | OFF | Apply configured extra movement cost. | Terrain visuals remain; no added cost. |
| `movement.collisionBlocking` | OFF | Reject token paths through configured blocking geometry. | DM can move tokens freely; fog/secret-data access is **still protected**. |
| `movement.visionRestrictions` | OFF | Show/authorize creature vision based on supported rules and scene geometry. | DM manually manages reveal; **never expose unrevealed secret objects automatically**. |
| `movement.cover` | OFF | Apply supported cover modifiers. | No automatic cover calculation. |
| `movement.flanking` | OFF | Apply the agreed optional flanking policy if implemented. | No automatic flanking modifiers. |
| `environment.weatherModifiers` | OFF | Optional weather effects on visibility/movement after rules definition. | Weather animation remains purely cosmetic. |

**Important:** Rendering/visibility for DM secrecy is **not** equivalent to an optional in-world vision rule. Disabling mechanical vision restrictions must not let unauthorized players fetch hidden tokens, DM-only map layers, private notes, private file URLs, or fogged geometry. To *reveal* content, an authorized DM must use the existing fog/reveal/scene publication mechanisms.

## 6. Versioned ruleset packs, licensing, and fallback

A ruleset pack consists of **metadata, licensed/reference content and tested mechanical implementations**. Support:

- `manual-core@1` — internally authored generic dice, HP, initiative, freeform character fields; no claimed official D&D edition.
- `srd-5.1@...` — a future pack based on properly attributed **SRD 5.1** material, only when explicitly selected/implemented.
- `srd-5.2.1@...` — a separate future pack based on properly attributed **SRD 5.2.1** material, only when explicitly selected/implemented.
- Custom/homebrew definitions with versioned source metadata and scoped access. Distinguish homebrew from global licensed rules content.

**Do not assume mechanical equivalence across packs.** A feature may be unavailable, renamed or have different meaning. `rulesets.settings_schema` can identify pack-specific configurable properties; the registry must validate support. D&D Beyond's online Basic Rules are not automatically licensed for third-party redistribution; use the correctly licensed SRD source, not commercial text copied from web/app.

When a rule is unsupported or a pack is missing:

1. Return a clear `UNSUPPORTED_RULE`/`MISSING_RULESET_MODULE`-style domain error (map onto existing protocol error conventions as reviewed); avoid making up results.
2. Continue with permitted manual commands when safe and allowed; show an explicit unavailable/unsupported indicator.
3. Preserve saved values/config for future recovery, without executing unknown code or silently turning a requested enforced rule into a weaker mode.
4. If the campaign was previously using enforced rules, require DM-reviewed fallback when opening/recovering it under a missing module. **Never silently weaken a saved enforced rule.**

**Official licensing sources (verify current wording before bundling packs):**

- D&D SRD page: https://www.dndbeyond.com/srd
- Creator FAQ (distinguishes SRD from Basic Rules): https://www.dndbeyond.com/creator-faq
- CC BY 4.0 license text: https://creativecommons.org/licenses/by/4.0/legalcode

Record `compendium_sources` publisher, version, license name/URL and attribution, and link `compendium_entries` to their licensed source and ruleset as already specified by `DATABASE_SCHEMA.md`. Ship required attribution with bundled content, exports and applicable user-facing source screens. Do not redistribute proprietary monsters, settings, names, adventure text, artwork, maps or rulebook material without appropriate rights.

## 7. Data persistence — reuse existing tables

**Do not add new database tables or silently change `DATABASE_SCHEMA.md` as part of this single-file planning request.** The existing relational model already supports the initial configuration:

| Existing table/column | Intended use |
|---|---|
| `rulesets` | `id`, `slug`, `edition_tag`, immutable `version`, license/attribution and `settings_schema` |
| `campaigns.ruleset_id` | Nullable chosen versioned ruleset; `NULL` supports freeform |
| `campaigns.settings jsonb` | Root `rulesEngine` object containing preset and explicit toggle states |
| `encounters.settings jsonb` | Optional scoped per-encounter rule overrides; must be explicitly enabled and reviewed |
| `actors.sheet_data`, `actors.resource_state` | Actor-specific fields and current resource counts; not trusted as executable code |
| `actor_conditions`, `actor_spells`, `actor_items` | Saved conditions, spell lists and inventory regardless of automation toggle |
| `campaign_state.state_version` | Authoritative monotonic concurrency revision for committed gameplay changes |
| `game_events`, `command_receipts`, `game_snapshots` | Authorized configuration-change event history, exactly-once effects for retries, restoration data |
| `compendium_sources`, `compendium_entries` | Licensed rules/creature references and source attribution |

### 7.1 Proposed `campaigns.settings.rulesEngine` shape

```json
{
  "rulesEngine": {
    "schemaVersion": 1,
    "preset": "custom",
    "rulesetRef": { "id": null, "version": null },
    "settingsRevision": 3,
    "updatedAt": "2026-11-09T18:00:00Z",
    "rules": {
      "combat.turnOrderEnforcement": { "enabled": false },
      "combat.movementAllowance": { "enabled": true, "mode": "advisory", "params": { "allowDmOverride": true } },
      "equipment.encumbrance": { "enabled": false },
      "spells.slotTracking": { "enabled": true, "mode": "advisory" },
      "dice.advantage": { "enabled": false }
    }
  }
}
```

**Schema notes:**

- This is **a proposed nested JSON contract**, not an assertion that these fields already exist as structured DB columns. `campaigns.settings` already exists; validate every nested key/value using a strict schema, cap object size and max toggle count, and block prototype pollution/unknown properties. Keep `settingsRevision` as **a JSON-level revision**, or add a reviewed `campaigns.version` database migration when implementing optimistic campaign settings updates as discussed in `API_CONTRACTS.md`.
- `rulesetRef` is a validated projection of the real `campaigns.ruleset_id` plus pinned version metadata; do not trust duplicate references if they disagree. The DB foreign key is authoritative.
- `encounters.settings.rulesEngineOverrides` may store a scoped object with identical per-rule validators; never duplicate the entire global config unnecessarily.
- Preserve inactive rule values and character data when switches turn off. Store effective ruleset/version and settings revision with game event provenance where needed to interpret past behavior.
- Persist approved config changes and their audit event/receipt in the same database transaction as incrementing campaign state when the change is a durable campaign game mutation. Snapshots, exports and reconnect projections must show the correct **authorized** effective configuration.
- For future **immutable ruleset configuration snapshots** or audit tables, propose a reviewed schema addition to `DATABASE_SCHEMA.md` and a versioned Drizzle migration in the relevant phase—do not invent production tables here.

### 7.2 DM toggle update transaction

1. Authenticate Better Auth session and game API bridge, verify campaign owner DM or explicitly authorized co-DM administrative capability; reject spectator/player mutations.
2. Validate `campaignId`, expected settings revision (and checked authoritative campaign revision), selected pack capability, dependencies, conflict set and input range.
3. If an encounter is active, evaluate whether change is safe to apply now, requires a pause, or must be deferred. DM confirms any consequences. Do not recalculate prior rolls or retroactively deduct/replenish resources.
4. Start PostgreSQL transaction; lock/compare current campaign configuration; store validated new JSON, increment revision; increment `campaign_state.state_version`; append **appropriately scoped** `game_events` record and idempotent `command_receipts` record for the accepted update. Commit before any notification.
5. Fan out only the **published projection** of the new rules settings to authorized connected users; suppress private house-rule notes and DM internal rationale. Cache invalidation and snapshots use the committed revision.
6. On retry return the original receipt. On stale revision respond with conflict and fresh safe projection for the editor to reconcile. Record a compensating config update for undo; never edit existing historical events.

**Safety against config-edit races:** One DM changes encumbrance while another applies a weight-bearing inventory transfer: both operations must see a consistent rules version, e.g. serialize via appropriate campaign state locking/expected revision inside their database transactions. No mid-flight rule change can make a previously accepted command ambiguous or apply it twice.

## 8. REST and Socket.IO integration without inventing a second protocol

Existing contracts remain authoritative:

- **REST:** The existing `PATCH /api/campaigns/:campaignId` in `API_CONTRACTS.md` permits **allowlisted** settings changes (with concurrency protection). When implementing rule-editor UI, extend its validated settings schema to include `rulesEngine`, or propose a separately documented endpoint only after review. Do not add an unreviewed public endpoint now.
- **Realtime:** Use existing `roll.request`, `combat.start`, `combat.nextTurn`, `combat.applyDamage`, `combat.applyHealing`, `combat.setInitiative`, `token.move`, `scene.*` and the canonical command/ACK envelopes in `REALTIME_PROTOCOL.md`. Rule enforcement occurs in handlers **before transactional commit**.
- **Proposed future publication event:** `campaign.rulesUpdated` with only a sanitized effective-settings summary and revision; this is a **planned extension**, **not yet registered** in `REALTIME_PROTOCOL.md`. Add to that contract and test viewers before implementing it, or use an existing approved server-initiated safe resync mechanism as interim behavior. Do not emit undocumented events as if they already exist.
- **Status codes and errors:** Return typed validation/dependency errors through established REST error envelopes and Socket.IO ACK error format. Avoid revealing private rules, secret creature abilities or hidden entities in a warning/error description.
- **Commands vs. settings:** The browser must not submit `{ignoreMovementLimit:true}` or `{isDm:true}` with ordinary movement commands. Derive the effective rule configuration and actor capabilities on the server from persistent rows.

### 8.1 Deterministic resolution example

```ts
// Illustrative pure function shape; not a deployed implementation.
function resolveRule(input: {
  definition: RuleDefinition;
  packSupports: boolean;
  packDefault?: RuleState;
  presetDefault?: RuleState;
  campaignChoice?: RuleState;
  encounterChoice?: RuleState;
}): ResolvedRule {
  // Validate dependencies and override scopes outside this illustration.
  const state =
    input.encounterChoice ??
    input.campaignChoice ??
    input.presetDefault ??
    input.packDefault ??
    input.definition.defaultState;
  return {
    key: input.definition.key,
    state,
    supported: input.packSupports,
    source: input.encounterChoice ? "encounter" :
      input.campaignChoice ? "campaign" :
      input.presetDefault ? "preset" :
      input.packDefault ? "ruleset" : "fallback"
  };
}
```

**Critical:** `supported: false` and `enabled: true` is an **error state to surface**, not permission to quietly run the rule anyway. A real implementation must validate typed params/modes and topologically resolve dependencies, conflicts and edition-specific capabilities before accepting the configuration.

## 9. Mechanics and calculations — implement by capability, not guesses

### 9.1 Dice

- Support d4, d6, d8, d10, d12, d20 and d100, bounded roll notation, signed modifiers and optional advantage/disadvantage for compatible rulesets. Use a cryptographically secure server-side source for real game rolls.
- Store terms, modifiers, reason, mode and authorized audience in existing `dice_rolls`; use `roll.request` and visibility projections. Do not accept browser-generated result values.
- A check or attack resolution is a **second step** that reads the committed roll and an authorized target/DC; private DCs and targets must never leak to unauthorized recipients.
- Critical hit/critical miss, advantage, saving-throw behavior and ability modifiers depend on selected pack and switches. Do not silently invent universal 5e formulas.

### 9.2 Attacks, damage, HP and conditions

- Separate **attack declared** → **server roll / resolution** → **DM-reviewed effect** → **committed HP/resource/condition mutation**. In manual mode, permit explicit authorized direct HP edit without a fabricated attack roll.
- Keep damage/HP, temporary HP, conditions and durations as independent opt-in modules. A damage roll does not automatically deduct health unless `health.damageAutomation` is enabled and the action meets its mode/permission conditions.
- Apply damage and condition changes with transactional deduplication, actor/encounter scope checks and immutable event history. Never use animation timing to determine the outcome.
- When duration expiry is OFF, preserve status until changed manually. Turning it ON mid-combat must not erase existing conditions without an explicit DM-approved reconciliation.

### 9.3 Initiative, action economy and movement

- Initiative and round tracking can be manual or automated. If turn enforcement is OFF, still allow the DM to advance a visible order for storytelling.
- Movement distance/calculations use `MAP_ENGINE.md`'s canonical square/hex geometry and scene units. Differentiate visual path preview from accepted token position.
- Support advisory over-distance warnings and DM override of gameplay constraints with an audit reason. Permission to move another player's token remains protected.
- For collision/vision, never confuse optional character rules with map publication security: hidden coordinates must not leak when a rule is OFF.

### 9.4 Spells, resources, rest and progression

- Store slots, features, known/prepared spell lists and resource state as versioned actor data; selected pack determines validation for automatic spending/advancement.
- A freeform campaign can keep notes and roll spell damage without any slot enforcement. A strict supported pack may block a cast when slots/required components are unavailable.
- Rest and leveling transitions must be explicit DM/player actions with permission and a preview of changes, not silent scheduled resets. Level-up wizard and encounter estimator land in Phase 6.
- Character import/creation must distinguish the ruleset pack and source version and keep users' homebrew content under appropriate permission controls.

### 9.5 Encounter difficulty

- A difficulty estimate is **informational**, with assumptions displayed (party level, size, creature statistics, selected ruleset, difficulty method). It never forbids the DM from starting an encounter.
- If the selected pack lacks a supported estimator, show “Not available for this ruleset” rather than a misleading universal numeric score.

## 10. Mid-campaign settings changes and safety

Rules can be changed between game sessions and, where safe, during a session. Require a confirmation flow for any **mechanically consequential** change:

| Situation | Required behavior |
|---|---|
| Turn enforcement changed during active combat | DM review; apply from the next accepted command, or defer to next turn/encounter as selected; preserve existing order. |
| Spell-slot tracking toggled OFF | Preserve current slots and spell records; stop future automatic deductions; don't replenish automatically. |
| Spell-slot tracking toggled ON | Check existing resource data and pack support; do not auto-spend slots for historical casts. |
| Encumbrance toggled OFF | Keep item weights/quantities; remove weight penalties only for future rules evaluations. |
| Encumbrance toggled ON | Preview carrying-load status; do not delete, move or sell inventory items. |
| Condition expiration toggled ON | Review legacy conditions with missing expiration data; do not purge them silently. |
| Ruleset/edition changed | Perform separately approved compatibility migration (if supported), with backup/preview and actor verification. |
| Campaign archived or member removed | Gameplay rules don't affect account revocation or read/write access checks. |

Rules changes should not be in-flight during committed action resolution; lock/read the effective revision with the action transaction, attach it to audit metadata, and reject/retry on conflict where required. On reconnect, load the latest safe settings and invalidate previously cached calculators/derived sheet totals. Never regenerate historical dice values.

## 11. Permission matrix for rule-related operations

| Operation | Owner DM | Co-DM | Player | Spectator |
|---|---|---|---|---|
| View public effective rule summary | Yes | Yes | Yes | Published subset only |
| View private DM rule notes | Yes | Only explicit grant | No | No |
| Select ruleset/preset | Yes | Only specific rules-config grant | No | No |
| Toggle campaign rules | Yes | Only specific rules-config grant | No | No |
| Override permitted encounter rule | Yes | With specific combat/rules grant | No | No |
| Perform allowed actor action under rules | Yes | As granted | Own or granted actor only | No |
| Override a gameplay check and record reason | Yes | Only explicit capability | No | No |
| Change authentication/privacy/security rules | **No toggle exists** | **No toggle exists** | **No toggle exists** | **No toggle exists** |

Some shared settings may be visible even when the DM has hidden modules enabled; never disclose GM-only monster sheets, unrevealed targets, private DCs, private roll recipients or unpublished house-rule notes through that summary. Permission checks use active `campaign_members`, never client-provided role flags.

## 12. Implementation modules and boundaries

Suggested monorepo structure, aligned with `ARCHITECTURE.md` (names are proposals, not existing files):

```text
packages/game-engine/src/
  rules/
    registry.ts                # typed rule IDs, definitions, pack capability map
    resolver.ts                # effective rule calculation, precedence
    presets.ts                 # Freeform / Rules-Light / Standard / Strict defaults
    validation.ts              # schemas, dependencies and conflicts
    evaluation.ts              # pure evaluation + advisory/enforced decisions
    audit-types.ts             # rule revision / manual override types
  dice/                        # server-authored roll terms and calculations
  combat/                      # attacks, HP, turns, initiative and conditions
  characters/                  # abilities, resources, progression
  geometry/                    # shared square/hex and AoE rule geometry
  rulesets/
    manual-core/               # safe base mode; no imported copyrighted text
    srd-5.1/                   # future, only after licenses/content review
    srd-5.2.1/                 # future, only after licenses/content review
apps/game-api/src/
  services/rule-settings/      # auth, transaction, revision and audit
  services/combat/             # authoritative commands call pure rule engine
apps/web/src/
  features/campaign-rules/     # DM settings page, previews, switches, summaries
packages/db/                   # existing schema and reviewed migrations only
```

`packages/game-engine` remains **pure**: no React, Fastify, Socket.IO, PixiJS, database connection, Railway APIs or network calls. The application layer handles transactions, authentication and communications. Define stable interfaces with dependency-injected ruleset definitions and predictable state inputs; deterministic unit tests should need neither DB nor server.

## 13. Phase-by-phase implementation — no early deployment

| Phase | Deliverable | Acceptance gate |
|---|---|---|
| **0 — local foundation** | Establish package boundaries, typing, migrations, fixtures and test harness; do **not** implement all rule modules. | Tests and local PostgreSQL operate, no Railway resources. |
| **1 — roles/campaigns** | Keep `ruleset_id` nullable; allow creating a campaign without an edition. Prepare safe settings schema if needed. | DM cannot access another DM's settings; unauthorized writes fail. |
| **2 — map realtime** | Token movement and grids work without a mandatory rules pack. | Server-authorized positions survive reload, reconnect and restart. |
| **3 — playable combat** | Dice, initiative, HP/conditions, resource fields and **initial rules toggle editor** (Freeform/Custom baseline, targeted M3 switches, advisory/enforcement if supported); manual override. | Turn order, movement and slot-tracking switches independently change permitted behavior; tests pass. |
| **4 — storytelling** | Published rules summary where relevant; preserve chat/handout visibility. | No secret rules/notes leak through publication. |
| **5 — advanced maps** | Add configurable diagonal/terrain/cover/vision interactions, hex, AoE and lighting only when corresponding geometry is ready. | Tested server-side rule geometry; fog security remains independent. |
| **6 — progression/content** | Licensed versioned ruleset packs, compendium integration, guided character creation, XP/milestones, encumbrance, attunement, estimator. | Pack/version compatibility + source attribution; long-running data preserved. |
| **7 — effects/AI** | Visual effects may be toggled separately; AI can suggest *draft* house rules, never activate them or enforce without DM review. | Animated dice match committed rolls; optional effects do not change authority. |
| **8 — approved release** | Full **local** regression and restore proof → approved remote Git push → approved Railway staging → approved Railway production. | Same reviewed Drizzle migrations; identical rule outcomes local/staging/prod; no early deployment. |

**No newly written spec marks a `TASKS.md` checkbox complete.** Each module is implemented only within the active approved work package. Any necessary changes to phase documents must be requested and approved as separate file edits.

## 14. Required test matrix

Automate the following against a **disposable local PostgreSQL database** and synthetic fixtures. Store test evidence in project code/CI when implementation begins; do not represent planned tests as passed.

### 14.1 Rule evaluation and configuration (unit tests)

- [ ] T01: Every rule ID has a unique registered definition and documented supported modes.
- [ ] T02: Freeform (`ruleset_id = NULL`) creates a playable campaign; no official-edition assumption.
- [ ] T03: Independent ON/OFF settings do not interfere (e.g. turn enforcement OFF, slot tracking ON).
- [ ] T04: Enforced movement overage rejects for an authorized player; OFF accepts after normal permission checks.
- [ ] T05: Advisory movement overage warns and permits accepted movement, with warning recorded as appropriate.
- [ ] T06: Disabling initiative enforcement keeps manual turn tracking usable.
- [ ] T07: Dice advantage, modifiers, critical behavior apply only when supported and enabled; server controls RNG.
- [ ] T08: Unsupported pack/rule or missing dependency surfaces an explicit error and does not silently weaken enforcement.
- [ ] T09: Preset → Custom switch preserves explicit selections; reapplying a preset previews replacements.
- [ ] T10: Invalid values, unknown rule IDs/modes, massive JSON, conflicting dependencies are rejected.
- [ ] T11: Disabled encumbrance preserves item weights/quantities and allows ordinary movement regardless of carrying weight.
- [ ] T12: Disabled conditions expiry doesn't remove existing conditions when turns advance.
- [ ] T13: Disabled slot tracking doesn't decrement spell slots, but casts and dice remain possible.
- [ ] T14: Config changes never retroactively alter previously recorded dice rolls or HP events.
- [ ] T15: Switching 2014/2024-style packs is not treated as an unreviewed automatic conversion.

### 14.2 Database, API, Socket.IO and reconnection (integration tests)

- [ ] T16: Campaign A and B for the same DM save different rule sets, even after all browser/server processes restart.
- [ ] T17: Owner DM can update settings; player/spectator are rejected; granted co-DM can edit only allowed scope.
- [ ] T18: Two simultaneous config editors conflict safely; no silently lost update.
- [ ] T19: Repeating a config-change command ID cannot apply the revision/event twice.
- [ ] T20: Concurrent gameplay action and rules revision use coherent effective configuration.
- [ ] T21: Disconnect/reconnect obtains current, viewer-authorized rules; stale browser settings cannot bypass server.
- [ ] T22: A rules update is committed to PostgreSQL **before** allowed real-time viewers see it.
- [ ] T23: Player cannot request hidden GM-only rules notes, secret DCs, hidden token data, private roll bodies or asset URLs.
- [ ] T24: Cross-campaign settings reads/writes and actor-target IDs are rejected.
- [ ] T25: Changed permissions revoke co-DM rules configuration rights on subsequent commands/reconnect.
- [ ] T26: DM manual override is authorized, audited and leaves idempotent consistent HP/resources.
- [ ] T27: Active-combat rule changes enforce safe transition/confirmation and don't rewrite the current round.
- [ ] T28: Snapshot/export/restore reproduces campaign ruleset ID/version, toggles and relevant active encounter overrides.
- [ ] T29: Recovery from DB+asset restore preserves rules config, character resources and private projections.
- [ ] T30: Optional rule switch cannot bypass server RNG validation, security constraints, shop-stock integrity or rate limits.

### 14.3 Browser usability and end-to-end scenarios

- [ ] T31: DM changes an ON/OFF switch with mouse, keyboard and screen-reader-compatible labels; saves and sees effective status.
- [ ] T32: Player sees safe published rule summary but no DM-only note or controls.
- [ ] T33: One complete 4–5 player simulated combat runs with Freeform rules OFF and manual DM adjudication.
- [ ] T34: Same simulated encounter under a supported strict pack enforces the configured restrictions.
- [ ] T35: A mid-session toggle changes **future** actions only; a second browser sees changes without refresh and survives a full restart.
- [ ] T36: A non-SRD rules pack cannot be loaded without verified content rights; import attribution is visible where required.
- [ ] T37: 3D dice display the committed result and do not secretly re-roll or override a toggle.
- [ ] T38: Local tests work without contacting Railway, Supabase, or production services.

**Required test fixtures:** one DM, one granted co-DM, four players, one spectator, two campaigns with different rule presets, one square and one hex scene, sample spells/resources, an encounter with active turn state, private GM notes, a cross-campaign token, and a character with homebrew sheet fields.

## 15. Definition of done for the rule system

Claude may say this feature is complete only when:

1. The owner can choose Freeform/Rules-Light/Standard/Strict/Custom **for each campaign**, see exactly what is supported, and turn individual supported gameplay checks ON/OFF.
2. Each supported rule honors `disabled`, `advisory` or `enforced` semantics as declared; no hidden hardcoded edition behavior.
3. The server uses persisted config and selected versioned pack, not client overrides; role, privacy and resource integrity cannot be toggled away.
4. Toggles, revisions, manual overrides, and encounter-specific overrides survive reload, reconnect and game-server restart.
5. Concurrency, retry/idempotency, atomic save/broadcast, unauthorized access and cross-campaign isolation tests pass.
6. Manual play remains usable with all rule modules OFF; licensed content is attributed; missing/unsupported packs fail visibly and safely.
7. Applicable `TASKS.md` phase evidence exists, local migration/backup/restore tests pass, and **no Git push/Railway deployment has occurred without the user's separate explicit approval**.

## 16. Decisions left to the project owner — do not block Phase 0

These are intentionally open until the related implementation milestone:

1. Which edition/ruleset to support first (SRD 5.1/2014-style, SRD 5.2.1/2024-style, a fully homebrew edition, or Freeform only)?
2. Should a co-DM be allowed to edit campaign-wide rules by default? **Safe proposed default: No; explicit owner grant.**
3. Can settings change while combat is active? **Safe proposed default: preview and confirm; defer high-risk changes.**
4. Should players get advisory warnings on out-of-turn movement, or only the DM? **Safe proposed default: show non-secret warnings to acting player and DM.**
5. Which specific optional mechanics are in the first automated pack (flanking, encumbrance, criticals, spell components, terrain, cover)? **Safe proposed default: Freeform/manual first; implement only supported, tested modules by phase.**
6. Are custom house rules formulas supported in version 1? **Safe proposed default: typed values and predefined module parameters only; no arbitrary expressions until a sandboxed declarative grammar is designed and tested.**

## 17. Claude work-order reminder

- At the start of each coding session read `CLAUDE.md`, `TASKS.md`, `PHASES.md`, `MASTER_PLAN.md`, this file, and the documents governing the current task.
- Make **only the currently approved work-package changes**. Record design decisions and contradictions explicitly; never invent permission to change sibling docs or deploy.
- Use Drizzle versioned migrations, local PostgreSQL and local private object storage throughout Phases 0–7; Railway is a later host only at approved Phase 8 gates. The initial game must run without any hosted database connection.
- After implementation, report exact modified files, commands run, results, outstanding tests, local restart/resume proof, and the next unstarted task. Leave unchecked tasks unchecked until verifiably complete.
- This document does **not** create an edition decision and does **not** authorize use of proprietary D&D content.

---

**End of `GAME_RULES.md` — single new file for the eventual project ZIP.**
