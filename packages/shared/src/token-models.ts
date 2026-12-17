import { z } from 'zod';

/**
 * 3D token models (owner request 2026-12-16): the library of openly licensed GLB models
 * that can stand in a map token, and the rules a model must pass to enter it.
 *
 * The library is static, public art (CC0 and similar), served from the web app's
 * `/assets/models/`. It is not campaign data, so it needs no storage authorization; which
 * model a token USES is campaign data and goes through the normal token permissions.
 *
 * Nothing here touches the DOM or Three.js, so the import script (Node) and the browser
 * share it, and it is unit-tested directly.
 */

/** hero: players may pick it for their own character. enemy/boss: the DM's creatures. */
export const TOKEN_MODEL_CATEGORIES = ['hero', 'enemy', 'boss'] as const;
export type TokenModelCategory = (typeof TOKEN_MODEL_CATEGORIES)[number];

/** Creature sizes and the grid footprint (cells per side) each one covers. */
export const TOKEN_MODEL_SIZES = {
  tiny: 0.5,
  small: 1,
  medium: 1,
  large: 2,
  huge: 3,
  gargantuan: 4,
} as const;
export type TokenModelSize = keyof typeof TOKEN_MODEL_SIZES;
const SIZE_NAMES = Object.keys(TOKEN_MODEL_SIZES) as [TokenModelSize, ...TokenModelSize[]];

/** The animations the table plays. Run falls back to Walk; the rest fall back to a still pose. */
export const TOKEN_MODEL_ANIMATIONS = ['idle', 'walk', 'run', 'attack', 'hit', 'death'] as const;
export type TokenModelAnimation = (typeof TOKEN_MODEL_ANIMATIONS)[number];

/**
 * Licenses that let us ship a model in the app. Anything else (unknown, NC, ND, "free for
 * personal use", ripped game assets) is refused and the model is quarantined.
 */
export const ACCEPTED_MODEL_LICENSES = ['CC0-1.0', 'CC-BY-3.0', 'CC-BY-4.0', 'MIT'] as const;
export type AcceptedModelLicense = (typeof ACCEPTED_MODEL_LICENSES)[number];
/** Licenses that require the creator to be credited (CREDITS.md). */
export const ATTRIBUTION_LICENSES: readonly string[] = ['CC-BY-3.0', 'CC-BY-4.0', 'MIT'];

/** File size budget (bytes): aim under 1 MB, refuse over 3 MB (bosses: 6 MB). */
export const TOKEN_MODEL_LIMITS = {
  targetBytes: 1_000_000,
  maxBytes: 3_000_000,
  maxBossBytes: 6_000_000,
  /** A shared animation library (clips only, used by many models). */
  maxAnimationLibraryBytes: 3_000_000,
  /** Above this many triangles a token is too heavy to draw many of at once. */
  maxTriangles: 20_000,
} as const;

/** glTF extensions that need a decoder the app does not ship: such files are refused. */
const UNSUPPORTED_EXTENSIONS = [
  'KHR_draco_mesh_compression',
  'EXT_meshopt_compression',
  'KHR_texture_basisu',
  'EXT_texture_webp',
  'EXT_texture_avif',
];

const AnimationMap = z
  .object(Object.fromEntries(TOKEN_MODEL_ANIMATIONS.map((a) => [a, z.string().min(1)])))
  .partial();

/** Where a model came from and on what terms: kept for every model in the library. */
export const TokenModelSource = z.object({
  /** The page the model was downloaded from. */
  url: z.url(),
  creator: z.string().min(1),
  license: z.enum(ACCEPTED_MODEL_LICENSES),
  /** Where the license was confirmed (a license file in the pack, or the download page). */
  licenseEvidence: z.string().min(1),
  /** The pack it came in, with version. */
  pack: z.string().min(1),
});

/** One model in the library (public/assets/models/manifest.json). */
export const TokenModelEntry = z.object({
  /** Stable id; the file is `<id>.glb`. Lowercase-with-dashes. */
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  name: z.string().min(1).max(60),
  category: z.enum(TOKEN_MODEL_CATEGORIES),
  size: z.enum(SIZE_NAMES),
  file: z.string().regex(/^[a-z0-9-]+\.glb$/),
  bytes: z.number().int().positive(),
  triangles: z.number().int().nonnegative(),
  /** Shared clip library this model animates with (same skeleton), if its own file has none. */
  animationLibrary: z.string().optional(),
  /** Our animation name → clip name in the file or library. Missing ones fall back. */
  animations: AnimationMap,
  /** Turn the model (degrees about +Y) so it faces +Z. */
  rotationOffsetDeg: z.number().default(0),
  /** Extra scale after the model is fitted to its footprint (1 = fit). */
  scale: z.number().positive().default(1),
  /** Props held in a bone slot (a hero's weapon in "handslot.r"), by prop id. */
  attachments: z
    .array(z.object({ prop: z.string(), slot: z.string().min(1).max(60) }))
    .max(4)
    .optional(),
  source: TokenModelSource,
});
export type TokenModelEntry = z.infer<typeof TokenModelEntry>;

