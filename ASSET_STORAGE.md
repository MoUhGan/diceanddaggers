# Custom D&D VTT — Asset Storage Specification

> **Document:** `ASSET_STORAGE.md`  
> **Version:** 1.0 — 2026-11-09  
> **Owner:** Private friends-and-family D&D virtual tabletop  
> **Primary implementer:** Claude / Claude Code  
> **Status:** Design specification; no feature is claimed implemented or tested  
> **Scope:** Maps, tokens, portraits, props, handouts, and their private files  
> **Development:** Local PostgreSQL + local private S3-compatible object storage (SeaweedFS locally, ADR-026)  
> **Deployment, only after explicit approval:** Railway PostgreSQL + separate private Railway Storage Buckets for staging and production  
> **Forbidden:** Supabase of any kind; storing upload bytes in PostgreSQL; public storage buckets

---

## 1. Purpose, precedence, and non-negotiables

This file describes **how media files are uploaded, validated, attached to game content, shown only to authorized players, backed up, restored, and eventually hosted**. It is an implementation contract, not a replacement for other owner documents.

Before editing code, read the **latest** versions of:

1. `CLAUDE.md`, `MASTER_PLAN.md`, `PHASES.md`, and `TASKS.md` — project authority and phase gates.
2. `DATABASE_SCHEMA.md` — canonical persistent tables, including `assets` and their foreign-key references.
3. `ARCHITECTURE.md` — Next.js `web`, Fastify `game-api`, TypeScript, PostgreSQL, and object-storage adapter.
4. `AUTH_AND_PERMISSIONS.md` — campaign member roles and resource visibility.
5. `API_CONTRACTS.md` — authoritative asset REST endpoints, idempotency, response envelopes, and errors.
6. `REALTIME_PROTOCOL.md` — safe notification of committed asset/scene changes; **no raw file transfers by socket**.
7. `MAP_ENGINE.md`, `CHARACTER_SHEETS.md`, `UI_UX_SPEC.md`, and `TEST_PLAN.md` — the consumers of assets and their acceptance criteria.
8. `RAILWAY_DEPLOYMENT.md` — deployment gates and hosted environment topology.

**Precedence:** If this document conflicts with a defined API, schema, phase, or permissions contract, do **not** silently replace the other contract. Record the discrepancy and propose a small, reviewed change in the owning document. **Change only one Markdown file per owner request.**

Key rules:

- File **bytes** live in a private object store. **Metadata and relationships** live in PostgreSQL.
- Do not expose bucket credentials, database URLs, internal object keys, hidden asset names, or permanent public file URLs to browsers.
- Every asset belongs to a campaign and is visible only through a linked, authorized game resource or explicitly permitted use.
- Server authorizes both uploads **and reads**. A campaign membership alone does not reveal all its files.
- Never distribute DM-only assets, unrevealed maps, or hidden token images in player snapshots or socket messages.
- **Use one storage adapter** from local development through Railway hosting. Changing providers cannot change the logical asset IDs or APIs.
- Stay **fully local during Phases 0–7**. Phase 8 has owner approval gates: local release candidate → remote Git push → Railway staging → Railway production.
- No automatic migration of a developer's local campaign assets to staging or production.

## 2. What we store

| Asset kind (`assets.kind`) | Examples and consumers | Who can upload | Who can view |
|---|---|---|---|
| `map` | Scene background / map preview | DM or suitably granted co-DM | Authorized viewers **after the scene/map is revealed** |
| `token` | PC, NPC, monster, companion artwork | DM/co-DM; character owner where permitted | Viewers allowed to see the associated token or published image |
| `portrait` | Player character avatar, NPC portrait | Character owner where permitted; DM/co-DM | Owner and DM; others only if published or shared |
| `handout` | Letter illustration, secret clue image, permitted PDF | DM or suitably granted co-DM | Only explicitly granted recipients / published journal audience |
| `prop` | Terrain, furniture, object art, texture | DM or suitably granted co-DM | Scene/object/layer visibility determines recipients |
| `other` | Approved future private asset types | Explicitly configured permission only | Explicit, documented linked-resource permission only |

**Asset IDs are not URLs.** Client state and map definitions store the UUID of a permitted asset, not a CDN link or raw bucket path. File resolution is handled by the API at viewing time. An uploaded file is not automatically visible to the party.

