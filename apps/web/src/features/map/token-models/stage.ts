import {
  AnimationMixer,
  Box3,
  Group,
  HemisphereLight,
  DirectionalLight,
  LoopOnce,
  LoopRepeat,
  OrthographicCamera,
  PropertyBinding,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type AnimationAction,
  type AnimationClip,
  type Material,
  type Mesh,
  type Object3D,
  type Texture,
} from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  resolveClip,
  TOKEN_MODEL_SIZES,
  type TokenModelAnimation,
  type TokenModelEntry,
  type TokenModelManifest,
} from '@vtt/shared';
import { modelUrl } from './manifest';

/**
 * 3D token models (owner request 2026-12-16). One hidden WebGL renderer draws every 3D
 * token, each into its own small 2D canvas (a "visual") that the PixiJS map shows inside
 * the token, so rings, badges, dragging, fog and hit-testing stay exactly as they were.
 *
 * - Each GLB downloads once (cached by URL); every token gets its own skeleton clone, so
 *   they animate independently.
 * - Models are normalized: turned by their offset to face +Z, feet at Y = 0, centred, and
 *   scaled to their grid footprint (Tiny ½ … Gargantuan 4 cells).
 * - Idle loops; walk / attack / hit play on request; down or dead holds the death pose.
 *   A missing clip falls back (run → walk) or to a still pose.
 * - Idle tokens redraw at a low rate, acting ones faster, and only while the page shows.
 *   Unused models unload after a minute (geometry, materials and textures disposed).
 */

/** What the map shows for a token with a model: redrawn in place; `version` bumps each frame. */
export type TokenVisual = { canvas: HTMLCanvasElement; version: number };

export type ModelTokenSpec = {
  tokenId: string;
  modelId: string;
  /** Cells per side the token covers (decides how big the model is drawn). */
  footprint: number;
  state?: 'down' | 'dead' | undefined;
};

export type ModelStageStats = {
  instances: number;
  modelsLoaded: number;
  /** Token redraws per second (all tokens together). */
  drawsPerSecond: number;
  /** Average time one redraw takes (ms). */
  drawMs: number;
  triangles: number;
  geometries: number;
  textures: number;
  failed: string[];
};

/** Pixels per grid cell in a token's picture (capped so huge creatures stay cheap). */
const PX_PER_CELL = 160;
const MAX_PX = 448;
const ATLAS = 512;
/** The picture frames a box this much wider than the footprint (room for weapons, wings). */
const FRAME = 1.3;
/** Camera elevation above the table (degrees): a three-quarter view from the south. */
const ELEVATION_DEG = 32;
const IDLE_FPS = 12;
const ACTIVE_FPS = 30;
/** Most token redraws in one animation frame (the rest wait their turn). */
const MAX_DRAWS_PER_FRAME = 10;
const UNLOAD_AFTER_MS = 60_000;

type Template = {
  scene: Object3D;
  clips: Map<string, AnimationClip>;
  /** Fit for a footprint of 1: rotate, then scale, then offset (feet at 0, centred). */
  scale: number;
  offset: Vector3;
  triangles: number;
  users: number;
  lastUsed: number;
};

type Instance = {
  spec: ModelTokenSpec;
  entry: TokenModelEntry;
  root: Group;
  mixer: AnimationMixer;
  current: TokenModelAnimation | null;
  action: AnimationAction | null;
  /** One-shot running (attack/hit/walk): redraw fast until it ends. */
  busyUntil: number;
  /** Death pose reached and drawn: nothing changes until the state does. */
  frozen: boolean;
  facing: number;
  visual: TokenVisual;
  lastDraw: number;
};

