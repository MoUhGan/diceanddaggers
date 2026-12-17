// Imports 3D token models (owner request 2026-12-16) into the web app's model library.
//
// Reads scripts/art/model-sources.json (the candidates, their packs and licenses), checks
// every GLB with the shared rules in packages/shared/src/token-models.ts (license on the
// allowlist with evidence, a self-contained binary glTF 2.0, size limits, triangle limit,
// every mapped animation clip present) and then:
//   - admitted models  -> apps/web/public/assets/models/<id>.glb
//   - shared clip files -> apps/web/public/assets/models/anim-<name>.glb
//   - refused models   -> <packs folder>/quarantine/<id>.glb (never into the app)
// and writes manifest.json and CREDITS.md next to the models, plus import-report.md in the
// packs folder. Library files no longer in the manifest are removed from the app.
//
// Usage: node scripts/art/import-models.mjs "<downloaded packs folder>"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const NL = String.fromCharCode(10);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const packsDir = process.argv[2];
if (!packsDir || !fs.existsSync(packsDir)) {
  process.stderr.write(
    'usage: node scripts/art/import-models.mjs "<downloaded packs folder>"' + NL,
  );
  process.exit(2);
}

// The shared rules are TypeScript; Node runs them directly (type stripping).
const rules = await import(
  pathToFileURL(path.join(root, 'packages/shared/src/token-models.ts')).href
);
const { inspectGlb, judgeModel, TokenModelManifest, TOKEN_MODEL_LIMITS, ATTRIBUTION_LICENSES } =
  rules;

const sources = JSON.parse(
  fs.readFileSync(path.join(root, 'scripts/art/model-sources.json'), 'utf8'),
);
const OUT = path.join(root, 'apps/web/public/assets/models');
const QUARANTINE = path.join(packsDir, 'quarantine');
fs.mkdirSync(OUT, { recursive: true });

const report = [];
const say = (line) => {
  report.push(line);
  process.stdout.write(line + NL);
};
const kb = (n) => `${Math.round(n / 1000)} kB`;

function sourceFor(packKey) {
  const p = sources.packs[packKey];
  if (!p) return null;
  return {
    url: p.url,
    creator: p.creator,
    license: p.license,
    licenseEvidence: p.licenseEvidence,
    pack: p.pack,
  };
}

/** Is the pack's license acceptable and evidenced? Returns the reason it is not. */
function licenseProblem(src) {
  if (!src) return 'pack not listed (no license record)';
  if (!rules.ACCEPTED_MODEL_LICENSES.includes(src.license)) {
    return `license not acceptable (${src.license})`;
  }
  if (!src.licenseEvidence) return 'license has no evidence';
  return null;
}

/** anim file name in the app for a source clip file. */
const animFileName = (src) =>
  'anim-' +
  path
    .basename(src, '.glb')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') +
  '.glb';

const keep = new Set(['manifest.json', 'CREDITS.md']);
const manifest = { version: 1, models: [], animationLibraries: [], props: [] };
const libraryClips = new Map();

