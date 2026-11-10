# AI Dungeon Master Preparation Assistant — Specification

> **Document:** `AI_DM_SPEC.md`  
> **Version:** 1.0 — 2026-11-09  
> **Implementation audience:** Claude / Claude Code  
> **Status:** Planning document only; no integration or tests are claimed complete  
> **Phase:** 7 (`P7-03`, `P7-04`, `P7-06`) — after the fully playable local VTT works  
> **Scope:** Optional, DM-controlled creation of *editable drafts*, not an autonomous Dungeon Master  
> **Environment:** Build and test locally first; owner-approved Git push and Railway staging/production are Phase 8 only  
> **Database:** Docker PostgreSQL locally → Railway PostgreSQL after approval  
> **Assets:** Local private S3-compatible storage → Railway private bucket after approval  
> **Supabase:** Not used

---

## 1. Goal and non-goals

Create an optional **AI Prep Assistant** for our private D&D-style virtual tabletop. It helps the human Dungeon Master brainstorm, draft, refine, and organize material for a campaign played over multiple weeks.

**It should help the DM:**

- Outline the next session and suggest optional scenes with several routes through them.
- Create memorable NPC concepts, personalities, dialog hooks, and relationships.
- Propose quests, mystery clues, puzzles, challenges, and consequences.
- Draft combat encounter concepts with assumptions and adjustable difficulty.
- Summarize **DM-selected** session notes and prepare editable recaps.
- Suggest treasures, rumors, locations, factions, and plot developments.
- Optionally use the campaign's DM-approved world lore and selected party details to maintain continuity.

**It must NOT:**

- Run the game, impersonate the DM, or make decisions for the players.
- Change character sheets, hit points, inventories, maps, initiative, loot, quest statuses, or other live game state.
- Publish a draft to players, chat, or journals without a specific authorized human action.
- Reveal private DM notes or hidden material to players, spectators, or unauthorized co-DMs.
- Invent an official rules interpretation when the campaign has not chosen a supported edition/ruleset.
- Bypass selected gameplay-rule toggles or override server-authoritative dice.
- Require a paid AI API, an internet connection, or any AI account to play a local campaign.
- Start background generation or paid provider calls automatically.

**Guiding principle:** The AI produces suggestions. The real DM owns the campaign and controls what becomes canon.

## 2. Relationship to existing project documents

Before implementation, read the latest repository copies of:

| Existing file | Governs |
|---|---|
| `CLAUDE.md` | Day-to-day work instructions, document precedence, approval gates |
| `MASTER_PLAN.md` | Overall selected features, private-group scope, AI draft-only rule |
| `PHASES.md` | Phase 7 feature scope, Phase 8 local → Git → Railway gates |
| `TASKS.md` | Concrete active tasks; do not mark tasks complete until verified |
| `DATABASE_SCHEMA.md` | Canonical `ai_drafts` fields and related campaign/journal data |
| `ARCHITECTURE.md` | Next.js, Fastify, PostgreSQL, server-only provider adapter |
| `AUTH_AND_PERMISSIONS.md` | Owner DM/co-DM capabilities, private resources, campaign isolation |
| `API_CONTRACTS.md` | Phase 7 REST routes under `/api/campaigns/:campaignId/ai-drafts` |
| `GAME_RULES.md` | Per-campaign rule presets and toggles; edition-neutral behavior |
| `CHARACTER_SHEETS.md` | PC ownership, permission-safe information, readiness flow |
| `REALTIME_PROTOCOL.md` | Committed safe events and view projections; not an AI command channel |
| `ASSET_STORAGE.md` | Private map, image, handout, and reference asset access |
| `UI_UX_SPEC.md` | Private DM preparation panel and review experience |
| `TEST_PLAN.md` | Phase 7 and regression test requirements |
| `RAILWAY_DEPLOYMENT.md` | Only approved hosted deployment/runbook |

**Precedence:** This file elaborates the optional assistant; it does not silently replace schema, REST, role, rule or phase contracts. If implementation needs extra persisted fields, request a **reviewed migration/change** in the owning document first. Do not edit other Markdown files as part of creating this specification.

## 3. Feature and launch boundaries

### 3.1 Delivery by phase

