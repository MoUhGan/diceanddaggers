# TEST_PLAN.md — Custom D&D VTT Verification & Release Gates

> **Status:** Specification v1.0, 2026-11-09. **No tests have been executed; no features or phases are claimed complete.**  
> **Audience:** Claude / Claude Code, project owner (DM), and a small private group of 4–5 players.  
> **Implementation order:** Build and test **locally** (Phases 0–7 and Phase 8 Gate A) → **owner-approved** Git remote push (Gate B) → **owner-approved** Railway staging (Gate C) → **owner-approved** Railway production (Gate D).  
> **Local infrastructure:** Next.js `web`, Fastify/Socket.IO `game-api`, local PostgreSQL, local private S3-compatible bucket (SeaweedFS locally, ADR-026); LiveKit mock or self-hosted local/test setup when appropriate.  
> **Final hosted infrastructure:** Railway `web` + `game-api` + **independent Railway PostgreSQL** and private Railway asset bucket per staging/production environment. **Never use Supabase.**  
> **Scope:** Test planning and evidence standards only. This file does not add new endpoints, tables, protocol messages, mechanics, or features; their canonical specifications remain in the companion documents.

## 1. Objective and document authority

This plan tells Claude **what to test, when to test it, and what evidence qualifies as passing**. The game must reliably let friends create a character **after logging in and before live play**, share a synchronized map, save their campaign for weeks, and return without losing progress. Advanced tools must never break basic gameplay.

Follow, in order when conflicts arise, the precedence and conflict-handling procedure in `CLAUDE.md`; ask for a documented owner decision instead of guessing. Other authorities:

| Source file | Primary contract to test |
|---|---|
| `MASTER_PLAN.md` | Full selected feature inventory and acceptance expectations |
| `PHASES.md` v1.2 | Phases 0–8, work packages P0-01 through P8-16, exit criteria, owner approval gates |
| `TASKS.md` v1.2 | Work item IDs, test evidence, completion flags, current active Phase 0 |
| `DATABASE_SCHEMA.md` | Tables, constraints, transactional durability, Drizzle migrations, environment separation |
| `ARCHITECTURE.md` | Web/API ownership, authoritative state, storage adapter, code boundaries |
| `AUTH_AND_PERMISSIONS.md` | Better Auth, campaign roles and grants, ownership, private data projections |
| `REALTIME_PROTOCOL.md` | Socket.IO message shapes, idempotency, ACKs, reconnect and sanitization |
| `API_CONTRACTS.md` | Versioned REST surface, response/error envelopes, field validation |
| `MAP_ENGINE.md` | PixiJS 8, grids, geometry, fog, walls, lighting and scene editing |
| `GAME_RULES.md` | Rules presets, OFF/WARN/ENFORCE behavior, rule versioning, DM authority |
| `CHARACTER_SHEETS.md` | PDF field coverage, drafts, autosave, selection, readiness and approval |
| `UI_UX_SPEC.md` | DM/player/spectator flows, responsive UI, save and connection states |
| `RAILWAY_DEPLOYMENT.md` | Gate approvals, Git promotion, hosted validation, backup and recovery |

**Do not create a standalone `SECURITY.md`.** This is a private friends-and-fun project, not a public marketplace. However, login security, role/ownership checks, private DM content, and durable save integrity are **non-negotiable tests** even when game rules are disabled.

### 1.1 Out of scope for this document

- Choosing an unconfirmed D&D edition or inventing exact class, spell, monster or advancement mechanics.
- Copying the supplied Wizards of the Coast 2024 character-sheet artwork, distinctive layout or branding. The two-page PDF is only a **functional field reference**.
- Provisioning Railway, creating remote Git repositories, pushing code, claiming test passes or changing phase statuses during document writing.
- Creating new schema fields, API routes, socket events, or rules behavior to make tests easier. Propose those separately and update the authoritative docs only with approval.

## 2. Principles: meaningful quality without unnecessary overhead

