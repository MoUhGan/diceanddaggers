import { describe, expect, it } from 'vitest';
import { subtractRect } from './fog-commands.js';

const area = (rs: { w: number; h: number }[]) => rs.reduce((n, r) => n + r.w * r.h, 0);

describe('fog: hiding a box cuts it out of revealed areas', () => {
  const r = { id: 'a', x: 0, y: 0, w: 10, h: 10 };

  it('leaves a reveal it does not touch alone', () => {
    expect(subtractRect(r, { x: 20, y: 20, w: 2, h: 2 })).toEqual([r]);
  });

  it('removes a reveal it covers completely', () => {
    expect(subtractRect(r, { x: -1, y: -1, w: 12, h: 12 })).toEqual([]);
  });

  it('cuts a hole in the middle into four pieces with the right area', () => {
    const left = subtractRect(r, { x: 3, y: 3, w: 2, h: 2 });
    expect(left).toHaveLength(4);
    expect(area(left)).toBe(100 - 4);
  });

  it('trims an edge', () => {
    const left = subtractRect(r, { x: 0, y: 0, w: 10, h: 3 });
    expect(left).toEqual([expect.objectContaining({ x: 0, y: 3, w: 10, h: 7 })]);
  });
});