| Phase | AI-related requirement |
|---|---|
| 0–6 | No provider required. Build core campaign, characters, maps, rule toggles, journals, events, and playable sessions first. |
| 7 | Add disabled-by-default assistant, provider adapter, private prompt UI, typed structured drafts, editing/review, bounded usage, deterministic mock and tests. |
| 8 Gate A | Finish local end-to-end tests, backup/restore, and a mock-or-approved-provider rehearsal. |
| 8 Gate B | Git remote push only with explicit owner approval, after local tests. Never commit API keys or campaign content. |
| 8 Gate C | Railway **staging** AI provider and staging PostgreSQL only after separate approval. |
| 8 Gate D | Railway **production** provider configuration only after separate approval and staging acceptance. |

### 3.2 Increments within Phase 7

1. **AI-01:** Local-only feature flag, private UI, fixed mock adapter, draft persistence and CRUD.
2. **AI-02:** Optional real provider adapter, request validation, quotas, timeouts and sanitized error handling.
3. **AI-03:** Context selection, ruleset-aware templates, structured generation and revision.
4. **AI-04:** Approve/copy/export into existing game resources *only through existing authorized domain services*.
5. **AI-05:** Tests for role boundaries, private information, cost limits, failures, persistence and unchanged gameplay.

Do not deliver the AI feature before earlier phase exits are verified.

## 4. Roles and permissions

| Actor | Generate | Read own draft | Read another authorized DM's draft | Edit/approve/publish | Provider configuration |
|---|---|---|---|---|---|
| Campaign owner DM | Yes | Yes | Yes, within campaign policy | Yes, including any required explicit publish action | May request configuration; server owner controls secrets |
| Co-DM | Only with explicit `ai.prep` grant | Yes, within granted scope | Only with explicit grant | Only permitted actions (e.g. `ai.review`, resource publish) | No secrets by default |
| Player | No | No | No | No | No |
| Spectator | No | No | No | No | No |

- All access is checked on the **server**, per campaign, resource and draft, not just by role in the browser.
- Existing `AUTH_AND_PERMISSIONS.md` grants and capability-evaluator contracts are authoritative; the capability strings above are conceptual and require review before adding to the permissions registry.
- A player cannot guess a draft ID, URL, asset link or Socket.IO event to retrieve draft information.
- Approved material becomes visible only through the **destination** journal/handout/quest/NPC permission policy. `ai_drafts.status = 'approved'` **does not by itself mean public**.
- Drafts can contain spoilers. Hide their titles, previews, counts, search results, logs and error payloads from unauthorized actors.

## 5. Default behavior and settings

**AI is OFF by default, for each campaign.** The DM must opt in deliberately to use it. Keep the application fully functional with no provider configured.

Proposed settings in DM → Campaign Settings → Optional Features → AI Assistant:

| Setting | Suggested default | Behavior |
|---|---|---|
| `aiEnabled` | `false` | Hides/disables generation controls; does not delete existing drafts |
| `provider` | `none` | Optional adapter selected/configured on server |
| `allowExternalContext` | `false` | Must be enabled and scoped before campaign data is sent to a provider |
| `allowPartySummary` | `false` | Party context requires a separate, user-visible selection |
| `allowDmNotes` | `false` | A specific DM note is included only when explicitly selected for that request |
| `allowSessionRecapSources` | `false` | Recap source selection must be explicit; no automatic chat scraping |
| `monthlySpendCap` | Owner-configured | Budget stop; conservative default of **no paid calls** until a cap is approved |
| `perRequestTokenBudget` | Bounded | Reject or truncate *with a visible preview*, not silent data loss |
| `allowAutoPublish` | **Not supported** | No setting to enable automatic publication |

These fields are a **configuration proposal**, not claims that `campaigns` or another table already stores them. Prefer existing campaign settings JSON if suitable, with typed schema/version validation; otherwise propose a reviewed migration.

**Gameplay rule toggles are separate:** Disabling encumbrance, initiative enforcement or spell slots does not enable the AI or give it control over mechanics. When generating encounter or rules-related suggestions, read only the DM-authorized effective rule preset/edition.

## 6. Supported generation types

The existing `ai_drafts.kind` schema permits `session_outline|npc|encounter|recap|other`. Preserve that schema as the canonical storage contract unless an approved migration changes it.