1. **Test the player journey first.** Login → accept invite → make/select character → save draft → submit and optionally obtain DM approval → pass readiness check → join live map → play → return later.
2. **Server owns the truth.** Browser displays alone are not proof of permissions, rolls or saving. Verify state through authorized API responses and isolated database assertions.
3. **A successful save is a committed write.** Do not display *Saved* until the server confirms persistence; an emitted socket packet or pending HTTP request is insufficient.
4. **Each role gets a safe view.** Every test of private data includes direct REST/socket/snapshot/history/file access, not just hidden buttons.
5. **No silent loss.** Retry, duplicate request, browser refresh, app restart, migration and DB restore must preserve the last committed state.
6. **Deterministic tests by default.** Seeded fixtures, controlled clocks, bounded eventual assertions, and isolated disposable state; only true randomness tests use statistical smoke checks without flaky exact outcomes.
7. **Small increments.** Add tests alongside each feature in its planned phase. Do not defer all testing until Phase 8.
8. **Only report what ran.** Document executed command, environment, commit, result, failure artifacts and untested scope. Never convert planned scenarios into checked-off successes.
9. **Gameplay rules are optional; permissions are not.** Freeform mode cannot turn off authentication, DM-only privacy or character eligibility without an authorized recorded waiver.

## 3. Environments and prohibitions

| Environment | When | Database and assets | Allowed tests and restrictions |
|---|---|---|---|
| Local development | Phases 0–7 and 8 Gate A | Persistent **local PostgreSQL** and local private bucket | Manual feature work; do not erase developer data without approval |
| Local automated testing | Every phase | **Disposable independent** local PostgreSQL DB/container and bucket | Seed synthetic accounts/campaigns; migrations, integration and browser E2E; safe reset only here |
| Local release rehearsal | Phase 8 Gate A | Persistent nonproduction local data, intentionally backed up | DM + 4–5 players; restart and restore without deleting volumes |
| Railway staging | Phase 8 Gate C, after Gates A and B approvals | Staging Railway PostgreSQL + **staging private bucket** | Synthetic data; verify hosted-specific behavior and restore to isolated destination |
| Railway production | Phase 8 Gate D, after Gate C approval | Independent production Railway PostgreSQL + **production private bucket** | Minimal nondestructive smoke tests, backups and owner-approved changes only |

**Never** use real production accounts, secrets, invitations, private notes, campaign content, or assets in test fixtures by default. Never point automated tests at staging or production. The final Railway DB is not the development DB. Schema migrations do **not** automatically transfer local characters, campaigns or map files to Railway; any transfer requires a separate approved plan.

### 3.1 Preconditions for a reliable local test run

- Local services run from a documented `pnpm` workspace/monorepo; no undeclared hosted dependency required to exercise the baseline game.
- The local PostgreSQL 17 service and SeaweedFS are available (`pnpm services:status`); local Postgres and private S3-compatible storage can be started reproducibly.
- A test-specific `DATABASE_URL` and test bucket are clearly distinct from development and Railway credentials.
- Better Auth test accounts are generated using the chosen adapter; **never hardcode or hand-edit its authoritative schema**.
- Latest versioned Drizzle migrations have been applied to a clean disposable database.
- Seed scripts create all synthetic fixtures needed; all test records are isolated by run ID.
- Test artifacts go to ignored local directories; no secrets or private user payloads in snapshots/logs.

## 4. Test pyramid, tools and commands

| Layer | What it proves | Suggested tools / implementation guidance | Frequency |
|---|---|---|---|
| Typechecking and lint | Safe TypeScript contracts, general code quality | `tsc`, ESLint, formatter | Every change |
| Unit | Geometry, rule registry, formulas, validators, readiness state machine, safe projections | Vitest or chosen workspace runner | Every change |
| Database integration | Drizzle migrations, constraints, transactions, dedupe, rollback/restore | local PostgreSQL, fixtures | Each schema/logic change |
| REST/API integration | Auth, roles, validated request/response, resource ownership | Fastify inject or HTTP client | Each route change |
| Socket.IO integration | Room permissions, ACK timing, commit order, reconnect, privacy | Real test socket clients + game-api | Each realtime change |
| Browser E2E | Actual DM/player flows, map controls, sheet edits, error states | Playwright, isolated browser contexts | Each user-facing milestone |
| Multi-client manual | Group experience, voice/video, large maps, polish | Local browsers/devices, network throttling | Phase exit and Gate A |
| Storage/recovery | Expiring asset links, asset isolation, DB + bucket restores | SeaweedFS/local S3 adapter, `pg_dump`/restore drill | Phase 2 onward, Gate A, then staging |
| Hosted smoke | Railway configuration and real TLS/WSS/storage differences | Small nondestructive test suite | Only Gates C and D |

Commands are **intended package-script contracts**, not a claim that the scripts exist today. In Phase 0 Claude must implement or reconcile the scripts with actual repository structure:

```bash
# Run locally once repository scripts exist; record exact command and result.
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
pnpm build
```

