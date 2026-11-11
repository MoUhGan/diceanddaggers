# MAP_ENGINE.md — PixiJS Interactive Map, Geometry & Dungeon Editor Specification

> **Document status:** Planning specification v1.0; no implementation or test results are implied.  
> **Date:** 2026-11-09  
> **Primary implementer:** Claude Code  
> **Architecture:** Next.js/React/TypeScript browser + PixiJS 8 map renderer; Fastify/Socket.IO authoritative game server; Drizzle/PostgreSQL persistence.  
> **Development/deployment:** Local PostgreSQL + private local S3-compatible object storage for Phases 0–7 and Phase 8 Gate A. Only after explicit owner approval: remote Git push, Railway staging, Railway production (Railway PostgreSQL and private Railway Bucket). **No Supabase.**

## 1. Purpose, document hierarchy, and implementation rules

This document is the **detailed map-engine design** for the custom D&D Virtual Tabletop (VTT). It defines scene rendering, grids, token controls, fog, walls, doors, line of sight (LOS), light, spell templates, editor workflows, networking, security, persistence, performance, and tests. It describes the intended system, **not features already developed**.

Read before implementing:

1. `CLAUDE.md` — working rules, security rules, document authority, and approvals.
2. `MASTER_PLAN.md` — complete selected feature list and high-level architecture.
3. `PHASES.md` and `TASKS.md` — exact phase gates and active task. **Begin at Phase 0 / P0-01 if implementation has not actually started.**
4. `DATABASE_SCHEMA.md` — table and column names, relationships, migration rules.
5. `ARCHITECTURE.md` — service boundaries and application packages.
6. `AUTH_AND_PERMISSIONS.md` — authoritative authorization and visibility policy.
7. `REALTIME_PROTOCOL.md` — command/event envelope, idempotency, fanout, and reconnect.
8. `API_CONTRACTS.md` — HTTP scene management, asset upload, sanitized snapshot, geometry editing.
9. `RAILWAY_DEPLOYMENT.md` — **local-first** infrastructure and eventual gated deployment.

**Precedence:** `PHASES.md` governs *when* to build features; `DATABASE_SCHEMA.md` governs persistent models; `REALTIME_PROTOCOL.md` governs Socket.IO wire contracts; `API_CONTRACTS.md` governs REST routes; `AUTH_AND_PERMISSIONS.md` governs access control. This file governs rendering and map-specific behavior. A mismatch must be documented and resolved before changing another file or inventing new tables/events. Modify **only the file requested by the owner** when doing specification work.

**Design invariants:**

- One canonical authoritative state lives on the game server and in PostgreSQL. PixiJS is a view and interaction surface, not a source of truth.
- The browser is untrusted: never accept client-supplied role, visibility, line-of-sight conclusions, collisions, dice, or unvalidated geometry.
- Hidden DM information is absent from unauthorized snapshots, HTTP payloads, Socket.IO events, replay, asset listings, and media URLs. Hiding a sprite with CSS/PixiJS opacity is **not** access control.
- Every accepted durable change is committed to PostgreSQL transactionally **before** the success acknowledgement and post-commit authorized broadcast; account for the commit-to-broadcast crash window through resync.
- Campaign data survives browser refresh, API restart, and weeks between sessions.
- An accessible DOM counterpart exists for essential map actions. Visual effects and shaders are optional enhancements.
- Do not hard-code a D&D rules edition: distances, movement costs, vision traits, and AoE defaults are ruleset-configurable or DM-configurable.
- Do not clone/provide proprietary maps, assets, tokens, or game rules without appropriate permission/licensing.
- No Railway resources, remote Git push, paid AV/AI integration, or hosted buckets during routine local development without explicit approved Phase 8 gates.

## 2. Selected map feature coverage and milestones

All map-related features selected by the owner are in scope, plus the necessary supporting infrastructure. Phase assignments below match `PHASES.md`.

| Feature | First phase | Acceptance outcome |
|---|---:|---|
| Upload custom battle maps and token art | 2 | Validated private uploads; authorized render; reconnect refreshes expired URLs |
| Adjustable square grid, offsets, scale | 2 | Same snap and measurements on two clients and after reload |
| Pan, zoom, fullscreen | 2 | Smooth camera; pointer transforms remain correct under zoom |
| Drag/drop token with grid snap | 2 | Optimistic preview, server-authorized commit, error rollback |
| Multiple scenes and active-scene switching | 2 | DM switch correctly updates all authorized viewers |
| Background/object/token/DM-only layers | 2 baseline; 5 enhancements | Restricted layers never present in player projection |
| Persistent token names/rotation/art | 2 | Save/load and ownership rules work |
| Manual fog reveal/hide | 3 | Viewer-safe reveals; hidden tokens remain undisclosed |
| Ruler, ping, basic drawing | 3 | Consistent scene units; ping ephemeral; drawing access enforced |
| Square/hex support: pointy- and flat-top | 5 | Deterministic snapping and distance tests |
| Wall, door and LOS editing | 5 | Occlusion, door toggles, collision and permission checks |
| Dynamic lighting, torches, darkvision | 5 | Server-derived visibility; per-viewer-safe render output |
| Terrain, furniture, environmental props | 5 | Layer-locked scene objects persist |
| Circles, cones and lines for spells | 5 | Grid-aware configurable templates, authorization, hit preview |
| Built-in dungeon/map drawing editor | 6 | Editable floors, walls, doors, props; reload/reuse templates |
| Weather and environmental effects | 7 | Cosmetic effects can be disabled without changing gameplay |

**Do not shift advanced lighting/hex/editor work into Phase 2 for convenience.** Build small, tested slices of the intended abstractions to avoid later rewrites.

## 3. Map-engine responsibilities and service boundaries

### 3.1 Client renderer responsibilities

PixiJS displays **already authorized** scene information and handles local camera/navigation/interactions:

- Render map background, grid, permitted objects, permitted tokens, visible fog boundary, effects, and interaction affordances.
- Convert browser pointer coordinates ↔ scene world pixels ↔ scene grid coordinates.
- Offer nonauthoritative drag previews, movement path previews, selection, snapping preview, measurement, and drawing/shape previews.
- Dispatch validated command candidates to the game API over Socket.IO or setup requests over REST; reconcile on server ACK or fresh snapshot.
- Apply committed authorized events to the local projected state without inventing hidden game objects.
- Offer accessible controls, captions, keyboard movement, status updates, and reduced-motion/quality options.
- Never derive permission or authoritative vision from locally downloaded secret geometry.

### 3.2 Authoritative game-server responsibilities

- Validate scene/campaign membership, co-DM grants, token ownership, current scene and turn restrictions, rate limits, input bounds and geometry limits.
- Resolve canonical grid snapping, wall collision/movement, scene rules, terrain costs, fog visibility and LOS (when implemented).
- Commit changes atomically to PostgreSQL (`tokens`, `scene_objects`, `scene_walls`, `scene_lights`, `fog_regions`, `scene_effects` etc., plus existing event/receipt/version structures).
- Maintain server-side visibility projections tailored to each member and current permissions; only send explicitly authorized information.
- Support scene switching, optimistic-concurrency control, command retries, reconnect snapshots, revoked access and private asset resolution.
- Build or invalidate derived render/visibility caches without treating cached meshes or client snapshots as database authority.

### 3.3 Database and storage responsibilities

- **PostgreSQL** stores campaigns, scene metadata, grid transforms, ordered layer metadata, token placements, objects, walls, lights, fog actions, effects, scene versions, game events and receipts. Do not store images or render textures in relational columns.
- **Private object storage** stores uploaded map backgrounds, token art, props, portraits, and any generated map export, keyed by server-assigned opaque IDs. Development uses a local S3-compatible service SeaweedFS (ADR-026); approved release uses private Railway Buckets through the same adapter.
- Signed asset URLs are ephemeral and **never** persisted as permanent DB values. Clients refresh authorization after expiry; never expose storage credentials.

