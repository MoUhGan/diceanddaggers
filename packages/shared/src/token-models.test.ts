import { describe, expect, it } from 'vitest';
import {
  TokenModelManifest,
  inspectGlb,
  judgeModel,
  modelFootprint,
  resolveClip,
  type ModelCandidate,
} from './token-models';
import { TOKEN_MODEL_CATALOG } from './token-model-catalog';

/** A minimal binary glTF: header + JSON chunk (+ padding to the size we want). */
function glb(json: object, totalBytes?: number): Uint8Array {
  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const body = new TextEncoder().encode(text);
  const length = Math.max(20 + body.length, totalBytes ?? 0);
  const out = new Uint8Array(length);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x46546c67, true); // "glTF"
  v.setUint32(4, 2, true);
  v.setUint32(8, length, true);
  v.setUint32(12, body.length, true);
  v.setUint32(16, 0x4e4f534a, true); // JSON
  out.set(body, 20);
  return out;
}

const figure = (extra: object = {}) => ({
  asset: { version: '2.0' },
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  accessors: [
    { count: 300, min: [-0.5, 0, -0.4], max: [0.5, 1.8, 0.4] },
    { count: 900 },
    { count: 10, max: [1.25] },
  ],
  nodes: [{ name: 'hips' }, { name: 'spine' }],
  skins: [{ joints: [0, 1] }],
  animations: [
    { name: 'Idle', samplers: [{ input: 2 }] },
    { name: 'Walk', samplers: [{ input: 2 }] },
  ],
  images: [{ bufferView: 0, mimeType: 'image/png' }],
  ...extra,
});

const candidate = (over: Partial<ModelCandidate> = {}): ModelCandidate => ({
  id: 'enemy-test',
  category: 'enemy',
  license: 'CC0-1.0',
  licenseEvidence: 'License.txt',
  animations: { idle: 'Idle', walk: 'Walk' },
  ...over,
});

describe('inspectGlb', () => {
  it('reads triangles, skin, clips, embedded images and extent from a GLB', () => {
    const r = inspectGlb(glb(figure()));
    expect(r).toMatchObject({
      valid: true,
      triangles: 300,
      vertices: 300,
      meshes: 1,
      skinned: true,
      joints: ['hips', 'spine'],
      animations: [
        { name: 'Idle', seconds: 1.25 },
        { name: 'Walk', seconds: 1.25 },
      ],
      images: 1,
      externalFiles: [],
      extent: { x: 1, y: 1.8, z: 0.8 },
    });
  });

  it('never throws on junk: a .gltf text file, a wrong version, a cut-off file', () => {
    expect(inspectGlb(new TextEncoder().encode('{"asset":{}}'))).toMatchObject({ valid: false });
    const v1 = glb(figure());
    new DataView(v1.buffer).setUint32(4, 1, true);
    expect(inspectGlb(v1).problems[0]).toMatch(/version 1/);
    expect(inspectGlb(glb(figure()).subarray(0, 24)).valid).toBe(false);
    expect(inspectGlb(new Uint8Array(3)).valid).toBe(false);
  });

  it('lists textures and buffers that live in other files', () => {
    const r = inspectGlb(
      glb(figure({ images: [{ uri: 'skin.png' }], buffers: [{ uri: 'mesh.bin' }] })),
    );
    expect(r.externalFiles).toEqual(['skin.png', 'mesh.bin']);
  });
});