**Campaign-specific sharing:** Reusing one source image in two campaigns must not make it globally accessible. The simplest implementation copies the asset under a new campaign-scoped key/record after verifying permission, or uses an explicitly designed authorized reference model reviewed later. Never reuse someone else's private key just by guessing an ID.

**Originality/licensing:** Use original, user-created, licensed, or appropriately shared images. The provided two-page Wizards of the Coast/D&D Beyond character-sheet PDF is a **functional field reference** for the original digital sheet described in `CHARACTER_SHEETS.md`; do not ship or republish its proprietary page design, illustrations, or marks as app UI. The same caution applies to purchased maps and monster art.

## 3. Local-first and hosted topology

```text
Phases 0–7 — on developer's machine only

  Browser (Next.js localhost:3000)
           |
           | authenticated REST: upload intent / confirm / asset access
           v
  game-api (Fastify localhost:4000) ─── local PostgreSQL
           |
           | server-side @aws-sdk/client-s3
           v
  local private SeaweedFS bucket (local data folder)

      Direct browser PUT/GET via short-lived signed URLs only
      when local CORS and provider behavior pass tests.
      Otherwise use an authenticated streaming proxy.

Phase 8, separately approved:
  Git remote → Railway STAGING (web + game-api + PostgreSQL + private bucket)
             → Railway PRODUCTION (separate services, DB and bucket)
```

- Keep **developer working**, **automated test**, **Railway staging**, and **Railway production** data completely separate.
- One Railway environment's bucket has its own credentials. Staging never points at production's bucket or database.
- Railway Storage Buckets use an S3-compatible API with private access. They are **not** assumed to be available before the approved deployment gate.
- Never treat a container's writable filesystem as durable hosted asset storage.
- Browsers must not reach Railway internal service DNS or hold bucket credentials. S3 signed URLs are temporary capability links, not credentials to the full bucket.
- Local app startup and tests must run **without** Railway credentials or access.

## 4. Storage adapter contract

Create an isolated TypeScript module, for example `packages/storage` or `apps/game-api/src/assets/storage`, owned by the `game-api` backend; **do not import it into client code**.

Minimum interface (illustrative TypeScript; exact signatures may be adapted without changing semantics):

```ts
export type PrivateAssetStore = {
  createUploadUrl(input: {
    objectKey: string;
    contentType: string;
    expiresSeconds: number;
    contentLength?: number;
    checksumSha256?: string;
  }): Promise<{ method: 'PUT'; url: string; headers: Record<string, string> }>;

  createDownloadUrl(input: {
    objectKey: string;
    expiresSeconds: number;
    downloadName?: string;
  }): Promise<{ url: string; expiresAt: Date }>;

  headObject(objectKey: string): Promise<{
    exists: boolean;
    byteSize?: number;
    contentType?: string;
    etag?: string;
  }>;

  openStream(objectKey: string): Promise<NodeJS.ReadableStream>;
  putObject(input: {
    objectKey: string;
    stream: NodeJS.ReadableStream;
    contentType: string;
  }): Promise<void>;
  copyObject(sourceKey: string, targetKey: string): Promise<void>;
  deleteObject(objectKey: string): Promise<void>;
  listPrefix(prefix: string, continuation?: string): Promise<{
    keys: string[];
    continuation?: string;
  }>;
};
```

Implementation requirements:

- Use the AWS S3 SDK for JavaScript v3 or a compatible maintained client.
- S3 endpoint, addressing mode, region, bucket and credentials come from **validated server-only environment variables**.
- Prefer an immutable, newly generated object key for every successful new version. **Do not overwrite old objects in place** to simulate versioning.
- Include request timeouts, bounded retry/backoff for transient storage faults, and precise error mapping to `API_CONTRACTS.md`.
- Never log full presigned URLs, private object content, access tokens, signing credentials, or hidden asset filenames.
- Storage tests must run against local SeaweedFS, and later be repeated against actual Railway staging (S3-compatible does not imply identical browser/CORS/metadata behavior).
- The adapter is a **byte service**. It does not decide whether a person may see a scene, monster, portrait, or handout; the domain service performs that authorization first.

## 5. Configuration and local setup