### 3.4 Module organization (proposed; align with existing monorepo)

```text
apps/web/src/features/vtt/
  components/MapBoard.tsx              # Client-only Pixi mount + surrounding DOM
  components/MapToolbar.tsx            # Accessible tools and hotkeys
  components/SceneSwitcher.tsx         # Sanitized scenes only
  components/MapPropertiesPanel.tsx    # Permissions-aware editor controls
  renderer/PixiMapApplication.ts        # Async app init/destroy and resize
  renderer/LayerRenderer.ts             # Scene graph and z-order
  renderer/TokenRenderer.ts             # Sprites, hit regions, selection
  renderer/FogRenderer.ts               # Visual masking of safe projection
  renderer/LightingRenderer.ts          # Advanced visual illumination
  renderer/GridRenderer.ts             # Square and hex lines
  renderer/EffectRenderer.ts            # Nonessential VFX
  camera/MapCamera.ts                   # Pan/zoom/clamp transform
  input/MapToolController.ts            # State machine, pointer routing
  state/projectedSceneStore.ts          # Authorized client projection only
  state/optimisticOverlay.ts            # Temporary local uncommitted previews
  networking/mapSocketAdapter.ts        # Shared protocol client, not reinvented
  accessibility/MapKeyboardControls.tsx

packages/shared/src/map/
  coordinates.ts                       # Pure coordinate/grid math
  grid.ts                              # Immutable types and snapping
  geometry.ts                          # Polygons, segments, intersections
  templates.ts                         # Range/cone/line calculations
  schemas.ts                           # Versioned Zod DTOs

apps/game-api/src/modules/map/
  mapCommands.ts                       # Enforce policy, transact, broadcast
  mapQueries.ts                        # Fetch canonical rows
  mapProjection.ts                     # Per-viewer safe state
  sceneGeometry.ts                     # Walls, LOS, movement blockers
  visibilityEngine.ts                   # Server-side visibility decisions
  derivedCache.ts                      # Optional performance layer
  mapAssetAccess.ts                     # Authorize each referenced asset
```

**Structure is suggested, not license to create a competing protocol implementation.** Use `ARCHITECTURE.md` repository layout and shared existing packages as implemented.

## 4. PixiJS 8 rendering setup and lifecycle

### 4.1 PixiJS and SSR boundaries

Use **PixiJS 8**. Application initialization is asynchronous and occurs only in the browser; never import a browser-dependent renderer into Next.js server components. Use a `use client` wrapper and a controlled dynamic import where appropriate.

Example *illustrative client-side pseudocode* (verify APIs against pinned installed versions):

```ts
import { Application, Container } from 'pixi.js';

export async function createMapApp(host: HTMLElement) {
  const app = new Application();
  await app.init({
    resizeTo: host,
    preference: 'webgl',
    backgroundColor: 0x202a30,
    antialias: true,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
    autoDensity: true,
  });
  host.appendChild(app.canvas);

  const sceneRoot = new Container();
  app.stage.addChild(sceneRoot);
  return { app, sceneRoot };
}
```

- Provide a full cleanup: detach input handlers, socket subscriptions, animations, GPU resources/textures and app canvas on React unmount or scene teardown.
- Initialize the `pixi-viewport` camera only if its **installed version** is compatible with the pinned PixiJS version; it can provide drag, wheel zoom, pinch, clamp and deceleration. Pass `app.renderer.events` as needed by its installed API. It is an optional helper, not a gameplay authority.
- Avoid constructing/destroying a PixiJS app on every React state update. Pixi has a long-lived scene graph; React owns the DOM shell and accessibility panels.
- Prefer WebGL as an initial consistent baseline; test WebGPU compatibility separately before enabling it. Handle GPU context loss/restoration and show a useful fallback/error state.
- When changing scenes, dispose stale sprites/texture references, cancel in-progress drags, reset transient previews and load only the newly authorized scene.

### 4.2 Scene graph and draw order

One `Container` (or appropriate PixiJS node) per logical layer. Proposed visual stack, bottom to top:

```text
Map viewport / scene root
  00  backgroundImage          [approved image/tiles]
  10  baseTerrain              [floor paths / terrain fills]
  20  grid                     [square/hex overlay]
  30  environmentObjects       [furniture, approved props]
  40  tokens                   [authorized creature sprites]
  50  drawingsAndSpellTemplates[approved annotations/AoE]
  60  illuminationAndFog       [safe visibility/shading output]
  70  interactionOverlay       [selected token, move preview, ruler]
  80  ephemeralOverlay         [pings, safe cursors, animations]
```

`scene_layers` remains the **logical persistent layer system** (`background|terrain|objects|tokens|effects|drawings|gm`, `sort_order`, `default_visibility`, `is_locked`, `settings`); the visual stack is not a substitute for those tables. Draw order can vary with map needs but must be deterministic and independent of visibility grants. DM-only layer is in **DM projection only**, not hidden behind an alpha=0 sprite in a player view.

**Rendering detail:** Fog/lighting sometimes needs a render texture or mask composition outside its apparent z-index; explain any actual implementation changes in a code comment. Avoid an effect that unintentionally illuminates an otherwise hidden token.

> **Implemented (T2.30, 2026-11-11):** `@vtt/map-renderer` with `pixi.js` pinned to 8.22.0, WebGL only.
> - **Camera:** local and transient. It is the same center + zoom camera as `@vtt/game-engine`, applied as the `world` container transform. `pixi-viewport` is not used.
> - **Layers:** only `background` and `grid` exist so far.
> - **Background image:** loaded through an `<img crossOrigin="anonymous">` from a 60-second authorized URL, then turned into a texture. The URL is never stored.
> - **Entry points:** browser code sits behind `@vtt/map-renderer/browser` and is imported dynamically; the pure math comes from the package root.
> - **Mount:** for now the board lives on the DM-only `/campaigns/[id]/scenes/[sceneId]` page. `/play` comes with T2.31–T2.32.

### 4.3 Image/background handling

- Respect intrinsic image dimensions; default world space is the image's pixel rectangle (`0..width_px`, `0..height_px`). Avoid nonuniform stretching unless a DM explicitly chooses it.
- Save crop/scale/rotation as controlled scene settings only when deliberately supported; grid alignment must not silently shift.
- Use `Assets.load()` or the installed Pixi asset API, with retry and authorization renewal for expiring private URLs.
- Never concatenate arbitrary client-supplied bucket/object keys into URLs. Server grants per-resource asset access.
- Large image imports may need validated server-side thumbnails or multi-resolution tiles, but treat tiles as authorized objects with the same secrecy rules.
- Cache only public or already-authorized data in the right account context; on logout or campaign revocation, purge volatile secret textures and scene projections. Avoid persistent offline browser caching of DM content.

## 5. Canonical coordinates, camera, and pointer math

### 5.1 Coordinate spaces — do not conflate them

| Space | Example | Purpose |
|---|---|---|
| Screen/CSS pixels | Pointer coordinates in canvas element | Browser interaction; already excludes page scrolling after rect conversion |
| Renderer pixels | CSS pixels × device pixel ratio | Actual drawing buffer; **not** authoritative scene positions |
| World/map pixels | `(xPx, yPx)` in original scene canvas | Background, shapes, walls, object placement |
| Square grid coordinates | `(gx, gy)` in cell units | Snapping, distance, gameplay movement |
| Hex axial coordinates | `(q, r)` integers | Exact hex center and hex-distance calculation |
| Scene-local actor/token anchor | Grid-space `position_x/y`, or canonical `(q,r)` | Durable token location in existing schema |