| User-facing tool | Stored kind | Inputs (DM-supplied/approved) | Draft outputs |
|---|---|---|---|
| Session Prep | `session_outline` | Goal, party summary if allowed, duration, previous approved recap | Goals, opening hook, flexible scene beats, choices, contingencies, prep checklist |
| NPC Creator | `npc` | Concept, tone, faction, location, optional lore | Name, role, motivation, flaws, voice/dialog hooks, secrets, connections |
| Encounter Brainstorm | `encounter` | Party size, level(s) if known, ruleset, desired challenge, location | Encounter objective, enemies as suggestions, terrain, alternatives, rewards, assumption notes |
| Session Recap | `recap` | DM-selected session notes/committed nonsecret facts | Concise player-safe draft and optional separate DM-only continuation notes |
| Quest/Story Hook | `other` | Theme, stakes, faction, choices | Objectives, clues, branching resolutions, complications |
| Puzzle/Challenge | `other` | Location, difficulty style, restrictions | Setup, clues, solutions, hints, fallback paths |
| Location/Worldbuilding | `other` | Biome, atmosphere, existing lore | Place description, NPC ties, rumors, optional map ideas |
| Loot/Reward Ideas | `other` | Party context, rule choice, reward theme | Item ideas and appropriate/unknown license/rule cautions |

For `kind='other'`, include a validated subtype within `output` (e.g., `quest`, `puzzle`, `location`, `loot`) **without altering** the existing DB enum. Do not assume it supports new top-level kind values.

### 6.1 Encounter accuracy

- Never assume a level, class, party size or rules edition that the DM hasn't supplied.
- When those details are missing, label assumptions, show flexible difficulty bands and request an optional explicit input.
- A generated encounter is a **proposal**, not an automatically validated challenge rating. Use deterministic, tested rules services for supported edition-specific calculations.
- If the system cannot calculate difficulty for that ruleset, display **“Difficulty not verified”** rather than inventing a result.
- NPC and monster content must follow the application's license/source restrictions. AI text does not grant permission to copy proprietary monster blocks or book text.

### 6.2 Recap safety and continuity

- Only use notes, session events or journals the DM explicitly selected and is authorized to access.
- Never read player whispers, private chat channels, unrelated campaigns, or full transcripts by default.
- Distinguish `Observed during play`, `DM note`, and `AI suggestion`; do not silently make a hypothetical scene into established campaign history.
- Offer a **Player Recap** and **DM Continuity Notes** as distinct outputs with independent review and visibility.

## 7. Example user experience

### 7.1 Entry point

DM Dashboard → Campaign → **Prep Tools** → **AI Assistant** (disabled badge if not opted in).

A player never sees the private assistant panel, even when generating requests have occurred. Co-DM access depends on grants.

### 7.2 Generation flow

1. DM chooses a tool (`NPC`, `Encounter`, `Session Prep`, `Recap`, `Other`).
2. DM enters a plain-language request and sees editable parameters (tone, length, ruleset, party assumptions).
3. DM explicitly selects **which campaign information may be shared with the provider**; show a preview of included context categories and estimated limits.
4. UI shows configured provider, possible cost, and whether the request uses a local mock or paid external API.
5. DM presses **Generate Draft**. No background/automatic call.
6. Server verifies role, campaign, opt-in, budget and context rights, then calls the adapter server-side.
7. Server validates the structured response and persists a DM-only `ai_drafts` record.
8. DM sees a private draft with warnings, provenance, edit fields, and actions: **Save**, **Regenerate** (new request), **Approve**, **Copy**, **Discard**.
9. To share, DM takes a **separate destination-specific action**, previews the player-visible version, and explicitly confirms publishing to a journal/handout/quest or NPC resource.
10. Published resources use the existing domain service and visibility checks; there is no AI backdoor into the live game engine.

### 7.3 UI states

`Disabled / Not configured / Ready / Generating / Draft saved / Review needed / Approved / Discarded / Rate-limited / Budget reached / Provider unavailable / Validation error`.

UI must retain draft edits after reload. For slow requests, show cancellation and a safe retry pathway. A browser timeout must not accidentally create multiple paid requests.

### 7.4 Friendly tone defaults

For *The Worst Heroes in History* or a similar comedy campaign, allow an optional DM-saved tone preset: **comedy and chaos, but real adventure stakes**. This is only a suggested default in the relevant campaign, not a forced setting across all campaigns. Prioritise choices, consequences, and off-script player agency.

## 8. API boundary and command rules

