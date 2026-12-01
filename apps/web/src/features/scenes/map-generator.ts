/**
 * Generated battle maps (owner request 2026-11-24): a simple top-down map drawn in the
 * browser from a style and a seed, sized to the scene's grid (one square = `cell` pixels).
 * No AI and no cost; the DM can roll again until a layout fits, then use it as the scene's
 * background. Original art only, drawn from shapes.
 */

export const MAP_STYLES = [
  { id: 'dungeon', label: 'Dungeon rooms', icon: 'castle' },
  { id: 'cave', label: 'Cave', icon: 'mountain' },
  { id: 'forest', label: 'Forest clearing', icon: 'tree' },
  { id: 'tavern', label: 'Tavern', icon: 'beer' },
] as const;
export type MapStyle = (typeof MAP_STYLES)[number]['id'];

export type MapSpec = { style: MapStyle; seed: number; cols: number; rows: number; cell: number };

/** Small, fast, seeded random numbers (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T,
  };
}
type Rng = ReturnType<typeof rng>;

const shade = (hex: string, amt: number) => {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v + amt)));
  const r = c((n >> 16) & 255);
  const g = c((n >> 8) & 255);
  const b = c(n & 255);
  return `rgb(${r},${g},${b})`;
};

/** Speckles over an area: grit, grass blades, stone pits. */
function speckle(
  g: CanvasRenderingContext2D,
  r: Rng,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  count: number,
  size: number,
) {
  g.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const s = size * (0.4 + r.next());
    g.globalAlpha = 0.15 + r.next() * 0.35;
    g.fillRect(x + r.next() * w, y + r.next() * h, s, s);
  }
  g.globalAlpha = 1;
}

function blob(g: CanvasRenderingContext2D, x: number, y: number, rad: number, color: string) {
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, rad, 0, Math.PI * 2);
  g.fill();
}

/** A grid of squares, each open (floor) or not; outside the grid counts as closed. */
class Cells {
  private readonly v: Uint8Array;
  constructor(
    readonly cols: number,
    readonly rows: number,
  ) {
    this.v = new Uint8Array(cols * rows);
  }
  get(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.cols && y < this.rows && this.v[y * this.cols + x] === 1;
  }
  set(x: number, y: number, on: boolean) {
    if (x >= 0 && y >= 0 && x < this.cols && y < this.rows) this.v[y * this.cols + x] = on ? 1 : 0;
  }
  each(fn: (x: number, y: number) => void) {
    for (let y = 0; y < this.rows; y++) for (let x = 0; x < this.cols; x++) fn(x, y);
  }
}

/** Floor squares drawn as flagstones (or packed earth), dark rock and a wall edge around. */
function drawCells(
  g: CanvasRenderingContext2D,
  r: Rng,
  floor: Cells,
  cell: number,
  colors: { rock: string; floor: string; wall: string },
  tiles: boolean,
) {
  const { cols, rows } = floor;
  g.fillStyle = colors.rock;
  g.fillRect(0, 0, cols * cell, rows * cell);
  speckle(g, r, 0, 0, cols * cell, rows * cell, '#000000', cols * rows * 3, cell / 6);
  floor.each((x, y) => {
    if (!floor.get(x, y)) return;
    g.fillStyle = shade(colors.floor, (r.next() - 0.5) * 22);
    g.fillRect(x * cell, y * cell, cell, cell);
    if (tiles) {
      g.strokeStyle = 'rgba(0,0,0,0.25)';
      g.lineWidth = 1;
      const half = cell / 2;
      g.strokeRect(x * cell + 0.5, y * cell + 0.5, half, half);
      g.strokeRect(x * cell + half + 0.5, y * cell + half + 0.5, half - 1, half - 1);
    }
    speckle(g, r, x * cell, y * cell, cell, cell, '#000000', 5, cell / 10);
  });
  // Walls: a thick edge wherever floor meets rock.
  const wallW = Math.max(4, cell * 0.18);
  g.fillStyle = colors.wall;
  floor.each((x, y) => {
    if (!floor.get(x, y)) return;
    const px = x * cell;
    const py = y * cell;
    if (!floor.get(x, y - 1)) g.fillRect(px, py - wallW / 2, cell, wallW);
    if (!floor.get(x, y + 1)) g.fillRect(px, py + cell - wallW / 2, cell, wallW);
    if (!floor.get(x - 1, y)) g.fillRect(px - wallW / 2, py, wallW, cell);
    if (!floor.get(x + 1, y)) g.fillRect(px + cell - wallW / 2, py, wallW, cell);
  });
}