**Consistency contract with `DATABASE_SCHEMA.md`:** `scenes.width_px/height_px`, `grid_cell_px`, and `grid_offset_x/y` are map pixel parameters. `tokens.position_x/y` are **grid-space** numbers. For snapped hex tokens use server-derived `tokens.grid_q/grid_r` plus corresponding canonical `position_x/y`; do **not** accept mismatched position and axial coordinates from the browser.

### 5.2 Camera transforms

Use the Pixi viewport/world transform as the only camera transform; no independent CSS transform of the canvas. In conceptual terms:

```text
screenCssXY = sceneWorldToScreen(worldPxXY, cameraMatrix)
worldPxXY  = screenToSceneWorld(screenCssXY, inverse(cameraMatrix))
```

Pointer-to-world must account for the canvas DOM bounding rectangle, resolution scaling, camera translate/zoom and world transform; use Pixi-provided coordinate helpers where available. Do not manually multiply by devicePixelRatio a second time. A pointer on the same grid cell must select the same cell at zoom 0.5×, 1×, 2×, fullscreen and resized window.

Camera pan/zoom is **client-local transient preference**, not a shared gameplay mutation. Optional saved camera presets belong in versioned user preference state, not `tokens` or `scenes` by default. DM scene-follow presentations may temporarily override camera by explicit user choice; avoid forcing every player's camera when a DM merely pans.

### 5.3 Square grid transform

The authoritative grid parameters are:

```ts
type SquareGrid = {
  type: 'square';
  cellPixels: number;        // > 0; from scenes.grid_cell_px
  originX: number;           // scenes.grid_offset_x
  originY: number;           // scenes.grid_offset_y
  unitsPerCell: number;      // scenes.grid_units_per_cell
  unitLabel: string;         // e.g. 'ft', 'm', 'squares'
};

// x, y are continuous square-grid coordinates.
worldX = originX + x * cellPixels;
worldY = originY + y * cellPixels;

x = (worldX - originX) / cellPixels;
y = (worldY - originY) / cellPixels;
```

**Anchor convention to finalize before code:** Use **grid-line coordinates for token top-left footprint origin** in the underlying domain if token placement and resizing require top-left anchoring, or use **center anchors** with consistent footprint rules. The previous examples show token `(6,4)` as coordinates without an explicit anchor declaration, so **do not silently assume** either. Recommended design: canonical token center anchor in grid units; square grid cell `(col,row)` has center `(col + 0.5,row + 0.5)`; even-width token centers snap to grid intersections and odd-width token centers to cell centers. For example, a 1×1 token at cell (2,3) has center `(2.5,3.5)`; a 2×2 token occupying cells (2..3,3..4) has center `(3,4)`. Document/implement this as a single `positionAnchorVersion=1` domain convention in shared code **after owner/implementation review**, and migrate example fixtures accordingly. Do not change database columns for the convention alone.

> **Decided (ADR-047, 2026-11-11):** center anchor in grid units, `positionAnchorVersion = 1`, exactly as recommended above. Fog in Phases 2–3 is drawn over a player-safe image; truly secret areas need spoiler-safe art or a separate scene (ADR-048).

> **Implemented (T2.28):** `@vtt/game-engine` (`packages/game-engine/src/grid.ts`).
> - **Sizes:** ½ (tiny), 1, 2, 3 and 4.
> - **Snapping and cells:** `snapCenter` snaps to the nearest legal center, ties rounding up; `footprintCells` and `cellAt` give the cells a token covers and the cell under a point.
> - **Conversions:** `gridToPixel` / `pixelToGrid` (honouring the grid offset) and `screenToMap` / `mapToScreen` (camera center + zoom).
> - **Bounds and distance:** `isWithinScene` (whole footprint, inclusive edges) and `gridDistanceCells` (a diagonal counts as 1).
> - **`canonicalTokenPosition`:** snapped and inside, otherwise **refused** — never clamped. The server uses it for every move.

For preview operations, allow fractional grid coordinates; snapped commit operations follow canonical server snapping, footprint size and optional DM free-placement override. Validate `cellPixels`, offsets and scene bounds server-side.

### 5.4 Hex grid math

Phase 5 uses **axial `(q,r)`** for snapped hex token centers and cube `(q,r,s=-q-r)` for distance and rounding. Orientation is scene-specific: `pointy` or `flat`. Define hex `size` as center-to-corner radius. When the UI/API exposes `cellPixels`, store/document whether that represents hex radius or an alternate spacing; recommendation: for hex mode interpret `grid_cell_px` as radius and use the matching transform consistently. Do not assume square `cellPixels` is hex diameter.

World pixel conversion with origin `(ox,oy)` and radius `size`:

```ts
// Pointy-top hex centers:
xPx = ox + size * Math.sqrt(3) * (q + r / 2);
yPx = oy + size * 1.5 * r;

// Flat-top hex centers:
xPx = ox + size * 1.5 * q;
yPx = oy + size * Math.sqrt(3) * (r + q / 2);

// Hex distance between axial cells a and b:
hexSteps = (Math.abs(a.q - b.q) + Math.abs(a.r - b.r)
          + Math.abs((-a.q-a.r) - (-b.q-b.r))) / 2;
```

Inverse pointy axial before cube-rounding:

```text
q = (sqrt(3)/3 * (xPx-ox) - 1/3 * (yPx-oy)) / size
r = (2/3 * (yPx-oy)) / size
```

Inverse flat axial before cube-rounding:

```text
q = (2/3 * (xPx-ox)) / size
r = (-1/3 * (xPx-ox) + sqrt(3)/3 * (yPx-oy)) / size
```

Cube-round fractional q,r,s, adjust the component with the largest rounding error to restore `q+r+s=0`, and use a documented deterministic tie breaker at cell boundaries. Server sends/stores rounded `grid_q/grid_r`; browser may preview fractional locations. No direct client-supplied `grid_q/grid_r` is authoritative if it conflicts with position.

### 5.5 Grid snap and distance policy

- **Square snapping:** floor/round according to the agreed anchor and footprint model; use pure shared functions for client preview and server canonicalization.
- **Hex snapping:** inverse coordinate transform + cube rounding, with orientation and origin applied consistently.
- **Measurement:** support Euclidean pixel line and grid-step modes. Configurable square movement policies (orthogonal only, diagonal 5–5, 5–10–5, etc.) and terrain modifiers are **ruleset-dependent**. No fixed D&D edition assumption.
- **Units:** label scene distance from `grid_units_per_cell` and `grid_unit_label`; do not assume feet or that square/hex distances are interchangeable.
- **Bounds:** enforce valid finite coordinates, positive sizes, legal token footprint and optional non-blocked destination; define whether partly off-map objects are allowed (default reject for playable tokens).
- **Visual grid:** allow hide/show overlay without disabling snapping. A DM may disable snapping per token/scene if server policy permits.

## 6. Map UX, tools, and interaction state machine

### 6.1 Tools and keyboard alternatives

Tools: `select`, `pan`, `tokenMove`, `ruler`, `ping`, `draw`, `fogReveal`, `fogHide`, `wall`, `door`, `light`, `object`, `templateCircle`, `templateCone`, `templateLine`. Show only currently authorized tools and phase-implemented controls; unauthorized commands are **also rejected server-side**.

Suggested keyboard bindings (configurable, not final): `V` select, `Space`+drag pan, `R` ruler, `P` ping, `Escape` cancel, arrow keys move selected token one allowed cell using accessible buttons/focus, `+/-` camera zoom, `F` fullscreen. Never override inputs while typing in chat, a character sheet, screen-reader forms, or a modal.

