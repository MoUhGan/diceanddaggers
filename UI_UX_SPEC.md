# UI_UX_SPEC.md — Custom D&D VTT Interface & Experience Specification

> **Document status:** Design specification v1.0 — planning only, not an implemented feature  
> **Primary implementer:** Claude / Claude Code  
> **Scope:** A private, friends-and-fun browser VTT; four campaign roles; persistent characters/campaigns; no commercial marketplace requirement  
> **Development environment:** Local Next.js + Fastify + Socket.IO + PixiJS, local PostgreSQL, local private S3-compatible object storage  
> **Final deployment only after approval:** Git remote → Railway staging → Railway production (Railway PostgreSQL + private Railway Buckets)  
> **Feature ownership:** This document specifies **presentation, navigation, accessibility, and user interaction**, not new database tables, new REST endpoints, or new Socket.IO messages.

---

## 1. Purpose, sources, and document authority

Create a responsive, readable, low-friction tabletop experience for a Dungeon Master (DM), co-DM, players, and spectators. The game must work across weeks: a friend can sign in, select their campaign, continue filling in a character sheet, and later return to the live map without losing state. The DM must be able to manage encounters and hidden material **without accidentally showing it to players**.

### 1.1 Required companion files — all 13 existing Markdown files

| Document | Authoritative for |
|---|---|
| `CLAUDE.md` | Execution constraints, instructions hierarchy, and approval gates |
| `MASTER_PLAN.md` | Selected feature inventory, milestone targets M0–M8, player journey |
| `PHASES.md` | Phase 0–8 sequence; especially character-onboarding updates in v1.2 |
| `TASKS.md` | Task IDs, implementation status, verification and handoff |
| `RAILWAY_DEPLOYMENT.md` | Local-first topology, approved Git promotion and Railway rollout |
| `DATABASE_SCHEMA.md` | Existing canonical tables, field names, relationships and migrations |
| `ARCHITECTURE.md` | Next.js/web versus authoritative Fastify/game-api, shared packages |
| `AUTH_AND_PERMISSIONS.md` | Login, roles, character ownership, access and safe projections |
| `REALTIME_PROTOCOL.md` | Live command names, ACKs, state versions and reconnect contracts |
| `API_CONTRACTS.md` | REST routes, error envelopes, request validation and conditional updates |
| `MAP_ENGINE.md` | PixiJS 8 scene graph, grid geometry, tools and scene-state handling |
| `GAME_RULES.md` | Optional rules, presets, supported automation modes and rule resolution |
| `CHARACTER_SHEETS.md` | Original two-page PDF field coverage, autosave, readiness gate and phased sheet |

Read those sources first for a relevant implementation task. When two documents conflict, follow `CLAUDE.md`'s conflict resolution and pause for a documented decision; do not silently redefine any contract in UI code. This document is **not** permission to change any of those files during its creation.

### 1.2 Supplied character-sheet reference

The owner supplied a two-page **2024 D&D character sheet PDF** (`Character-Sheet.pdf`, also uploaded as `Character-Sheet(1).pdf`). Use it **to identify functional fields**, not to copy its distinctive artwork, illustrations, visual arrangement, logos, or downloadable template. This project must have an original digital layout. See `CHARACTER_SHEETS.md` §2 for the complete field mapping.

### 1.3 Experience goals

1. **Fast game-night entry:** Returning users know what campaign they are in, whether their character is ready, and how to join.
2. **One shared tabletop, different authorized views:** DM and player controls may differ, but authorized game events remain synchronized.
3. **Simple first, advanced when requested:** Basic map, dice and character tools are prominent. Editing, lighting, house rules and worldbuilding live behind clear secondary navigation.
4. **Understandable saves and recovery:** Never say **Saved** until the server acknowledges persistence. Reconnect must visibly restore the last committed state.
5. **Optional enforcement, not optional safety:** The DM can turn gameplay rules off; authentication, membership checks, content visibility, and transactional integrity remain mandatory.
6. **No dependence on hosted infrastructure while building:** All mandatory screens work in a local environment with approved local mocks where needed. No Supabase.

---

## 2. Audience, roles, and information boundaries

| Persona | Primary needs | Top-level experience | Guardrails |
|---|---|---|---|
| Owner DM | Build campaign, start sessions, hide/reveal secrets, review PCs | DM dashboard, campaign workspace, DM tabletop | Owner-only destructive operations; private panels by default |
| Co-DM | Help with scenes and encounters | Campaign workspace and granted controls | Show only controls covered by **specific grants**; do not assume full DM rights |
| Player | Make character, join game, roll and manage PC | Player dashboard, My Characters, safe lobby, tabletop | Only owned/assigned actor editing and player-safe world data |
| Spectator | Watch allowed tabletop and possibly talk | Safe lobby and read-only tabletop | No sheet requirement, no token edits/dice by default; optional chat/AV only if granted |

A single account can be DM in one campaign and player in another. Navigation, permissions and available actions derive from **active campaign membership**, not a global user role or a cosmetic dropdown. Never send restricted DM data to a browser and rely only on CSS hiding. All list, search, preview, file access, REST responses, socket events, reconnect snapshots and tooltips use server-projected content.

### 2.1 When permissions change mid-session

- Remove revoked controls immediately, cancel uncommitted drags or form submissions, and request an authorized fresh projection.
- On role removal or account logout, close private overlays and purge cached campaign-sensitive state.
- Show a neutral message such as **Your access to this campaign has changed**; avoid leaking hidden resources in the error.
- A spectator should not receive a blank editable sheet, secret scene names, hidden token silhouettes, or private dice metadata.

---

## 3. Information architecture and route map

Use Next.js App Router where it fits the existing architecture. The following are **UX route proposals**, not newly approved API routes or guarantees about actual file-system naming.

```text
/
  /login                       Sign in
  /register                    Sign up
  /forgot-password             Account recovery
  /campaigns                   Campaign dashboard (role-scoped cards)
  /campaigns/new               New campaign (owner creator)
  /campaigns/[id]              Campaign home and overview
  /campaigns/[id]/characters   Character roster, drafts, review queue (authorized)
  /campaigns/[id]/characters/new
  /campaigns/[id]/characters/[actorId]
  /campaigns/[id]/lobby        Ready check, members, campaign-safe summary
  /campaigns/[id]/play         Live tabletop, enforced server-side readiness gate
  /campaigns/[id]/scenes       Scene library and map setup (authorized)
  /campaigns/[id]/encounters   Encounter management (available by phase)
  /campaigns/[id]/journal      Published journal and quest navigation
  /campaigns/[id]/settings     Campaign and Game Rules settings (authorized)
  /profile                     Account-level preferences
```