Prefer explicit test setup commands exposed as `pnpm test:db:prepare` / `pnpm test:seed` **if implemented**, rather than undocumented destructive reset commands. Use separate one-shot migration and startup steps as specified in `RAILWAY_DEPLOYMENT.md`. Fail fast if the test DB connection target cannot be verified as disposable/local. CI should run safe lint/type/unit and disposable-service integration/E2E where feasible; CI is not permission to deploy.

### 4.1 CI and local acceptance policy

- **Every work package:** relevant tests + lint/typecheck; build when application integration changed.
- **Every phase exit:** full currently applicable unit/integration/E2E suite + manual browser smoke and a local restart test if persistent state changed.
- **Every regression bug:** a new test that fails before the fix and passes after it, where practical.
- **Before Git Gate B:** clean local release candidate, all required feature tests green, no critical/unresolved privacy or data-loss bugs, owner-approved documented deferrals.
- **Before Railway production:** staging has independently passed hosted smoke and recovery. Local passing tests alone do not count as staging verification.

## 5. Required fixture catalog

Use fixture builders, not a shared uncontrolled database.

| Fixture ID | Data setup | Purpose |
|---|---|---|
| `FX-01` | DM owner `dmA` + Campaign A and Campaign B | Same owner, multiple distinct campaigns |
| `FX-02` | DM `dmB` + independent Campaign C | Cross-tenant reads/writes denied |
| `FX-03` | Player `p1`, `p2`, `p3`, `p4`, `p5`, all unique accounts | Expected game-night concurrency |
| `FX-04` | Co-DM `co1` with **limited explicit** grants; spectator `sp1` | Fine-grained role policy and read-only views |
| `FX-05` | Campaign A invite valid, expired, revoked, used-up, duplicate | Atomic redemption and token hash checks |
| `FX-06` | Campaign A square-grid scene, two backgrounds/objects, PC tokens, hidden monster/token, DM layer | Map transforms and privacy projections |
| `FX-07` | Campaign A second scene; Campaign B independent scene | Scene switching and isolation |
| `FX-08` | PC drafts `draftEmpty`, `draftIncomplete`, `ready`, `pending_review` (was "submitted", ADR-041), `approved`, `changes_requested`, `rejected`, `retired` | Character lifecycle and readiness |
| `FX-09` | Two owned PCs for `p1`, different owner PC for `p2`; optional DM waiver | Single selected PC/ownership and eligibility |
| `FX-10` | Rules presets Freeform, Rules-Light, Standard, Strict, Custom | Disabled/advisory/enforced game rules |
| `FX-11` | Encounter with initiative, HP, conditions, private roll, public roll | Combat transactions and audience |
| `FX-12` | Party and whisper chat channels; DM-only journal/handout; published quest | Chat/media/quest authorization |
| `FX-13` | Local private image/object, expired signed read URL, invalid MIME file | Upload/download authorization and expiration |
| `FX-14` | Command UUID with precommit, committed, duplicate, failed, and retry cases | Exactly-once effect per accepted command, not exactly-once network delivery |
| `FX-15` | Known seed/data backups from a local test DB plus bucket | Migration, restart and recovery drills |

Fixtures must not assume the chosen D&D rules edition; use invented or appropriately licensed sample creatures/spells and original art. Mark sample values as synthetic, not official rules data. Reuse existing table relationships and Better Auth adapter-generated IDs rather than inventing independent auth tables.

## 6. Standard test record and evidence

Every new scenario gets a stable ID, phase, **Given / When / Then** conditions, automation level, reference to its owning requirement, and evidence. Suggested evidence columns:

```text
ID | Phase | Source requirement | Level | Status | Command or steps |
Observed result | Commit SHA | Fixture/version | Log/screenshot path | Notes
```

Allowed statuses: `NOT RUN`, `PASS`, `FAIL`, `BLOCKED`, `DEFERRED (owner-approved)`. No prechecked items in this specification. Attach failing Playwright traces, screenshots and sanitized logs when relevant. A flaky test is **not PASS**; record the flake, root cause and rerun procedure. Results for local tests must state **LOCAL**; do not describe them as Railway staging/production results.

## 7. Phase 0 — infrastructure and developer experience

