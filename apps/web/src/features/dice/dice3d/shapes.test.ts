import { Vector3, type Quaternion } from 'three';
import { describe, expect, it } from 'vitest';
import { dieShape, upFor, type DieKind } from './shapes';
import { DiceStage, diceForRoll, type ThrownDie } from './stage';

const rest = (d: ThrownDie): Quaternion =>
  (
    DiceStage.prototype as unknown as { restingRotation(d: ThrownDie): Quaternion }
  ).restingRotation.call({}, d);

const SIDES: [DieKind, number][] = [
  ['d4', 4],
  ['d6', 6],
  ['d8', 8],
  ['d10', 10],
  ['d12', 12],
  ['d20', 20],
];

describe('3D dice shapes', () => {
  it.each(SIDES)('%s has one face per number, opposite faces adding up', (kind, n) => {
    const s = dieShape(kind);
    expect(s.ups.size).toBe(n);
    expect([...s.ups.keys()].map(Number).sort((a, b) => a - b)).toEqual(
      Array.from({ length: n }, (_, i) => i + 1),
    );
    if (kind === 'd4') {
      expect(s.faces).toHaveLength(12); // three corner numbers on each face
      return;
    }
    expect(s.faces).toHaveLength(n);
    for (const f of s.faces) {
      const opp = s.faces.find((g) => g.normal.dot(f.normal) < -0.9);
      if (opp) expect(Number(f.label) + Number(opp.label)).toBe(n + 1);
    }
  });

  it.each(SIDES)('%s: every result ends up on top, number upright', (kind, n) => {
    for (let v = 1; v <= n; v++) {
      const q = rest({ kind, value: v });
      const top = upFor(kind, v).clone().normalize().applyQuaternion(q);
      expect(top.y).toBeGreaterThan(0.999);
      if (kind === 'd4') continue;
      // The printed number's top points away from the viewer (-Z), give or take the jitter.
      const face = dieShape(kind).faces.find((f) => f.label === String(v));
      const ref = Math.abs(face?.normal.y ?? 0) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
      const n0 = face?.normal ?? new Vector3();
      const up = ref
        .clone()
        .sub(n0.clone().multiplyScalar(ref.dot(n0)))
        .normalize();
      expect(up.applyQuaternion(q).z).toBeLessThan(-0.9);
    }
  });

  it('turns a server roll into dice (d100 as tens + units, dropped d20 marked)', () => {
    const dice = diceForRoll([
      { kind: 'dice', sides: 20, faces: [20, 7], kept: [0] },
      { kind: 'dice', sides: 100, faces: [47], kept: [0] },
    ]);
    expect(dice.map((d) => [d.kind, d.value, !!d.dropped, d.highlight ?? null])).toEqual([
      ['d20', 20, false, 'gold'],
      ['d20', 7, true, null],
      ['d10tens', 4, false, null],
      ['d10units', 7, false, null],
    ]);
  });
});