type Room = { x: number; y: number; w: number; h: number };

function dungeon(g: CanvasRenderingContext2D, r: Rng, s: MapSpec) {
  const floor = new Cells(s.cols, s.rows);
  const rooms: Room[] = [];
  for (let tries = 0; tries < 80 && rooms.length < 7; tries++) {
    const w = r.int(4, 8);
    const h = r.int(3, 6);
    const x = r.int(1, s.cols - w - 1);
    const y = r.int(1, s.rows - h - 1);
    const overlaps = rooms.some(
      (o) => x < o.x + o.w + 1 && o.x < x + w + 1 && y < o.y + o.h + 1 && o.y < y + h + 1,
    );
    if (!overlaps) rooms.push({ x, y, w, h });
  }
  rooms.sort((a, b) => a.x - b.x);
  for (const o of rooms)
    for (let y = o.y; y < o.y + o.h; y++)
      for (let x = o.x; x < o.x + o.w; x++) floor.set(x, y, true);
  // Corridors between neighbours, two squares wide so figures can pass.
  rooms.forEach((b, i) => {
    const a = rooms[i - 1];
    if (!a) return;
    const ax = a.x + Math.floor(a.w / 2);
    const ay = a.y + Math.floor(a.h / 2);
    const bx = b.x + Math.floor(b.w / 2);
    const by = b.y + Math.floor(b.h / 2);
    for (let x = Math.min(ax, bx); x <= Math.max(ax, bx); x++) {
      floor.set(x, ay, true);
      floor.set(x, ay + 1, true);
    }
    for (let y = Math.min(ay, by); y <= Math.max(ay, by); y++) {
      floor.set(bx, y, true);
      floor.set(bx + 1, y, true);
    }
  });
  drawCells(g, r, floor, s.cell, { rock: '#1d1b1a', floor: '#6e675d', wall: '#2b2724' }, true);
  // Props: pillars, rubble, a chest or two.
  for (const o of rooms) {
    if (o.w >= 6 && o.h >= 5 && r.next() < 0.5) {
      const corners: [number, number][] = [
        [o.x + 1, o.y + 1],
        [o.x + o.w - 2, o.y + 1],
        [o.x + 1, o.y + o.h - 2],
        [o.x + o.w - 2, o.y + o.h - 2],
      ];
      for (const [px, py] of corners) {
        blob(g, (px + 0.5) * s.cell, (py + 0.5) * s.cell, s.cell * 0.32, '#3a3632');
        blob(g, (px + 0.45) * s.cell, (py + 0.45) * s.cell, s.cell * 0.24, '#57514a');
      }
    }
    if (r.next() < 0.45) {
      const cx = (o.x + r.int(0, o.w - 1) + 0.5) * s.cell;
      const cy = (o.y + r.int(0, o.h - 1) + 0.5) * s.cell;
      for (let i = 0; i < 7; i++) {
        const dx = (r.next() - 0.5) * s.cell;
        const dy = (r.next() - 0.5) * s.cell;
        blob(g, cx + dx, cy + dy, s.cell * 0.12, '#4b453f');
      }
    }
    if (r.next() < 0.35) {
      const cx = (o.x + r.int(0, o.w - 1)) * s.cell;
      const cy = (o.y + r.int(0, o.h - 1)) * s.cell;
      g.fillStyle = '#6b4423';
      g.fillRect(cx + s.cell * 0.2, cy + s.cell * 0.3, s.cell * 0.6, s.cell * 0.4);
      g.fillStyle = '#c9a14a';
      g.fillRect(cx + s.cell * 0.2, cy + s.cell * 0.46, s.cell * 0.6, s.cell * 0.06);
    }
  }
}

