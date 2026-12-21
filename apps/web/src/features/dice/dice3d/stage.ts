import {
  ACESFilmicToneMapping,
  AmbientLight,
  Color,
  CanvasTexture,
  DirectionalLight,
  EdgesGeometry,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Box3,
  Raycaster,
  Scene,
  ShadowMaterial,
  Sphere,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
} from 'three';
import { dieShape, upFor, type DieFaceInfo, type DieKind } from './shapes';

/**
 * The 3D dice stage (owner request 2026-11-18): a transparent full-screen WebGL layer.
 * Dice are thrown in from the left, bounce, spin down and settle on the exact faces the
 * server rolled (the animation is scripted, not simulated, so it can never disagree), with
 * soft shadows on an invisible floor. Rendering only runs while dice are on screen.
 */

export type ThrownDie = {
  kind: DieKind;
  /** The server's result for this die (d10tens / d10units: 1..10). */
  value: number;
  dropped?: boolean;
  /** Natural 20 / natural 1 glow after landing. */
  highlight?: 'gold' | 'red' | null;
  /** Its own colour (a bulk initiative roll: one colour per fighter). */
  color?: number | undefined;
};

const COLORS: Record<DieKind, number> = {
  d4: 0xe2803a,
  d6: 0x2f9a5f,
  d8: 0x2f7fc9,
  d10: 0x9d4bc9,
  d10tens: 0x9d4bc9,
  d10units: 0x6f3a99,
  d12: 0xc93d6e,
  d20: 0xb8242a,
};
const FLIGHT_S = 1.55;
const HOLD_S = 1.8;
const FADE_S = 0.5;
const Y = new Vector3(0, 1, 0);
/** On the floor, "up the screen" is away from the camera (-Z). */
const SCREEN_UP = new Vector3(0, 0, -1);