| ID | Scenario and expected result | Level |
|---|---|---|
| `T0-01` | Clean clone/install and documented local startup work with no hosted credentials | Manual + CI |
| `T0-02` | local PostgreSQL and private local S3 store start/stop without deleting persistent developer volumes | Integration |
| `T0-03` | Disposable test DB and bucket are isolated from developer data, and cleanup targets only disposables | Integration |
| `T0-04` | Generated Better Auth schema + app Drizzle migrations apply to **clean** disposable DB | DB |
| `T0-05` | A later migration applies against **populated** local fixture DB preserving rows and FK constraints | DB |
| `T0-06` | Local app and game-api health endpoints run, fail clearly if required local dependencies unavailable | API |
| `T0-07` | Lint, typecheck, test, test:integration, test:e2e and build scripts are reproducible/documented | CI |
| `T0-08` | `.env` examples are placeholders only; actual credentials, DB dumps, uploads and volumes are ignored by Git | CI/manual |
| `T0-09` | Local database and object backups can be produced, inspected and restored to a **separate** test destination | Recovery |

**Phase 0 exit:** Exit criteria in `PHASES.md` P0-01–P0-08 actually pass. No Railway services have been provisioned and no Git remote push occurred. Initial status: **NOT STARTED**.

## 8. Phase 1 — accounts, permissions, campaigns and invitations

| ID | Scenario and expected result | Level |
|---|---|---|
| `T1-01` | DM registers/logs in/logs out; expired, malformed or revoked session cannot access protected endpoints | E2E/API |
| `T1-02` | DM creates two campaigns, renames, archives, soft-deletes/restores as allowed; data persists across restart | API/E2E/DB |
| `T1-03` | Player uses valid invite to join only the intended campaign; no unintended campaign access | API/E2E |
| `T1-04` | Expired, revoked, duplicate, exhausted and concurrent invite redemptions are rejected or idempotently handled | API/DB |
| `T1-05` | Co-DM can perform only separately granted operations; spectator cannot create/edit private game state | API |
| `T1-06` | Campaign C member cannot enumerate/read/write Campaign A actors/scenes/journals by guessing IDs | API |
| `T1-07` | Membership removal, permission downgrade and logout immediately block future API/socket privilege | API/socket |
| `T1-08` | UI menu reflects permitted role, but direct unauthorized requests remain denied independently of UI | E2E/API |

**Phase 1 exit:** Two distinct campaigns and users remain isolated; no special access leaks via invitations, search or direct URLs.

## 9. Phase 2 — first map and required pre-game character onboarding

### 9.1 Map and realtime baseline

| ID | Scenario and expected result | Level |
|---|---|---|
| `T2-01` | Authorized DM uploads map/token/portrait through local private storage adapter; metadata links to right campaign | API/storage |
| `T2-02` | Invalid MIME/oversized upload rejected; unauthorized object key or expired URL cannot bypass access | API/storage |
| `T2-03` | Square grid alignment, zoom/pan/fullscreen coordinate transforms produce correct token cell/snapping | Unit/E2E |
| `T2-04` | DM moves permitted token; all authorized clients converge on server-committed target cell | Socket/E2E |
| `T2-05` | Two simultaneous moves using resource versions resolve deterministically; stale command rejected safely | Socket/DB |
| `T2-06` | Same `commandId` retried after timeout applies only **one** lasting move and returns duplicate-safe result | Socket/DB |
| `T2-07` | Hidden layers and undiscovered monsters do not appear in player/spectator snapshot, socket delta, API or logs | API/socket |
| `T2-08` | Scene switch, refresh, disconnect and game-api restart recover the last committed scene/positions | E2E/DB |
| `T2-09` | DM + five synthetic player clients join; unauthorized/spectator moves rejected; presence reconnects/settles | Multi-client |
| `T2-10` | Expired asset links can be renewed by permitted users after refresh and denied to outsiders | API/storage |

### 9.2 Character onboarding: **must precede live player entry**

| ID | Scenario and expected result | Level |
|---|---|---|
| `T2-11` | After login, player creates campaign-owned PC draft and reaches basic sheet without joining gameplay | E2E/API |
| `T2-12` | Empty/incomplete draft autosaves with ACK, closes browser, resumes identical fields after restart | E2E/DB |
| `T2-13` | Minimum `tabletop-basic-v1` readiness profile checks required fields, while `freeform-minimal-v1` follows its own validated requirements | Unit/API |
| `T2-14` | With DM review OFF, server-validated ready selected PC qualifies; with review ON, only approved selected PC qualifies | API/E2E |
| `T2-15` | DM/co-DM with grant approves or requests changes; player cannot self-approve via forged JSON/HTTP/socket | API/socket |
| `T2-16` | One player has two drafts; changing selected PC is explicit and does not replace/delete another draft | API/DB |
| `T2-17` | Player without eligible PC is denied direct live-play URL, REST game-access and Socket.IO join/commands; lobby/draft remains accessible | E2E/API/socket |
| `T2-18` | DM grants narrowly scoped recorded waiver and later revokes it; entry eligibility changes accordingly | API/DB |
| `T2-19` | Spectator and nonplaying co-DM can view allowed session without an invented required PC | E2E/API |
| `T2-20` | User cannot read/edit another player’s private sheet or reuse a character from the wrong campaign; role change/reconnect revalidates | API/socket |
| `T2-21` | Concurrent sheet saves with stale `actors.version` preserve both committed history and signal conflict instead of silently overwriting | API/DB |
| `T2-22` | Ineligible player remains blocked after reconnect, membership revocation, character retirement or approval rescind | Socket/E2E |