export class TokenModelStage {
  private renderer: WebGLRenderer | null = null;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
  private readonly loader = new GLTFLoader();
  private readonly gltfs = new Map<string, Promise<GLTF>>();
  private readonly templates = new Map<string, Promise<Template>>();
  private readonly ready = new Map<string, Template>();
  private readonly instances = new Map<string, Instance>();
  private readonly failed = new Set<string>();
  /** The latest list from sync(): what should exist (loads finishing late check it). */
  private wanted = new Map<string, ModelTokenSpec>();
  private manifest: TokenModelManifest | null = null;
  private frame = 0;
  private lastTick = 0;
  private drawCount = 0;
  private drawTime = 0;
  private statWindowStart = 0;
  private lastStats: Pick<ModelStageStats, 'drawsPerSecond' | 'drawMs'> = {
    drawsPerSecond: 0,
    drawMs: 0,
  };
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  /**
   * `onVisual` fires when a token's picture appears or goes away (re-render the map list).
   * `still` (the live table, owner request 2026-12-16): figures are painted miniatures,
   * posed once in their standing pose and never animated; `act` and `moved` do nothing.
   * The /dev/models gallery leaves it off to preview the animations.
   */
  constructor(
    private readonly onVisual: () => void,
    private readonly still = false,
  ) {
    this.scene.add(new HemisphereLight(0xfff4e0, 0x404858, 2.2));
    const sun = new DirectionalLight(0xffffff, 2.4);
    sun.position.set(-2, 5, 4);
    this.scene.add(sun);
  }

  setManifest(manifest: TokenModelManifest | null): void {
    this.manifest = manifest;
  }

  /** The picture for a token, once its model has loaded (null: draw the plain token). */
  visual(tokenId: string): TokenVisual | null {
    return this.instances.get(tokenId)?.visual ?? null;
  }

  /** Make the 3D tokens match this list: new ones load, gone ones are freed. */
  sync(specs: readonly ModelTokenSpec[]): void {
    if (this.disposed) return;
    const wanted = new Map(specs.map((s) => [s.tokenId, s]));
    this.wanted = wanted;
    let changed = false;
    for (const [id, inst] of this.instances) {
      const s = wanted.get(id);
      if (!s || s.modelId !== inst.spec.modelId || s.footprint !== inst.spec.footprint) {
        this.removeInstance(id);
        changed = true;
      }
    }
    for (const s of specs) {
      const inst = this.instances.get(s.tokenId);
      if (inst) {
        if (inst.spec.state !== s.state) {
          inst.spec = s;
          if (this.still) continue; // a miniature does not fall over; the map marks it
          inst.frozen = false;
          this.play(inst, s.state ? 'death' : 'idle');
        }
        continue;
      }
      void this.addInstance(s);
    }
    if (changed) this.onVisual();
    this.ensureLoop();
  }

  /** Play a one-shot (attack, hit) on a token; it returns to idle (or its death pose). */
  act(tokenId: string, anim: 'attack' | 'hit'): void {
    if (this.still) return;
    const inst = this.instances.get(tokenId);
    if (!inst || inst.spec.state === 'dead') return;
    inst.frozen = false;
    this.play(inst, anim);
  }

  /** The token moved by (dx, dy) cells: face that way and walk (run when far) for a moment. */
  moved(tokenId: string, dx: number, dy: number): void {
    if (this.still) return;
    const inst = this.instances.get(tokenId);
    if (!inst || inst.spec.state) return;
    if (dx !== 0 || dy !== 0) inst.facing = Math.atan2(dx, dy);
    const dist = Math.hypot(dx, dy);
    inst.frozen = false;
    this.play(inst, dist > 4 ? 'run' : 'walk', Math.min(2200, 450 + dist * 220));
  }