**Interaction state machine:**

```text
IDLE
  ├── pointerDown(token permitted) → TOKEN_DRAG_PREVIEW
  │       ├── pointerMove → locally render ghost snapped candidate
  │       ├── pointerUp → token.move command (PENDING_COMMIT)
  │       └── cancel/Escape/revocation → revert local preview
  ├── pointerDown(empty + pan tool) → CAMERA_PAN (local only)
  ├── pointerDown(draw/fog/tool) → SHAPE_PREVIEW
  │       ├── move → locally draw uncommitted geometry
  │       ├── commit → authorized command (PENDING_COMMIT)
  │       └── cancel → discard preview
  └── click select / double click properties / context menu (validated options)
PENDING_COMMIT → ACK success → authoritative final display
               → reject/version conflict/timeout → rollback + request safe resync
```

No pointer move is by itself durable. A selected token may be previewed locally at high frame rates without saturating PostgreSQL or the socket server. Optional throttled `token.dragPreview` packets are **ephemeral** and permission-gated.

### 6.2 Selection and token context actions

- Hit test only **received authorized tokens**; use a transparent interactive hit region for small sprites without enlarging movement footprint.
- Token action menu: inspect (owned/permitted sheet only), move, rotate, status markers, lock, visibility setting (DM/granted editor), assign actor and art (authorized setup).
- Multi-select/bulk moves require a *separately specified atomic command*; do not pretend a sequence of independent `token.move` commands is atomic. Implement only after current protocol/spec review.
- Drag into obscured or blocked cells displays tentative feedback; the **server** decides final acceptance. Rejected commands restore exact last-committed location.
- On scene switch, user role revocation, or lost membership, cancel input operations and flush transient secrets immediately.

### 6.3 Touch and responsive behavior

- Pinch zoom, two-finger pan, touch targets large enough for occasional tablet use; mobile-native application is not required.
- Only block scroll gestures within active canvas intent; allow normal page scrolling elsewhere.
- Fullscreen should leave a visible escape option and preserve keyboard focus correctly.
- Always preserve scene coordinates when the window resizes, rather than scaling token DB positions.

## 7. Scene lifecycle, switching and safe projected state

### 7.1 Scene creation and setup via REST

Use `API_CONTRACTS.md` routes:

- `GET/POST /api/campaigns/:campaignId/scenes`: create/list only authorized scenes.
- `GET/PATCH/DELETE /api/campaigns/:campaignId/scenes/:sceneId`: configure/archive scenes; versioned updates and access checks.
- `GET /api/campaigns/:campaignId/snapshot`: viewer-projected active scene, tokens, visibility, and current game state for initial load/reconnect.
- `GET/PATCH /api/campaigns/:campaignId/scenes/:sceneId/geometry`: **Phase 5**, offline/setup geometry edit with `If-Match`; do not mutate a live scene through a shadow route.

A scene stores background asset, dimensions, grid type/orientation/origin/units, sorting/archived state and version. Only DMs/co-DMs with granted scene-management rights can create, modify, archive or activate private maps. Player scene lists exclude secret future scenes.

### 7.2 Scene activation and real-time transitions

Use the existing `scene.activate` durable Socket.IO command when a live session switches the active scene. The server:

1. Authenticates and authorizes the DM/granted co-DM.
2. Checks scene belongs to the same campaign, is active/eligible, and assets are valid.
3. Atomically updates existing active-scene pointer (`campaign_state`/existing design), versions, event and receipt.
4. Projects and sends `scene.activated` only to viewers allowed to know of the new scene.
5. Forces appropriate safe snapshot of new scene (not merely a public scene ID broadcast).
6. Cancels old-scene preview operations and revises room subscriptions.

Unauthorized viewers may receive a generic state-change cue or nothing; never reveal secret scene titles or identifiers just because the DM activated a hidden preparation scene.

### 7.3 Browser projected scene store

Keep a store scoped to `(authenticated profile, campaignId, sceneId, viewEpoch)`. Store only viewer-safe material. A role/grant change, cursor/epoch change, logout, campaign switch, or secret-reveal boundary triggers disposal of old projected state and authorized re-fetch.

**Avoid leaking private global sequence data:** `campaign_state.state_version` is server-wide and may reflect DM-hidden actions. Player snapshots use an opaque viewer-scoped cursor/epoch, as defined in `API_CONTRACTS.md` and `REALTIME_PROTOCOL.md`. Never send raw private event log rows as reconnect replay.

## 8. Token models, movement, and concurrent editing

### 8.1 Data model alignment

- `actors`: persistent character/monster/companion sheets, HP and conditions.
- `tokens`: scene placement, ownership inferred through linked actor/grants, image, label, grid/world position, footprint, rotation, visibility, vision settings, lock state and version.
- `scene_layers`: scene-specific layer membership and editor locks.
- Separate actor instances for independently damaged monsters; do not share a mutable HP pool across duplicated enemies.

Use the exact `DATABASE_SCHEMA.md` columns; do not invent an independent `map_tokens` table. Verify actor, token, scene, asset and layer all match the campaign in a single server-side validation path (using composite FKs where practical).

### 8.2 Durable token move protocol

Follow `REALTIME_PROTOCOL.md` envelope and command IDs rather than implementing a map-specific protocol:

```json
{
  "protocolVersion": 1,
  "commandId": "33333333-3333-4333-8333-333333333333",
  "campaignId": "11111111-1111-4111-8111-111111111111",
  "sceneId": "22222222-2222-4222-8222-222222222222",
  "expectedVersion": "7",
  "payload": {
    "tokenId": "44444444-4444-4444-8444-444444444444",
    "destination": { "x": 6, "y": 4 }
  }
}
```

Send as Socket.IO event **`token.move`**. Values above are illustrative; destination coordinate semantics and anchor version are resolved by the shared map contract, not random per-client assumptions.

**Pipeline:**

1. Validate envelope and authenticated game-access identity.
2. Check active campaign membership, specific token ownership/grant, actor state, scene and layer, expected resource version, lock status, finite bounded destination and movement/turn rules.
3. In a transaction, check `command_receipts` for idempotent `commandId` replay; lock relevant state and token row; reject conflicts; snap/canonicalize destination; handle blocking/movement budget if enabled; update `tokens`, versions, `campaign_state`, `game_events` and receipt; commit.
4. ACK original sender with safe result. Broadcast `token.moved` only to currently authorized viewer subsets. For a previously hidden token entering visibility, send a **safe appearance** rather than revealing its earlier movement route/hidden origin.
5. If socket disconnects after commit but before ACK, replaying the **same** commandId returns original committed result (reprojected under current grants); do not double-move or double-charge movement.

For simultaneous moves against the same token, compare `tokens.version` (as decimal string) and return a deterministic conflict. Client then reloads authoritative state, not whichever drag preview happened last. DM overrides are explicit and audited.

### 8.3 Preview commands versus mutations

- `token.dragPreview` is ephemeral, throttled and sent only to authorized recipients. Never expose hidden token IDs to players through ghost animations.
- `token.move`, `token.create`, `token.update`, `token.delete` are **durable commands**; only ACK a committed final change.
- `ping.emit` is ephemeral, validated for current scene and hidden/obscured target policies.
- A snap indicator, movement ruler and potential AoE targets computed locally are **estimates** until server confirmation.

## 9. Manual fog of war — Phase 3

### 9.1 Manual fog representations

Existing `fog_regions` table stores bounded polygons/circles/rectangles with `action` of reveal/hide and optional `viewer_profile_id` (NULL means shared policy). Define an explicit versioned geometry schema, coordinate system, scene bounds and deterministic shape ordering. Proposed serializable geometry DTO:

