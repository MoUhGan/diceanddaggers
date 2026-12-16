/**
 * Moving a token like a piece on a real table (owner request 2026-12-16): it is lifted, carried
 * by a hand (following it with a little lag and a lean), and set down with a small settle.
 *
 * One small state per token, stepped every frame towards a goal (pixels on the map):
 * - `held`: a hand has it (this viewer dragging, or someone else's drag): lift and follow;
 * - otherwise the goal is where the token stands. If that changed while nobody held it (a
 *   move from the server, the arrow keys, a refused drop going back), it lifts first, then is
 *   carried, then set down.
 * Pure: the renderer draws whatever this returns.
 */
export type MotionPhase = 'rest' | 'lift' | 'carry' | 'lower';

export type MotionState = {
  x: number;
  y: number;
  /** 0 (on the table) … 1 (fully lifted). */
  lift: number;
  /** Lean in radians, from the sideways speed while carried. */
  tilt: number;
  phase: MotionPhase;
  /** Milliseconds left of the settle after landing (a small squash). */
  settle: number;
};

export type MotionGoal = { x: number; y: number; held: boolean };

export type MotionOptions = {
  /** Size of one grid cell in pixels (distances scale with it). */
  cell: number;
  /** prefers-reduced-motion: jump straight there, no lifting. */
  reduced?: boolean;
};

export const SETTLE_MS = 180;

export function restingAt(x: number, y: number): MotionState {
  return { x, y, lift: 0, tilt: 0, phase: 'rest', settle: 0 };
}

/** Starts lifted above (x, y), so it is set down there: a token just placed on the map. */
export function droppingAt(x: number, y: number): MotionState {
  return { x, y, lift: 1, tilt: 0, phase: 'lower', settle: 0 };
}

/** Fraction of the remaining way covered in `dt` seconds at rate `k` (frame-rate free). */
const ease = (k: number, dt: number) => 1 - Math.exp(-k * dt);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * One frame. `dt` in seconds. `landed` is true on the frame the piece touches the table
 * after being lifted (the renderer adds dust and the tock).
 */
export function stepMotion(
  s: MotionState,
  goal: MotionGoal,
  dt: number,
  o: MotionOptions,
): { state: MotionState; landed: boolean } {
  if (o.reduced) return { state: restingAt(goal.x, goal.y), landed: false };
  const near = o.cell * 0.03;
  const dist = Math.hypot(goal.x - s.x, goal.y - s.y);
  let { x, y, lift, tilt, phase, settle } = s;
  settle = Math.max(0, settle - dt * 1000);

  // Where in the move are we?
  if (goal.held) phase = 'carry';
  else if (phase === 'rest' && dist > near) phase = 'lift';
  else if (phase === 'carry' && dist <= near) phase = 'lower';
  else if (phase === 'lower' && dist > o.cell * 0.1) phase = 'carry';

  // Lift towards 1 while lifting or carrying, towards 0 while lowering.
  const up = phase === 'lift' || phase === 'carry';
  lift += ((up ? 1 : 0) - lift) * ease(up ? 16 : 14, dt);
  if (phase === 'lift' && lift > 0.7) phase = 'carry';

  // Carry: a hand follows the pointer closely; a remote move travels a little slower.
  const before = x;
  if (phase === 'carry' || phase === 'lower') {
    const k = goal.held ? 18 : phase === 'lower' ? 22 : 9;
    x += (goal.x - x) * ease(k, dt);
    y += (goal.y - y) * ease(k, dt);
  }
  // Lean into sideways movement, more the higher it is held.
  const vx = dt > 0 ? (x - before) / dt : 0;
  const lean = clamp(vx / (o.cell * 25), -0.2, 0.2) * lift;
  tilt += (lean - tilt) * ease(10, dt);

  let landed = false;
  if (phase === 'lower' && lift < 0.03) {
    landed = true;
    return { state: { ...restingAt(goal.x, goal.y), settle: SETTLE_MS }, landed };
  }
  if (phase === 'rest') {
    x = goal.x;
    y = goal.y;
    lift = 0;
    tilt = 0;
  }
  return { state: { x, y, lift, tilt, phase, settle }, landed };
}

/** How the piece is drawn: raised off the table, a little bigger, leaning, squashed on landing. */
export function motionLook(s: MotionState, cell: number) {
  const squash = s.settle > 0 ? 1 - 0.07 * Math.sin(Math.PI * (1 - s.settle / SETTLE_MS)) : 1;
  return {
    x: s.x,
    y: s.y - s.lift * cell * 0.38,
    scaleX: (1 + 0.12 * s.lift) * (2 - squash),
    scaleY: (1 + 0.12 * s.lift) * squash,
    rotation: s.tilt,
    /** Shadow on the table under it: grows and fades as it rises. */
    shadow:
      s.lift > 0.01 ? { x: s.x, y: s.y, grow: 1 + 0.35 * s.lift, alpha: 0.38 * s.lift } : null,
  };
}

export const isMoving = (s: MotionState) => s.phase !== 'rest' || s.settle > 0;