Screens introduced in later phases must show a real disabled/coming-later state **only if surfaced early**. Do not render buttons that appear to function but do nothing. Avoid 404 links for future routes. Login/registration are account-level; campaign invites and character ownership become available **after authentication**.

### 3.1 Navigation hierarchy

**Global shell:** Logo/product name, current campaign selector, compact connection state, user/profile menu, logout. No public directory or billing screen required.

**Campaign shell, DM:** `Overview | Characters | Scenes | Encounters | Journal & Quests | Players & Invites | Settings | Enter Tabletop` (items appear when implemented/authorized).

**Campaign shell, player:** `Overview | My Characters | Party/Journal | Lobby | Enter Tabletop`, with `Rules Summary` as a readable view.

**Tabletop shell:** Return to campaign, scene title *only if visible*, map, character drawer, dice, chat, initiative, members/voice status, user menu and optional DM tool rail. When space is limited, collapse panels into drawers rather than blocking the map.

### 3.2 Breadcrumbs and campaign context

At minimum: `Campaigns / [campaign name] / [current section]`. Show the actual selected campaign in every editing screen so a DM with multiple campaigns avoids accidental cross-campaign changes. Switching campaign clears current scene selection, draft form edit context, private previews and room subscriptions before mounting the next safe state.

---

## 4. Visual and interaction system

This is a **functional design system**, not a requirement to copy Roll20, Foundry, D&D Beyond, or the uploaded PDF.

- **Tone:** Friendly tabletop utility with subtle fantasy flavor; prioritize readability over ornamental frames.
- **Theme:** Dark game-table canvas by default; accessible light option for forms and reading where implemented. Use semantic design tokens, not colors encoded as meaning alone.
- **Typography:** Large legible page heading, readable body text, tabular numerals for HP/dice/initiative, visible active focus and field labels.
- **Spacing:** Consistent compact rhythm for tabletop controls; roomier forms for character editing. Dense DM panels can be resizable/collapsible.
- **Icons:** Always pair ambiguous icons with text, tooltip or accessible name; no icon-only mystery buttons.
- **Key action hierarchy:** One primary action per screen (e.g. **Create Campaign**, **Continue Character**, **Join Tabletop**); destructive actions use secondary styling and confirmation.
- **Action status vocabulary:** `Draft`, `Incomplete`, `Ready`, `Awaiting Approval`, `Approved`, `Changes Requested`, `Retired`; `Saving…`, `Saved`, `Offline`, `Reconnecting…`, `Conflict`, `Failed to Save`.

  - *Amendment Set 2 (ADR-041):* "Awaiting Approval" is the label for `pending_review`; "Rejected" is added for `rejected`.
- **No fabricated system claims:** A green **Saved** indicator requires an acknowledged committed write; a green **Connected** indicator requires a validated, active session connection.
- **Native controls:** Use DOM inputs, buttons, listboxes, dialogs and overlays around the PixiJS canvas. PixiJS handles graphical map content, not accessible text forms.

### 4.1 Screen-width behaviors (proposed initial targets)

| Width | Layout behavior |
|---|---|
| Desktop, ≥1200 CSS px | Navigation + main area + optional inspector/chat panel; tabletop reserves most area for map |
| Mid-size, ~768–1199 px | Collapsible nav and **one** visible side panel at a time |
| Small, <768 px | Stacked page layouts; map fullscreen focus with bottom-sheet/drawer tools, large tap targets; advanced editor may show a clear desktop recommendation |

These breakpoints are starting design tokens, not immutable product requirements. Test real devices and zoomed text. Preserve scroll positions and unsaved states when panels collapse. Avoid fixed-size game boards that clip below the fold.

### 4.2 Reusable component inventory

`AppShell`, `CampaignSwitcher`, `RoleAwareNav`, `CampaignCard`, `EmptyState`, `ConfirmDialog`, `ToastRegion`, `ConnectionBadge`, `SaveStatus`, `PermissionGate`, `InviteCodeEntry`, `CharacterStatusChip`, `CharacterCard`, `CharacterSheetTabs`, `StatField`, `ModifierBadge`, `RollButton`, `InventoryRow`, `SpellSlotTracker`, `HPTracker`, `ApprovalQueue`, `RulesPresetPicker`, `RuleToggleRow`, `RuleChangePreview`, `TabletopLayout`, `MapViewport`, `ToolRail`, `SelectedTokenInspector`, `ScenePicker`, `InitiativePanel`, `DiceTray`, `ChatPanel`, `VoiceVideoPanel`, `PrivateHandoutViewer`, `LoadingSkeleton`, `ConflictResolutionDialog`.

A `PermissionGate` in React improves UX but is **never** authorization. Use the existing server decision as the source of truth.

---

## 5. Account screens and first-session onboarding (Phase 1)

### 5.1 Login, registration and account recovery

- Email/password registration and sign-in via canonical **Better Auth** integration; do not create a second login service.
- Sign-in form: email, password, show/hide password, explicit submit, loading indicator, field errors and accessible recovery link.
- Invite links that open while signed out may preserve a safe post-login destination. The original invite code must be redeemed through the authorized server flow after authentication.
- Error text must be helpful without revealing whether arbitrary users or campaigns exist; no raw stack traces.
- Offer **Log out** in account menu; clear all current campaign-sensitive state and disconnect Socket.IO/AV sessions.
- Recovery and verification features appear only when their actual backend/provider flows are configured. Local development should have testable recovery behavior without needing Railway.

### 5.2 Campaign dashboard — DM and player

**Campaign cards** show: campaign name, short published description, user's membership role, latest permitted session summary/date (if available), and one clear CTA. DM card CTA: **Manage Campaign**. Player card CTA: **Continue Character** or **Enter Lobby** / **Join Tabletop** depending on readiness. Spectator CTA: **View Campaign**.