```json
{
  "schemaVersion": 1,
  "space": "world_px",
  "kind": "polygon",
  "points": [[120,80],[480,80],[480,310],[120,310]]
}
```

Maximum vertices/area, valid coordinates, self-intersections and shape complexity are validated server-side. `fog.reveal`/`fog.hide` are durable, DM/granted-editor-only commands. Players cannot submit client-declared reveal masks, even if they can click a visually revealed area.

**Effective fog** is deterministic from initial scene fog mode + ordered accepted shapes + viewer grants, not merely whatever paint strokes happen to exist on a client's canvas. Add a compacted mask/snapshot strategy once benchmarks justify it, retaining a recoverable canonical history or documented snapshot lineage.

### 9.2 Security distinction: visual darkness versus data access

Manual fog has two effects:

1. **Visual masking:** black/dim or unexplored pixels obscure the allowed background image.
2. **Server content filtering:** hidden monsters, props, private markers, secret room descriptions, private wall definitions and undisclosed asset references are not sent to the viewer at all.

A player who has received an entire background bitmap can potentially inspect that file outside the canvas even if fog covers it visually. **Do not claim that visual fog hides secrets inside a downloadable full map image.** For confidential map artwork, use spoiler-safe player artwork, authorized tiled streaming, or separate DM/player backgrounds and specify a tile-level reveal/threat model. Phase 3 may begin with visual fog over an approved player-safe background while retaining robust secrecy for all entity metadata.

### 9.3 DM and player fog views

DM sees a fog preview/toggle that shows both coverage and editor tools, plus hidden objects when authorized. Players see only their visible regions and authorized entities; never receive unrevealed polygon sequences if they encode private map setup. On reveal/hide, recompute per-viewer projections; issue `scene.visibilityChanged` and/or a new safe snapshot. Hiding a previously known token requires a viewer-specific disappearance or safe resync; never reveal raw hidden state changes to everyone.

### 9.4 Tests

- Reveal a room; only now-visible enemy tokens are delivered, without secret notes.
- Re-hide and reconnect; previously secret current-state entities are no longer present in player projections.
- Revoke membership mid-game; existing socket subscriptions and asset access cease.
- Full map bitmap threat model is tested/acknowledged instead of misclassified as total secrecy.
- DM fog edits and their authorized effects survive restart and multiweek return.

## 10. Walls, doors, movement blocking, line of sight — Phase 5

### 10.1 Canonical geometry

`scene_walls`: `id`, `campaign_id`, `scene_id`, `x1/y1/x2/y2` in **world pixels**, `blocks_vision`, `blocks_light`, `blocks_movement`, `door_state`, `version`. For now use line segments, not arbitrary polygons in a wall column. Enforce finite coordinates, max scene bounds, minimum segment length, non-self-referential door state, valid states and strong per-scene count limits.

**Suggested door states:** `closed`, `open`, `locked` for initial behavior; a locked door is normally closed unless the DM explicitly opens it. Exact enum/value and change command must be reconciled with `DATABASE_SCHEMA.md` and a versioned protocol extension before writing migrations. Do not silently force these into a generated migration.

### 10.2 Collision and vision semantics

- Vision rays stop at enabled `blocks_vision` segments when closed; light rays stop at `blocks_light`; movement paths stop at `blocks_movement`.
- Door state can affect each flag; represent a door as an identified wall segment, not a completely independent secret entity with inconsistent endpoints.
- DM can explicitly ignore blockers when granted override, with audit. Player cannot toggle secret doors by guessing IDs.
- Grid movement considers the actual token footprint, not only center coordinate. Prevent tunneling across a thin wall due to snapping; test both trajectory and destination.
- When a door changes while players are online, recalculate visibility and send safe updated projections; do not broadcast hidden wall coordinates to players.

### 10.3 LOS/visibility solver

Select one tested deterministic geometry algorithm (e.g., ray casting/visibility polygon against authorized server scene geometry, spatial index for walls, and occlusion tests for objects). Use a **server-owned** visibility solution for access control. A client may independently shade a *safe visible polygon* for attractive rendering, but cannot assert an enemy is visible.

Visibility depends on **viewer/team visibility sources**, token vision traits, map fog/exploration policy, wall/door state, lighting, elevation policy (initially flat 2D), and any DM grants. No assumption that darkvision automatically works the same for all editions. Token sight radius is not always equal to light radius.

Occlusion policy and corner/edge behavior must be explicitly tested: grazing rays, rays through corner contact, doors, overlapping walls, origin exactly on a wall, token radius, and two viewers with different sight sources.

**Player projection:** return allowed visible IDs/data and the minimum safe visible-area information required to draw the scene. Raw secret walls, invisible obstacles, alternative door states, unseen monster names, and behind-wall light source details remain DM-only. Avoid a tiny information leak through asset preload, hover handlers, accessibility labels or autocomplete.

### 10.4 Recalculation triggers and performance

Recompute affected viewers when a vision token moves, wall/door updates, light changes, fog changes, scene switches, or access grants change. Cache derived geometry by `(scene version, occluder version, viewer/vision profile)` where useful; invalidate on committed changes. Caches are disposable, never permanent game truth. If perfect privacy requires per-viewer visibility recompute, optimize it rather than globally broadcasting raw geometry.

## 11. Dynamic lighting, torches, and darkvision — Phase 5

### 11.1 Data and configuration

Use `scene_lights` with optional linked `token_id`, x/y, radius, color, brightness, enabled and versioned settings. `tokens.vision_settings` stores token vision capabilities. Define configurable parameters for bright radius, dim radius, falloff, darkness/ambient illumination, and named vision traits; agree whether those live in existing `settings jsonb` before expanding SQL columns.

**Do not couple rule visibility to visual shader brightness.** A player can brighten their own client shader; this must never reveal unauthorized objects or data. Server chooses what entities may exist in the player projection; PixiJS computes visual shading from safe, authorized illumination shapes.

### 11.2 Rendering approach

- Begin with basic masks/gradients for small maps; use server-approved visible polygons and permitted light sources.
- Render bright/dim ambient areas with manageable render textures/shaders; avoid full-resolution per-light textures on every frame.
- Animated torches may modulate *cosmetic* flicker only; authoritative visibility should not flicker due to random client shaders.
- Support disabled animations and simplified static lighting for low-power devices or reduced-motion settings.
- Use a stable visual composition order so a hidden monster never becomes visible due to a bloom/filter layer mistake.

### 11.3 Tests

- Light cannot pass a closed opaque wall or closed door with `blocks_light`.
- A permitted viewer sees a token only when authorized by LOS/visibility rules.
- A player with no vision source receives no hidden token metadata in snapshots or socket events.
- Toggle darkvision, light source, or door: all affected authorized clients converge; no one learns secret occluder coordinates.
- Rendering quality switch changes appearance only, not authoritative game visibility.

## 12. Terrain, furniture, props, drawings, and layers — Phases 2, 3, 5

`scene_objects` stores object/prop transforms, asset links, object kind, arbitrary validated properties, visibility, and version. Build a **typed whitelist** by object kind for editable attributes. Never store or evaluate arbitrary JavaScript, SVG scripts, raw HTML event handlers, or shader source supplied by users.

- Phase 2: simple placed objects and named logical layers with DM-only visibility and lock.
- Phase 3: freehand/line drawing using a validated polyline schema; persistent drawing belongs in `scene_objects` or documented canonical table; measurement overlays and pings remain ephemeral.
- Phase 5: terrain tags, furniture art, blockers and lighting properties; asset packs with explicit licensing.
- Phase 6: reuse objects as dungeon-editor templates and saved presets.