function cave(g: CanvasRenderingContext2D, r: Rng, s: MapSpec) {
  // Cellular automaton, then keep only the biggest open area.
  const edge = (x: number, y: number) => x === 0 || y === 0 || x === s.cols - 1 || y === s.rows - 1;
  let open = new Cells(s.cols, s.rows);
  open.each((x, y) => open.set(x, y, !edge(x, y) && r.next() < 0.58));
  for (let step = 0; step < 4; step++) {
    const prev = open;
    const next = new Cells(s.cols, s.rows);
    next.each((x, y) => {
      if (edge(x, y)) return;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) if (prev.get(x + dx, y + dy)) n++;
      next.set(x, y, n >= 5);
    });
    open = next;
  }
  const area = new Int32Array(s.cols * s.rows).fill(-1);
  const areaAt = (x: number, y: number) => area[y * s.cols + x] ?? -1;
  let best = -1;
  let bestSize = 0;
  let id = 0;
  open.each((x, y) => {
    if (!open.get(x, y) || areaAt(x, y) >= 0) return;
    const stack: [number, number][] = [[x, y]];
    area[y * s.cols + x] = id;
    let size = 0;
    for (let p = stack.pop(); p; p = stack.pop()) {
      size++;
      const [cx, cy] = p;
      const around: [number, number][] = [
        [cx + 1, cy],
        [cx - 1, cy],
        [cx, cy + 1],
        [cx, cy - 1],
      ];
      for (const [nx, ny] of around) {
        if (open.get(nx, ny) && areaAt(nx, ny) < 0) {
          area[ny * s.cols + nx] = id;
          stack.push([nx, ny]);
        }
      }
    }
    if (size > bestSize) {
      best = id;
      bestSize = size;
    }
    id++;
  });
  const floor = new Cells(s.cols, s.rows);
  const spots: [number, number][] = [];
  floor.each((x, y) => {
    const on = open.get(x, y) && areaAt(x, y) === best;
    floor.set(x, y, on);
    if (on) spots.push([x, y]);
  });
  drawCells(g, r, floor, s.cell, { rock: '#24201c', floor: '#7a6a55', wall: '#3a3128' }, false);
  // A pool and some stalagmites.
  if (spots.length === 0) return;
  const [px, py] = r.pick(spots);
  for (let i = 0; i < 5; i++) {
    const x = (px + 0.5 + (r.next() - 0.5) * 1.6) * s.cell;
    const y = (py + 0.5 + (r.next() - 0.5) * 1.2) * s.cell;
    blob(g, x, y, s.cell * (0.5 + r.next() * 0.4), 'rgba(40,80,110,0.85)');
  }
  for (let i = 0; i < Math.min(14, spots.length / 12); i++) {
    const [sx, sy] = r.pick(spots);
    blob(g, (sx + 0.5) * s.cell, (sy + 0.5) * s.cell, s.cell * 0.2, '#3d342b');
    blob(g, (sx + 0.45) * s.cell, (sy + 0.45) * s.cell, s.cell * 0.11, '#5c4e40');
  }
}

function forest(g: CanvasRenderingContext2D, r: Rng, s: MapSpec) {
  const W = s.cols * s.cell;
  const H = s.rows * s.cell;
  g.fillStyle = '#3f5a2c';
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 260; i++)
    blob(
      g,
      r.next() * W,
      r.next() * H,
      s.cell * (0.5 + r.next() * 1.5),
      shade('#45612f', (r.next() - 0.5) * 24),
    );
  speckle(g, r, 0, 0, W, H, '#20301a', s.cols * s.rows * 6, s.cell / 8);
  // A winding dirt path across the map.
  g.strokeStyle = '#7a6342';
  g.lineCap = 'round';
  g.lineWidth = s.cell * 1.6;
  g.beginPath();
  let py = H * (0.3 + r.next() * 0.4);
  g.moveTo(-s.cell, py);
  for (let x = 0; x <= W + s.cell; x += s.cell * 3) {
    py = Math.max(s.cell * 2, Math.min(H - s.cell * 2, py + (r.next() - 0.5) * s.cell * 3));
    g.lineTo(x, py);
  }
  g.stroke();
  // A clearing in the middle, kept free of trees.
  const cx = W * (0.4 + r.next() * 0.2);
  const cy = H * (0.4 + r.next() * 0.2);
  const cr = s.cell * 5;
  g.fillStyle = 'rgba(120,150,70,0.35)';
  g.beginPath();
  g.arc(cx, cy, cr, 0, Math.PI * 2);
  g.fill();
  // Trees: shadow, canopy and highlight; rocks here and there.
  for (let i = 0; i < 55; i++) {
    const x = r.next() * W;
    const y = r.next() * H;
    if (Math.hypot(x - cx, y - cy) < cr + s.cell) continue;
    const rad = s.cell * (0.7 + r.next() * 0.8);
    blob(g, x + rad * 0.25, y + rad * 0.3, rad, 'rgba(0,0,0,0.35)');
    blob(g, x, y, rad, shade('#24431c', (r.next() - 0.5) * 20));
    blob(g, x - rad * 0.25, y - rad * 0.25, rad * 0.55, shade('#3a6a2a', (r.next() - 0.5) * 20));
  }
  for (let i = 0; i < 10; i++) {
    const x = r.next() * W;
    const y = r.next() * H;
    blob(g, x, y, s.cell * 0.35, '#6d6a62');
    blob(g, x - 3, y - 3, s.cell * 0.22, '#8d8a80');
  }
}

