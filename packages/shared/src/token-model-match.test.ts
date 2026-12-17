import { describe, expect, it } from 'vitest';
import { NO_FIGURE, effectiveFigure, figureForName } from './token-model-match';
import { TOKEN_MODEL_CATALOG } from './token-model-catalog';

describe('figureForName', () => {
  it.each([
    ['Skeleton', 'enemy-skeleton-warrior'],
    ['Skeleton 3', 'enemy-skeleton-warrior'],
    ['Skeletons', 'enemy-skeleton-warrior'],
    ['Skeleton Archer', 'enemy-skeleton-rogue'],
    ['skeletal mage', 'enemy-skeleton-mage'],
    ['Zombie 2', 'enemy-skeleton-minion'],
    ['Goblin', 'enemy-goblin'],
    ['Goblin Boss', 'enemy-goblin'],
    ['Hobgoblin Captain', 'enemy-orc'],
    ['Orc War Chief', 'enemy-orc'],
    ['Young Red Dragon', 'boss-dragon'],
    ['Red Dragon Wyrmling', 'enemy-dragon-wyrmling'],
    ['Kobold', 'enemy-dragon-wyrmling'],
    ['Ogre', 'enemy-blue-demon'],
    ['Troll', 'enemy-blue-demon'],
    ['Wolf', 'enemy-wolf'],
    ['Dire Wolf 2', 'enemy-wolf'],
    ['Giant Spider', 'enemy-spider'],
    ['Rat Swarm', 'enemy-rat'],
    ['Giant Rats', 'enemy-rat'],
    ['Hill Giant', 'enemy-blue-demon'],
    ['Yeti', 'enemy-yeti'],
    ['Owlbear', 'enemy-yeti'],
    ['Imp', 'enemy-shadow-imp'],
    ['Ghost', 'enemy-shadow-imp'],
    ['Bandit', 'hero-rogue'],
    ['Bandit Captain', 'hero-rogue-hooded'],
    ['Cultist', 'hero-rogue'],
    ['Cult Fanatic', 'hero-mage'],
    ['Guard', 'hero-knight'],
    ['Giant Frog', 'enemy-giant-frog'],
    ['Gelatinous Cube', 'enemy-slime'],
    ['Flameskull', 'enemy-skull-bat'],
    ['Stone Golem', 'enemy-crowned-gargoyle'],
    ['Mushroom King', 'boss-mushroom-king'],
    ['Myconid Adult', 'enemy-myconid'],
  ])('%s → %s', (name, id) => {
    expect(figureForName(name)).toBe(id);
  });

  it('names with no figure yet stay flat; words only match whole', () => {
    for (const n of [
      'Mysterious Stranger',
      'Ratline',
      'Wolfsbane Potion',
      'Combat Dummy',
      'Batch',
    ]) {
      expect(figureForName(n), n).toBeNull();
    }
  });

  it('every figure the rules name is in the library', () => {
    const names = [
      'Skeleton',
      'Goblin',
      'Dragon',
      'Imp',
      'Ogre',
      'Guard',
      'Slime',
      'Bat',
      'Wolf',
      'Spider',
      'Rat',
    ];
    for (const n of names) expect(TOKEN_MODEL_CATALOG[figureForName(n) ?? '']).toBeDefined();
  });
});

describe('effectiveFigure', () => {
  it('a chosen figure wins; a flat choice wins; player characters are never matched', () => {
    expect(effectiveFigure('enemy-yeti', 'Goblin', false)).toBe('enemy-yeti');
    expect(effectiveFigure(NO_FIGURE, 'Goblin', false)).toBeNull();
    expect(effectiveFigure(null, 'Goblin', false)).toBe('enemy-goblin');
    expect(effectiveFigure(undefined, 'Goblin', false)).toBe('enemy-goblin');
    expect(effectiveFigure(null, 'Ranger Wren', true)).toBeNull();
    expect(effectiveFigure('hero-ranger', 'Ranger Wren', true)).toBe('hero-ranger');
  });
});