/** A shared file of animation clips that several models with the same skeleton use. */
export const TokenAnimationLibrary = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  files: z.array(z.string().regex(/^[a-z0-9-]+\.glb$/)).min(1),
  bytes: z.number().int().positive(),
  clips: z.array(z.string()),
  /** Which file holds each clip, so a still figure fetches only its standing pose. */
  clipFiles: z.record(z.string(), z.string()).optional(),
  source: TokenModelSource,
});
export type TokenAnimationLibrary = z.infer<typeof TokenAnimationLibrary>;

/** A small held object (weapon, shield) that figures can carry in a bone slot. */
export const TokenModelProp = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  file: z.string().regex(/^[a-z0-9-]+\.glb$/),
  bytes: z.number().int().positive(),
  source: TokenModelSource,
});
export type TokenModelProp = z.infer<typeof TokenModelProp>;

export const TokenModelManifest = z.object({
  version: z.literal(1),
  models: z.array(TokenModelEntry),
  animationLibraries: z.array(TokenAnimationLibrary),
  props: z.array(TokenModelProp).optional(),
});
export type TokenModelManifest = z.infer<typeof TokenModelManifest>;

/** Where the library is served from in the web app. */
export const TOKEN_MODEL_BASE_URL = '/assets/models';

// ---- GLB inspection ---------------------------------------------------------------------

/** What `inspectGlb` finds in a file: enough to judge it without rendering it. */
export type GlbReport = {
  bytes: number;
  /** Valid binary glTF 2.0 container. */
  valid: boolean;
  problems: string[];
  triangles: number;
  vertices: number;
  meshes: number;
  skinned: boolean;
  /** Joint names of the first skin (to tell which models share a skeleton). */
  joints: string[];
  animations: { name: string; seconds: number }[];
  images: number;
  /** Textures or buffers that point at another file: the model is not self-contained. */
  externalFiles: string[];
  extensionsRequired: string[];
  /** Raw POSITION extents over all meshes (mesh space, before node transforms). */
  extent: { x: number; y: number; z: number } | null;
};

type GltfJson = {
  asset?: { version?: string };
  meshes?: {
    primitives?: { attributes?: Record<string, number>; indices?: number; mode?: number }[];
  }[];
  accessors?: { count?: number; min?: number[]; max?: number[] }[];
  animations?: { name?: string; samplers?: { input?: number }[] }[];
  skins?: { joints?: number[] }[];
  nodes?: { name?: string }[];
  images?: { uri?: string; bufferView?: number }[];
  buffers?: { uri?: string }[];
  extensionsRequired?: string[];
};

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a;

/** Read a .glb file's structure. Never throws: a broken file comes back `valid: false`. */
export function inspectGlb(bytes: Uint8Array): GlbReport {
  const report: GlbReport = {
    bytes: bytes.byteLength,
    valid: false,
    problems: [],
    triangles: 0,
    vertices: 0,
    meshes: 0,
    skinned: false,
    joints: [],
    animations: [],
    images: 0,
    externalFiles: [],
    extensionsRequired: [],
    extent: null,
  };
  if (bytes.byteLength < 20) {
    report.problems.push('not a GLB file (too short)');
    return report;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) {
    report.problems.push('not a GLB file (wrong header; a .gltf with separate files?)');
    return report;
  }
  if (view.getUint32(4, true) !== 2) {
    report.problems.push(`glTF version ${view.getUint32(4, true)} (only 2 is supported)`);
    return report;
  }
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== CHUNK_JSON || 20 + jsonLength > bytes.byteLength) {
    report.problems.push('broken GLB (no JSON chunk)');
    return report;
  }
  let gltf: GltfJson;
  try {
    gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))) as GltfJson;
  } catch {
    report.problems.push('broken GLB (unreadable JSON)');
    return report;
  }
  report.valid = true;
  const acc = gltf.accessors ?? [];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of gltf.meshes ?? []) {
    report.meshes += 1;
    for (const p of mesh.primitives ?? []) {
      const pos = p.attributes?.POSITION;
      const posAcc = pos === undefined ? undefined : acc[pos];
      const verts = posAcc?.count ?? 0;
      report.vertices += verts;
      const mode = p.mode ?? 4;
      const idx = p.indices === undefined ? verts : (acc[p.indices]?.count ?? 0);
      if (mode === 4) report.triangles += Math.floor(idx / 3);
      else if (mode === 5 || mode === 6) report.triangles += Math.max(0, idx - 2);
      for (let i = 0; i < 3; i += 1) {
        const lo = posAcc?.min?.[i];
        const hi = posAcc?.max?.[i];
        if (typeof lo === 'number') min[i] = Math.min(min[i] ?? lo, lo);
        if (typeof hi === 'number') max[i] = Math.max(max[i] ?? hi, hi);
      }
    }
  }
  if (Number.isFinite(min[0]) && Number.isFinite(max[0])) {
    report.extent = {
      x: round3((max[0] ?? 0) - (min[0] ?? 0)),
      y: round3((max[1] ?? 0) - (min[1] ?? 0)),
      z: round3((max[2] ?? 0) - (min[2] ?? 0)),
    };
  }
  const skin = gltf.skins?.[0];
  report.skinned = !!skin;
  report.joints = (skin?.joints ?? []).map((j) => gltf.nodes?.[j]?.name ?? `#${j}`);
  report.animations = (gltf.animations ?? []).map((a, i) => {
    let seconds = 0;
    for (const s of a.samplers ?? []) {
      const top = s.input === undefined ? undefined : acc[s.input]?.max?.[0];
      if (typeof top === 'number') seconds = Math.max(seconds, top);
    }
    return { name: a.name ?? `animation ${i}`, seconds: round3(seconds) };
  });
  report.images = gltf.images?.length ?? 0;
  for (const img of gltf.images ?? []) {
    if (img.uri && !img.uri.startsWith('data:')) report.externalFiles.push(img.uri);
  }
  for (const b of gltf.buffers ?? []) {
    if (b.uri && !b.uri.startsWith('data:')) report.externalFiles.push(b.uri);
  }
  report.extensionsRequired = gltf.extensionsRequired ?? [];
  return report;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