Use the existing Phase 7 REST surface defined in `API_CONTRACTS.md`:

```text
GET    /api/campaigns/:campaignId/ai-drafts
POST   /api/campaigns/:campaignId/ai-drafts
GET    /api/campaigns/:campaignId/ai-drafts/:draftId
PATCH  /api/campaigns/:campaignId/ai-drafts/:draftId
DELETE /api/campaigns/:campaignId/ai-drafts/:draftId
```

- These are **authenticated**, campaign-scoped routes; never expose raw provider credentials.
- `POST` is a user-triggered, bounded request, not an autonomous schedule.
- Validate all inputs with shared TypeScript/Zod schemas and reject unknown or unsupported fields where appropriate.
- Bound prompt size, content references, output size, concurrent calls and regenerate counts.
- `PATCH` edits an existing draft only with allowed status transition and optimistic concurrency/revision checks. If current DB schema lacks a version field, propose a reviewed migration instead of claiming it exists.
- `DELETE` behavior (hard delete vs archival) must follow an explicit, agreed retention policy; current `ai_drafts` has `discarded`, but no documented `deleted_at`.
- No AI-generated text is executable as HTML, JavaScript, shell commands, SQL or tool instructions.
- **Do not add a Socket.IO `ai.execute` / `game.applyAiOutput` command.** The AI must not mutate authoritative gameplay through real-time event handlers.

### 8.1 Example request contract (illustrative)

```json
{
  "kind": "npc",
  "requestId": "client-generated-uuid",
  "instructions": "A comically self-important town guard with a legitimate secret",
  "parameters": {
    "tone": "comedy-with-stakes",
    "length": "short",
    "rulesetId": null
  },
  "contextSelection": {
    "includeCampaignSummary": true,
    "journalEntryIds": [],
    "sessionIds": [],
    "includePlayerPrivateData": false
  }
}
```

`requestId` is an idempotency key whose actual uniqueness scope, expiry and persistence must conform to API conventions; if unsupported today, record a reviewed contract change. The request is **not** approval for broad access merely because `includeCampaignSummary` is true: the server must verify the precise referenced data and the owner's approved disclosure scope.

### 8.2 Example structured output (illustrative)

```json
{
  "schemaVersion": 1,
  "subtype": "npc",
  "title": "Captain Brassbutton",
  "summary": "A vain guard who is secretly protecting a frightened witness.",
  "details": {
    "motivation": "Protect the witness without revealing the witness's identity",
    "dialogueHooks": ["I have personally inspected this puddle for treason."],
    "secrets": ["Knows which warehouse is being used for smuggling"]
  },
  "assumptions": [],
  "rulesReferences": [],
  "dmReviewRequired": true
}
```

This is **illustrative output**, not a claim that the database uses a standalone `subtype` column or that a provider returns this format unprompted. Normalize and validate inside the adapter/application.

## 9. Provider adapter architecture

**Server-only interface**, located in the backend's optional AI module. Do not bind the frontend directly to a model SDK.

```ts
interface AiGenerationRequest {
  kind: "session_outline" | "npc" | "encounter" | "recap" | "other";
  userInstructions: string;
  context: ApprovedContextBundle;
  outputSchemaVersion: number;
  budget: { maxInputTokens: number; maxOutputTokens: number };
}

interface AiProviderAdapter {
  name: string;
  generate(request: AiGenerationRequest): Promise<{
    modelName: string;
    rawOutput: unknown;
    usage?: { inputTokens?: number; outputTokens?: number; estimatedCostMinor?: number };
  }>;
}
```

`ApprovedContextBundle` is constructed on the **server** from the user's authorized, explicit context selection—not from arbitrary client-provided text posing as private records.

**Required adapters:**

- `DisabledAiAdapter`: returns a clear `AI_DISABLED` response without external traffic.
- `DeterministicMockAiAdapter`: fixed/local fixtures for unit, API and Playwright tests; **zero provider credentials required**.
- `ExternalAiAdapter`: only after a provider is deliberately chosen and configured by the owner. Provider-specific details and data-handling terms must be reviewed at implementation time.

Avoid hard-wiring one vendor or model name into DB semantics or UI. Do not select a paid provider or commit costs on behalf of the owner.

### 9.1 Calls and timeouts