**Phase 2 exit:** A player must log in, create/select and persist a ready/approved sheet (or obtain scoped DM waiver) **before entering live play**; the saved map and player-visible state reliably survive app restart. Advanced complete sheet fields are not a Phase 2 prerequisite.

## 10. Phase 3 — full character sheets, dice, combat and fog

### 10.1 Two-page functional field coverage

| ID | Scenario and expected result | Level |
|---|---|---|
| `T3-01` | Identity and progression fields: name, species, class/subclass, level, background, XP/advancement | E2E/API |
| `T3-02` | Six abilities and modifiers, every skill/saving throw, proficiencies and passive perception | Unit/E2E |
| `T3-03` | AC, shield, initiative, speed, size, max/current/temp HP, hit dice, death saves, inspiration | Unit/E2E |
| `T3-04` | Weapons, attack bonuses/DCs, damage/type, cantrips, features, feats and species traits | E2E/API |
| `T3-05` | Spellcasting ability/modifier, spell save DC, spell attack, prepared spells, levels 1–9 slots, concentration/ritual/material flags | E2E/API |
| `T3-06` | Equipment, coins CP/SP/EP/GP/PP, attunement, languages, appearance, alignment, backstory/personality | E2E/API |
| `T3-07` | Noncaster does not have to fill in spell slots to meet readiness profile; flexible edition-neutral entry works | E2E/API |
| `T3-08` | Whole sheet and compact in-game drawer stay consistent; edits survive refresh, restart and weekly-return simulation | E2E/DB |
| `T3-09` | Calculated values respect campaign-configured rule pack; rule-off allows manual entry, without applying unchosen edition assumptions | Unit/API |

### 10.2 Game-night actions

| ID | Scenario and expected result | Level |
|---|---|---|
| `T3-10` | d4/d6/d8/d10/d12/d20/d100 server rolls are bounded, valid, persisted and audience-projected correctly | Unit/socket/DB |
| `T3-11` | Advantage/disadvantage/modifiers produce authoritative results and agree with displayed UI | Unit/E2E |
| `T3-12` | DM-only and private rolls are absent from other players’ live events, history, snapshot and cached reads | API/socket |
| `T3-13` | Initiative creation, next-turn, turn count and encounter end persist; unauthorized turn advance denied | Socket/DB |
| `T3-14` | Concurrent damage/healing, duplicate commands and stale versions do not cause lost HP updates | Socket/DB |
| `T3-15` | Conditions/status icons, saved encounter, and active combat state survive restart and scene revisit | E2E/DB |
| `T3-16` | Fog reveal/hide, drawing, ruler, ping and measured distances correspond to map coordinates and role access | Unit/E2E/socket |
| `T3-17` | All changed values match server-committed state after reconnect; visual previews don't count as committed moves | Socket/E2E |

**Phase 3 exit:** 1 DM and a small group can finish a complete first combat using their persisted character sheets and see appropriately scoped dice/fog events.

## 11. Phase 4 — story, chat and voice/video

| ID | Scenario and expected result | Level |
|---|---|---|
| `T4-01` | Session history, recaps, NPCs, locations, quests, journals and handouts save/load in intended campaign | API/E2E |
| `T4-02` | DM-only note or secret handout isn't readable through file URL, guessed REST ID, socket replay or spectator view | API/socket/storage |
| `T4-03` | Party chat delivers and persists only to permitted channel participants | Socket/DB |
| `T4-04` | Private whisper reaches only sender and intended recipients, including history and reconnect | Socket/API |
| `T4-05` | Edits/deletes/moderation follow author/grant policy and do not expose deleted private content | API/socket |
| `T4-06` | LiveKit tokens are short-lived, scoped to right room/identity/role; unauthorized users can't mint a room token | API/AV |
| `T4-07` | Microphone/camera mute, connection drop, rejoin and participant indicators work in approved local/test media setup | Manual |
| `T4-08` | Without LiveKit credentials or when media service fails, basic map/dice/chat/gameplay remain usable | E2E |