const textures = new Map<string, CanvasTexture>();
function numberTexture(label: string): CanvasTexture {
  const hit = textures.get(label);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  if (g) {
    g.font = `800 ${label.length > 1 ? 62 : 78}px system-ui, "Segoe UI", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 9;
    g.strokeStyle = 'rgba(20, 12, 8, 0.85)';
    g.strokeText(label, 64, 66);
    g.fillStyle = '#fff8e8';
    g.fillText(label, 64, 66);
    if (label === '6' || label === '9') {
      g.fillRect(44, 104, 40, 7); // tell 6 from 9
    }
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  textures.set(label, t);
  return t;
}

/** The number's "up" on a face (corner numbers on a d4; otherwise any in-plane direction). */
function decalUp(f: DieFaceInfo): Vector3 {
  if (f.up) return f.up.clone();
  const ref = Math.abs(f.normal.y) < 0.9 ? Y : new Vector3(1, 0, 0);
  return ref
    .clone()
    .sub(f.normal.clone().multiplyScalar(ref.dot(f.normal)))
    .normalize();
}

type Live = {
  group: Group;
  materials: Material[];
  from: Vector3;
  to: Vector3;
  qStart: Quaternion;
  qEnd: Quaternion;
  axis: Vector3;
  spin: number;
  delay: number;
  die: ThrownDie;
  greyed?: boolean;
};

/** Free a die's own shapes (its number plates and edges); the body's shape is shared. */
function freeShapes(group: Group): void {
  group.traverse((o) => {
    if (o instanceof Mesh && o.geometry instanceof PlaneGeometry) o.geometry.dispose();
    if (o instanceof LineSegments) o.geometry.dispose();
  });
}

export class DiceStage {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(32, 1, 0.1, 100);
  private dice: Live[] = [];
  /** Dice waiting to be clicked (owner request 2026-11-18: you click the dice to roll). */
  private waiting: { group: Group; materials: Material[]; phase: number }[] = [];
  private waitFrame = 0;
  /** The waiting die under the pointer, drawn a little bigger. */
  private hovered: Group | null = null;
  private ray = new Raycaster();
  private start = 0;
  private frame = 0;
  private landed: (() => void) | null = null;
  private onResize = () => this.resize();

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);

    this.camera.position.set(0, 15, 9);
    this.camera.lookAt(0, 0, 0.6);

    this.scene.add(new AmbientLight(0xffffff, 0.25));
    this.scene.add(new HemisphereLight(0xfff4e0, 0x202040, 0.9));
    const sun = new DirectionalLight(0xfff1dc, 2.8);
    sun.position.set(-6, 14, 7);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -14;
    sun.shadow.camera.right = 14;
    sun.shadow.camera.top = 10;
    sun.shadow.camera.bottom = -10;
    sun.shadow.radius = 6;
    sun.shadow.bias = -0.0006;
    this.scene.add(sun);
    const rim = new DirectionalLight(0x9fb8ff, 0.8);
    rim.position.set(8, 6, -8);
    this.scene.add(rim);

    // The floor only shows shadows; the map stays visible through it.
    const floor = new Mesh(new PlaneGeometry(60, 40), new ShadowMaterial({ opacity: 0.38 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    this.resize();
    window.addEventListener('resize', this.onResize);

    // One die that is never shown or thrown away keeps the shaders built, so a roll does not
    // stop the page to build them again.
    const warm = this.buildDie({ kind: 'd6', value: 1 });
    this.renderer.compile(warm.group, this.camera, this.scene);
  }

  private resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Narrow screens: pull back so the dice still fit.
    const back = w < 700 ? 1.6 : 1;
    this.camera.position.set(0, 15 * back, 9 * back);
    this.camera.lookAt(0, 0, 0.6);
    this.camera.updateProjectionMatrix();
  }

  private buildDie(d: ThrownDie): { group: Group; materials: Material[] } {
    const shape = dieShape(d.kind);
    // Solid, glossy resin: a clear coat over a coloured body. Opaque until it fades out.
    const body = new MeshPhysicalMaterial({
      color: d.color ?? COLORS[d.kind],
      roughness: 0.38,
      metalness: 0.0,
      clearcoat: 1,
      clearcoatRoughness: 0.12,
      sheen: 0.3,
      flatShading: true,
    });
    const mesh = new Mesh(shape.geometry, body);
    mesh.castShadow = true;
    const edgeMat = new LineBasicMaterial({ color: 0x1a0f0a, transparent: true, opacity: 0.45 });
    const edges = new LineSegments(new EdgesGeometry(shape.geometry, 12), edgeMat);
    const group = new Group();
    group.add(mesh, edges);
    const materials: Material[] = [body, edgeMat];
    for (const f of shape.faces) {
      const mat = new MeshBasicMaterial({
        map: numberTexture(f.label),
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      materials.push(mat);
      const plane = new Mesh(new PlaneGeometry(f.size * 1.5, f.size * 1.5), mat);
      const z = f.normal.clone().normalize();
      const y = decalUp(f);
      const x = new Vector3().crossVectors(y, z).normalize();
      plane.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
      plane.position.copy(f.center).addScaledVector(z, 0.004);
      plane.renderOrder = 1; // numbers after the body, so the body hides the far side
      group.add(plane);
    }
    return { group, materials };
  }

  /** The resting rotation: the result on top, its number upright for the viewer. */
  private restingRotation(d: ThrownDie): Quaternion {
    const shape = dieShape(d.kind);
    const up = upFor(d.kind, d.value);
    const align = new Quaternion().setFromUnitVectors(up.clone().normalize(), Y);
    // The printed number for that result (on a d4: any of the three by the top corner).
    // (ups holds the face's own normal object for every die but the d4.)
    const label = shape.faces.find((f) => f.normal === up);
    let yaw = (Math.random() - 0.5) * 0.5;
    if (label && d.kind !== 'd4') {
      const u = decalUp(label).applyQuaternion(align);
      u.y = 0;
      if (u.lengthSq() > 1e-6) {
        u.normalize();
        // Turning about Y adds to atan2(x, z); bring the number's top to "up the screen".
        yaw += Math.atan2(SCREEN_UP.x, SCREEN_UP.z) - Math.atan2(u.x, u.z);
      }
    } else if (d.kind === 'd4') {
      yaw = Math.random() * Math.PI * 2;
    }
    return new Quaternion().setFromAxisAngle(Y, yaw).multiply(align);
  }

  /** How high the centre sits when resting this way (lowest point on the floor). */
  private restHeight(d: ThrownDie, q: Quaternion): number {
    const p = dieShape(d.kind).geometry.getAttribute('position');
    let min = Infinity;
    const v = new Vector3();
    for (let i = 0; i < p.count; i++)
      min = Math.min(min, v.fromBufferAttribute(p, i).applyQuaternion(q).y);
    return -min;
  }

  /** Show these dice floating in the middle, slowly turning, until they are thrown. */
  ready(kinds: DieKind[], colors?: readonly number[]): void {
    this.clear();
    const n = Math.min(kinds.length, 8);
    const gap = 2.2;
    this.waiting = kinds.slice(0, n).map((kind, i) => {
      const { group, materials } = this.buildDie({ kind, value: 1, color: colors?.[i] });
      group.position.set((i - (n - 1) / 2) * gap, 2.2, 0.8);
      group.quaternion.setFromAxisAngle(
        new Vector3(Math.random(), Math.random(), Math.random()).normalize(),
        Math.random() * Math.PI * 2,
      );
      this.scene.add(group);
      return { group, materials, phase: Math.random() * Math.PI * 2 };
    });
    const t0 = performance.now();
    const spin = (now: number) => {
      const t = (now - t0) / 1000;
      for (const w of this.waiting) {
        w.group.rotation.x += 0.012;
        w.group.rotation.y += 0.018;
        w.group.position.y = 2.2 + Math.sin(t * 2.2 + w.phase) * 0.35;
        const want = w.group === this.hovered ? 1.18 : 1;
        w.group.scale.setScalar(w.group.scale.x + (want - w.group.scale.x) * 0.25);
      }
      this.renderer.render(this.scene, this.camera);
      if (this.waiting.length) this.waitFrame = requestAnimationFrame(spin);
    };
    this.waitFrame = requestAnimationFrame(spin);
  }

  /**
   * Whether a waiting die is under this screen point (owner request 2026-12-02: you click the
   * dice themselves to roll). Generous: a little beyond each die's outline counts. Marks the
   * die under the point as hovered, so it grows while the pointer is on it.
   */
  waitingDieAt(clientX: number, clientY: number): boolean {
    if (!this.waiting.length) return false;
    const box = this.canvas.getBoundingClientRect();
    const ndc = new Vector2(
      ((clientX - box.left) / box.width) * 2 - 1,
      -((clientY - box.top) / box.height) * 2 + 1,
    );
    this.ray.setFromCamera(ndc, this.camera);
    const sphere = new Sphere();
    let hit: Group | null = null;
    for (const w of this.waiting) {
      new Box3().setFromObject(w.group).getBoundingSphere(sphere);
      sphere.radius *= 1.15;
      if (this.ray.ray.intersectsSphere(sphere)) {
        hit = w.group;
        break;
      }
    }
    this.hovered = hit;
    return hit !== null;
  }

  /** Take the waiting dice away (thrown or cancelled). */
  unready(): void {
    this.hovered = null;
    cancelAnimationFrame(this.waitFrame);
    for (const w of this.waiting) {
      this.scene.remove(w.group);
      for (const m of w.materials) m.dispose();
      freeShapes(w.group);
    }
    this.waiting = [];
    this.renderer.render(this.scene, this.camera);
  }

  /** Throw these dice; resolves once they have all landed. Earlier dice are cleared. */
  throw(dice: ThrownDie[]): Promise<void> {
    this.clear();
    const n = Math.min(dice.length, 12);
    const cols = Math.min(n, n > 6 ? 6 : n);
    const rows = Math.ceil(n / cols);
    const gap = 2.4;
    this.dice = dice.slice(0, n).map((die, i) => {
      const { group, materials } = this.buildDie(die);
      const qEnd = this.restingRotation(die);
      const col = i % cols;
      const row = Math.floor(i / cols);
      const to = new Vector3(
        (col - (cols - 1) / 2) * gap + (Math.random() - 0.5) * 0.5,
        this.restHeight(die, qEnd),
        (row - (rows - 1) / 2) * gap + 0.8 + (Math.random() - 0.5) * 0.5,
      );
      const from = new Vector3(
        -17 - Math.random() * 3,
        5 + Math.random() * 2,
        to.z + 3 + Math.random() * 2,
      );
      const qStart = new Quaternion().setFromAxisAngle(
        new Vector3(Math.random(), Math.random(), Math.random()).normalize(),
        Math.random() * Math.PI * 2,
      );
      group.position.copy(from);
      group.quaternion.copy(qStart);
      this.scene.add(group);
      return {
        group,
        materials,
        from,
        to,
        qStart,
        qEnd,
        axis: new Vector3(
          Math.random() - 0.5,
          Math.random() - 0.5,
          -1 + Math.random() * 0.4,
        ).normalize(),
        spin: 13 + Math.random() * 6,
        delay: i * 0.05,
        die,
      };
    });
    this.start = performance.now();
    return new Promise((resolve) => {
      this.landed = resolve;
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(this.tick);
    });
  }

  private tick = (now: number) => {
    const t = (now - this.start) / 1000;
    const last = Math.max(...this.dice.map((d) => d.delay)) + FLIGHT_S;
    for (const d of this.dice) {
      const u = Math.min(1, Math.max(0, (t - d.delay) / FLIGHT_S));
      // Across the table, slowing down.
      const ease = 1 - Math.pow(1 - u, 3);
      d.group.position.lerpVectors(d.from, d.to, ease);
      // Bounces that die away (three hops) on top of the glide down.
      const hop = 3.2 * Math.pow(1 - u, 2) * Math.abs(Math.cos(2.5 * Math.PI * u));
      d.group.position.y = d.to.y + hop + (1 - ease) * (d.from.y - d.to.y) * 0.4;
      // Spin that slows, then eases into the exact resting face.
      const angle = d.spin * FLIGHT_S * (u - (u * u) / 2);
      const spun = d.qStart.clone().premultiply(new Quaternion().setFromAxisAngle(d.axis, angle));
      const s = u < 0.55 ? 0 : Math.min(1, (u - 0.55) / 0.45);
      const settle = s * s * (3 - 2 * s);
      d.group.quaternion.copy(spun.slerp(d.qEnd, settle));
      if (u >= 1) d.group.quaternion.copy(d.qEnd);

      // After landing: dropped dice dim, natural 20 / 1 glow.
      if (t > last) {
        const body = d.materials[0] as MeshPhysicalMaterial;
        if (d.die.dropped && !d.greyed) {
          // The die that does not count turns a dull stone grey.
          body.color.lerp(new Color(0x5b5f66), 0.75);
          body.clearcoat = 0.2;
          d.greyed = true;
        }
        if (d.die.highlight) {
          const pulse = 0.5 + 0.5 * Math.sin((t - last) * 7);
          body.emissive.setHex(d.die.highlight === 'gold' ? 0xffc23a : 0xff2a2a);
          body.emissiveIntensity = 0.25 + pulse * 0.45;
        }
      }
    }
    if (t >= last && this.landed) {
      this.landed();
      this.landed = null;
    }
    // Fade out after the hold.
    const fade = (t - last - HOLD_S) / FADE_S;
    if (fade > 0) {
      for (const d of this.dice) {
        for (const m of d.materials) {
          if (!m.transparent) {
            m.transparent = true;
            m.needsUpdate = true;
          }
          const base = m === d.materials[1] ? 0.45 : 1;
          m.opacity = Math.max(0, base * (1 - fade));
        }
        d.group.position.y += 0.01;
      }
    }
    this.renderer.render(this.scene, this.camera);
    if (fade < 1) this.frame = requestAnimationFrame(this.tick);
    else this.clear();
  };

  private clear() {
    this.unready();
    cancelAnimationFrame(this.frame);
    for (const d of this.dice) {
      this.scene.remove(d.group);
      for (const m of d.materials) m.dispose();
      freeShapes(d.group);
    }
    this.dice = [];
    this.landed?.();
    this.landed = null;
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.clear();
    window.removeEventListener('resize', this.onResize);
    this.renderer.dispose();
  }
}

/** The dice to throw for a server roll (d100 becomes a tens die and a units die). */
export function diceForRoll(
  terms: readonly { kind: string; sides?: number; faces?: number[]; kept?: number[] }[],
): ThrownDie[] {
  const out: ThrownDie[] = [];
  for (const t of terms) {
    if (t.kind !== 'dice' || !t.sides || !t.faces) continue;
    t.faces.forEach((value, i) => {
      const dropped = !(t.kept ?? []).includes(i);
      if (t.sides === 100) {
        const tens = Math.floor((value % 100) / 10);
        const units = value % 10;
        out.push({ kind: 'd10tens', value: tens === 0 ? 10 : tens, dropped });
        out.push({ kind: 'd10units', value: units === 0 ? 10 : units, dropped });
        return;
      }
      const kind = (['d4', 'd6', 'd8', 'd10', 'd12', 'd20'] as const).find(
        (k) => k === `d${t.sides}`,
      );
      if (!kind) return;
      out.push({
        kind,
        value,
        dropped,
        highlight:
          kind === 'd20' && !dropped ? (value === 20 ? 'gold' : value === 1 ? 'red' : null) : null,
      });
    });
  }
  return out;
}