describe('judgeModel (what may enter the library)', () => {
  it('admits a self-contained, licensed, small model', () => {
    const v = judgeModel(candidate(), inspectGlb(glb(figure())));
    expect(v.ok).toBe(true);
    expect(v.warnings).toContain('no attack animation (falls back)');
  });

  it('quarantines unconfirmed or unacceptable licenses', () => {
    const r = inspectGlb(glb(figure()));
    for (const license of [null, 'CC-BY-NC-4.0', 'Proprietary', 'unknown']) {
      expect(judgeModel(candidate({ license }), r).ok, String(license)).toBe(false);
    }
    expect(judgeModel(candidate({ licenseEvidence: null }), r).errors[0]).toMatch(/evidence/);
    expect(judgeModel(candidate({ license: 'CC-BY-4.0' }), r).ok).toBe(true);
  });

  it('enforces 3 MB for standard models and 6 MB for bosses', () => {
    const big = inspectGlb(glb(figure(), 4_000_000));
    expect(judgeModel(candidate(), big).errors.join()).toMatch(/too large/);
    expect(judgeModel(candidate({ category: 'boss' }), big).ok).toBe(true);
    const huge = inspectGlb(glb(figure(), 6_500_000));
    expect(judgeModel(candidate({ category: 'boss' }), huge).ok).toBe(false);
    const mid = inspectGlb(glb(figure(), 1_500_000));
    expect(judgeModel(candidate(), mid).warnings.join()).toMatch(/1 MB target/);
  });

  it('refuses external files, decoders we do not ship, empty and over-detailed meshes', () => {
    const ext = inspectGlb(glb(figure({ images: [{ uri: 'skin.png' }] })));
    expect(judgeModel(candidate(), ext).errors.join()).toMatch(/self-contained/);
    const draco = inspectGlb(glb(figure({ extensionsRequired: ['KHR_draco_mesh_compression'] })));
    expect(judgeModel(candidate(), draco).errors.join()).toMatch(/decoder/);
    const empty = inspectGlb(glb(figure({ meshes: [] })));
    expect(judgeModel(candidate(), empty).errors.join()).toMatch(/no triangles/);
    const dense = figure();
    dense.accessors[1] = { count: 90_000 };
    expect(judgeModel(candidate(), inspectGlb(glb(dense))).errors.join()).toMatch(/too detailed/);
  });

  it('every mapped animation must exist, in the file or its shared library', () => {
    const r = inspectGlb(glb(figure({ animations: [] })));
    const c = candidate({ animations: { idle: 'Idle_A', attack: 'Chop' } });
    expect(judgeModel(c, r).errors).toEqual([
      'animation "idle" maps to missing clip "Idle_A"',
      'animation "attack" maps to missing clip "Chop"',
    ]);
    expect(judgeModel({ ...c, libraryClips: ['Idle_A', 'Chop'] }, r).ok).toBe(true);
    // No clips at all: allowed, shown still.
    const still = judgeModel(candidate({ animations: {} }), r);
    expect(still.ok).toBe(true);
    expect(still.warnings).toContain('no animations: shown in a still pose');
  });
});

describe('animation fallbacks and sizes', () => {
  it('run falls back to walk; anything else missing is a still pose', () => {
    expect(resolveClip({ walk: 'W' }, 'run')).toBe('W');
    expect(resolveClip({ run: 'R', walk: 'W' }, 'run')).toBe('R');
    expect(resolveClip({ walk: 'W' }, 'attack')).toBeNull();
    expect(resolveClip({}, 'idle')).toBeNull();
  });

  it('Tiny to Gargantuan footprints', () => {
    expect(
      (['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'] as const).map(modelFootprint),
    ).toEqual([0.5, 1, 1, 2, 3, 4]);
  });
});

describe('the shipped library', () => {
  it('the catalog and the manifest schema agree on ids and categories', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const file = path.resolve(__dirname, '../../../apps/web/public/assets/models/manifest.json');
    const manifest = TokenModelManifest.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
    expect(Object.fromEntries(manifest.models.map((m) => [m.id, m.category]))).toEqual(
      TOKEN_MODEL_CATALOG,
    );
    for (const m of manifest.models) {
      expect(fs.existsSync(path.join(path.dirname(file), m.file)), m.file).toBe(true);
      if (m.animationLibrary) {
        expect(manifest.animationLibraries.some((l) => l.id === m.animationLibrary)).toBe(true);
      }
    }
  });
});