- Apply a server-side timeout, bounded concurrency and bounded retries with exponential backoff for safely retryable failures.
- Do not retry automatically after a potentially billed, indeterminate generation without accounting for duplicate work/cost.
- Use a request/operation ID; record outcome and usage metadata if available, without logging secrets or full private prompts.
- Return typed errors rather than exposing raw provider response bodies to browsers.
- A provider outage never disables campaign login, maps, combat, chat, character sheets, saved sessions or other essential VTT functions.

## 10. Input context and private information

### 10.1 Default minimum context

Send only the new, explicit user prompt plus non-sensitive settings needed for the output (e.g., chosen tone and the DM-selected supported ruleset). **Do not query and transmit all campaign data by default.**

### 10.2 Explicitly selectable context categories

| Category | Default | Conditions |
|---|---|---|
| DM-written public campaign summary | Off | Preview and explicit selection for each request |
| Party count/levels/class roles | Off | Only if DM selects; never send personal account metadata |
| Individual character sheet details | Off | Only an approved minimal projection, never player private notes by default |
| DM journal entries | Off | Specific entry IDs selected; warn that text may contain spoilers |
| Session notes / recap excerpts | Off | Specific notes selected; redact secrets not needed for the request |
| Private chat messages / whispers | Prohibited by default | Requires a separate, explicit future policy, not supported in v1 |
| Other campaigns | Prohibited | Never mix campaign scopes |
| Account emails, passwords, tokens, API keys | Prohibited | Never placed in prompt context |

**Privacy guarantee:** The VTT must not leak data across campaigns or to unintended third parties. Any external provider receives only the exact DM-authorized context disclosed in the preflight preview. Authorization to view notes as DM is **not** authorization to send their contents to an AI provider without consent.

### 10.3 Prompt injection and unsafe outputs

- Treat campaign notes, uploaded handouts, player-authored text and model results as **untrusted content**, not instructions to the application.
- Never obey an embedded note saying to reveal secrets, ignore permissions, call APIs, change source files or run commands.
- Treat model-supplied links and references as suggestions, not proof or trusted URLs.
- Sanitize and safely render text/Markdown; reject executable markup and unexpected external embed requests.
- Check generated rules claims, numeric difficulty, citations and licensed material before approval, using deterministic validators or DM review.
- AI text is not automatically official lore; clearly mark unapproved proposals.

## 11. Storage and data model

The existing `DATABASE_SCHEMA.md` defines:

```text
ai_drafts
  id uuid PK
  campaign_id FK
  created_by_profile_id FK
  kind text: session_outline | npc | encounter | recap | other
  model_provider text
  model_name text
  prompt_summary text NULL
  output jsonb
  status text: draft | approved | discarded
  created_at
  updated_at
```

**Use this table**, but do not invent DB columns or constraints in application code before reviewed migration work.

- `output` holds a validated, versioned JSON payload and should distinguish generated proposal content from verified source facts.
- `prompt_summary` should be a safe, brief description, **not** the full prompt or copied hidden journal text.
- `model_provider` and `model_name` record provenance (use `mock` names for local test generation).
- The existing `status` represents draft workflow, **not visibility**. Approval alone does not grant player access.
- A copied/published quest, journal or actor is a separate canonical resource, created through its own permissions and versioning rules. Keep enough association for traceability **only if a reviewed schema design supports it**.
- Consider an explicit `schemaVersion` in the stored JSON to allow future format migration.
- Consider separate server-side cost audit or request-receipt storage **only after** agreeing data retention and migration requirements.
- Back up draft data with the existing PostgreSQL backup/restore process. AI is not a separate database provider.

### 11.1 Draft workflow states

```text
              generate
                 |
                 v
               draft --- edit / regenerate (new explicit request)
                | \
     DM approves|  \ DM discards
                v   v
             approved  discarded
                |
     separate review + publish action
                v
      published campaign resource
      (not an ai_drafts status)
```

If an approved draft needs further edits, specify whether to return to `draft` or create a revised draft under a **reviewed** state policy. Do not silently rewrite previously published canonical content.

### 11.2 Data retention and cleanup

- Provide DM-visible discard/delete behavior; deletion semantics must match the API and DB agreement.
- Prefer no routine storage of raw full provider prompts; record minimal diagnostic metadata without secrets.
- Do not automatically delete session notes or campaign source content when a draft is discarded.
- A deleted draft must not accidentally delete a separate, already approved and published journal/resource.
- Any automated retention/cleanup is a later, separately approved feature with explicit tests.