**Phase 4 exit:** Campaign narrative tools and private communications work; media failures do not prevent friends from playing.

## 12. Phase 5 — advanced maps, walls, visibility and lighting

| ID | Scenario and expected result | Level |
|---|---|---|
| `T5-01` | Square and hex grids agree with screen↔world transforms, path measurement and token snapping | Unit/E2E |
| `T5-02` | Walls block correct combinations of movement, light and vision; doors open/close persist and re-render | Unit/socket/DB |
| `T5-03` | Dynamic light, torch range, darkvision/line of sight display only server-authorized information | Unit/API/E2E |
| `T5-04` | Fog reveal and hidden token visibility remain isolated after light change, scene switch and reconnect | API/socket |
| `T5-05` | Spell cone/circle/line templates and terrain props share correct scene coordinates, with controlled rule interpretation | Unit/E2E |
| `T5-06` | Larger maps, repeated movement and effects perform within recorded hardware/network targets; no claim of target met without measurement | Performance |

**Phase 5 exit:** Advanced vision and grid options do not break safe, synchronized first-version maps.

## 13. Phase 6 — worldbuilding, compendium, advancement, loot and shops

| ID | Scenario and expected result | Level |
|---|---|---|
| `T6-01` | In-app dungeon editor saves objects and maps and reloads without lost layers | E2E/DB |
| `T6-02` | Optional guided character wizard creates valid editable PC and maintains manual creation flow | E2E |
| `T6-03` | Level/XP/milestone tracking and character history persist; DM correction doesn't erase previous history | DB/E2E |
| `T6-04` | Rules/creature compendium search filters and labels each entry's licensed/original source correctly | API/E2E |
| `T6-05` | Familiar/pet/companion ownership and token controls stay scoped to approved owners | API/socket |
| `T6-06` | Encounter difficulty estimator labels assumptions; does not present a guessed edition formula as authoritative | Unit/E2E |
| `T6-07` | Two concurrent shop purchases or party-loot transfers do not double-spend or produce negative stock/currency | DB/socket |
| `T6-08` | Duplicate shop transaction request is idempotent; audit/history reflects one effective transfer | DB/socket |

**Phase 6 exit:** DM can author a map and manage a party's advancement and economy without inconsistent or unlicensed data.

## 14. Phase 7 — visuals, weather, optional AI

| ID | Scenario and expected result | Level |
|---|---|---|
| `T7-01` | Animated dice shows the exact server-generated roll; visuals never substitute client RNG for authority | Unit/E2E |
| `T7-02` | Turning animation off/reduced motion on preserves dice, combat and map accessibility | E2E |
| `T7-03` | Weather effects toggle and never reveal hidden areas/tokens inadvertently | E2E |
| `T7-04` | AI DM prep is opt-in and produces **editable DM-only drafts**, never auto-published material | API/E2E |
| `T7-05` | Absent or failing AI provider doesn't block game-night gameplay, and provider key is server-only | API/E2E |
| `T7-06` | Keyboard navigation, focus, readable contrast and tablet-responsive UI remain usable | E2E/manual |
| `T7-07` | Rules toggle presets and per-rule OFF / advisory-WARN / enforced modes persist and behave consistently during active play | Unit/API/E2E |

**Phase 7 exit:** Optional polish remains optional and does not destabilize authoritative gameplay.

## 15. Cross-phase regression suites

Run after any shared change affecting auth, schema, game engine, socket layer or asset policy.

### 15.1 Rules toggle matrix

| Mode | Expected effect | Required test |
|---|---|---|
| Disabled / OFF | Do not mechanically enforce the optional game rule; preserve manual table play | Valid action accepted as permitted by core data constraints; no unauthorized privilege |
| Advisory / WARN | Flag the rule without automatically rejecting allowed DM/manual override | Warning is visible, nonblocking, permission-safe |
| Enforced / ON | Reject or resolve according to selected, supported ruleset | Deterministic server decision; versioned settings persisted |

Test the selected presets Freeform, Rules-Light, Standard, Strict, Custom and independently toggle initiative, movement restrictions, critical handling, concentration, slots, damage/healing validation and encumbrance **when that rule has actually been implemented**. Confirm a DM-only rules settings change requires correct grant, emits the documented safe projection and does not secretly mutate unrelated historical dice or character state. If edition-specific calculations remain undecided, record **BLOCKED/NOT APPLICABLE**, not a fabricated pass.

### 15.2 Socket.IO persistence matrix