// ---- animation libraries ----------------------------------------------------------------
say('# 3D token model import report');
say('');
say(`Run: ${new Date().toISOString()}`);
say('');
say('## Animation libraries');
for (const lib of sources.animationLibraries) {
  const src = sourceFor(lib.pack);
  const problem = licenseProblem(src);
  const files = [];
  const clips = [];
  const clipFiles = {};
  let bytes = 0;
  const errors = problem ? [problem] : [];
  for (const rel of lib.src) {
    const abs = path.join(packsDir, rel);
    if (!fs.existsSync(abs)) {
      errors.push(`missing file ${rel}`);
      continue;
    }
    const r = inspectGlb(new Uint8Array(fs.readFileSync(abs)));
    if (!r.valid) errors.push(`${rel}: ${r.problems.join('; ')}`);
    if (r.externalFiles.length) errors.push(`${rel}: points at ${r.externalFiles.join(', ')}`);
    bytes += r.bytes;
    clips.push(...r.animations.map((a) => a.name));
    for (const a of r.animations) clipFiles[a.name] ??= animFileName(rel);
    files.push({ abs, name: animFileName(rel) });
  }
  if (bytes > TOKEN_MODEL_LIMITS.maxAnimationLibraryBytes) {
    errors.push(
      `too large: ${kb(bytes)} (limit ${kb(TOKEN_MODEL_LIMITS.maxAnimationLibraryBytes)})`,
    );
  }
  if (errors.length) {
    say(`- REFUSED ${lib.id}: ${errors.join('; ')}`);
    continue;
  }
  for (const f of files) {
    fs.copyFileSync(f.abs, path.join(OUT, f.name));
    keep.add(f.name);
  }
  libraryClips.set(lib.id, clips);
  manifest.animationLibraries.push({
    id: lib.id,
    files: files.map((f) => f.name),
    bytes,
    clips: [...new Set(clips)].sort(),
    clipFiles: Object.fromEntries(Object.entries(clipFiles).sort(([a], [b]) => a.localeCompare(b))),
    source: src,
  });
  say(`- ok ${lib.id}: ${files.length} files, ${kb(bytes)}, ${new Set(clips).size} clips`);
}

// ---- props (held weapons and shields) ---------------------------------------------------
say('');
say('## Props');
const PROP_MAX_BYTES = 300_000;
const props = new Set();
for (const p of sources.props ?? []) {
  const src = sourceFor(p.pack);
  const abs = path.join(packsDir, p.src);
  const errors = [];
  const problem = licenseProblem(src);
  if (problem) errors.push(problem);
  if (!fs.existsSync(abs)) errors.push(`missing file ${p.src}`);
  else {
    const r = inspectGlb(new Uint8Array(fs.readFileSync(abs)));
    if (!r.valid) errors.push(r.problems.join('; '));
    if (r.externalFiles.length) errors.push(`points at ${r.externalFiles.join(', ')}`);
    if (r.bytes > PROP_MAX_BYTES) errors.push(`too large: ${kb(r.bytes)}`);
    if (!errors.length) {
      const file = `${p.id}.glb`;
      fs.copyFileSync(abs, path.join(OUT, file));
      keep.add(file);
      props.add(p.id);
      manifest.props.push({ id: p.id, file, bytes: r.bytes, source: src });
      say(`- ok ${p.id} ${kb(r.bytes)}, ${r.triangles} triangles`);
      continue;
    }
  }
  say(`- REFUSED ${p.id}: ${errors.join('; ')}`);
}

// ---- models -----------------------------------------------------------------------------
say('');
say('## Models');
const refused = [];
for (const m of sources.models) {
  const src = sourceFor(m.pack);
  const abs = path.join(packsDir, m.src);
  const animations = sources.animationSets[m.animationSet] ?? {};
  const errors = [];
  if (!fs.existsSync(abs)) {
    say(`- MISSING ${m.id}: file not found (${m.src})`);
    refused.push({ id: m.id, reason: 'file not found' });
    continue;
  }
  if (m.animationSet && !sources.animationSets[m.animationSet]) {
    errors.push(`unknown animation set ${m.animationSet}`);
  }
  for (const a of m.attachments ?? []) {
    if (!props.has(a.prop)) errors.push(`prop ${a.prop} was not admitted`);
  }
  if (m.animationLibrary && !libraryClips.has(m.animationLibrary)) {
    errors.push(`animation library ${m.animationLibrary} was not admitted`);
  }
  const bytes = new Uint8Array(fs.readFileSync(abs));
  const r = inspectGlb(bytes);
  const verdict = judgeModel(
    {
      id: m.id,
      category: m.category,
      license: src?.license ?? null,
      licenseEvidence: src?.licenseEvidence ?? null,
      animations,
      libraryClips: m.animationLibrary ? libraryClips.get(m.animationLibrary) : undefined,
    },
    r,
  );
  errors.push(...verdict.errors);
  const facts = `${kb(r.bytes)}, ${r.triangles} triangles, ${r.animations.length} own clips`;
  if (errors.length) {
    fs.mkdirSync(QUARANTINE, { recursive: true });
    fs.copyFileSync(abs, path.join(QUARANTINE, `${m.id}.glb`));
    say(`- QUARANTINED ${m.id} (${facts}): ${errors.join('; ')}`);
    refused.push({ id: m.id, reason: errors.join('; ') });
    continue;
  }
  const file = `${m.id}.glb`;
  fs.copyFileSync(abs, path.join(OUT, file));
  keep.add(file);
  const entry = {
    id: m.id,
    name: m.name,
    category: m.category,
    size: m.size,
    file,
    bytes: r.bytes,
    triangles: r.triangles,
    animations,
    rotationOffsetDeg: m.rotationOffsetDeg ?? 0,
    scale: m.scale ?? 1,
    source: src,
  };
  if (m.animationLibrary) entry.animationLibrary = m.animationLibrary;
  if (m.attachments?.length) entry.attachments = m.attachments;
  manifest.models.push(entry);
  const warn = verdict.warnings.length ? ` (note: ${verdict.warnings.join('; ')})` : '';
  say(`- ok ${m.id} [${m.category}, ${m.size}] ${facts}${warn}`);
}