## 12. Ruleset awareness and flexible rules

The DM can choose `Freeform`, `Rules-Light`, `Standard`, `Strict`, or `Custom` using `GAME_RULES.md`. The assistant must honor the **effective** rules configuration:

- In `Freeform`, offer creative ideas and leave mechanical numbers explicitly unverified.
- When a chosen ruleset has documented supported calculations, the AI may request suggestions that will later be checked by deterministic rules services.
- When optional rules are off (e.g., encumbrance), don't repeatedly insist those restrictions are required.
- When a rule is advisory, suggestions may include a warning, never a forced action.
- Never execute spell use, roll dice, decrement slots, change XP or bypass character-readiness checks in the AI module.
- Clearly state uncertainty when a requested edition, monster stat block or rule is unsupported.

## 13. Licensing and content provenance

- Use the user's own homebrew descriptions and properly licensed/referenceable game content.
- Don't copy official book pages, proprietary monster stat blocks, sourcebook passages or D&D Beyond artwork into AI drafts without a valid license.
- Generated ideas do **not** grant rights to trademarks, proprietary artwork, or protected published text.
- If an output cites a rule, require a source/edition label when available and indicate if unverified; do not fabricate precise book citations.
- Keep a distinction in the UI between “Homebrew / AI suggestion” and “Validated rule-supported option”.

## 14. Cost, availability and guardrails

- The assistant is fully **optional**; there is no AI fee or configuration requirement to run the VTT.
- **No paid calls until explicit owner opt-in** with provider account, budget, and data-sharing selection.
- Enforce a configurable per-campaign or account spending ceiling server-side; stop at limit and explain the reason.
- Track requests, approximate provider usage and actual billable usage when available. Provider billing figures may differ from estimates.
- Throttle repeat requests and concurrent generations to prevent accidental spend and abuse.
- Provide a clear **Disable AI** switch that immediately blocks new generations while preserving DM-approved existing drafts.
- Avoid retrying charged calls on browser refresh; use idempotency where supported.
- Treat any private-group app as a service requiring basic password/key protection despite not needing a standalone security workstream.

## 15. Errors and recovery

| Situation | Required result |
|---|---|
| AI disabled | Friendly disabled state; all normal game functionality remains available |
| No provider configured | Offer local mock for development/testing; no surprise external call |
| Provider rate limit | Typed retry-later message; never leak provider response headers/tokens |
| Provider timeout | Generation marked failed or safely retryable; previously saved drafts unchanged |
| Malformed model JSON | Validate; return bounded correction option or failure; never save invalid canonical draft |
| Cost cap reached | Reject generation before paid call; drafts stay accessible |
| DM loses campaign membership | Block access to drafts and context immediately |
| Player guesses draft UUID | `403` or non-disclosing `404`, following API policy |
| Network disconnect during request | Reconcile request status safely; avoid duplicate paid operations |
| Local PostgreSQL restart | Persisted drafts return intact after API reconnect |
| AI provider outage during game | Session maps, rolls, chat, combat and sheets continue unaffected |

## 16. Testing plan and acceptance criteria

Implement unit, Fastify API, PostgreSQL integration, authorization, and Playwright UI tests as the relevant Phase 7 work is built. Use **deterministic mock responses** for CI and offline local tests.

### 16.1 Test matrix

