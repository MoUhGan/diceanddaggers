import { describe, expect, it } from 'vitest';
import { freeSpotNear, savedStarts, startSpot, type PlacedToken } from './scene-starts';
import { figureForClass, effectiveFigure } from './token-model-match';

const one = (x: number, y: number, size = 1): PlacedToken => ({
  position: { x, y },
  size: { width: size, height: size },
});

describe('start spots', () => {
  it('defaults: heroes on the left, enemies on the right, both mid-height', () => {
    const none = { heroes: null, enemies: null };
    expect(startSpot(none, 'heroes', 20, 12)).toEqual({ x: 2.5, y: 6.5 });
    expect(startSpot(none, 'enemies', 20, 12)).toEqual({ x: 17.5, y: 6.5 });
    // A tiny map keeps the spots on it.
    expect(startSpot(none, 'heroes', 3, 3)).toEqual({ x: 0.5, y: 1.5 });
    expect(startSpot(none, 'enemies', 3, 3)).toEqual({ x: 2.5, y: 1.5 });
  });

  it('the DM’s spots win; anything malformed in settings counts as not set', () => {
    const st = savedStarts({ starts: { heroes: { x: 4.5, y: 1.5 }, enemies: { x: 'far' } } });
    expect(st).toEqual({ heroes: { x: 4.5, y: 1.5 }, enemies: null });
    expect(startSpot(st, 'heroes', 20, 12)).toEqual({ x: 4.5, y: 1.5 });
    expect(savedStarts(null)).toEqual({ heroes: null, enemies: null });
    expect(savedStarts({})).toEqual({ heroes: null, enemies: null });
  });

  it('a party lines up beside the spot instead of stacking on it', () => {
    const spot = { x: 2.5, y: 6.5 };
    const taken: PlacedToken[] = [];
    const placed = [];
    for (let i = 0; i < 4; i++) {
      const at = freeSpotNear(spot, 1, taken, 20, 12);
      expect(at).not.toBeNull();
      if (!at) return;
      placed.push(at);
      taken.push(one(at.x, at.y));
    }
    expect(placed[0]).toEqual(spot);
    // The next ones stay on the same row first.
    expect(placed.slice(1, 3).every((p) => p.y === spot.y)).toBe(true);
    expect(new Set(placed.map((p) => `${p.x},${p.y}`)).size).toBe(4);
  });

  it('big tokens fit whole on the map and never overlap others', () => {
    const at = freeSpotNear({ x: 0.5, y: 0.5 }, 2, [one(1, 1, 2)], 6, 6);
    expect(at).not.toBeNull();
    if (!at) return;
    // Inside the map…
    expect(at.x - 1).toBeGreaterThanOrEqual(0);
    expect(at.y - 1).toBeGreaterThanOrEqual(0);
    // …and clear of the 2×2 already in the corner (cells 0–1).
    expect(at.x - 1 >= 2 || at.y - 1 >= 2).toBe(true);
  });

  it('a full map gives null (callers fall back to the spot)', () => {
    const full = [one(0.5, 0.5), one(1.5, 0.5), one(0.5, 1.5), one(1.5, 1.5)];
    expect(freeSpotNear({ x: 0.5, y: 0.5 }, 1, full, 2, 2)).toBeNull();
  });
});

describe('hero figures by class', () => {
  it.each([
    ['Barbarian', 'hero-barbarian'],
    ['Rogue', 'hero-rogue'],
    ['Wizard', 'hero-mage'],
    ['Sorcerer 3', 'hero-mage'],
    ['Warlock', 'hero-mage'],
    ['Ranger', 'hero-ranger'],
    ['Fighter', 'hero-knight'],
    ['Paladin', 'hero-knight'],
    ['Cleric', 'hero-knight'],
    ['Druid', 'hero-ranger'],
    ['Monk', 'hero-rogue-hooded'],
    ['Bard', 'hero-rogue-hooded'],
    ['Fighter / Wizard', 'hero-knight'],
  ])('%s → %s', (cls, id) => {
    expect(figureForClass(cls)).toBe(id);
  });

  it('unknown or missing classes stay flat; a chosen figure or flat token wins', () => {
    expect(figureForClass(null)).toBeNull();
    expect(figureForClass('Artificer')).toBeNull();
    expect(effectiveFigure(null, 'Wren', true, 'Barbarian')).toBe('hero-barbarian');
    expect(effectiveFigure('hero-mage', 'Wren', true, 'Barbarian')).toBe('hero-mage');
    expect(effectiveFigure('none', 'Wren', true, 'Barbarian')).toBeNull();
    // A monster never uses a class.
    expect(effectiveFigure(null, 'Goblin', false, 'Barbarian')).toBe('enemy-goblin');
  });
});