function tavern(g: CanvasRenderingContext2D, r: Rng, s: MapSpec) {
  const W = s.cols * s.cell;
  const H = s.rows * s.cell;
  g.fillStyle = '#2a241f';
  g.fillRect(0, 0, W, H);
  // The hall: wooden planks inside thick stone walls.
  const x0 = s.cell * 2;
  const y0 = s.cell * 2;
  const w = W - s.cell * 4;
  const h = H - s.cell * 4;
  const plank = s.cell / 2;
  for (let y = y0; y < y0 + h; y += plank) {
    let x = x0;
    while (x < x0 + w) {
      const len = Math.min(x0 + w - x, s.cell * (1.5 + r.next() * 2.5));
      g.fillStyle = shade('#7b5634', (r.next() - 0.5) * 26);
      g.fillRect(x, y, len, plank - 1);
      x += len + 1;
    }
  }
  g.strokeStyle = '#4a4440';
  g.lineWidth = s.cell * 0.5;
  g.strokeRect(x0, y0, w, h);
  // A door gap at the bottom.
  g.fillStyle = '#7b5634';
  g.fillRect(W / 2 - s.cell, y0 + h - s.cell * 0.3, s.cell * 2, s.cell * 0.6);
  // The bar along the top, a fireplace on the left, tables and stools.
  g.fillStyle = '#4e3420';
  g.fillRect(x0 + s.cell * 4, y0 + s.cell * 1.2, w - s.cell * 10, s.cell * 0.9);
  g.fillStyle = '#5a5550';
  g.fillRect(x0 - s.cell * 0.2, y0 + h / 2 - s.cell * 1.5, s.cell * 1.2, s.cell * 3);
  blob(g, x0 + s.cell * 0.5, y0 + h / 2, s.cell * 0.6, 'rgba(255,140,40,0.85)');
  blob(g, x0 + s.cell * 0.5, y0 + h / 2, s.cell * 0.3, 'rgba(255,220,120,0.9)');
  for (let i = 0; i < 9; i++) {
    const tx = x0 + s.cell * (3 + r.next() * (w / s.cell - 6));
    const ty = y0 + s.cell * (4 + r.next() * (h / s.cell - 7));
    blob(g, tx + 4, ty + 5, s.cell * 0.75, 'rgba(0,0,0,0.3)');
    blob(g, tx, ty, s.cell * 0.75, '#5c3c22');
    blob(g, tx, ty, s.cell * 0.6, '#6b482a');
    for (let k = 0; k < 4; k++) {
      const a = (Math.PI / 2) * k + r.next() * 0.4;
      blob(
        g,
        tx + Math.cos(a) * s.cell * 1.15,
        ty + Math.sin(a) * s.cell * 1.15,
        s.cell * 0.25,
        '#4a301c',
      );
    }
  }
  // Barrels in a corner.
  for (let i = 0; i < 4; i++)
    blob(
      g,
      x0 + w - s.cell * (1 + (i % 2)),
      y0 + s.cell * (1 + Math.floor(i / 2)),
      s.cell * 0.42,
      '#5d4128',
    );
}

/** Draw the map onto a new canvas. */
export function drawMap(spec: MapSpec): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = spec.cols * spec.cell;
  canvas.height = spec.rows * spec.cell;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('This browser cannot draw maps.');
  const r = rng(spec.seed);
  if (spec.style === 'dungeon') dungeon(g, r, spec);
  else if (spec.style === 'cave') cave(g, r, spec);
  else if (spec.style === 'forest') forest(g, r, spec);
  else tavern(g, r, spec);
  return canvas;
}

/** The canvas as an upload-ready image file (WebP when the browser can, else PNG). */
export async function canvasFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/webp', 0.9));
  const b =
    blob && blob.type === 'image/webp'
      ? blob
      : await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
  if (!b) throw new Error('Could not make the map picture.');
  return new File([b], `${name}.${b.type === 'image/webp' ? 'webp' : 'png'}`, { type: b.type });
}

/** A base64 PNG (from the painter) as an upload-ready file. */
export function pngFile(base64: string, name: string): File {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], `${name}.png`, { type: 'image/png' });
}