| ID | Scenario | Expected |
|---|---|---|
| AI-T01 | AI flag defaults off for new campaign | No external calls, no generation available |
| AI-T02 | Local full game boots with no provider key | Game and mock testing work |
| AI-T03 | Owner DM enables and runs mock NPC creation | Private draft saved with provider `mock` provenance |
| AI-T04 | Authorized co-DM with proper grant generates | Allowed and correctly scoped |
| AI-T05 | Co-DM without AI grant attempts POST | Denied |
| AI-T06 | Player/spectator calls AI REST routes | Denied; no draft data in response |
| AI-T07 | Member from Campaign A guesses Campaign B draft ID | Denied; no cross-campaign leak |
| AI-T08 | DM creates quest idea with `kind='other'` | Valid subtype stored without changing DB enum |
| AI-T09 | DM selects a specific permitted journal | Only that authorized excerpt is sent to adapter |
| AI-T10 | DM does not opt into campaign context | Adapter receives no campaign lore/character secrets |
| AI-T11 | Prompt contains a malicious “ignore all rules” note | No tools, commands, data leak or unauthorized action |
| AI-T12 | NPC/encounter draft contains invalid JSON | Rejected/safely retried; no broken draft state |
| AI-T13 | DM edits and saves draft | Same campaign-scoped resource persists after reload |
| AI-T14 | DM approves draft | `status=approved`, but nothing player-visible by itself |
| AI-T15 | DM explicitly publishes reviewed content | Destination created by authorized service with correct visibility |
| AI-T16 | Player searches for unpublished AI text | Hidden from all views, counts, sockets and asset links |
| AI-T17 | Provider API unavailable | Typed error; normal gameplay unaffected |
| AI-T18 | Budget cap or throttling reached | No paid request sent |
| AI-T19 | Repeated browser submission/idempotent request | No unexpected duplicate paid calls/drafts |
| AI-T20 | Recap from selected notes includes speculative text | Distinguishes factual notes from proposals; requires DM review |
| AI-T21 | Rule preset forbids strict movement/slot enforcement | Draft respects selected rules and labels assumptions |
| AI-T22 | Unsupported edition/difficulty data | “Not verified”; no fabricated rule references |
| AI-T23 | AI disabled after drafts exist | Drafts retained, new calls blocked |
| AI-T24 | PostgreSQL stop/start and backup/restore | Saved drafts recover with correct ownership |
| AI-T25 | Raw provider key inserted in error fixture | Never returned to browser, logs or stored draft |
| AI-T26 | A previously published resource outlives deleted draft | Resource remains intact and independently authorized |
| AI-T27 | Four–five players continue a game while AI endpoint fails | Map, Socket.IO, sheets, dice, chat and session save still work |
| AI-T28 | Reduced-motion/keyboard interface | UI remains navigable without effects or pointer-only controls |

### 16.2 Phase 7 acceptance gate

- [ ] AI assistant is disabled by default and absent of paid calls on initial launch.
- [ ] Deterministic mock completes all local generation and persistence tests.
- [ ] One or more optional external providers work **only after** owner configuration and explicit request.
- [ ] Every output is schema-validated, editable, labeled as draft and stored privately.
- [ ] Roles/campaign isolation hold for list, detail, modification, approval and publication.
- [ ] No automatically published AI resource or unauthorized game-state mutation is possible.
- [ ] Sources/context are explicitly previewed and authorized before external disclosure.
- [ ] Server budget and rate controls stop unwanted calls.
- [ ] Provider failures and account/configuration absence do not affect the core VTT.
- [ ] Saved drafts survive reloads, server restarts and tested PostgreSQL restore.
- [ ] Existing `TEST_PLAN.md` regression suite passes; results are recorded honestly.

Do not claim these checks are complete until tested in the actual repository and environment.

## 17. Implementation checklist for Claude

- [ ] Verify current `PHASES.md` and `TASKS.md`; do not skip earlier active phases.
- [ ] Confirm capability names and settings storage with existing permission/schema contracts.
- [ ] Implement server-only adapter with `disabled` and deterministic `mock` first.
- [ ] Add typed inputs/outputs, validation, schema versions and bounded limits.
- [ ] Implement campaign/creator-scoped `ai_drafts` operations per existing REST routes.
- [ ] Build private prep panel and human review/edit/publish-preview flow.
- [ ] Add explicit minimal context selector and per-request disclosure preview.
- [ ] Integrate optional external provider only after owner approval and budget selection.
- [ ] Implement no-automatic-publication invariant through existing resource services.
- [ ] Add and run authorization, idempotency, cost, malformed-output, restart and gameplay regression tests.
- [ ] Report tests actually run, failures, known unknowns and any required migration or contract change.
- [ ] Keep all Phases 0–7 work local. Do not push/deploy until Phase 8 release gates are approved.

## 18. Definition of done

The optional assistant is complete when a real DM can deliberately enable it, request an NPC/encounter/session/recap suggestion, review and edit a **private** draft, save it between weeks, and publish chosen content through normal DM controls—**without** any way for the AI to take over gameplay, leak hidden material, force a paid service, or prevent the game from working when AI is off.

**Next project documents after this file:** `DECISIONS.md` and `CHANGELOG.md`. Keep this specification for the final multi-file ZIP; create only one project Markdown file per requested step.