// ---- write ------------------------------------------------------------------------------
const checked = TokenModelManifest.parse(manifest);
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(checked, null, 2) + NL);

// The server's copy of the library: which ids exist and who may choose them.
const catalog = [
  "import type { TokenModelCategory } from './token-models';",
  '',
  '/**',
  ' * Every model in the 3D token library and its category (hero: players may choose it).',
  ' * Generated by scripts/art/import-models.mjs from model-sources.json: do not edit by hand.',
  ' */',
  'export const TOKEN_MODEL_CATALOG: Readonly<Record<string, TokenModelCategory>> = {',
  ...checked.models.map((m) => `  '${m.id}': '${m.category}',`),
  '};',
  '',
];
fs.writeFileSync(path.join(root, 'packages/shared/src/token-model-catalog.ts'), catalog.join(NL));

const credits = [
  '# 3D model credits',
  '',
  'Models and animations used for map tokens. Generated by scripts/art/import-models.mjs.',
  '',
];
const byPack = new Map();
for (const item of [...checked.animationLibraries, ...(checked.props ?? []), ...checked.models]) {
  const k = item.source.pack;
  if (!byPack.has(k)) byPack.set(k, { source: item.source, names: [] });
  byPack
    .get(k)
    .names.push(
      'name' in item ? item.name : 'clips' in item ? `animations (${item.id})` : `prop ${item.id}`,
    );
}
for (const { source, names } of byPack.values()) {
  const needs = ATTRIBUTION_LICENSES.includes(source.license)
    ? 'attribution required'
    : 'no attribution required';
  credits.push(`## ${source.pack}`);
  credits.push('');
  credits.push(`- Creator: ${source.creator}`);
  credits.push(`- License: ${source.license} (${needs})`);
  credits.push(`- Source: ${source.url}`);
  credits.push(`- Used: ${names.join(', ')}`);
  credits.push('');
}
fs.writeFileSync(path.join(OUT, 'CREDITS.md'), credits.join(NL));

// Remove library files that are no longer listed.
for (const f of fs.readdirSync(OUT)) {
  if (!keep.has(f)) {
    fs.rmSync(path.join(OUT, f));
    say(`- removed stale ${f}`);
  }
}

const total = [...keep]
  .filter((f) => f.endsWith('.glb'))
  .reduce((n, f) => n + fs.statSync(path.join(OUT, f)).size, 0);
say('');
say(
  `Admitted ${checked.models.length} models and ${checked.animationLibraries.length} animation libraries (${kb(total)} in the app); refused ${refused.length}.`,
);
fs.writeFileSync(path.join(packsDir, 'import-report.md'), report.join(NL) + NL);
process.exit(0);