**States:** no campaigns (create/join guidance), invitation pending, archived campaign, loading, error with retry, recently active campaign. DM can manage multiple campaigns; player sees only campaigns they have a membership in. Archive/delete controls require appropriate confirmation and restored-history semantics from the API contract.

#### Text wireframe — campaign dashboard

```text
┌───────────────────────────────────────────────────────────────┐
│ Our Tabletop       Campaigns        [Account / Log out]       │
├───────────────────────────────────────────────────────────────┤
│ Your campaigns                     [Create Campaign] (DM)    │
│                                                               │
│ ┌─────────────────────┐ ┌─────────────────────────────────┐  │
│ │ The Worst Heroes... │ │ Another campaign                │  │
│ │ Owner DM            │ │ Player                          │  │
│ │ Last session ...    │ │ Character: Awaiting approval    │  │
│ │ [Manage Campaign]   │ │ [Continue Character]            │  │
│ └─────────────────────┘ └─────────────────────────────────┘  │
│                                                               │
│ Have an invite?  [Enter invitation code]                     │
└───────────────────────────────────────────────────────────────┘
```

This is a structural illustration only; final component sizes, copy and spacing may change during accessible local testing.

### 5.3 DM campaign home and setup

Present a **Start/Resume Session** CTA, campaign status and last play date, players and characters readiness summary, scene library quick access, session notes summary, and recent safe activity. A separate campaign settings page owns rules selection and approval policies.

DM actions: create/edit/archive campaign; invite member; set co-DM grants; activate scene; start or resume session only when implemented; inspect character reviews. Show confirmations for irreversible or audience-changing actions. A co-DM's UI reflects explicit grants, not the owner's full action bar.

### 5.4 Invites and member management

- Create invite: role choice within owner's allowed scope, optional expiration and max uses; copy generated link/code; explain that recipients still log in.
- Show active invite list with created/expiration/revoked state; never show stored invite secrets after initial generation if the backend cannot retrieve them safely.
- Redemption: enter/paste code, preview permitted campaign name/role only after successful validation, confirm join, redirect to character entry or spectator lobby.
- Member panel: role, connection status (when live), chosen ready character (only when viewer authorized), granted co-DM powers, remove/revoke controls.
- Immediate member revocation must remove game/AV access through the existing server paths, not merely gray out controls.

---

## 6. Player journey: character first, game second (Phase 2 gate)

```text
Log in / sign up
  ↓
Accept invitation or open existing campaign
  ↓
My Characters
  ├── Create blank character
  ├── Resume draft
  └── Select existing eligible character
  ↓
Complete campaign-required minimum fields; autosave
  ↓
Mark Ready / Submit for DM Review
  ├── Approval OFF → eligible for live play
  └── Approval ON  → Awaiting Approval → DM approve / request edits
  ↓
Choose active PC → Lobby → Join Tabletop
```

**Nonblocking exceptions:** DMs and management-only co-DMs do not need a player PC; spectators do not need one. A player with an incomplete character may visit the **safe lobby**, edit their draft, and see allowed campaign information. A DM-authorized, explicit, auditable bypass may allow play when the documented campaign setting permits it. The player cannot grant their own bypass.

### 6.1 My Characters screen

Each character card shows portrait, name, class/role, level, state, and actions: `Continue Editing`, `Review & Mark Ready`, `Select for Game`, `View Sheet`. Highlight one currently selected PC per campaign by default; the campaign may allow several owned PCs but not automatically several active PCs.

For an **Awaiting Approval** character, show exactly what is waiting and whether they may still edit; if major edits invalidate an approval, explain before saving. For **Changes Requested**, show reviewer comments to the owner and a `Fix & Resubmit` CTA. Retired characters remain accessible in history but cannot be selected for new game entry.

### 6.2 Phase 2 basic-character editor

Inputs (validated according to chosen campaign profile):

- Character name, class/freeform role, species/ancestry, background, starting level.
- Six ability scores when required by the selected completeness profile; show labels even in manual/freeform mode.
- HP current/max, Armor Class, speed and optional portrait/notes.
- A sticky or visible `Draft / Saved` state with missing-fields checklist and `Mark Ready` / `Submit for Review` CTA.

Do **not** make users complete the full advanced builder to move a token during Phase 2. The first version is a simple accessible form that becomes the same character's complete sheet in Phase 3.

### 6.3 DM character-review queue

Rows: character name, owner, campaign, submission time, completion status, rule profile, reviewer notes, action. Actions: `Open Sheet`, `Approve`, `Request Changes`, `Reject` where policy permits, and `Grant Temporary Bypass` only if explicitly enabled and audited. Display the consequences of approval or bypass. A co-DM sees review actions only with applicable grants.

**Readiness gate UX:** A disabled `Join Tabletop` button may explain **Finish or select your character first** and deep-link to the missing section. More importantly, **the server rejects bypass attempts** from a manually typed `/play` URL or forged socket join.

---

## 7. Full digital character sheet — original UI based on the PDF (Phase 3)

**Never render the uploaded PDF as the interactive interface.** Create a responsive, typed, tabbed UI with functional coverage of its two pages. Use a compact gameplay drawer for frequently needed stats and a full editor for longer-form data.

### 7.1 Main sheet layout

```text
┌────────────────────────────────────────────────────────────────┐
│ Character: [Name]    [Status: Approved]  [Saving… / Saved]      │
│ Portrait  Class / Level  Species  Background   [Back to Game]  │
├────────────────────────────────────────────────────────────────┤
│ Overview | Abilities & Skills | Combat | Features              │
│ Spells   | Inventory | Story                                 │
├────────────────────────────────────────────────────────────────┤
│ [Selected tab's labels, fields, help text, roll buttons]       │
│                                                                │
│ [Validation feedback] [History/conflict warning if applicable] │
└────────────────────────────────────────────────────────────────┘
```

### 7.2 Tab-by-tab required field coverage