- Successful durable ACK occurs only **after DB commit**; force failure before commit and confirm no success ACK or visible lasting mutation.
- Simulate process crash after commit/before fanout: reconnect/refresh returns the committed value; do not claim exactly-once broadcast delivery.
- Duplicate `commandId` with same actor/intent returns stored result and does not apply again; conflicting reuse does not overwrite original.
- Concurrent token moves respect the **resource version**, not an unrelated global event counter; two conflicting edits do not silently overwrite.
- On reconnect, membership and player-character readiness are revalidated; snapshot and delta projections contain only currently authorized information.
- A private event may be missing from public global event numbering; client must not enumerate secret events because of sequence gaps.
- Ephemeral drags, cursors, ping/typing do not create durable state or pretend to be saved.

### 15.3 Privacy and authorization matrix

For each applicable REST route, socket command, snapshot, event replay, search, object URL and LiveKit room-token request, exercise: owner DM; co-DM with and without explicit grant; player owner; other player; spectator; member of another campaign; unauthenticated user; and revoked member. Validate both permitted positive cases and unauthorized negative cases. A rules toggle or local dev convenience must never disable these checks.

### 15.4 Data persistence and failure matrix

- Browser refresh; application server restart; PostgreSQL reconnect; Socket.IO disconnect/reconnect; stale sheet autosave conflict; crashed upload and orphan cleanup.
- Clean migration and populated-db upgrade; invalid migration must stop safely; DB state and asset bytes remain aligned.
- Independent restore of database **and object storage** to isolated destination; reference checks ensure each expected map/token/handout exists. A DB-only backup is **not** a complete game backup.
- Multiweek resume simulation: stop local services without deleting volumes, advance a controlled clock when relevant, start again, resume exact last committed campaign, scene, characters, combat and journals.

## 16. Local full game-night acceptance rehearsal — Phase 8 Gate A

Use a real browser walkthrough with **one DM + 4–5 distinct player accounts** (and optional co-DM and spectator), plus synthetic data. Invite actual friends to help manually if convenient, but do not rely on unrecorded verbal impressions alone.

| Step | Required observation | Evidence |
|---|---|---|
| 1 | DM creates/loads existing campaign with correct private dashboard | Screenshot + authorized response |
| 2 | Each player logs in and joins via an invitation; unwanted member can't enter | E2E result + denial log |
| 3 | Players complete/select PC drafts; sheet fields autosave and resume; approval toggle ON/OFF works | Sheet snapshot + test ID |
| 4 | Incomplete/unapproved PC blocked from **live play** but can use lobby; approved/waived PC allowed | REST/socket rejection + accepted join |
| 5 | DM uploads map, moves token, switches scenes; all authorized clients see converged state | Multi-browser video or trace |
| 6 | Players roll dice, run initiative/turn, take/heal damage and apply conditions | Server records + UI trace |
| 7 | Fog and secret monsters/notes/whispers are hidden from other viewers | Network assertions + screenshots |
| 8 | Text chat, session notes, quests, optional media work or fail gracefully | Role-based traces |
| 9 | Turn gameplay rule settings off/on; nonessential automation follows configured mode | Registry/API/UI assertions |
| 10 | Simulate dropout and conflicting commands; retries don't duplicate effects | Socket logs/DB assertions |
| 11 | Stop/restart local apps and services **without deleting persistent data folders** | Startup log + exact-state comparison |
| 12 | Restore a separate local DB **plus bucket** from backup; recovered characters, maps, history match expected | Restore manifest + integrity check |

**Gate A is not passed** until the owner sees results, known limitations and explicit deferrals, then gives approval. This rehearsal is the last **local** checkpoint; no Railway provisioning or Git remote push is part of it.

## 17. Phase 8 promotion verification and approval

### Gate A — local release candidate (P8-01–P8-08)

- [ ] Full required local test suite and documented manual acceptance pass.
- [ ] Character-before-play, private DM content, idempotent mutations, live resync, migrations and DB+asset restores pass.
- [ ] Known issues classified; severe game-breaking, data-loss and cross-campaign privacy leaks resolved.
- [ ] Release source commit, local config requirements and evidence reviewed.
- [ ] **Owner explicitly approves Git Gate B.** No implicit permission to push.

### Gate B — approved Git promotion (P8-09–P8-10)

- [ ] Owner approves chosen remote repository and reviewed code; local secrets/dumps/assets are excluded.
- [ ] Approved local release SHA pushed; CI and clean checkout verify scripts and migrations.
- [ ] Remote branch/deployment triggers documented; pushing alone does not authorize Railway provisioning.
- [ ] **Owner explicitly approves Railway staging Gate C** after reviewing likely costs.