> **Implemented (T2.35, 2026-11-11):**
> - **Object kinds:** Phase 2 has `pin` (labelled marker), `shape` (labelled rectangle, called "Area" in the UI) and `text` (note), each with a typed property whitelist (`packages/shared/src/objects.ts`). `prop` (needs art permissions) and `drawing` (Phase 3) are refused.
> - **Placement:** objects sit on the `objects` layer or the DM-only `gm` layer. The whole rectangle must lie inside the map.
> - **Projection:** members receive only party objects on party layers, re-validated against the whitelist on the way out, through snapshots and per-viewer live events.
> - **Layer locks:** `layer.update` locks or unlocks `tokens`, `objects` and `gm`. A locked layer refuses every token and object write for everyone, the DM included (`READ_ONLY`). A member addressing a hidden token still gets `NOT_FOUND`.
> - **Not in Phase 2:** layer reordering and changing a whole layer's visibility.

**Locked layers** block editing server-side, regardless of UI control state. A co-DM needs explicit `scene.manage`/equivalent grant; a player may own a token but not get authority to move a DM-locked wall or secret prop. Layer list and object access must be filtered at the query level or projection layer.

Performance: avoid one massive Graphics object for all mutable shapes if it forces expensive redraws; batch static grid/terrain, cull out-of-view objects, and pool ephemeral ping markers. Remove textures on scene unload only when no other references need them.

## 13. Ruler, pings and spell area templates — Phases 3 and 5

### 13.1 Ruler and ping

- Ruler starts from a permitted world point; shows pixels, grid cells and scene unit distance with chosen diagonal/hex rules.
- Preview path and line length locally; final move legality and cost remain server-authoritative.
- `ping.emit` is ephemeral and rate-limited; the server checks campaign/scene membership and coordinate validity; forbid pings into hidden areas when required by campaign's secrecy policy.
- Avoid showing an unauthorized token name when a ping intersects an unseen target.

### 13.2 Area shapes

Use `scene_effects` where persisted effects are warranted. Versioned `geometry jsonb` example:

```json
{
  "schemaVersion": 1,
  "space": "world_px",
  "type": "cone",
  "origin": { "x": 400, "y": 250 },
  "directionRadians": 0.7853981633974483,
  "lengthSceneUnits": 30,
  "angleDegrees": 60
}
```

Support `circle`, `cone`, `line` and potentially `rectangle` via explicit schema versions. Server computes canonical geometry/affected token set (or validates DM-defined freeform overlays), respecting grid type, distance, scene bounds, actor permissions, walls/cover rules where configured, and ruleset settings. Never treat a Pixi hit-test result as a trusted damage application.

- Distinguish **preview** from a persisted effect: hovering a spell template does not create a database row.
- A persisted template/effect requires an authorized durable command. The current `REALTIME_PROTOCOL.md` does **not** yet name a `scene.effectCreate` command; add such an extension only through a reviewed protocol/version change at Phase 5.
- Template color/alpha are display settings, not targeting or authorization decisions.
- Conditions and damage applied to covered actors remain separate authorized combat commands, not implicit unreviewed mutations.

### 13.3 Deterministic AoE verification

Create golden fixtures for boundary behavior: token exactly on circle perimeter, cone angle edge, line width, square/hex diagonal, overlapping tokens, partial footprints, cover/occlusion and different unit scales. Record ruleset choices explicitly; never assume a single official D&D edition's template interpretation.

## 14. Built-in dungeon/map drawing editor — Phase 6

### 14.1 Editor scope

Provide a DM/co-DM-only editor built on the same scene engine, not a separate contradictory map format:

- Select/create scene and background style; define width/height and grid origin/scale.
- Draw floors/rooms/corridors, erase/paint terrain, add walls and doors, furniture, props, lights and environmental markers.
- Add and arrange layers, lock/unlock, reorder, show/hide authorized objects, snap to grid when applicable.
- Place/reconfigure token spawns; create/reuse scene/object templates and art packs with recorded licenses.
- Preview the player's **sanitized** view before publishing; never reuse raw DM geometry as a player preview payload.
- Save, reload, duplicate and version scene configurations. Export an image **only** if authorized and after deciding whether DM secrets may appear in the export.

### 14.2 Editing workflow

```text
DM enters scene edit mode
  → obtain authorized scene+geometry revision
  → select tool, preview geometry locally
  → validate sizes, layer, bounds, and permissions
  → choose explicit SAVE
  → if scene inactive: versioned REST geometry batch (If-Match)
  → if live: authoritative versioned game command (approved extension)
  → DB transaction commit + safe projections
  → refresh editor revision and confirmation
```

No silent last-write-wins overwrite when two co-DMs edit the same wall, object or grid. Use `scenes.version` and per-object `version` where available. A conflict (`409`) shows current authoritative geometry, offers manual reapply, and never overwrites hidden data without an explicit DM decision. For history/undo, first distinguish uncommitted local edit undo from **already committed** edits, whose reversal is a new audited command; do not erase prior events.

### 14.3 Editor safety and asset licensing

Upload images via the existing authorized asset flow. Validate MIME/type based on file contents, dimensions, payload size, disallow active HTML/SVG/script uploads by default and strip dangerous metadata where applicable. Never allow a user-specified storage key. Map authoring content must remain within the owning campaign unless explicitly published through a reviewed sharing feature (out of scope for v1).

### 14.4 Preview and publish

DM preview of the player board must call the **same** server projection as a real player/spectator with test permissions, not filter a full DM object graph only in browser code. Secrets and hidden object art must be absent from preview API responses. Publish/reveal should be an explicit audited action, not inferred from toggling UI panel visibility.

## 15. Weather, atmosphere, and visual effects — Phase 7

Available effects may include rain, snowfall, smoke, moving clouds, fire sparks, water shimmer, dimming/vignette and gentle camera shake. This is **visual embellishment**, not a new rules engine. If an environmental effect changes movement, concealment or sight, it must be a distinct server-validated rule modifier with its own reviewed schema/command and per-viewer visibility policy.

- Effect presets should use existing `scene_effects` plus validated settings and bounded lifetimes; do not write large per-frame animation blobs to PostgreSQL.
- Randomized visuals may differ across viewers, but persistent meaningful configuration must match after reconnect.
- Provide low/medium/high quality, reduced-motion and disabled-effects modes; avoid flashing effects.
- Animated dice are separate from authoritative `roll.request` / `roll.recorded` values. Dice animation may not change rolls or reveal DM-only outcomes.
- All effect assets follow private bucket authorization rules.

## 16. Socket.IO / HTTP contract integration

### 16.1 Canonical event ownership — do not duplicate protocol

Use the existing event registry and envelopes in `REALTIME_PROTOCOL.md`:

| Map action | Transport | Event / endpoint | Durability |
|---|---|---|---|
| Join scene and get safe projection | Socket.IO or HTTP | `campaign.join`, `scene.view`, `/snapshot` | Read/subscription |
| Create scene, configure static grid | REST | `/api/campaigns/:campaignId/scenes` and `/:sceneId` | Durable audited server mutation |
| Activate scene | Socket.IO | `scene.activate` | Durable |
| Change live scene settings | Socket.IO | `scene.patch` | Durable |
| Create/move/update/delete token | Socket.IO | `token.create`, `token.move`, `token.update`, `token.delete` | Durable |
| Drag ghost | Socket.IO | `token.dragPreview` | Ephemeral |
| Reveal/hide fog | Socket.IO | `fog.reveal`, `fog.hide` | Durable |
| Draw/create annotation or delete | Socket.IO | `drawing.create`, `drawing.delete` | Durable |
| Ping a location | Socket.IO | `ping.emit` | Ephemeral |
| Save offline DM geometry batch | REST | `/api/campaigns/:campaignId/scenes/:sceneId/geometry` | Durable, revisioned |
| Wall/door/light/template live mutations | Future reviewed Socket.IO extension | **Not specified yet; do not invent as existing** | Durable when introduced |
| Asset uploads/reads | REST + object store | `/assets/upload-intent`, `/assets/:id/access` | Asset metadata + private bytes |

