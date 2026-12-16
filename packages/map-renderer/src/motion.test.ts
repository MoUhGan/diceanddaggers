import { describe, expect, it } from 'vitest';
import {
  droppingAt,
  isMoving,
  motionLook,
  restingAt,
  stepMotion,
  type MotionGoal,
  type MotionState,
} from './motion';

const CELL = 50;
const opts = { cell: CELL };

/** Run frames of 1/60 s until `until` is true or `max` frames pass; report landings. */
function run(
  s: MotionState,
  goal: MotionGoal,
  until: (s: MotionState) => boolean,
  max = 600,
): { s: MotionState; frames: number; landed: number; maxLift: number } {
  let landed = 0;
  let maxLift = s.lift;
  for (let f = 1; f <= max; f++) {
    const r = stepMotion(s, goal, 1 / 60, opts);
    s = r.state;
    if (r.landed) landed++;
    maxLift = Math.max(maxLift, s.lift);
    if (until(s)) return { s, frames: f, landed, maxLift };
  }
  return { s, frames: max, landed, maxLift };
}

describe('picking a piece up and setting it down', () => {
  it('a resting piece with nowhere to go stays put and is not drawn again', () => {
    const r = stepMotion(restingAt(100, 100), { x: 100, y: 100, held: false }, 1 / 60, opts);
    expect(r.state).toEqual(restingAt(100, 100));
    expect(r.landed).toBe(false);
    expect(isMoving(r.state)).toBe(false);
  });

  it('a move from elsewhere: lifts first, then travels, then is set down once, exactly there', () => {
    const goal = { x: 300, y: 100, held: false };
    // Lifting: it rises before it goes anywhere.
    const lifting = run(restingAt(100, 100), goal, (s) => s.phase === 'carry');
    expect(lifting.s.lift).toBeGreaterThan(0.7);
    expect(lifting.s.x).toBeLessThan(130); // barely on its way: most of the lift comes first
    // Then it travels, lands once and rests on the exact spot.
    const done = run(lifting.s, goal, (s) => s.phase === 'rest' && s.settle <= 0);
    expect(done.landed).toBe(1);
    expect(done.s).toMatchObject({ x: 300, y: 100, lift: 0, tilt: 0, phase: 'rest' });
    expect(done.frames).toBeLessThan(90); // well under 1.5 s
  });

  it('in the hand: lifted while held, follows with a little lag, leans the way it goes', () => {
    let s = restingAt(100, 100);
    const held = (x: number) => ({ x, y: 100, held: true });
    for (let i = 0; i < 10; i++) s = stepMotion(s, held(100 + i * 12), 1 / 60, opts).state;
    expect(s.phase).toBe('carry');
    expect(s.lift).toBeGreaterThan(0.8);
    expect(s.x).toBeLessThan(208); // behind the hand…
    expect(s.x).toBeGreaterThan(150); // …but close to it
    expect(s.tilt).toBeGreaterThan(0); // leaning right while moving right
    // Let go over a square: set down there, once.
    const done = run(s, { x: 200, y: 100, held: false }, (x) => x.phase === 'rest');
    expect(done.landed).toBe(1);
    expect(done.s).toMatchObject({ x: 200, y: 100, lift: 0 });
  });

  it('a just-placed piece is set down where it stands', () => {
    const done = run(droppingAt(80, 60), { x: 80, y: 60, held: false }, (s) => s.phase === 'rest');
    expect(done.landed).toBe(1);
    expect(done.s).toMatchObject({ x: 80, y: 60, lift: 0 });
  });

  it('reduced motion: it simply appears there, no lift and no landing', () => {
    const r = stepMotion(restingAt(0, 0), { x: 500, y: 0, held: true }, 1 / 60, {
      cell: CELL,
      reduced: true,
    });
    expect(r.state).toEqual(restingAt(500, 0));
    expect(r.landed).toBe(false);
  });

  it('frame rate does not change the move (30 fps lands in about the same time as 120)', () => {
    const goal = { x: 400, y: 0, held: false };
    const time = (fps: number) => {
      let s = restingAt(0, 0);
      for (let f = 1; f < fps * 5; f++) {
        s = stepMotion(s, goal, 1 / fps, opts).state;
        if (s.phase === 'rest') return f / fps;
      }
      return Infinity;
    };
    expect(Math.abs(time(30) - time(120))).toBeLessThan(0.15);
  });

  it('looks: raised, bigger and shadowed while lifted; plain on the table', () => {
    const up = motionLook({ ...restingAt(100, 100), lift: 1, phase: 'carry' }, CELL);
    expect(up.y).toBeLessThan(100);
    expect(up.scaleY).toBeGreaterThan(1);
    expect(up.shadow).not.toBeNull();
    const down = motionLook(restingAt(100, 100), CELL);
    expect(down).toMatchObject({ x: 100, y: 100, scaleX: 1, scaleY: 1, rotation: 0, shadow: null });
  });
});