// ---- Admission policy -------------------------------------------------------------------

export type ModelVerdict = {
  /** May enter the library. */
  ok: boolean;
  /** Reasons it is refused (quarantined). */
  errors: string[];
  /** Accepted, but worth knowing (over the 1 MB target, no animations…). */
  warnings: string[];
};

/** What the import script knows about a candidate before it is admitted. */
export type ModelCandidate = {
  id: string;
  category: TokenModelCategory;
  /** The license as stated by the source, verbatim (checked against the allowlist). */
  license: string | null;
  licenseEvidence: string | null;
  animations: Partial<Record<TokenModelAnimation, string>>;
  /** Clip names available from its shared animation library, if it uses one. */
  libraryClips?: readonly string[];
};

/** Decide whether a model may enter the library. Refusals are quarantined and reported. */
export function judgeModel(c: ModelCandidate, r: GlbReport): ModelVerdict {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!c.license || !(ACCEPTED_MODEL_LICENSES as readonly string[]).includes(c.license)) {
    errors.push(`license not confirmed as acceptable (${c.license ?? 'none given'})`);
  } else if (!c.licenseEvidence) {
    errors.push('license has no evidence (license file or download page)');
  }
  if (!r.valid) errors.push(...r.problems);
  if (r.externalFiles.length) {
    errors.push(`not self-contained: points at ${r.externalFiles.join(', ')}`);
  }
  const unsupported = r.extensionsRequired.filter((e) => UNSUPPORTED_EXTENSIONS.includes(e));
  if (unsupported.length) errors.push(`needs unsupported decoder: ${unsupported.join(', ')}`);
  const cap = c.category === 'boss' ? TOKEN_MODEL_LIMITS.maxBossBytes : TOKEN_MODEL_LIMITS.maxBytes;
  if (r.bytes > cap) errors.push(`too large: ${mb(r.bytes)} (limit ${mb(cap)})`);
  else if (r.bytes > TOKEN_MODEL_LIMITS.targetBytes) {
    warnings.push(`over the 1 MB target: ${mb(r.bytes)}`);
  }
  if (r.valid && r.triangles === 0) errors.push('has no triangles');
  if (r.triangles > TOKEN_MODEL_LIMITS.maxTriangles) {
    errors.push(
      `too detailed: ${r.triangles} triangles (limit ${TOKEN_MODEL_LIMITS.maxTriangles})`,
    );
  }
  // Every mapped clip must exist, in the file or its library.
  const have = new Set([...r.animations.map((a) => a.name), ...(c.libraryClips ?? [])]);
  for (const [ours, clip] of Object.entries(c.animations)) {
    if (clip && !have.has(clip)) errors.push(`animation "${ours}" maps to missing clip "${clip}"`);
  }
  if (r.valid && have.size === 0) warnings.push('no animations: shown in a still pose');
  for (const a of TOKEN_MODEL_ANIMATIONS) {
    if (have.size > 0 && !c.animations[a]) warnings.push(`no ${a} animation (falls back)`);
  }
  return { ok: errors.length === 0, errors, warnings };
}

function mb(n: number): string {
  return `${(n / 1_000_000).toFixed(2)} MB`;
}

/** The clip to play for an animation, with fallbacks (run → walk); null: hold still. */
export function resolveClip(
  map: Partial<Record<TokenModelAnimation, string>>,
  want: TokenModelAnimation,
): string | null {
  return map[want] ?? (want === 'run' ? (map.walk ?? null) : null);
}

/** Footprint (cells per side) for a model's size. */
export function modelFootprint(size: TokenModelSize): number {
  return TOKEN_MODEL_SIZES[size];
}