REST remains for setup/query/history and scoped uploads; live state changes go through the authoritative command pipeline. Do not create competing writable paths for active scenes that bypass `game_events`, versions, idempotency or projections. A REST setup mutation affecting online viewers needs coordinated refresh or rejection with 409 per `API_CONTRACTS.md`.

### 16.2 Authoritative event projection and ACK handling

- Socket ACK success only after DB commit, returning commandId, canonical result/version and a safe projection to the sender.
- Post-commit fanout is audience-specific: DM recipients can see private geometry; player recipients receive only revealed/authorized entities and no DM-only metadata. Spectator projection is stricter by default.
- The server prevents duplicate commits with `command_receipts`. A lost ACK + client retry with same commandId yields a safe idempotent response.
- If the API process crashes after commit but before fanout, reconnect or periodic server-authorized resync repairs clients; don't claim exactly-once broadcast without a transactional outbox design and reviewed schema change.
- Use standard `snapshotSchemaVersion` and `protocolVersion`; a view epoch/cursor must be invalidated after relevant permissions/visibility changes.
- If visibility changes, a safe scene snapshot may be preferable to trying to express all secret-dependent differences as individual events.

### 16.3 Reconnect, offline period and scene revisions

1. Reauthenticate Better Auth game-access credentials and active membership after reconnect.
2. Join authorized current scene subscription while preventing snapshot/event race (buffer committed events during snapshot or use correct replay cursor).
3. Receive authoritative **viewer-projected** snapshot; dispose old local state if scene, role or view epoch changed.
4. Rebuild Pixi sprites/visibility from sanitized snapshot; renew authorized asset URLs; cancel orphaned optimistic previews.
5. Reconcile pending commands by safe idempotent retry or state query; never duplicate a token move.
6. Reloaded scene must match DB state even weeks later; do not rely on persisted browser localStorage for critical state.

## 17. Access control, privacy, and abuse defense

**Permission decisions belong to `AUTH_AND_PERMISSIONS.md`; this section specifies map-specific tests and threat boundaries.**

- Role matrix: owner DM full map control; co-DM only specific granted tools; player owns/controls permitted linked tokens; spectator default read-only with restricted visibility.
- Reject guessed foreign campaign, scene, token, asset, wall, light, object and journal IDs. Cross-campaign existence should not be disclosed by distinct errors.
- `scene_layers.default_visibility='dm'` and object/token visibility are server-enforced. Locked layer blocks writes server-side.
- Do not emit hidden object counts, token IDs, secret timestamps, special cursor changes revealing unpublished DM actions, hidden walls/light positions or private art URLs.
- Asset access checks **resource and publication**, not mere membership in the owning campaign. Handle high-secrecy map bitmaps explicitly as Section 9.2 states.
- Validate image dimensions and decompression limits to avoid denial of service; cap vector/shape counts, coordinate range, light radius, wall count and draw stroke length.
- Prevent `__proto__`/prototype pollution through strict schema validation; never execute uploaded content or strings as code; sanitize labels/annotations in DOM.
- Use server rate limiting on durable map mutations and ephemeral cursor/drag/ping streams; no per-frame database writes.
- Recheck permissions at subscription join, each durable command, each asset grant and after membership/scene change. Removing a user must sever active subscriptions and prevent further authorized asset access (existing signed URLs cannot always be revoked immediately; use short lifetimes/proxy for sensitive content).
- Avoid hidden information in telemetry, crash reports, local browser cache, CDN public caches or log messages.

## 18. Performance, accessibility, and quality targets

These are **initial goals**, not verified benchmark claims:

| Measurement | Initial target / behavior | How to test |
|---|---|---|
| Reference group | 1 DM + 4–5 players across independent browsers | Playwright multi-context + manual group rehearsal |
| Reference board | 2048×2048 map, 100 tokens, 200 static objects, 100 wall segments (when enabled) | Repeatable fixture |
| Smooth camera | Aim ~60 FPS on desktop reference machine; degrade gracefully toward 30 FPS on lower hardware | Browser performance capture; record device and settings |
| Token move sync | Fast visible updates under healthy local conditions; measure median and p95, no invented SLA | Socket timing instrumentation and frame capture |
| Reconnect | Deterministic safe snapshot convergence with no stale hidden entities | Disconnect/network loss/restart tests |
| Texture memory | Bound cache, clean up on scene switch/logout, avoid unbounded render textures | GPU memory/profiling tools |
| Map interaction | Essential functions available via keyboard and DOM controls | Accessibility test with keyboard and screen reader |
| Reduced motion | Disable weather/particle/animated camera effects | OS preference and in-app toggle |

Optimizations, in order: prevent unnecessary React↔Pixi reinitialization; batch static grid/terrain; cull offscreen objects; reuse textures; reduce renderer resolution/antialias/particles under load; throttle ephemeral updates; cache safe geometries; profile before introducing complex WebGPU/custom shaders. Do **not** optimize by returning DM-only data to all clients or persisting every animation frame.

Accessibility requirements: focusable token list and scene controls; keyboard-select token, move one cell and submit; announce denial/confirmation and initiative/scene changes via appropriate ARIA live feedback; colorblind-friendly fog/selection, visible focus and non-color-only status markings. Keep text panels in real HTML/React; PixiJS canvas alone is not accessible enough.

## 19. Database integration, schema alignment, and migrations

**Canonical current tables:** `assets`, `scenes`, `scene_layers`, `actors`, `tokens`, `scene_objects`, `scene_walls`, `scene_lights`, `fog_regions`, `scene_effects`, `campaign_state`, `game_events`, `command_receipts`, `game_snapshots` (exact authority: `DATABASE_SCHEMA.md`).

| Domain | Source of truth | Save condition | Reload expectation |
|---|---|---|---|
| Background/map metadata | `assets`, `scenes` | Confirmed upload + authorized scene update | Original asset is available via renewed authorized access |
| Grid and scene settings | `scenes` | Versioned REST or live `scene.patch` | Identical origin, dimensions, scale and orientation |
| Layers | `scene_layers` | Authorized settings update | Same visible layer order and locks |
| Tokens | `tokens` + `actors` | Committed create/update/move/delete | Identical positions, labels and actor link |
| Objects and drawings | `scene_objects` | Authorized committed edit | Identical validated geometry |
| Fog | `fog_regions` | `fog.reveal`/`fog.hide` commit | Same per-viewer effective coverage |
| Walls and doors | `scene_walls` | Authorized Phase 5 geometry commit | Same occlusion and door state |
| Lights | `scene_lights`, token vision | Authorized Phase 5 commit | Same lighting configuration and visibility results |
| Effects/templates | `scene_effects` | Persisted effect save | Same meaningful effect configuration; animation frame may differ |
| Sessions and current scene | `campaign_state` + session rows | Authorized commit | Week-later return opens intended scene |
| Audit/retry/recovery | `game_events`, `command_receipts`, `game_snapshots` | Atomic game command transaction | Idempotent retry and safe resync |