  stats(): ModelStageStats {
    const info = this.renderer?.info.memory;
    return {
      instances: this.instances.size,
      modelsLoaded: this.ready.size,
      ...this.lastStats,
      triangles: [...this.instances.values()].reduce(
        (n, i) => n + (this.ready.get(i.entry.id)?.triangles ?? 0),
        0,
      ),
      geometries: info?.geometries ?? 0,
      textures: info?.textures ?? 0,
      failed: [...this.failed],
    };
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const id of [...this.instances.keys()]) this.removeInstance(id);
    for (const id of [...this.ready.keys()]) this.unloadTemplate(id);
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer = null;
  }

  // ---- loading --------------------------------------------------------------------------

  private gltf(url: string): Promise<GLTF> {
    let p = this.gltfs.get(url);
    if (!p) {
      p = this.loader.loadAsync(url);
      this.gltfs.set(url, p);
      p.catch(() => this.gltfs.delete(url));
    }
    return p;
  }

  private template(entry: TokenModelEntry): Promise<Template> {
    let p = this.templates.get(entry.id);
    if (!p) {
      p = this.buildTemplate(entry);
      this.templates.set(entry.id, p);
      p.then(
        (t) => this.ready.set(entry.id, t),
        () => {
          this.templates.delete(entry.id);
          this.failed.add(entry.id);
        },
      );
    }
    return p;
  }

  private async buildTemplate(entry: TokenModelEntry): Promise<Template> {
    const lib = entry.animationLibrary
      ? this.manifest?.animationLibraries.find((l) => l.id === entry.animationLibrary)
      : undefined;
    // Still figures only need the standing pose: fetch just the library file that holds it
    // (about 0.8 MB, shared by every figure on that skeleton), not ~2.5 MB of moves.
    const wantIdle = resolveClip(entry.animations, 'idle');
    const idleFile = wantIdle ? lib?.clipFiles?.[wantIdle] : undefined;
    const files = this.still && idleFile ? [idleFile] : (lib?.files ?? []);
    const [model, ...libs] = await Promise.all([
      this.gltf(modelUrl(entry.file)),
      ...files.map((f) => this.gltf(modelUrl(f))),
    ]);
    if (!model) throw new Error('model did not load');
    // Held weapons and shields (2026-12-16): each goes in its bone slot once, on the template,
    // so every copy of the figure carries it. A prop that fails to load is simply left out.
    for (const a of entry.attachments ?? []) {
      const prop = this.manifest?.props?.find((p) => p.id === a.prop);
      // The loader strips characters such as '.' from names ("handslot.r" -> "handslotr").
      const slot =
        model.scene.getObjectByName(a.slot) ??
        model.scene.getObjectByName(PropertyBinding.sanitizeNodeName(a.slot));
      if (!prop || !slot) continue;
      try {
        const g = await this.gltf(modelUrl(prop.file));
        slot.add(g.scene.clone(true));
      } catch {
        // drawn without it
      }
    }
    const clips = new Map<string, AnimationClip>();
    for (const g of [model, ...libs]) for (const c of g.animations) clips.set(c.name, c);
    let triangles = 0;
    model.scene.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) {
        const idx = m.geometry.index;
        triangles += Math.floor(
          (idx ? idx.count : (m.geometry.attributes.position?.count ?? 0)) / 3,
        );
        m.frustumCulled = false; // skinned bounds lag the pose; never pop out of view
      }
    });
    // Measure the model in its idle pose (bind poses are often a T-pose, far too wide).
    const probe = new Group();
    const body = cloneSkinned(model.scene);
    body.rotation.y = (entry.rotationOffsetDeg * Math.PI) / 180;
    probe.add(body);
    const idle = resolveClip(entry.animations, 'idle');
    const idleClip = idle ? clips.get(idle) : undefined;
    if (idleClip) {
      const mixer = new AnimationMixer(body);
      mixer.clipAction(idleClip).play();
      mixer.update(0);
    }
    probe.updateMatrixWorld(true);
    const box = new Box3().setFromObject(probe, true);
    const size = box.getSize(new Vector3());
    const centre = box.getCenter(new Vector3());
    const horizontal = Math.max(size.x, size.z, 1e-6);
    // Fill the footprint across; let height reach the frame's top (tall things stay tall).
    const scale = entry.scale / Math.max(horizontal, size.y / (FRAME * 0.95), 1e-6);
    return {
      scene: model.scene,
      clips,
      scale,
      offset: new Vector3(-centre.x, -box.min.y, -centre.z),
      triangles,
      users: 0,
      lastUsed: performance.now(),
    };
  }

  private async addInstance(spec: ModelTokenSpec): Promise<void> {
    const entry = this.manifest?.models.find((m) => m.id === spec.modelId);
    if (!entry) return;
    let tpl: Template;
    try {
      tpl = await this.template(entry);
    } catch {
      this.onVisual(); // let a stats readout show the failure
      return;
    }
    // While it loaded, the token may have gone, changed model, or been added by another sync.
    const still = this.wanted.get(spec.tokenId);
    if (this.disposed || this.instances.has(spec.tokenId)) return;
    if (!still || still.modelId !== spec.modelId || still.footprint !== spec.footprint) return;
    spec = still;
    const body = cloneSkinned(tpl.scene);
    body.rotation.y = (entry.rotationOffsetDeg * Math.PI) / 180;
    // fit: scale then offset, applied by nesting (offset in model space, scale outside).
    const fit = new Group();
    fit.add(body);
    fit.position.copy(tpl.offset);
    const scaled = new Group();
    scaled.add(fit);
    scaled.scale.setScalar(tpl.scale * spec.footprint);
    const root = new Group();
    root.add(scaled);
    root.visible = false;
    this.scene.add(root);
    tpl.users += 1;
    const px = Math.min(MAX_PX, Math.round(PX_PER_CELL * spec.footprint * FRAME));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = px;
    const inst: Instance = {
      spec,
      entry,
      root,
      mixer: new AnimationMixer(body),
      current: null,
      action: null,
      busyUntil: 0,
      frozen: false,
      facing: 0,
      visual: { canvas, version: 0 },
      lastDraw: 0,
    };
    this.instances.set(spec.tokenId, inst);
    if (this.still) {
      // The first frame of the standing pose, drawn once: a painted miniature.
      this.play(inst, 'idle');
      inst.mixer.update(0);
      inst.frozen = true;
    } else {
      this.play(inst, spec.state ? 'death' : 'idle');
      // Stagger idles so a crowd does not breathe in unison.
      inst.mixer.update(Math.random() * 2);
    }
    this.draw(inst);
    this.onVisual();
    this.ensureLoop();
  }

  private removeInstance(id: string): void {
    const inst = this.instances.get(id);
    if (!inst) return;
    inst.mixer.stopAllAction();
    inst.mixer.uncacheRoot(inst.mixer.getRoot());
    this.scene.remove(inst.root);
    this.instances.delete(id);
    const tpl = this.ready.get(inst.entry.id);
    if (tpl) {
      tpl.users = Math.max(0, tpl.users - 1);
      tpl.lastUsed = performance.now();
    }
  }

  /** Free a model nobody uses: its geometry, materials and textures leave the GPU. */
  private unloadTemplate(id: string): void {
    const tpl = this.ready.get(id);
    if (!tpl || tpl.users > 0) return;
    tpl.scene.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      const mats: Material[] = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        for (const v of Object.values(mat))
          if ((v as Texture | null)?.isTexture) (v as Texture).dispose();
        mat.dispose();
      }
    });
    this.ready.delete(id);
    this.templates.delete(id);
    const entry = this.manifest?.models.find((m) => m.id === id);
    if (entry) this.gltfs.delete(modelUrl(entry.file));
  }

  // ---- animation ------------------------------------------------------------------------

  private play(inst: Instance, anim: TokenModelAnimation, holdMs?: number): void {
    const tpl = this.ready.get(inst.entry.id);
    const name = resolveClip(inst.entry.animations, anim);
    const clip = name ? tpl?.clips.get(name) : undefined;
    const now = performance.now();
    if (!clip) {
      // No such clip: keep what is playing (a still pose if nothing is).
      if (anim === 'death') inst.frozen = false;
      return;
    }
    const action = inst.mixer.clipAction(clip);
    const once = anim === 'attack' || anim === 'hit' || anim === 'death';
    action.reset();
    action.setLoop(once ? LoopOnce : LoopRepeat, once ? 1 : Infinity);
    action.clampWhenFinished = anim === 'death';
    if (inst.action && inst.action !== action) {
      action.play();
      inst.action.crossFadeTo(action, 0.15, false);
    } else {
      action.play();
    }
    inst.action = action;
    inst.current = anim;
    inst.busyUntil =
      anim === 'idle' ? 0 : now + (holdMs ?? (once ? clip.duration * 1000 + 50 : 800));
  }

  private ensureLoop(): void {
    if (this.frame || this.disposed || this.instances.size === 0) return;
    this.sweepTimer ??= setInterval(() => this.sweep(), 15_000);
    this.lastTick = performance.now();
    this.statWindowStart = this.lastTick;
    const tick = (now: number) => {
      this.frame = 0;
      if (this.disposed || this.instances.size === 0) return;
      this.frame = requestAnimationFrame(tick);
      if (document.hidden) {
        this.lastTick = now;
        return;
      }
      const dt = Math.min(0.1, (now - this.lastTick) / 1000);
      this.lastTick = now;
      this.step(now, dt);
    };
    this.frame = requestAnimationFrame(tick);
  }

  private step(now: number, dt: number): void {
    let draws = 0;
    // Oldest drawing first, so a busy table shares the budget fairly.
    const queue = [...this.instances.values()].sort((a, b) => a.lastDraw - b.lastDraw);
    for (const inst of queue) {
      inst.mixer.update(dt);
      if (inst.busyUntil && now > inst.busyUntil) {
        inst.busyUntil = 0;
        if (inst.spec.state) {
          if (inst.current !== 'death') this.play(inst, 'death');
          else inst.frozen = true;
        } else this.play(inst, 'idle');
      }
      // A model with no clips at all never changes after its first picture.
      if (!inst.action && inst.lastDraw > 0) continue;
      if (inst.frozen || draws >= MAX_DRAWS_PER_FRAME) continue;
      const fps = inst.busyUntil ? ACTIVE_FPS : IDLE_FPS;
      if (now - inst.lastDraw < 1000 / fps) continue;
      this.draw(inst);
      inst.lastDraw = now;
      draws += 1;
    }
    if (now - this.statWindowStart >= 1000) {
      const secs = (now - this.statWindowStart) / 1000;
      this.lastStats = {
        drawsPerSecond: Math.round(this.drawCount / secs),
        drawMs: this.drawCount ? Math.round((this.drawTime / this.drawCount) * 100) / 100 : 0,
      };
      this.drawCount = 0;
      this.drawTime = 0;
      this.statWindowStart = now;
    }
  }

  private getRenderer(): WebGLRenderer {
    if (!this.renderer) {
      const r = new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
      r.setPixelRatio(1);
      r.setSize(ATLAS, ATLAS, false);
      r.outputColorSpace = SRGBColorSpace;
      r.setClearColor(0x000000, 0);
      r.setScissorTest(true);
      this.renderer = r;
    }
    return this.renderer;
  }

  /** Draw one token's model into its picture. */
  private draw(inst: Instance): void {
    const t0 = performance.now();
    const r = this.getRenderer();
    const px = inst.visual.canvas.width;
    const f = inst.spec.footprint;
    // The model turns to face where it last went.
    inst.root.rotation.y = inst.facing;
    // Frame a (f × FRAME) square, looking from the south and above, at mid-height.
    const half = (f * FRAME) / 2;
    const el = (ELEVATION_DEG * Math.PI) / 180;
    const targetY = f * 0.55;
    this.camera.left = -half;
    this.camera.right = half;
    this.camera.top = half;
    this.camera.bottom = -half;
    this.camera.position.set(0, targetY + Math.sin(el) * 20, Math.cos(el) * 20);
    this.camera.lookAt(0, targetY, 0);
    this.camera.updateProjectionMatrix();
    for (const other of this.instances.values()) other.root.visible = other === inst;
    r.setViewport(0, 0, px, px);
    r.setScissor(0, 0, px, px);
    r.clear();
    r.render(this.scene, this.camera);
    inst.root.visible = false;
    const ctx = inst.visual.canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, px, px);
      // WebGL's origin is bottom-left: the drawn square is the canvas's bottom-left corner.
      ctx.drawImage(r.domElement, 0, ATLAS - px, px, px, 0, 0, px, px);
    }
    inst.visual.version += 1;
    this.drawCount += 1;
    this.drawTime += performance.now() - t0;
  }

  private sweep(): void {
    const now = performance.now();
    for (const [id, tpl] of this.ready) {
      if (tpl.users === 0 && now - tpl.lastUsed > UNLOAD_AFTER_MS) this.unloadTemplate(id);
    }
  }
}

/** Cells per side for a model's creature size. */
export function footprintFor(entry: TokenModelEntry): number {
  return TOKEN_MODEL_SIZES[entry.size];
}
