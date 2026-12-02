import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LogText } from './log-line';

const html = (text: string, colors: [string, string][]) =>
  renderToStaticMarkup(createElement(LogText, { text, colors: new Map(colors) }));

describe('battle lines in the chat', () => {
  it('colours each name in its own colour and the damage red', () => {
    const out = html('Wren hits Goblin A with Longsword for 9 slashing damage.', [
      ['Wren', '#22c55e'],
      ['Goblin A', '#c084fc'],
    ]);
    expect(out).toContain('<strong class="log-name" style="color:#22c55e">Wren</strong>');
    expect(out).toContain('<strong class="log-name" style="color:#c084fc">Goblin A</strong>');
    expect(out).toContain('<strong class="log-damage">9 slashing damage</strong>');
  });
  it('shows the explanation of halved damage yellow', () => {
    const out = html(
      "gward's Dagger deals 3 piercing damage (rolled 7, halved: Specter resists piercing) to Specter.",
      [
        ['gward', '#22c55e'],
        ['Specter', '#c084fc'],
      ],
    );
    expect(out).toContain('<strong class="log-damage">3 piercing damage</strong>');
    expect(out).toContain(
      '<span class="log-resist">(rolled 7, halved: Specter resists piercing)</span>',
    );
  });
  it('leaves other numbers plain', () => {
    const out = html('Skeleton A hits gward. (rolled 22 vs AC 13)', [['gward', '#22c55e']]);
    expect(out).toContain(
      '(rolled <span class="log-num">22</span> vs AC <span class="log-num">13</span>)',
    );
  });
  it('shows healing green', () => {
    const out = html('Wren regains 5 HP.', [['Wren', '#22c55e']]);
    expect(out).toContain('<strong class="log-heal">regains 5 HP</strong>');
  });
  it('prefers the longest name (Goblin AB over Goblin A)', () => {
    const out = html('Goblin AB falls!', [
      ['Goblin A', '#111111'],
      ['Goblin AB', '#222222'],
    ]);
    expect(out).toContain('<strong class="log-name" style="color:#222222">Goblin AB</strong>');
  });
});