| Tab | Functional information from owner's PDF | Primary actions |
|---|---|---|
| **Overview** | Name; class/subclass; level/XP; species; background; portrait; proficiency bonus; inspiration; quick AC/HP/initiative/speed; size; passive Perception | Save/edit identity, open related tab, go to game |
| **Abilities & Skills** | Six scores/modifiers (Strength, Dexterity, Constitution, Intelligence, Wisdom, Charisma); six saves; all 18 skill proficiency/modifier fields | Edit permitted fields, click to request authorized skill/save/ability roll |
| **Combat** | Current/max/temp HP; AC and shield details; initiative; speed; hit dice (class/level, total/spent); death-save successes/failures; attacks, weapon bonus/DC, damage type/notes; conditions | Damage/heal request, permitted manual override, roll attack/save, manage tracked resources |
| **Features** | Class features, species traits, feats, languages, armor/weapon/tool training and proficiencies | Add/edit manual features, expand details, access licensed references where available |
| **Spells** | Spellcasting ability, modifier, spell save DC, spell attack bonus; cantrips and prepared spells; spell names/levels, casting time, range, concentration/ritual/material fields; spell slots 1–9 total/expended | Prepare/unprepare if permitted, roll supported spell actions, track slots according to toggles |
| **Inventory** | Equipment list, details and quantity; coin denominations CP/SP/EP/GP/PP; attuned magical items | Edit inventory and currency, manage attunement; future party stash/shop links |
| **Story** | Backstory/personality, appearance, alignment, descriptive notes | Rich-text edit, portrait, save and review visibility |

**Source fidelity:** The listed sections reflect the functional labels of the supplied 2024 PDF, not endorsement of proprietary printed formatting or a promise that every 2024 rule can be legally bundled. Character sheet data and calculations obey `CHARACTER_SHEETS.md` and the selected *licensed* ruleset, or remain manual in freeform campaigns.

### 7.3 Sheet fields, calculations and dice buttons

- Every editable field has a visible label, type-aware validation, descriptive error, and readable unit (HP, speed, level, weight, currency).
- Show calculated values with an explanation such as **Derived from Dexterity** when a supported enabled rules module supplies one. Display a clear **Manual override** affordance when policy allows; never pretend an unsupported rules formula is official.
- If a gameplay rule is off, related fields remain viewable/editable; do not erase spent slots, item weights or prior damage.
- Dice action button conveys exactly what will roll and for whom (e.g. `Roll Perception`, `Roll Attack`). It sends a server request through the documented realtime protocol; the browser never authors an authoritative result.
- A dropdown chooses permitted roll visibility: `Public`, `Private`, `DM-only` depending on role and protocol. Unavailable options are hidden or explained, never sent speculatively.
- Show pending roll, acknowledged result, and error/retry states. Avoid double-submission on slow connections.

### 7.4 Autosave and simultaneous editing

1. User edits an owned, editable field. Display `Unsaved` / `Saving…` as appropriate.
2. Debounce short text edits and preserve a local unsent draft **only as temporary UI state**; never call it a server backup.
3. Use the **documented conditional edit semantics** (`If-Match`/versioning where specified) against the game-api.
4. On successful server ACK/response: display `Saved`, new version/time where supported.
5. On failed request: display `Failed to Save`; preserve the unsent entry and offer `Retry` rather than silently losing it.
6. On version conflict: show `Your sheet changed in another tab/session` and a focused compare/reload/reapply flow; never blindly overwrite acknowledged newer data.
7. A character remains editable and saved across logout, server restart, and week-to-week campaign use, subject to role and policy changes.

Secrets and personal fields are never stored in a shared front-end global cache that another campaign viewer can read. Changes to HP, conditions and other live game facts use authoritative live command paths when specified by `REALTIME_PROTOCOL.md`; do not create two competing write channels.

### 7.5 Character drawer while on the map

**Compact header:** name/portrait, HP/max/temp, AC, current conditions, speed, initiative, active turn marker. Secondary tab buttons `Quick Rolls`, `Spells`, `Inventory`, `Full Sheet`. Minimize, dock and reopen without resetting the map camera. If a user owns more than one permitted PC, allow switching only under the campaign's selected-actor rules.

The sidebar is never a full duplicate of character storage; it is a viewer-safe projection of the same canonical actor state. For another player's PC, show only DM-approved public summary, not the owner's private narrative or unshared resources.

---

## 8. Live battle-map interface — PixiJS 8 (Phases 2–7)

