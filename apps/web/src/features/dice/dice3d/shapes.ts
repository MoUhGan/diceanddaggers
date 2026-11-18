import {
  BoxGeometry,
  BufferGeometry,
  DodecahedronGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  OctahedronGeometry,
  TetrahedronGeometry,
  Vector3,
} from 'three';

/**
 * Polyhedral dice for the 3D roller (owner request 2026-11-18). Each shape is a flat-shaded
 * geometry plus its logical faces: outward normal, centre, label size and the number on it.
 * Numbers are placed so opposite faces add up to sides + 1, like real dice.
 */

export type DieFaceInfo = {
  normal: Vector3;
  center: Vector3;
  size: number;
  label: string;
  /** Which way the number's top points (d4 corner numbers); default: any. */
  up?: Vector3;
};
/** faces: every printed number. ups: for each result, the direction that ends up on top. */
export type DieShape = {
  geometry: BufferGeometry;
  faces: DieFaceInfo[];
  ups: Map<string, Vector3>;
};
export type DieKind = 'd4' | 'd6' | 'd8' | 'd10' | 'd12' | 'd20' | 'd10tens' | 'd10units';

/** A pentagonal trapezohedron (d10): planar kites need ring height e = h(1-c)/(1+c). */
function d10Geometry(): BufferGeometry {
  const h = 1.05;
  const c = Math.cos(Math.PI / 5);
  const e = (h * (1 - c)) / (1 + c);
  const top = new Vector3(0, h, 0);
  const bottom = new Vector3(0, -h, 0);
  const ring = Array.from({ length: 10 }, (_, k) => {
    const a = (k * Math.PI) / 5;
    return new Vector3(Math.cos(a), k % 2 === 0 ? e : -e, Math.sin(a));
  });
  const v = (k: number) => ring[((k % 10) + 10) % 10] as Vector3;
  const pos: number[] = [];
  const tri = (a: Vector3, b: Vector3, d: Vector3) => {
    // Wind outward: flip when the normal points at the centre.
    const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(d, a));
    const mid = new Vector3().add(a).add(b).add(d);
    const [p, q] = n.dot(mid) >= 0 ? [b, d] : [d, b];
    pos.push(a.x, a.y, a.z, p.x, p.y, p.z, q.x, q.y, q.z);
  };
  for (let i = 0; i < 5; i++) {
    // Upper kite: top, v(2i), v(2i+1), v(2i+2). Lower kite: bottom, v(2i+1), v(2i+2), v(2i+3).
    tri(top, v(2 * i), v(2 * i + 1));
    tri(top, v(2 * i + 1), v(2 * i + 2));
    tri(bottom, v(2 * i + 1), v(2 * i + 2));
    tri(bottom, v(2 * i + 2), v(2 * i + 3));
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function baseGeometry(kind: DieKind): BufferGeometry {
  switch (kind) {
    case 'd4':
      return new TetrahedronGeometry(1.25);
    case 'd6':
      return new BoxGeometry(1.3, 1.3, 1.3).toNonIndexed();
    case 'd8':
      return new OctahedronGeometry(1.05);
    case 'd10':
    case 'd10tens':
    case 'd10units':
      return d10Geometry();
    case 'd12':
      return new DodecahedronGeometry(1.05);
    case 'd20':
      return new IcosahedronGeometry(1.1);
  }
}

/** Group the triangles by normal into the die's real faces. */
function logicalFaces(g: BufferGeometry): { normal: Vector3; center: Vector3; size: number }[] {
  const p = g.getAttribute('position');
  const groups: { normal: Vector3; pts: Vector3[] }[] = [];
  for (let i = 0; i < p.count; i += 3) {
    const a = new Vector3().fromBufferAttribute(p, i);
    const b = new Vector3().fromBufferAttribute(p, i + 1);
    const c = new Vector3().fromBufferAttribute(p, i + 2);
    const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize();
    const hit = groups.find((x) => x.normal.dot(n) > 0.995);
    if (hit) hit.pts.push(a, b, c);
    else groups.push({ normal: n, pts: [a, b, c] });
  }
  return groups.map(({ normal, pts }) => {
    const uniq: Vector3[] = [];
    for (const q of pts) if (!uniq.some((u) => u.distanceTo(q) < 1e-4)) uniq.push(q);
    const center = uniq.reduce((s, q) => s.add(q), new Vector3()).divideScalar(uniq.length);
    const nearest = Math.min(...uniq.map((q) => q.distanceTo(center)));
    return { normal, center, size: nearest * (uniq.length === 3 ? 0.95 : 0.85) };
  });
}

function labelFor(kind: DieKind, value: number): string {
  if (kind === 'd10tens') return value === 10 ? '00' : String(value * 10);
  if (kind === 'd10units') return value === 10 ? '0' : String(value);
  return String(value);
}

const cache = new Map<DieKind, DieShape>();

export function dieShape(kind: DieKind): DieShape {
  const hit = cache.get(kind);
  if (hit) return hit;
  const geometry = baseGeometry(kind);
  geometry.computeVertexNormals();
  const raw = logicalFaces(geometry);
  const n = raw.length;
  if (kind === 'd4') {
    // A d4 is read at the top point: each corner has a number, printed near that corner on
    // the three faces that meet there.
    const p = geometry.getAttribute('position');
    const corners: Vector3[] = [];
    for (let i = 0; i < p.count; i++) {
      const q = new Vector3().fromBufferAttribute(p, i);
      if (!corners.some((c) => c.distanceTo(q) < 1e-4)) corners.push(q);
    }
    const faces: DieFaceInfo[] = [];
    for (const f of raw) {
      corners.forEach((c, ci) => {
        // The corner opposite this face is not on it.
        if (Math.abs(new Vector3().subVectors(c, f.center).dot(f.normal)) > 1e-3) return;
        faces.push({
          normal: f.normal,
          center: f.center.clone().lerp(c, 0.5),
          size: f.size * 0.55,
          label: String(ci + 1),
          up: new Vector3().subVectors(c, f.center).normalize(),
        });
      });
    }
    const ups = new Map(corners.map((c, ci) => [String(ci + 1), c.clone().normalize()]));
    const shape = { geometry, faces, ups };
    cache.set(kind, shape);
    return shape;
  }
  const values = new Array<number>(n).fill(0);
  {
    // Pair each face with its opposite; the pair gets k and n + 1 - k.
    let k = 1;
    for (let i = 0; i < n; i++) {
      if (values[i]) continue;
      const me = raw[i];
      if (!me) continue;
      let opp = -1;
      let best = 1;
      raw.forEach((f, j) => {
        const d = f.normal.dot(me.normal);
        if (j !== i && !values[j] && d < best) {
          best = d;
          opp = j;
        }
      });
      values[i] = k;
      if (opp >= 0) values[opp] = n + 1 - k;
      k++;
    }
  }
  const faces = raw.map((f, i) => ({ ...f, label: labelFor(kind, values[i] ?? 1) }));
  const ups = new Map(faces.map((f) => [f.label, f.normal]));
  const shape = { geometry, faces, ups };
  cache.set(kind, shape);
  return shape;
}

/** The die-local direction that must point up to show `value` (d10tens: 1..10 → 10..00). */
export function upFor(kind: DieKind, value: number): Vector3 {
  const shape = dieShape(kind);
  return shape.ups.get(labelFor(kind, value)) ?? new Vector3(0, 1, 0);
}
