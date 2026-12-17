// Packs .gltf files (JSON + external .bin buffers + image files) into self-contained .glb
// files, so the model import can check and admit them (2026-12-16: KayKit weapon props).
// Only local files next to the .gltf are read; data: URIs are decoded; nothing is fetched.
//
// Usage: node scripts/art/pack-gltf.mjs "<folder with .gltf files>" "<output folder>" [names…]
import fs from 'node:fs';
import path from 'node:path';

const [inDir, outDir, ...only] = process.argv.slice(2);
if (!inDir || !outDir) {
  process.stderr.write('usage: node scripts/art/pack-gltf.mjs <in> <out> [names...]\n');
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

const pad4 = (n) => (4 - (n % 4)) % 4;
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };

function readUri(uri, base) {
  if (uri.startsWith('data:')) {
    const comma = uri.indexOf(',');
    return Buffer.from(uri.slice(comma + 1), 'base64');
  }
  const file = path.resolve(base, decodeURIComponent(uri));
  if (path.relative(base, file).startsWith('..')) throw new Error(`outside the folder: ${uri}`);
  return fs.readFileSync(file);
}

function pack(gltfPath) {
  const base = path.dirname(gltfPath);
  const json = JSON.parse(fs.readFileSync(gltfPath, 'utf8'));
  const chunks = [];
  let length = 0;
  const append = (buf) => {
    const offset = length;
    chunks.push(buf);
    length += buf.length;
    const p = pad4(length);
    if (p) {
      chunks.push(Buffer.alloc(p));
      length += p;
    }
    return offset;
  };
  // Every buffer becomes a slice of the one binary chunk.
  const bufferOffsets = (json.buffers ?? []).map((b) => append(readUri(b.uri, base)));
  for (const v of json.bufferViews ?? []) {
    v.byteOffset = (v.byteOffset ?? 0) + bufferOffsets[v.buffer];
    v.buffer = 0;
  }
  // Images with a uri become buffer views.
  for (const img of json.images ?? []) {
    if (!img.uri) continue;
    const data = readUri(img.uri, base);
    const offset = append(data);
    img.mimeType ??= MIME[path.extname(img.uri).toLowerCase()] ?? 'image/png';
    json.bufferViews ??= [];
    img.bufferView =
      json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.length }) - 1;
    delete img.uri;
  }
  json.buffers = [{ byteLength: length }];
  let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(pad4(jsonBuf.length), 0x20)]);
  const bin = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  const total = 12 + 8 + jsonBuf.length + 8 + bin.length;
  header.writeUInt32LE(0x46546c67, 0); // glTF
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const chunkHead = (len, type) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(len, 0);
    h.writeUInt32LE(type, 4);
    return h;
  };
  return Buffer.concat([
    header,
    chunkHead(jsonBuf.length, 0x4e4f534a), // JSON
    jsonBuf,
    chunkHead(bin.length, 0x004e4942), // BIN
    bin,
  ]);
}

for (const f of fs.readdirSync(inDir).filter((x) => x.endsWith('.gltf'))) {
  const name = path.basename(f, '.gltf');
  if (only.length && !only.includes(name)) continue;
  const glb = pack(path.join(inDir, f));
  fs.writeFileSync(path.join(outDir, `${name}.glb`), glb);
  process.stdout.write(`${name}.glb ${glb.length} bytes\n`);
}