### Gate C — Railway staging (P8-11–P8-13)

- [ ] Railway `web`, `game-api`, **staging PostgreSQL** and private **staging bucket** provisioned only now.
- [ ] One designated migrator applies reviewed migrations; startup and health probes pass.
- [ ] HTTPS/WSS, Better Auth cookies/origins, Socket.IO reconnect and allowed role projections tested from external browser.
- [ ] New user → campaign invite → ready/approved character → game entry → map/combat/saving/restart workflow passes.
- [ ] Hosted bucket signed-URL access, expiry renewal and DM-only visibility tested independently from local SeaweedFS.
- [ ] Staging voice/video access and fallback behavior checked where configured.
- [ ] Isolated **staging backup/recovery** drill covers both database and private asset bytes; store evidence.
- [ ] **Owner explicitly approves production Gate D.**

### Gate D — Railway production (P8-14–P8-16)

- [ ] Separate **production** PostgreSQL/database, private bucket and secrets are configured; no implicit staging data reuse.
- [ ] Deploy **staging-tested SHA**; migrate exactly once; validate health, permissions, login, game join and save/resume non-destructively.
- [ ] Confirm backup/asset recovery arrangements, incident contact and compatible rollback/run-forward plan.
- [ ] Record deployed SHA, migration IDs, backup status, known issues and owner final signoff.

**Abort a promotion** if identity/session isolation, migration integrity, secret/private information protection, signed asset access, or durable game state fails. Record the failure instead of weakening the requirement to force a green status.

## 18. Suggested issue severity and triage

| Severity | Example | Phase advancement |
|---|---|---|
| `BLOCKER` | Campaign data lost, DM secret leaked, wrong account access, nonrecoverable migration | Stop phase/gate immediately |
| `HIGH` | Character eligibility bypass, duplicate currency spend, frequent disconnect corruption | Fix before phase exit |
| `MEDIUM` | Broken optional map tool, difficult but recoverable UI error | Fix or obtain owner-approved deferral |
| `LOW` | Cosmetic spacing, nonblocking animation glitch | Can track for later if owner agrees |

Keep testing practical for a friends-only game. Do not require paid enterprise infrastructure or elaborate security certification, but do not waive basic account isolation and persistence reliability.

## 19. Claude execution and handoff requirements

Before implementing any task:

1. Read the relevant source specs and current active work package in `TASKS.md`.
2. Write a concise test-first plan: expected behavior, fixture, happy-path and denial/failure case, affected persistence contract.
3. Implement/update the feature and its automated tests. Use local disposable dependencies; never silently introduce hosted credentials.
4. Run applicable checks; inspect and record real results. If unable to run, state why, keep that portion **NOT RUN/BLOCKED**, and do not mark its package complete.
5. Update `TASKS.md` and `PHASES.md` **only** after real evidence proves exit requirements; record significant decisions in `DECISIONS.md` once created.
6. When a requested change alters a canonical REST/schema/socket/rules contract, stop and propose a separately approved document change rather than silently branching contracts.

Use the handoff format in `CLAUDE.md` and `TASKS.md`. Include the following testing appendix:

```md
### Verification report
- Phase / package:
- Test environment: LOCAL DEVELOPMENT / LOCAL TEST / RAILWAY STAGING / RAILWAY PRODUCTION
- Commit SHA:
- Commands run (exact):
- Passed:
- Failed / blocked / not run:
- Fixtures and test-data disposition:
- Trace / screenshot / sanitized log paths:
- Data migration and recovery evidence, if relevant:
- Remaining high-risk regressions:
- Phase/gate status (do not mark verified without evidence):
- Owner approval (only if actually given):
```

## 20. Current project testing status

| Item | Status | Evidence |
|---|---|---|
| Local repository and CI ready | `NOT RUN` | This is a documentation-only deliverable. |
| Phase 0 verification | `NOT RUN` | No implementation or tests performed in this file. |
| Phase 1–7 acceptance | `NOT RUN` | Future development. |
| Phase 8 Gate A local rehearsal | `NOT RUN` | Requires full local application. |
| Gate B Git push | `NOT AUTHORIZED` | Separate owner approval needed. |
| Gate C Railway staging | `NOT AUTHORIZED` | Separate owner approval needed. |
| Gate D Railway production | `NOT AUTHORIZED` | Separate owner approval needed. |

**Next active execution task remains `P0-01` in `TASKS.md`.** This document adds a testing blueprint, **not** evidence that implementation or deployment has begun. Do not change any of the other 14 existing Markdown files merely by creating this document.