### 8.1 Desktop tabletop wireframe

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ Campaign ▾   Scene: [Published name]   Connection ●   Session Controls    │
├──────────────┬───────────────────────────────────────┬─────────────────────┤
│ Scene/tools  │                                       │ Initiative / Party  │
│ (DM-specific)│              PIXIJS MAP               │                     │
│              │         grid, tokens, layers          │ Character / Dice    │
│ Select       │                                       │                     │
│ Pan          │     [fog/light only as permitted]      │ Chat / Voice-Video  │
│ Ruler        │                                       │                     │
│ Ping         │                                       │                     │
│ Draw/Fog ... │                                       │                     │
├──────────────┴───────────────────────────────────────┴─────────────────────┤
│ Scene status    Zoom − / +   Fit   Fullscreen   Turn / Save indicators    │
└────────────────────────────────────────────────────────────────────────────┘
```

Default player view has fewer map-edit tools and more space for the map and character drawer. Tool rail, panels and initiative can collapse independently; chat should not cover a critical map region unintentionally. Escape/fullscreen controls remain visible and keyboard reachable.

### 8.2 Map foundations — Phase 2

- Background asset rendered through PixiJS; loading placeholder and meaningful file error.
- Adjustable square grid overlay with visible cell size/origin/alignment tools for authorized editors.
- Pan by approved gesture, zoom wheel/buttons/pinch, `Fit Map`, fullscreen (with exit), sensible zoom min/max and clear reset.
- Authorized token select/drag with tentative ghost position; grid snapping and explicit server commit. On reject, return token to last acknowledged position with explanation if safe.
- Scene switcher with viewer-safe names and thumbnails. DM private scenes must never appear in player selection lists or network responses.
- Layers: background, objects, tokens, DM-only. A layer visibility checkbox is **not** the same as an authorization decision.
- Connect/reconnect state with recoverable progress and safe resynchronization after missed events.
- Player-visible token context: inspect only authorized actor summary, move if owned/assigned, open safe sheet. DM context adds placement, lock, reveal, assignment and permissible editing.

### 8.3 Tabletop interaction model

| User action | Immediate UI | Authoritative outcome |
|---|---|---|
| Select token | Selection outline and permitted actions | No durable mutation |
| Drag token | Temporary snapped preview | `token.move` or corresponding registered command; commit/rollback on ACK |
| Pan / zoom | Camera moves in browser | Local state only; no required PostgreSQL write |
| Ping location | Brief marker/ripple | Ephemeral permitted event (only as defined in protocol) |
| Roll die | Pending state → authoritative value | Server roll command, recipient-filtered result and persistence per protocol |
| Apply damage/healing | Submitting indicator | Authoritative combat command and updated authorized snapshot |
| Switch live scene | Loading/transition | DM-authorized durable scene activation, safe new snapshot |
| Reveal fog | DM preview; players see approved reveal after ACK | Server commits and projects safe visibility change |
| Update turn | Highlight current actor when acknowledged | Server-controlled initiative/round state |

During a slow operation, avoid giving the impression that an unacknowledged drag, HP change or roll has already succeeded. The browser may optimistically draw a **clearly provisional** preview but must reconcile to the server.

### 8.4 Phase-by-phase map tool exposure

- **Phase 2:** Select, move, pan, zoom, fullscreen, square-grid setup, map upload/scene switch, basic layers.
- **Phase 3:** Manual fog reveal/hide, ruler, ping, simple drawing, initiative and dice/gameplay overlays.
- **Phase 5:** Square/hex selector, walls, doors, line of sight, torches/lights, terrain/props, circle/cone/line spell templates, rendering quality options.
- **Phase 6:** Dungeon/map editor, reusable props and saved editing sessions.
- **Phase 7:** Weather/environmental presentation, animations and optional decorative effects.

Do not show visually disabled controls as active in a previous phase. `MAP_ENGINE.md` owns the underlying transform math, hit-testing, visibility engine and graphical tool lifecycle.

### 8.5 DM-only layers, fog and lighting

The DM has a clearly labeled **Private / DM View** mode and **Preview as Player** (a server-projected preview if implemented, never simply a CSS transparency toggle). Player scenes exclude unrevealed token and geometry data entirely. Private layer icons use recognizable labels and a persistent audience indicator. Fog editing uses `Reveal`, `Hide`, `Brush/Shape` tools once Phase 3 is reached; dynamic lighting and walls only in Phase 5.

**Critical UX test:** Switching a DM's private token to hidden must remove its data from player previews, hover targets, history-derived snapshots and reconnect views, not just make the sprite invisible.

### 8.6 Advanced scene and dungeon editor

A separate editor workspace has `Assets | Layers | Geometry | Lighting | Grid | Preview | Publish/Save`. Build it only in its assigned phase. Provide `Undo`/`Redo` for **local in-progress editing**, with durable save boundaries. Clearly label uncommitted changes and prevent accidental browser exit. `Preview` shows the editor's current work; `Publish` or live scene change uses documented authorized API/command paths. Never write a local-only draft to a live encounter without an explicit authorized save.

---

## 9. Dice, combat, encounters and rules-aware controls (Phase 3 onward)

### 9.1 Dice tray

Dice buttons `d4 d6 d8 d10 d12 d20 d100`; modifier input; count/advantage/disadvantage when the campaign supports them; visibility selection as permitted. The result area shows notation, total, permitted breakdown, actor and audience. Keep results visible in the scoped history panel where authorized. Phase 7 optional 3D dice must **animate the server result**, never substitute its own random result.

### 9.2 Combat / initiative sidebar

Rows: permitted combatant label/token, initiative, current turn, round, relevant published status effects, and HP bar only when allowed. Owner/granted co-DM actions: `Start Encounter`, `Set Initiative`, `Next Turn`, `Pause/Resume`, `Apply Damage/Healing`, `End Encounter`, and encounter template selection once available. Player actions: permitted attack/save buttons and current turn indicators; spectators read-only.

The encounter difficulty estimator is Phase 6 and must explain its ruleset assumptions. A missing/unsupported edition does not invent challenge ratings.

### 9.3 Configurable automation cues

If movement rules are **OFF**, the interface may still measure distance but must not say movement is forbidden for that reason. If **advisory**, show a nonblocking warning. If **enforced**, show the rejection reason from the server and a valid action alternative where possible. Never confuse a disabled rules calculation with missing permission or an offline server.

---

## 10. Campaign Settings → Game Rules (DM control)

This section implements the **UX contract** from `GAME_RULES.md`; rule semantics, supported keys and evaluation belong there. Campaign owners (or expressly granted co-DMs) can edit. Players receive a **published Rules Summary** read-only.

### 10.1 Rules screen structure

```text
Campaign Settings  /  Game Rules
┌─────────────────────────────────────────────────────────────┐
│ Ruleset      [Freeform (no edition)                   ▾]     │
│ Rules preset [Freeform / Rules-Light / Standard / Strict /   │
│               Custom]                                     │
│                                                             │
│ Categories: Dice | Combat | Movement | Spells | Character... │
│                                                             │
│ Turn-order enforcement         [ON / OFF]                   │
│   Controls action validation, not whether initiative shows │
│                                                             │
│ Movement allowance              [ON / OFF]                   │
│   Automation (when ON): [Advisory ▾ / Enforced]             │
│                                                             │
│ Encumbrance                     [ON / OFF]                   │
│   Weight stays on the sheet even when disabled             │
│                                                             │
│ [Preview Changes]   [Discard Changes]   [Save Rules]         │
└─────────────────────────────────────────────────────────────┘
```

### 10.2 Configuration concepts shown distinctly

1. **Ruleset pack** — optional edition/source package with publisher, version, license/attribution and support notice. Freeform is valid and the starting default until a pack is selected.
2. **Preset** — `Freeform`, `Rules-Light`, `Standard`, `Strict`, `Custom`; using a preset produces a **previewed collection of changes**, not a secret immediate reset.
3. **Per-rule switch** — `ON / OFF` on supported modules; switching OFF retains saved gameplay data.
4. **Automation mode** — when a rule is ON and supports it, `Advisory` (warn) or `Enforced` (check/block). Binary rules don't invent unsupported modes.
5. **Scope/dependencies** — show whether a rule applies to whole campaign or a permitted encounter override, and display conflicts, required modules and unsupported features explicitly.

Rules categories are **Dice**, **Combat & Turns**, **Movement**, **Damage & Conditions**, **Spellcasting**, **Character Sheets**, **Advancement**, **Equipment & Economy**, **Encounters**, and **Map Interactions**, consistent with `GAME_RULES.md`.

### 10.3 Edit, preview, save, and undo flow

- Changes edit an **unsaved draft** with a `Changes not saved` banner.
- **Preview Changes** compares existing and proposed rule settings, which players are affected, dependencies, missing pack support, and current encounter impact.
- If change would alter an active encounter, show an explicit review modal with **Apply Now** or **Defer Until Encounter Ends** only if the server supports the latter behavior; don't pretend a deferred queue exists without a contract.
- Save using the documented authorized `PATCH /api/campaigns/:campaignId` allowlisted settings path or its **approved** successor; send expected revision, validate server response, then show `Saved`.
- On optimistic concurrency conflict, show `Rules changed in another tab; reload and compare`. Never overwrite silently.
- **Restore Previous Settings** means a new authorized, persisted compensating update; don't erase historical events.
- Once saved, show a lightweight announcement to players containing **only published effective settings** through an approved safe refresh/publication contract. The `campaign.rulesUpdated` event mentioned in `GAME_RULES.md` is **proposed**, not an existing registered Socket.IO message.

### 10.4 Player Rules Summary

Readable list of published game choices: e.g. **Encumbrance OFF**, **Initiative tracker ON**, **Spell slot tracking Advisory**. No edit controls, DM-only rationale, private encounter overrides or hidden capabilities. If edition-specific implementation is unsupported, clearly label **Unavailable in this ruleset** rather than faking behavior.

### 10.5 Character readiness versus optional gameplay rules

Do not conflate a combat automation switch with the separate campaign onboarding settings (`characterRequiredBeforePlay`, `characterApprovalRequired`, `minimumCharacterFields`, explicit temporary DM override). Place readiness settings under `Campaign Settings → Characters & Approval` and link to them from **Game Rules** for convenience. The DM can change both categories under the appropriate policy. Gameplay rule OFF does **not** disable login, membership, actor ownership, authorization, draft persistence, or the chosen readiness gate.

---

## 11. Campaign storytelling and communication screens (Phase 4)

### 11.1 Chat and whispers

A chat sidebar with a role-filtered channel selector (`Party`, relevant private conversation, others authorized), message list, timestamp, sender and composer. Private messages must display a **recipient indicator before send**, and the server returns only permitted history. Support reconnect/resend handling with idempotent command IDs as defined in `REALTIME_PROTOCOL.md`. No chat transcript or hidden whisper should appear in an unauthorized screen's search or preview.

### 11.2 Sessions, journal, quests and handouts

**Session history:** dates, published recaps, DM-only notes and resume CTA. **Journal:** readable index, searchable authorized entries, draft/publish audience labels. **Quest tracker:** title, public objective/status, safe progress; DM controls hidden objectives and reveals. **Handouts:** image or text viewer with private-access fetch, restricted sharing/publish action and clear **Shared with ...** status. Never embed unrestricted bucket URLs in exported or browsable pages.

### 11.3 Voice/video

Phase 4 LiveKit panel: `Join Voice`, microphone state, camera state, participants list, leave call, role-allowed moderator tools. No requirement to launch a recording feature. Keep mic/camera permission prompts clear, fail gracefully if no devices or local provider credentials are available, and allow the text/map game to continue without AV. UI receives scoped media credentials from the existing authorized backend endpoint; no LiveKit secret or provider API key is bundled in the browser.

---

## 12. Additional selected features — discoverability plan

| Feature | Where the user finds it | Planned phase |
|---|---|---|
| Player online status and reconnection | Lobby, member panel, tabletop status | 2 |
| Multiple maps and scene switching | Scenes / tabletop scene picker | 2 |
| NPC and monster stat blocks | DM actor inspector / encounter builder | 3 |
| Conditions and status icons | Character drawer / combat side panel | 3 |
| Manual fog / drawings / ruler / ping | Map tool rail | 3 |
| Campaign lore and DM notes | Journal / DM workspace | 4 |
| Secret images and handouts | Journal entry / share handout dialog | 4 |
| Live voice/video | Tabletop media panel | 4 |
| Hex grids, lighting, walls and doors | Scene settings / advanced map tools | 5 |
| Terrain, furniture and environmental props | Map editor/tool library | 5 |
| Circle/cone/line spell templates | Tool rail / character spell actions | 5 |
| Guided character creation, leveling, XP | My Characters / Advancement | 6 |
| Searchable licensed rules and creature library | Compendium search | 6 |
| Familiars, pets, companions | Character sheet and map token chooser | 6 |
| Loot, shop, coins and party stash | Inventory / Party Resources | 6 |
| Encounter difficulty estimator | DM encounter builder | 6 |
| Built-in dungeon drawing editor | Scene workspace | 6 |
| Weather, 3D dice and combat visual effects | Tabletop display settings | 7 |
| Optional AI DM draft assistant | Private DM preparation panel | 7 |

Advanced features should not crowd the first playable UI. Add progressive disclosure, saved panel layout preferences if supported, and clear role/milestone gating.

---

## 13. Loading, errors, offline behavior and recovery

### 13.1 State patterns every major screen must support

| State | UI pattern | Never do |
|---|---|---|
| First load | Skeleton or focused spinner, descriptive caption | Flash unauthorized private data while fetching |
| Empty | Useful next action (`Create`, `Join`, `Upload`, `Add character`) | Blank unlabelled region |
| Permission denied | Neutral explanation and safe route back | Expose secret entity name, ID, or payload |
| No internet / socket loss | `Reconnecting…` banner and temporarily disabled durable commands | Claim unacknowledged moves were saved |
| Save in progress | `Saving…`, disable duplicate submission if needed | Show `Saved` optimistically |
| Validation failure | Field-level errors with fixes; preserve user input | Erase an incomplete character draft |
| Version conflict | Compare/reload/retry flow, clear server version | Silent last-write-wins overwrite |
| Asset upload failure | Reason, size/type guidance, retry | Publish broken/unauthorized asset URL |
| Missing rules module | Explicit `Unsupported` with manual fallback if allowed | Fabricate a rule outcome |
| Expired membership | Clear sensitive UI, navigate to campaign list | Keep stale private data in memory |

### 13.2 Connection and persistence indicators

Differentiate `Connected` (socket), `Synced` (viewer-safe state current), and `Saved` (specific durable edit acknowledged). They are not synonyms. When the game server restarts, preserve last acknowledged local state while disabling new durable commands until a safe current snapshot is loaded; if an action had an unknown outcome, check its command receipt before offering retry.

Do not implement a fake offline-sync queue with guessed conflict resolution. The offline baseline is read-only or explicitly provisional drafts, followed by a validated reconnect/snapshot workflow.

---

## 14. Accessibility and responsive acceptance requirements

- All meaningful DOM controls are keyboard operable, with visible focus and a predictable tab order.
- Use labels, headings, form group descriptions, and accessible error announcements; do not rely on placeholders alone.
- Map tool rail, selection and token movement have keyboard/button alternatives for supported basic interactions. A purely canvas-only interface is insufficient.
- Respect reduced-motion preferences for pings, transitions, rain and animated dice; provide nonanimated result display.
- Use contrast-checked text, progress indicators, statuses and interactive targets. Never convey readiness/HP/saving state by color alone.
- Avoid automatic focus theft on socket updates; announce meaningful turn/event changes without flooding assistive technology.
- Zoom to at least 200% without making character forms unusable; support responsive drawers and keyboard-dismissable dialogs.
- On small screens, maintain the game's essential read/move/roll/chat workflows even if advanced dungeon editing requires desktop.
- Use accessible hit targets and pointer-cancel handling for touch gestures; support both mouse and touch where applicable.
- Never show a modal confirmation that can be bypassed by accidentally triggering a background map action.

Run keyboard-only and screen-reader smoke tests locally; add automated accessibility checks where practical. The desired target is WCAG 2.2 AA for DOM UI, with documented canvas-specific alternatives and limitations rather than a false blanket-compliance assertion.

---

## 15. UX ↔ backend integration contracts (do not fork the API)

### 15.1 REST-owned experiences

Authentication follows Better Auth. Campaigns, invitations, actors/character data, scenes, private uploads, journal/history, ruleset descriptions and saved content use the existing documented REST routes and version behavior in `API_CONTRACTS.md`.

**Known coordinated update:** `CHARACTER_SHEETS.md` / `PHASES.md` v1.2 introduce **minimum Phase 2 character creation and readiness**, while `API_CONTRACTS.md` originally labeled generic actor endpoints as **Phase 3**. Before Phase 2 implementation, explicitly reconcile the actor-read/create/patch route timing and readiness/approval request schema in `API_CONTRACTS.md` and the corresponding tasks. This UI document proposes an experience, **not** new undocumented URLs or data fields.

### 15.2 Socket.IO-owned experiences

Active token movement, dice, initiative, HP, fog and live scene activation use `REALTIME_PROTOCOL.md` command and ACK conventions. Live chat sends likewise use documented scoped socket paths when Phase 4 arrives. REST must not become a competing live-move or live-dice writer.

### 15.3 Data model boundaries

Reuse `campaigns`, `campaign_members`, `campaign_invites`, `actors`, `actors.sheet_data`, `actor_items`, `actor_spells`, `actor_spell_slots`, `scenes`, `tokens`, `encounters`, `game_sessions`, `rulesets`, `journal_entries`, `assets` and other existing tables defined in `DATABASE_SCHEMA.md`. **Do not invent a `ui_character_approvals` table, global role flag, or separate UI campaign-save database** without reviewed schema amendment. `campaigns.settings.rulesEngine` and versioned character creation metadata have proposed shapes documented in their owner specs and need strict validation.

---

## 16. Implementation order tied to PHASES.md and TASKS.md

| Phase | UI deliverables | Local end-to-end checkpoint |
|---|---|---|
| **0** | Design tokens, Next.js app shell, component patterns, placeholder skeletons | Clean local startup, no Railway credentials, accessible empty states |
| **1** | Login, campaign cards/dashboard, campaign setup, member invites and role-aware navigation | DM creates campaign; player redeems invite; no cross-campaign data displayed |
| **2** | My Characters + minimal editable form + readiness/approval gate; first PixiJS tabletop and map tools | Player saves draft, becomes eligible, selects PC, enters live map; reconnect and week-later resume work |
| **3** | Complete seven-tab original character sheet, quick drawer, combat/dice/fog/ruler/draw UI | One full local game-night scenario, persisted PC changes and private rolls |
| **4** | Journal, quests, sessions, chat/whispers, handouts, AV panel | Safe party communication and private DM content; no AV blocks if unavailable |
| **5** | Advanced map controls, hex, geometry, dynamic lighting, spells/objects | Geometry visibility and map tools behave correctly by role |
| **6** | Guided creation wizard, progression, compendium, loot/shop, dungeon editor, advanced rule-config UX as supported | Optional wizard feeds **same** existing actor; settings persist independently per campaign |
| **7** | Dice animations, weather/effects, AI DM draft UX and polish | Effects do not alter authoritative results; AI drafts never auto-publish |
| **8** | Release-ready responsive/accessibility sweep, local game-night rehearsal; approved promotion only | Local Gate A → explicit Git Gate B → Railway staging Gate C → Railway production Gate D |

**Game Rules UI delivery note:** Basic campaign/ruleset choice can exist as a visible placeholder or initial freeform selection as early as Phase 1, but individual automated rule controls must only be functional after their server modules, typed settings validation, and documented API change contract exist. Avoid implying every 2024 ruleset rule is automated in Phase 2 or Phase 3. Coordinate implementation with `GAME_RULES.md` and approved phase tasks; never invent a new phase by editing this file alone.

All Phase 0–7 work stays **local** (local PostgreSQL and local private object store). No hosted Railway PostgreSQL or Railway assets for routine development. Phase 8 promotes only with separate owner approval for local release candidate, Git remote push, Railway staging and Railway production. No Supabase anywhere.

---

## 17. Local UI acceptance test catalog

### 17.1 Phase 1 — navigation, login and invites

- [ ] UX-01 New user can register/login/logout and see only their campaigns; recovery functions only when configured.
- [ ] UX-02 Owner DM can create, rename, archive and manage multiple campaigns without confusing contexts.
- [ ] UX-03 Signed-out invite redirects to sign-in and resumes a safe redemption flow afterward.
- [ ] UX-04 Co-DM sees only granted DM controls; spectator never sees edit actions as available.
- [ ] UX-05 No campaign information leaks from guessed URLs, card thumbnails, search or tooltips.

### 17.2 Phase 2 — required character onboarding and map

- [ ] UX-06 Player logs in, joins a campaign, creates a draft and sees an autosave status that matches committed server state.
- [ ] UX-07 Closing/reopening the browser and restarting the local game API restore the saved character draft.
- [ ] UX-08 Missing required fields provide field-level guidance; unready players can enter only the safe lobby, not live play.
- [ ] UX-09 DM review ON creates a review state and blocks game entry until approved or permitted audited bypass.
- [ ] UX-10 One selected eligible PC enters live map; spectator and management-only DM are not incorrectly required to make a PC.
- [ ] UX-11 DM and player view the same authorized token movement in separate browser sessions; failed move preview rolls back.
- [ ] UX-12 Scene switches and reconnect never reveal DM-only layers/hidden tokens.
- [ ] UX-13 Square-grid coordinates, pan/zoom, fullscreen and controls work at target desktop/tablet widths.

### 17.3 Phase 3 — full sheet, rules-aware actions and combat

- [ ] UX-14 All functional field categories from both uploaded PDF pages exist in the original tabbed sheet and are editable or explicitly derived when supported.
- [ ] UX-15 Simultaneous sheet edit conflict is detected, explained and reconciled without silent overwrite.
- [ ] UX-16 Skill, attack and saving throw buttons show pending/committed/error states and respect roll audience permissions.
- [ ] UX-17 Manual HP and resource edits obey role and campaign rule configuration, with no client-forged results.
- [ ] UX-18 Initiative sidebar, conditions, turn state and HP survive local server restart.
- [ ] UX-19 Disabled movement enforcement does not disable movement itself or erase measurements.

### 17.4 Phase 4–7 — advanced UI

- [ ] UX-20 Whisper recipient is visible to sender; unauthorized account cannot retrieve whisper via search/history.
- [ ] UX-21 Handout and journal visibility remain correct after role revocation and reconnect.
- [ ] UX-22 AV denial/unavailable devices do not stop the tabletop.
- [ ] UX-23 Hex and advanced visual effects don't break camera, grid selection or touch usage.
- [ ] UX-24 Optional guided creator preserves existing manual character drafts and correct campaign ownership.
- [ ] UX-25 DM can compare, preview and save independent rule toggles; players see only published rules summary.
- [ ] UX-26 Unsaved rules edit or API version conflict never silently replaces another DM/co-DM's committed settings.
- [ ] UX-27 Disabled spell-slot or encumbrance enforcement retains previously saved slot counts, items and weights.
- [ ] UX-28 Dice animation and weather visuals respect reduced-motion preferences and never alter server game outcomes.
- [ ] UX-29 AI draft remains DM-private until explicitly approved/published.

### 17.5 Cross-cutting quality and release

- [ ] UX-30 Keyboard-only account, character, rules and basic tabletop journeys are usable; dialogs trap/restore focus correctly.
- [ ] UX-31 At 200% text zoom and small viewport, character form remains usable and crucial map controls are reachable.
- [ ] UX-32 Every major view handles loading, empty, validation error, offline/reconnect, permission change and save conflict correctly.
- [ ] UX-33 Automated tests use role-scoped fixtures and negative authorization assertions, not just screenshot snapshots.
- [ ] UX-34 All UI acceptance evidence is captured **locally** before requesting any Git/Railway promotion.

Implement test IDs into the existing Vitest/Playwright testing framework as appropriate. A check is **not complete** merely because a component renders: test its actual backend behavior, role filtering, durable write and reload/reconnect path.

---

## 18. Open design decisions — record rather than assume

1. Final product/game name, color palette and visual theme; functional defaults above do not block Phase 0.
2. Whether players may create a new campaign from their general account dashboard: account-level ability exists, but campaign-specific owner role still governs each campaign.
3. Whether the lobby displays published party summaries before all player characters are ready; default to minimal disclosed information.
4. Sheet privacy policy for player-to-player viewing and which published fields are visible; authorization policy remains authoritative.
5. Default ruleset/edition and associated licensed content; **Freeform/no edition** is the safe starting point.
6. Exact timing and interface contract for a functional rules toggle editor; `GAME_RULES.md` semantics must be implemented before relying on it.
7. Full character approval API shape and whether a DM may request edits with comments; reconcile with `API_CONTRACTS.md` before Phase 2.
8. Any optional media/testing provider setup; keep local game usable without LiveKit credentials.
9. Advanced editor touch experience and target performance at larger scene sizes; benchmark after implementation.
10. The actual available assets/characters for screenshot and accessibility testing; use original or licensed placeholder art.

Log resolutions in `DECISIONS.md` when that document is created. If a decision requires changes to an authoritative API/schema/protocol file, make that change in a **separate, owner-approved, one-file-at-a-time documentation update** rather than pretending the UI spec alone establishes it.

---

## 19. Claude implementation checklist and handoff format

When building a screen or user journey:

1. Read `CLAUDE.md`, current `TASKS.md` active package, the relevant owner spec(s), and this document.
2. Work **only** within the authorized phase/task. Do not implement later-phase controls merely to satisfy a mockup.
3. Wire UI through existing shared request types and contracts; if a contract is missing, document the needed amendment and stop that subfeature until reviewed.
4. Use server-projected data and approved role grants. Test with owner DM, grant-limited co-DM, player and spectator.
5. Implement loading/empty/denied/offline/saving/conflict states, not just the happy path.
6. Run unit, integration and Playwright tests locally, including database persistence and a restart/reconnect rehearsal.
7. Report completed task IDs, tests and evidence, files changed, unresolved questions and **next single recommended task**. Never mark unfinished work done.
8. Do not push Git, provision Railway, deploy, or request production credentials during Phases 0–7. Follow the separate Phase 8 approval gates.

**Definition of done for this document:** `UI_UX_SPEC.md` is present as one downloadable Markdown file, internally aligned with the 13 original project files, contains actionable UX screens and role/saving states, and explicitly identifies remaining contract gaps without changing any other project file.