Use the existing `scripts/local/` for **local PostgreSQL + S3-compatible private object storage**. Name and document persistent local data folders and the separate disposable storage used by tests. Avoid destructive deleting the local data folders during normal development.

Suggested **server-only** keys in `.env.example` (placeholder values only):

```dotenv
# LOCAL DEVELOPMENT ONLY; actual secrets belong in ignored .env files
S3_ENDPOINT=http://127.0.0.1:8333
S3_REGION=us-east-1
S3_BUCKET=vtt-local-dev
S3_ACCESS_KEY_ID=SET_LOCAL_KEY
S3_SECRET_ACCESS_KEY=SET_LOCAL_SECRET
S3_FORCE_PATH_STYLE=true
ASSET_MAX_MAP_BYTES=26214400
ASSET_MAX_IMAGE_BYTES=5242880
ASSET_MAX_HANDOUT_BYTES=15728640
ASSET_READ_URL_TTL_SECONDS=60
ASSET_WRITE_URL_TTL_SECONDS=120
```

- `S3_FORCE_PATH_STYLE` is a **provider-specific addressing switch**; the adapter must support both path-style (often easier locally) and virtual-hosted style (Railway's typical bucket configuration). Do not hard-code either globally.
- `S3_BUCKET` is the **actual S3 API bucket identifier in the running environment**, resolved from configuration. `assets.bucket` in PostgreSQL remains a **logical storage class/alias**, such as `private-campaign-assets`, unless a reviewed migration deliberately changes its meaning; it is **not** a stored public URL and must not be interpreted as a permanent cross-environment physical bucket name.
- Railway reference variables (during Phase 8 only): map bucket-provided `BUCKET` → app `S3_BUCKET`, `ENDPOINT` → `S3_ENDPOINT`, `REGION` → `S3_REGION`, `ACCESS_KEY_ID` → `S3_ACCESS_KEY_ID`, and `SECRET_ACCESS_KEY` → `S3_SECRET_ACCESS_KEY`. **Do not substitute `RAILWAY_BUCKET_NAME` for `BUCKET`.** Verify addressing mode from the bucket's Credentials tab.
- Never use `NEXT_PUBLIC_` for storage credentials, and never commit `.env`, local volume contents, credentials, bucket dumps, or presigned URL logs.
- For direct browser uploads, configure **only approved local and hosted web origins** for the object endpoint's CORS as supported by the provider. If provider CORS cannot be configured correctly, use a streaming backend proxy instead of weakening access controls.
- Add a local bootstrap script to create/check developer and test buckets **without** contacting Railway. Provide a health check that performs a harmless head/put/get/delete roundtrip against a disposable test key.

## 6. Object key conventions

The server alone generates opaque keys. Suggested pattern:

```text
campaigns/<opaque-campaign-uuid>/<kind>/<opaque-asset-uuid>/<random-object-uuid>.<verified-ext>
```

Example (fictional):

```text
campaigns/aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa/map/bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb/cccccccc-cccc-4ccc-cccc-cccccccccccc.png
```

Requirements:

- Treat key spelling as internal implementation detail; it must never be a user-selectable or user-facing document path.
- Use random UUID components to prevent accidental collisions and overwrites.
- Sanitize extensions based on verified content, **not** untrusted original filenames.
- Persist original display filename only if genuinely needed; sanitize it, and treat it as private metadata.
- Do not accept `../`, arbitrary keys, URL schemes, HTML paths, user-defined bucket names, or `Content-Disposition` injection.
- Separate temporary **quarantine/pending** keys from permanent approved keys if the chosen upload path supports it. Failed/unconfirmed uploads remain inaccessible and are garbage-collected on a controlled schedule.
- Any derived thumbnails/optimized variants receive their own immutable keys; record associations in a reviewed `assets.metadata` structure or separately approved schema amendment, not via undocumented duplicate tables.

## 7. Uploads — authoritative flow (Phase 2+)

Use the existing routes from `API_CONTRACTS.md`:

```text
GET    /api/campaigns/:campaignId/assets
POST   /api/campaigns/:campaignId/assets/upload-intent
POST   /api/campaigns/:campaignId/assets/confirm
GET    /api/campaigns/:campaignId/assets/:assetId/access
DELETE /api/campaigns/:campaignId/assets/:assetId
```

### 7.1 Intent and permission checks

1. Browser selects an allowed local file, chooses `kind` and a permitted `intendedUse` (for example, scene background, player-owned portrait, DM handout).
2. Browser sends file metadata to `upload-intent`; do **not** send raw bytes inside this REST JSON request.
3. Server verifies authentication, active campaign membership, correct role/grants, ownership of intended target, current campaign/actor/scene, file type, declared byte size, per-user/campaign quota, and an idempotency key.
4. Server generates an opaque object key and a **short-lived, constrained** upload capability; returns only the presigned upload method/URL/required headers, upload ID, and expiration. Never return bucket credentials or unrestricted listing access.
5. For DM-only handouts or unrevealed maps, the upload intent and resulting asset record remain DM-private until intentionally published/revealed.

**Suggested default policies (tune with measured local testing):**

| Kind | Allowed initial formats | Default maximum | Extra constraints |
|---|---|---:|---|
| Map | PNG, JPEG, WebP | 25 MiB | Decoded pixel/dimension guard; custom grid is metadata, not embedded in picture |
| Token/portrait | PNG, JPEG, WebP | 5 MiB | Render-safe decoding; transparent PNG/WebP supported |
| Prop | PNG, JPEG, WebP | 5 MiB | No active scripts or HTML |
| Handout | PNG, JPEG, WebP, PDF | 15 MiB | PDF shared as a checked download/viewer only; no automatic ingestion |
| Other | None by default | Deny | Explicitly review before enabling |

These are **application defaults, not Railway platform limits**. Additional suggested image guards: 8,192 pixels on a side and 40 megapixels decoded, with safe memory limits. Large-map tiling is future work; avoid accidentally loading gigapixel images into PixiJS.

**Prohibited as untrusted uploads by default:** HTML, SVG containing active content, JS, executables, arbitrary archives, audio/video recordings, and files with misleading extension/MIME. Do not rely only on browser `File.type`. Content sniffing and actual decoding happen server-side before the asset becomes visible. Keep antivirus scanning optional/appropriate for the private project; unsupported file types are rejected rather than trusted.

### 7.2 Byte transfer

- **Preferred:** Browser PUTs directly to local S3 or Railway Bucket using the short-lived presigned URL (after staging verification), with a progress bar. The API must not relay multi-megabyte files through Socket.IO.
- **Fallback:** Authenticated streaming proxy through `game-api` if browser CORS, direct upload limitations, or safety processing require it. Stream with size/time bounds; do not buffer large uploads entirely in memory.
- Enforce intended method, content type and constraints within the signing strategy **as supported by the provider**, and validate independently on confirmation. Do not claim that a presigned `PUT` inherently enforces a maximum size unless verified for that signing/provider combination.
- Short URL lifetime is not full revocation. Signing an object URL grants access to that object until expiry; use short TTLs and avoid issuing access for hidden/unpublished content.
- Treat retry behavior as idempotent: the same pending upload ID cannot create multiple final asset rows.

### 7.3 Confirm and publish metadata

1. Browser calls `/assets/confirm` with its `uploadId` after upload completes.
2. Server uses trusted `HEAD`/read to confirm the object exists and matches declared size; verify bytes via content sniffing, full hash when available, image/PDF parsing, allowed dimensions, and target ownership.
3. If safe, atomically create one finalized `assets` row and make its allowed association to the intended scene/actor/journal in PostgreSQL. Check cross-campaign references in the **same transaction**.
4. Return the canonical `assetId` and authorized summary. Only then may the UI show it as a normal saved asset.
5. If validation, DB write, or association fails, the object stays untrusted; delete it after safe delay, retry the authorized confirmation, or reconcile it using a controlled process.
6. A committed asset association that changes a live scene may produce a sanitized Socket.IO update using the **same authoritative game service**. Socket messages carry IDs and safe view state, **never bucket keys or hidden file data**.

**Existing schema gap, do not silently edit:** `DATABASE_SCHEMA.md` has the `assets` table but lacks a dedicated `asset_upload_intents` table. `API_CONTRACTS.md` intentionally leaves a choice between a pending-intent table and a signed short-lived receipt. **Recommended for reliable local-first behavior:** propose a minimal `asset_upload_intents` migration with `id`, `campaign_id`, `created_by_profile_id`, `intended_use`, `kind`, `object_key`, expected size/MIME/hash, `expires_at`, `confirmed_asset_id NULL`, status, timestamps, and idempotency scope; obtain owner/doc approval and update the owning schema/API spec separately before implementation. Do not silently invent extra production tables. If an alternative receipt design is chosen, it must pass equivalent restart, replay, and cleanup tests.

> **Resolved by Amendment Set 2 (ADR-043, 2026-11-11):** the `asset_upload_intents` table above is approved and is created in the Phase 2 (M2) migration; the receipt alternative is not used.

> **Local CORS finding (T2.25, 2026-11-11):** SeaweedFS 4.52 answers browser preflights for presigned PUT and GET with `Access-Control-Allow-Origin` echoing the requesting origin, so direct browser upload works locally without a proxy. The presigned signature, not CORS, is what authorizes the request. **Gate C:** configure and re-verify an explicit allowed-origin CORS policy on the Railway Bucket.

## 8. Reads — permission-aware and short-lived

The stable game view contains an `assetId`; use:

```text
GET /api/campaigns/:campaignId/assets/:assetId/access
```

**Every request** must verify:

1. The caller is authenticated, belongs to the campaign, has not been removed, and has the required current role/grant.
2. The asset belongs to that same campaign and is not logically deleted or pending.
3. The **linked resource is visible now** to this caller (character owner/published portrait, active/revealed scene, visible token/layer, handout audience, shared journal). Merely knowing an asset ID is insufficient.
4. The object has passed confirmation/validation; never serve quarantine files.

After approval, return a **short-lived signed GET URL** or stream via a checked backend proxy, per `API_CONTRACTS.md`. Set the authorization response `Cache-Control: private, no-store`, and avoid caching unpublished image data in shared/public caches. Avoid embedding signed URLs in persistent HTML, campaign exports, chat messages, socket history, error logs, or database columns.

- **Fog and hidden geometry:** A map's background image can itself reveal secret rooms. If the DM wants part of a background secret, hiding it with fog in the browser does not conceal those pixels. In Phase 2, use appropriately spoiler-safe maps or accept the limitation only with the DM's informed decision; later implement server-controlled sanitized/tiled image delivery if per-tile asset secrecy is required. Hidden DM-only scene images are never exposed before reveal.
- **Revocation:** Removing a player's campaign membership blocks **new** access grants and clears their socket visibility. Already issued bearer-style URLs may remain usable until expiration; choose short TTLs and do not promise instant invalidation of a previously issued signed URL.
- **Rendering:** PixiJS gets a browser-loadable safe URL for authorized images. Reissue expired links on 401/403 after rechecking membership. Support safe retries, loading indicators, broken-image placeholders and texture cleanup.
- **Character portraits:** Players may see their own full image; other players/spectators only when the DM/owner's publish rules authorize the image. Do not infer permission just from a token's visible label.
- **PDF handouts:** Prefer download/isolated viewer with `Content-Disposition`/Content Security Policy as appropriate; never treat an uploaded PDF as trusted executable content or automatically embed its text into AI prompts.

## 9. User interface contract

The upload/viewing UX must match `UI_UX_SPEC.md`:

- **DM dashboard:** Asset library with campaign filter, type, thumbnail or placeholder, size, uploader, target/reference, and clear `DM only` / `Shared with party` badges; upload map or handout and explicitly choose reveal/share action.
- **Player dashboard:** Portrait/token upload where allowed, ownership cues, file requirements, progress bar, retry, and saved-state confirmation. Player cannot browse hidden DM library.
- **Character sheet:** Avatar/portrait picker, crop/position preview (pure client preview until save), replace without breaking prior saved game state, and fallback silhouette.
- **Map editor:** Choose uploaded background, align square/hex grid in scene metadata, drag images or props as separate objects, retain layer visibility, preview in party-view mode, and safely replace art references.
- **Handouts:** DM selects recipients/audience; players get only authorized handouts, including after disconnect/rejoin.
- **States:** idle → selected → uploading → validating → saved; failure has a descriptive error and safe retry. Never show success before `confirm` commits the asset metadata.
- Keep token and map view performant with thumbnail/loading strategy; unload unused PixiJS textures when scene changes.

## 10. Ownership, modifications, and soft deletion

Use **existing** relationships from `DATABASE_SCHEMA.md`: `scenes.background_asset_id`, `actors.portrait_asset_id`, `tokens.image_asset_id`, `scene_objects.asset_id` and journal references/links where defined. Do not invent an independent asset ownership database. `assets.uploaded_by_profile_id` is provenance; it does not override campaign permissions or linked-resource visibility.

- Renaming scene/character changes metadata; file bytes do not need rewriting.
- Replacing an image creates **new immutable object + new asset record**; update references only in authorized transaction. Old asset remains until retention and reference checks complete.
- Before soft deletion (`assets.deleted_at`), ensure the asset has no active references, or the DM explicitly remaps them in a controlled operation. Physical deletion is **not** performed in the HTTP delete request.
- A scheduled/manual garbage-collection job may remove **expired pending objects** and, later, unreferenced soft-deleted objects after a documented retention window and verified backups. Job must support `dry-run`, output a count, and never delete another campaign's content.
- Campaign archive/deletion must preserve recoverability according to project retention policy; do not cascade physical bucket deletes when the UI archives a campaign.
- Runtime exceptions and duplicate requests must never leave two finalized `assets` records for the same upload; orphaned byte objects may exist temporarily and must be discoverable by reconciliation.

## 11. Backup, restore, and asset reconciliation

**A PostgreSQL backup does not back up asset bytes.** Recovery requires **both** the database and corresponding private object data.

### 11.1 Local (Phases 0–7)

- Preserve developer PostgreSQL and object-store data folders during ordinary stop/restart.
- Export a local database backup with `pg_dump` and a separate object-store copy/export plus a manifest including `assetId`, logical bucket, key, byte size, and SHA-256 where available.
- Restore into **disposable isolated PostgreSQL + object store**. Verify all referenced objects can be read through the authorized API; verify secret handouts remain secret.
- Test missing-object handling, checksum mismatch, and one deliberately orphaned object; reconciliation must report without deleting by default.
- Keep real developer campaign data out of automated destructive tests.

### 11.2 Railway (Phase 8 only, after separate approval)

- Provision **separate** Railway private bucket instances for staging and production, paired with independent Railway PostgreSQL services.
- Use Railway database/volume backups and optionally PITR as appropriate, **but do not assume they protect ordinary gameplay buckets**.
- Railway Bucket **object versioning, object lock, and bucket lifecycle rules are currently not available**; application-owned immutable keys, exports, retention, and cleanup are required.
- Establish a verified, access-controlled asset export/replication destination and a manifest; test restoration into a **separate staging/recovery bucket** before production acceptance.
- Do not make a production cutover until database records and asset bytes agree and critical characters/maps/handouts load under correct permissions.
- Do not copy local or production user campaigns into staging unless the owner explicitly approves a scoped, documented migration and appropriate privacy handling.

**Reconciliation report** should include: referenced-and-present count, DB-referenced-but-missing, object-present-but-unreferenced, checksum/size mismatches, pending-expired, deleted-pending-physical-cleanup, and unexpected cross-campaign references. Require a human review before destructive cleanup.

## 12. Railway-specific implementation notes (deployment stage only)

Railway documentation (checked 2026-11-09) confirms:

- Buckets are **private S3-compatible storage**. Serve authorized files with short-lived signed URLs or a backend proxy; direct browser uploads may use signed URLs when validated.
- Bucket API credentials are made available through Railway-provided variables. The S3 API's `BUCKET` variable, **not** the display-name `RAILWAY_BUCKET_NAME`, is used for `S3_BUCKET`.
- Newer buckets commonly use virtual-hosted-style addressing; older buckets can be path-style. Read the actual bucket Credentials tab.
- Environment-specific bucket instances are isolated. Bucket API egress and **service** egress are billed differently; direct presigned transfer can avoid backend egress, but is not a substitute for authorization.
- Do **not** assume S3 features unsupported by Railway are available: object versioning, lifecycle configuration, object lock, and additional server-side encryption controls are currently not supported by the Bucket API.

Current official references:

- Railway Storage Buckets: https://docs.railway.com/storage-buckets
- Uploading & Serving Files: https://docs.railway.com/storage-buckets/uploading-serving
- Railway Bucket Billing: https://docs.railway.com/storage-buckets/billing
- Railway Volume Backups: https://docs.railway.com/volumes/backups
- Railway deployment procedure and approval gates: `RAILWAY_DEPLOYMENT.md`

Recheck official docs and plan limits **during Phase 8**; platform features and prices may change. Do not create bucket resources, switch providers, deploy, or push to a remote repo while merely developing locally.

## 13. Integration with other game systems

| System | Storage integration | Do not do |
|---|---|---|
| `MAP_ENGINE.md` / PixiJS | Resolve authorized map/token/prop `assetId` to temporary safe image URLs; load textures lazily | Put hidden background art into player payloads; ship raw S3 keys in scenes |
| `CHARACTER_SHEETS.md` | Link selected `portrait_asset_id` or `tokens.image_asset_id` through existing actor/token ownership checks | Treat a player's portrait upload as permission to alter another player's sheet |
| `REALTIME_PROTOCOL.md` | Broadcast committed **safe IDs and visibility-filtered events** after storage/DB confirmation | Stream image bytes in Socket.IO; leak hidden asset counts/names |
| `API_CONTRACTS.md` | Owns REST endpoint shapes, status/error envelopes, idempotency requirements | Create alternative unauthenticated upload or download routes |
| `AUTH_AND_PERMISSIONS.md` | Owns access control for uploaded asset and linked resource | Assume campaign membership alone grants full asset library listing |
| `GAME_RULES.md` | Rules mode never bypasses file access or content ownership | Tie ON/OFF rule toggles to authentication or privacy checks |
| `TEST_PLAN.md` | Add cases below to automated/local test suite | Mark planned cases passed without actually running them |

## 14. Development ownership by phase

| Phase | Minimum storage work | Completion evidence |
|---|---|---|
| **0 — Local foundation** | S3 adapter, local private store (SeaweedFS), test bucket, env parser, bucket health check | Local container tests, no Railway use |
| **1 — Accounts/campaigns** | Campaign/role authorization primitives that later asset service will use | Unauthorized actor cannot request another campaign's asset permissions |
| **2 — Maps/onboarding** | Map, PC portrait and token upload → validate → store → access; safe scene background; basic asset browse | Two browsers see correct shared map/token art after restart |
| **3 — Sheet/combat/fog** | NPC art, portrait sharing, hidden map/test cases, render/cache behavior | Hidden imagery not exposed through player asset list/access |
| **4 — Journals/handouts** | Private handout upload and recipient-specific publishing; safe PDF handling | Only selected players can open a secret handout |
| **5 — Advanced maps** | Prop/terrain art, lazy PixiJS textures, optional optimized variants | Large scenes remain usable and access controls hold |
| **6 — Dungeon editor** | In-app prop/asset management, replacement, soft delete/cleanup | DM edits save without losing referenced images |
| **7 — Polish** | Assets for effects/weather as supported; error/retry UX and export/restore polish | Browser/game tests and restore drill documented |
| **8 — Approved release gates** | Approved Git promotion; **then** Railway staging/production buckets and recovery tests | Host-specific integration tested **after** each approval |

Follow the detailed tasks and acceptance gates in `PHASES.md`, `TASKS.md`, and `TEST_PLAN.md`; this table does not silently add or reorder project phases.

## 15. Required automated and manual tests (all initially unchecked)

### Local unit/integration

- [ ] AS-01 Adapter put/get/head/delete works against isolated local private storage.
- [ ] AS-02 Separate dev and test buckets; tests cannot alter or list developer assets.
- [ ] AS-03 `S3_*` secrets never enter browser build, JSON responses, socket payloads, or client errors.
- [ ] AS-04 Direct access without permitted authorization fails, even if a UUID is known.
- [ ] AS-05 Player cannot list or fetch a concealed DM map/monster image/handout.
- [ ] AS-06 Revoked campaign member cannot obtain **new** signed read or write URLs.
- [ ] AS-07 Unauthorized portrait upload to someone else's actor is denied.
- [ ] AS-08 Attempt to upload into another campaign's target is denied.
- [ ] AS-09 Allowed PNG/JPEG/WebP and optional PDF handout confirm successfully.
- [ ] AS-10 HTML/script/SVG/executable, oversized or non-image-disguised-as-image inputs fail validation.
- [ ] AS-11 Incorrect dimensions, truncated file and decompression-bomb-like test image are rejected safely.
- [ ] AS-12 Server-generated opaque key cannot be overridden with user file names, `../`, bucket names, or crafted IDs.
- [ ] AS-13 Replayed `upload-intent`/`confirm` does not create duplicate asset rows or duplicate paid storage copies.
- [ ] AS-14 Interrupted upload and unconfirmed upload expire without becoming viewer-visible.
- [ ] AS-15 Successful confirmation creates one asset row and valid same-campaign association.
- [ ] AS-16 DB transaction failure after bytes upload leaves a reportable, safely removable orphan—not a published broken link.
- [ ] AS-17 Soft-delete referenced asset is denied or explicitly remapped before deletion.
- [ ] AS-18 Expired/signed URL behavior is observed; API reauthorization is required for a new URL.
- [ ] AS-19 Provider CORS/direct signed upload is verified; if not supported, streaming proxy works.
- [ ] AS-20 Bucket is not public, and non-credentialed object listing/get fails.
- [ ] AS-21 Cleanly restarted web/API/PostgreSQL/object store recover map, portrait, and handout contents.
- [ ] AS-22 Separate asset export and database dump restore into disposable destinations; hashes and references match.
- [ ] AS-23 Reconciliation reports missing, orphaned, expired, cross-campaign, and checksum-mismatched objects without destructive default action.
- [ ] AS-24 Scene switches unload stale PixiJS textures, show loading/fallback UI, and avoid repeated large downloads.
- [ ] AS-25 DM shares a private handout with one chosen player; other players and spectators cannot enumerate or open it.
- [ ] AS-26 Mocked denial of storage/network error yields user-retry flow and preserves existing game state.
- [ ] AS-27 Replacing a portrait or map generates a new asset/key and preserves older state until safe cleanup.
- [ ] AS-28 Event/snapshot/replay payloads do not disclose hidden keys, hidden filenames, signed URLs, or pending uploads.
- [ ] AS-29 Automated tests use no Railway services and no production credentials.
- [ ] AS-30 Filename, content-type and download disposition do not allow injection or inline script execution.

### Phase 8 staging and production — **not run before approved deployment**

- [ ] AS-31 Railway staging's `BUCKET`, endpoint, region, credentials and addressing mode work with the same adapter.
- [ ] AS-32 Railway private bucket direct uploads and access URLs work from actual hosted browser origins; fallback proxy tested.
- [ ] AS-33 Production and staging buckets/databases are isolated; cross-environment key reuse does not expose data.
- [ ] AS-34 Asset export/restore performed into a separate recoverable destination; missing-object report reviewed.
- [ ] AS-35 Owner confirms deployment costs, backup/restore policy, and that no local work was automatically uploaded.

**Acceptance:** Asset features are complete only when **all phase-relevant scenarios actually pass**, with recorded commands, observations, failures, and remediation in `TASKS.md` / `TEST_PLAN.md`. A checkbox is not evidence; no test is marked done in this specification.

## 16. Claude implementation handoff

**Recommended implementation sequence:**

1. Start with `CLAUDE.md` and the current active task in `TASKS.md`; do not skip phases.
2. Implement local private storage (SeaweedFS) + isolated test storage and a typed S3 adapter.
3. Confirm `assets` and all FK consumers remain consistent with `DATABASE_SCHEMA.md`.
4. Resolve the upload-intent persistence design **with a reviewed schema/API change** before writing the confirm handler.
5. Implement server-side authorization, upload intent, byte transfer, confirmation, and short-lived access.
6. Integrate `assetId` references into scenes, tokens, character portraits and handouts at their assigned phase.
7. Add unit, integration, end-to-end, permissions, reconnect and restore tests; record actual results.
8. Keep everything local until the owner authorizes Git and Railway gates separately.

### Decision questions to resolve only when implementation requires them

- Exact maximum file sizes and pixel limits after testing with the group's real maps.
- Signed direct browser upload vs authenticated proxy per provider/CORS behavior.
- Pending intent table vs equally reliable signed receipt, and the corresponding approved migration.
- Local export/backup destination and retention duration; default to **non-destructive** until chosen.
- Whether PDFs should be browser-viewed or download-only; default to checked download for private handouts.
- Which art the group owns permission to use; do not bundle third-party proprietary illustrations by default.

**Result:** One original, private, provider-neutral asset system for a small friends-only D&D game, with local development first and Railway storage only after explicit deployment approval.