Use Drizzle migrations, not ad hoc runtime SQL. `schemaVersion` inside JSON geometry ensures future upgrades can be validated/migrated. For significant schema gaps (e.g. durable editor history, tile visibility, map templates), write a proposed migration and update the **database document separately with approval** before implementing. Do not add a new Prisma schema, Firebase storage, Supabase client, or additional state authority.

## 20. Testing specification and phase gates

### 20.1 Pure geometry unit tests — shared library

- Square pixel/grid forward/back conversion with nonzero offsets, zoom-independent selection, negative and fractional points.
- Square snap at exact borders; edge cases for 1×1 and 2×2 footprints; define and pin anchor convention.
- Pointy/flat hex axial↔world conversions; cube rounding ties; orientation changes; `q,r` consistency; six-neighbor ring.
- Grid distance for orthogonal, diagonals and hex; custom `unitsPerCell`; ruleset-neutral fixtures.
- Segment intersection, ray/wall intersections, door open/close behavior, token footprint collision; finite numerical tolerances.
- Circle/cone/line boundary classification, token footprints, zero-length invalid shapes, scene clipping and coordinate bounds.

### 20.2 API/socket integration tests

- Owner DM creates scene, uploads map and changes grid; matching committed state after reload.
- Player joins only authorized scene; hidden layers and unpublished maps are absent in REST and Socket.IO.
- Player moves **owned** token; second browser receives committed final placement; wrong owner/spectator is rejected.
- Two clients race same token version: one wins, one receives conflict and safe state; retry of winner's commandId is idempotent.
- Bad scene ID, invalid geometry, giant/malformed vector stroke, guessed foreign campaign ID and arbitrary asset key are rejected.
- Map switch during token drag cancels preview; old-scene event cannot write into new scene.
- Fog update hides/reveals entities only to authorized viewers; reconnect never repopulates hidden token.
- Wall/door/light edit recalculates viewer-safe visibility; secret geometry is not returned to players.
- Expired asset URL refreshes after authorization; revoked member gets no new URL or snapshot.
- API process dies after DB commit before broadcast: reconnect snapshot converges.
- Restart game API, stop all clients, wait a simulated week, restart: active scene and tokens are identical.

### 20.3 Visual/interaction e2e tests

- Automated Playwright screenshots/golden tests for basic square map, nonzero grid origin, rotated token, 2×2 token, fog on/off, hex grid, template overlays and dark/light themes.
- Fullscreen, zoom 50%/200%, resizing, pointer map conversions and keyboard movement.
- Mouse/touch pan versus token drag conflict, Escape cancel, modal focus and private chat focus.
- DM/editor, player, spectator have different toolbars and different *network payloads*; do not assert privacy from appearance alone.
- Reduced-motion and disabled-effects settings preserve the underlying movement/visibility behavior.

### 20.4 Phase acceptance checklist

**Phase 2 — baseline live map**

- [ ] PixiJS mounts client-side and tears down without leaking listeners or GPU resources.
- [ ] One uploaded scene renders with square grid, pan, zoom, fullscreen.
- [ ] DM moves token; correct player(s) see it; owned player token moves are server-approved.
- [ ] Scenes, tokens and grid align identically after local DB restart/reconnect.
- [ ] Private DM layers and assets absent in player/spectator network results.
- [ ] Multi-user test with 1 DM + 4–5 players actually passes.

**Phase 3 — fog and tabletop tools**

- [ ] Manual fog paint/reveal/hide persists and does not leak hidden entity rows.
- [ ] Ruler outputs scene-configured units; ping remains ephemeral.
- [ ] Drawing save/load and permission checks pass.

**Phase 5 — advanced exploration**

- [ ] Square/hex grid conversion, snapping and measurement pass golden fixtures.
- [ ] Walls/doors correctly block movement/LOS/light when configured.
- [ ] Torch/darkvision/lighting works from server-approved per-viewer visibility.
- [ ] Props and AoE shapes persist when durable; template target preview is nonauthoritative.
- [ ] Performance measured on reference fixture; downgraded effects remain usable.

**Phase 6 — dungeon editor**

- [ ] DM can draw floor/wall/door, place props and save/duplicate/reopen map.
- [ ] Unauthorized player/spectator cannot call editor write routes or see DM secrets.
- [ ] Simultaneous co-DM edit conflict is detected (not silently overwritten).
- [ ] Player-view preview is generated through real server projection.

**Phase 7 — atmospheric effects**

- [ ] Rain/fog/particles do not alter server-authorized visibility or gameplay outcomes.
- [ ] Reduced-motion/quality controls work and persistence covers meaningful settings.

**Phase 8 local release / deployment (owner approval gates)**

- [ ] Complete local regression and restore tests pass; record what ran and evidence.
- [ ] Request explicit approval before remote Git push, separately before Railway staging and production.
- [ ] Railway staging uses separate Railway PostgreSQL and private asset Bucket; map snapshots, uploads and recovery verified there.
- [ ] Production release performed only after staging acceptance/approval; verify player-safe rendering and recovery in production.

### 20.5 Reporting format for Claude after a map work package

```text
Phase/task IDs:
Files changed:
DB migration(s):
Socket/API contract changes:
What actually works:
Authorization/privacy tests run:
Geometry/render tests run:
Tests skipped/failures:
Screenshots or logs available:
Risks/unresolved design decisions:
Next smallest task:
Deployment actions performed: none unless specifically approved at Phase 8 gate
```

Do not mark an entire phase complete because the rendered map looks correct in one browser. Do not mark a task complete without real tests.

## 21. Open decisions requiring a documented resolution

The following are proposals, not permission to silently add competing designs:

1. **Token position anchor:** recommend center-anchor grid units; confirm versioned serialization and update example fixtures before implementation. Keep `tokens.position_x/y` grid-space per schema.
2. **Hex cellPixels semantics:** recommend radius, document clearly in API/DB adapter and tests; avoid mixing with square cell width.
3. **Manual fog baseline:** approved player-safe full background versus confidential tiles/alternate player map. Decide explicit information-secrecy expectations.
4. **Visible LOS polygon exposure:** decide safe viewer-shape fidelity versus potential discovery of hidden wall silhouettes; test leak risk.
5. **Ruleset movement:** diagonal metric, terrain multiplier, vision/darkvision, template boundary semantics and actor dimensions should be configurable pending rules edition.
6. **Editor undo/history:** command-based reversals, per-scene revision conflicts and template versioning when Phase 6 begins.
7. **Map performance budget:** actual target browser/GPU and typical map sizes; measure before expensive shader implementation.
8. **Hosted tile generation:** optional large-map/tile infrastructure requires separate storage/privacy and migration review.

Owner may defer these decisions until the relevant implementation phase **except** basic token anchor and square-grid snap, which must be settled before Phase 2 placement code. Unresolved choices do not block Phase 0 repository work.

## 22. Official references and compatibility verification

The following are documentation references, not guarantees about specific future dependency versions. Claude must pin, inspect and test installed package versions before copying example APIs.

- PixiJS v8 Application, asynchronous initialization and render configuration: https://pixijs.com/8.x/guides/components/application
- PixiJS official site and guides: https://pixijs.com/
- PixiJS scene graph, masks, and filters: https://pixijs.com/8.x/guides/components/scene-objects
- pixi-viewport camera documentation (v8-compatible APIs; check matching release): https://viewport.pixijs.io/api/
- Socket.IO documentation: https://socket.io/docs/v4/
- PostgreSQL reference: https://www.postgresql.org/docs/current/
- Drizzle ORM: https://orm.drizzle.team/docs/overview
- Railway docs (deployment stage only): https://docs.railway.com/

**Final instruction:** This document is specification-only. During implementation, work in the active task from `TASKS.md`; build locally, test, report results honestly, and do not push to remote Git or provision/deploy Railway before explicit owner approval.
