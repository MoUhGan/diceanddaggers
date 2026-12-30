'use client';

import { Icon } from '../ui/icon';
import {
  checkBuild,
  deriveSheet,
  conditionalDamageLabel,
  monsterActions,
  monsterActionTargeting,
  offhandRefusal,
  rageDamage,
  rageUses,
  secondWindUses,
  spellEffect,
  spellTargeting,
  trueStrike,
  weaponTargeting,
  type BonusFeature,
  type CharacterBuild,
  type DerivedSheet,
  type LevelEntry,
  type MonsterDef,
  type SpellDef,
  type Targeting,
} from '@vtt/game-engine';
import { CharacterListResponse, type CharacterSheet, type RollEntry } from '@vtt/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { callGameApi } from '../../lib/game-api';
import { CharacterHover, HoverCard } from '../characters/character-card';
import { canUse, EconomyPips, type Economy, type EconomyKind } from './economy';
import { MonsterCard } from './monster-card';
import { SlidingPill } from '../ui/sliding-pill';
import { DiceLine, type DiceRoll } from '../dice/dice-line';
import { ActionTip, spellTip, type ActionTipInfo } from './action-tip';

/**
 * The turn panel (owner decision 2026-11-18, combat Phase C): one bar under the map for
 * whoever's turn it is. Pick what to do first (an attack, a spell, a monster action, Dodge,
 * Disengage, Help, Dash); then click a target on the map (valid ones light up) or place an
 * area. The server resolves it (Phase B). Everyone else sees whose turn it is.
 */

export type MenuActor =
  | { kind: 'pc'; name: string; actorId: string | null }
  | { kind: 'monster'; name: string; monster: MonsterDef; tokenId: string | null };
export type MenuUse =
  | { kind: 'weapon'; name: string; offhand?: boolean }
  | { kind: 'spell'; id: string; weapon?: string }
  | { kind: 'monster'; name: string };
export type Edge = 'normal' | 'adv' | 'dis';
export type Cover = 'none' | 'half' | 'three-quarters';
/** An action picked in the panel, waiting for its target. */
export type Choice = {
  use: MenuUse;
  label: string;
  targeting: Targeting;
  edge: Edge;
  secret: boolean;
  /** The target's cover (SRD): +2 / +5 to AC and Dexterity saves. */
  cover: Cover;
  /** Healing: aim at allies. */
  heal: boolean;
  /** What is rolled, for the roll screen: the d20 to hit first, else the damage or healing. */
  rolls?: {
    /** Null when nobody rolls to hit (Magic Missile, a saving throw). */
    toHit: number | null;
    /** "DC 13 Dexterity": the target rolls to resist. */
    save?: string | undefined;
    /** Damage or healing dice, e.g. "1d6+3"; '' for none. */
    dice: string;
  };
  /** Its short card, shown on hovering its name while choosing a target (owner request 2026-12-02). */
  tip?: ActionTipInfo | undefined;
};

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const PANEL_POS = 'vtt.turnPanelPos';
/** Per-viewer: skip the "you still have…" check when ending a turn. */
const SKIP_END_CHECK = 'vtt.skipEndTurnCheck';
const readSkip = () => {
  try {
    return localStorage.getItem(SKIP_END_CHECK) === '1';
  } catch {
    return false;
  }
};
/** "5 ft, or thrown 20 ft (60 ft with disadvantage)". */
function rangeText(t: Targeting | null): string {
  if (!t?.rangeFt) return '5 ft';
  if (!t.longFt) return `${t.rangeFt} ft`;
  const far = `${t.rangeFt} ft (${t.longFt} ft with disadvantage)`;
  return t.reachFt ? `${t.reachFt} ft, or thrown ${far}` : far;
}
/** A feature you use AS a Bonus Action (not one that rides along with another one). */
const isBonusFeature = (summary: string) =>
  /\bbonus action\b/i.test(summary) &&
  !/^(when you take|as part of|whenever you activate)/i.test(summary.trim());
const short = (t: string, n = 70) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
/** "a", "a and b", "a, b and c". */
const joinAnd = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/** How many rolls this creature made (none yet = a fresh turn). */
function rollCount(rolls: readonly RollEntry[], name: string): number {
  return rolls.filter((r) => r.reason.startsWith(`${name}:`)).length;
}

function spellCost(s: SpellDef): EconomyKind {
  if (/^bonus action/i.test(s.castingTime)) return 'bonus';
  if (/^reaction/i.test(s.castingTime)) return 'reaction';
  return 'action';
}
function monsterCost(section: string, isAttack: boolean): EconomyKind | null {
  if (section === 'bonus') return 'bonus';
  if (section === 'reaction') return 'reaction';
  if (section === 'legendary') return null;
  return isAttack ? 'attack' : 'action';
}

export function useMyCharacter(campaignId: string, refreshKey: unknown, enabled: boolean) {
  const [sheet, setSheet] = useState<CharacterSheet | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/actors?kind=pc`)
      .then(({ json }) => {
        if (!live) return;
        const mine = CharacterListResponse.parse(json)
          .data.flatMap((e) => (e.view === 'full' ? [e.sheet] : []))
          .filter((s) => s.isSelected && s.status !== 'retired');
        setSheet(mine[0] ?? null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [campaignId, refreshKey, enabled]);
  const d: DerivedSheet | null = useMemo(() => {
    const b = sheet?.build as CharacterBuild | null | undefined;
    if (!b) return null;
    try {
      const problems = checkBuild(b).filter(
        (p) => !['cantrips', 'spells', 'spellbook', 'magicInitiate'].includes(p.field),
      );
      return problems.length ? null : deriveSheet(b, (sheet?.levels ?? []) as LevelEntry[]);
    } catch {
      return null;
    }
  }, [sheet]);
  return { sheet, d, setSheet };
}

type Chip = {
  key: string;
  icon: string;
  name: string;
  detail: string;
  /** The dice it rolls, drawn as little dice (owner request 2026-12-30). */
  dice?: DiceRoll[];
  cost: EconomyKind | null;
  choice: Omit<Choice, 'edge' | 'secret' | 'cover'>;
  disabledWhy?: string | undefined;
  /** A feature with no automatic effect: using it marks the bonus action as used. */
  feature?: boolean;
  /** A feature that takes effect on its own (Second Wind heals, Rage starts…). */
  effect?: BonusFeature;
  /** What it does, shown on hover (owner request 2026-11-20). */
  tip?: ActionTipInfo;
};
/** "1d6+3 Slashing" → the dice and what they are for. */
const damageRoll = (text: string): DiceRoll => {
  const i = text.indexOf(' ');
  return i < 0
    ? { dice: text, label: 'damage' }
    : { dice: text.slice(0, i), label: text.slice(i + 1) };
};
const toHitRoll = (bonus: number): DiceRoll => ({
  dice: `1d20${bonus ? signed(bonus) : ''}`,
  label: 'to hit',
});
/** Rolling with Advantage or Disadvantage takes two d20s. */
const withEdge = (r: DiceRoll, edge: Edge): DiceRoll =>
  r.label === 'to hit' && edge !== 'normal' ? { ...r, dice: r.dice.replace('1d20', '2d20') } : r;
type Tab = 'attacks' | 'spells' | 'bonus' | 'actions';

export function TurnPanel({
  campaignId,
  refreshKey,
  actor,
  economy,
  rolls,
  choosing,
  movementLeftFt,
  onChoose,
  onStandard,
  onDash,
  onEndTurn,
  onSpend,
  onUndo,
  onRestore,
  hp,
  deathSaves,
  onDeathSave,
  onClose,
  targets,
  onTargets,
  onFeature,
  offhandAllowed = true,
}: {
  /** False when the DM switched the Light weapon's extra attack off. */
  offhandAllowed?: boolean | undefined;
  /** Close the panel (clicking the creature's name in the turn order brings it back). */
  onClose?: (() => void) | undefined;
  /**
   * Who the waiting action can be used on, as buttons (owner request 2026-11-30): works with
   * no map, or with targets that have no token on it. An area takes several.
   */
  targets?: readonly { id: string; name: string }[] | undefined;
  onTargets?: ((ids: string[]) => void) | undefined;
  /** Use a bonus-action class feature that takes effect (Second Wind, Rage, Cunning Action). */
  onFeature?: ((f: BonusFeature) => void) | undefined;
  /** Its HP (numbers for its owner and the DM). */
  hp: { current: number; max: number; temp: number } | null;
  /** At 0 HP: its death saves, and the button to roll one. */
  deathSaves: { successes: number; failures: number; dc?: number | undefined } | null;
  onDeathSave?: (() => void) | undefined;
  campaignId: string;
  refreshKey: unknown;
  actor: MenuActor;
  economy: Economy;
  rolls: readonly RollEntry[];
  /** The action waiting for a target, if any. */
  choosing: Choice | null;
  movementLeftFt: number | null;
  onChoose: (c: Choice | null) => void;
  onStandard: (kind: 'dodge' | 'disengage' | 'help') => void;
  onDash?: (() => void) | undefined;
  onEndTurn: () => void;
  /** Use part of the turn with no automatic effect (Hide, Use an object, a bonus feature). */
  onSpend?: ((kind: 'action' | 'bonus', note: string) => void) | undefined;
  onUndo?: (() => void) | undefined;
  onRestore?: ((kind: 'action' | 'bonus' | 'reaction') => void) | undefined;
}) {
  const { sheet, d } = useMyCharacter(campaignId, refreshKey, actor.kind === 'pc');
  const [edge, setEdge] = useState<Edge>('normal');
  const [secret, setSecret] = useState(false);
  const [cover, setCover] = useState<Cover>('none');
  const [tab, setTab] = useState<Tab>('attacks');
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [areaPicks, setAreaPicks] = useState<ReadonlySet<string>>(new Set());
  // Where the panel sits (owner feedback 2026-11-18: it must not cover the table). Docked
  // bottom-right by default; dragged anywhere by its handle; remembered in this browser.
  const [pos, setPos] = useState<{ x: number; y: number } | null>(() => {
    try {
      const raw = localStorage.getItem(PANEL_POS);
      const p = raw ? (JSON.parse(raw) as { x: number; y: number }) : null;
      return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
    } catch {
      return null;
    }
  });
  const [collapsed, setCollapsed] = useState(false);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const clamp = (x: number, y: number) => {
    const w = panelRef.current?.offsetWidth ?? 320;
    const h = panelRef.current?.offsetHeight ?? 120;
    return {
      x: Math.max(4, Math.min(window.innerWidth - w - 4, x)),
      y: Math.max(4, Math.min(window.innerHeight - h - 4, y)),
    };
  };
  /**
   * Drag the panel from anywhere that is not a control (owner request 2026-11-20: like the
   * side panel, not only by the grip). A press only becomes a drag after a few pixels, so
   * clicks still click.
   */
  const startDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const t = e.target as Element;
    const onGrip = !!t.closest('.panel-grip');
    if (
      !onGrip &&
      t.closest('button, a, input, select, textarea, label, [role="tab"], [role="radio"]')
    )
      return;
    const box = panelRef.current?.getBoundingClientRect();
    if (!box) return;
    const start = { x: e.clientX, y: e.clientY };
    let moving = false;
    const move = (ev: PointerEvent) => {
      if (!moving && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
      if (!moving) {
        moving = true;
        drag.current = { dx: start.x - box.left, dy: start.y - box.top };
        document.body.classList.add('is-moving-panel');
      }
      ev.preventDefault();
      if (drag.current) setPos(clamp(ev.clientX - drag.current.dx, ev.clientY - drag.current.dy));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      document.body.classList.remove('is-moving-panel');
      if (!moving) return;
      drag.current = null;
      setPos((p) => {
        try {
          if (p) localStorage.setItem(PANEL_POS, JSON.stringify(p));
        } catch {
          // private mode: it just is not remembered
        }
        return p;
      });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const dock = () => {
    setPos(null);
    try {
      localStorage.removeItem(PANEL_POS);
    } catch {
      // nothing remembered
    }
  };

  const chips: Record<'attacks' | 'spells' | 'bonus', Chip[]> = {
    attacks: [],
    spells: [],
    bonus: [],
  };
  if (actor.kind === 'pc' && d) {
    for (const a of d.attacks) {
      chips.attacks.push({
        key: `w:${a.name}`,
        icon: 'swords',
        name: a.name,
        detail: '',
        dice: [toHitRoll(a.bonus), damageRoll(a.damage)],
        cost: 'attack',
        tip: {
          title: a.name,
          kind: 'Weapon attack',
          facts: [
            ['To hit', signed(a.bonus)],
            ['Damage', a.damage],
            ['Range', rangeText(weaponTargeting(a.name))],
          ],
        },
        choice: {
          use: { kind: 'weapon', name: a.name },
          label: a.name,
          targeting: weaponTargeting(a.name) ?? { rangeFt: 5 },
          heal: false,
          rolls: { toHit: a.bonus, dice: damageRoll(a.damage).dice },
        },
      });
    }
    for (const s of [...d.spells.cantrips, ...d.spells.prepared, ...d.spells.arcanum]) {
      if (s.id === 'true-strike') {
        // An attack with a weapon you carry: one button for each.
        for (const a of d.attacks) {
          const hit = trueStrike(d, a.name);
          if (!hit) continue;
          const damage = hit.damage.map((x) => `${x.dice} ${x.type}`).join(' + ');
          chips.spells.push({
            key: `s:${s.id}:${a.name}`,
            icon: 'swords',
            name: `${s.name} (${a.name})`,
            detail: 'cantrip',
            dice: [
              toHitRoll(hit.toHit),
              ...hit.damage.map((x) => ({ dice: x.dice, label: x.type })),
            ],
            cost: 'action',
            tip: spellTip(
              s,
              `Attacks with your ${a.name}: ${signed(hit.toHit)} to hit, ${damage}.`,
            ),
            choice: {
              use: { kind: 'spell', id: s.id, weapon: a.name },
              label: `${s.name} (${a.name})`,
              targeting: weaponTargeting(a.name) ?? { rangeFt: 5 },
              heal: false,
              rolls: { toHit: hit.toHit, dice: hit.damage.map((x) => x.dice).join('+') },
            },
          });
        }
        continue;
      }
      const fx = spellEffect(s, d.level);
      const sc = d.spellcasting;
      const toHit = fx.attack && sc ? sc.attackBonus : null;
      const save = !fx.attack && fx.save && sc ? `DC ${sc.saveDc} ${fx.save}` : undefined;
      const healMod = fx.heal?.addModifier && sc ? sc.attackBonus - d.proficiencyBonus : 0;
      const rolled = fx.heal
        ? `${fx.heal.dice}${healMod ? signed(healMod) : ''}`
        : (fx.damage?.dice ?? '');
      const left =
        s.level > 0
          ? (d.spellcasting?.slotsByLevel[s.level - 1] ?? 0) -
            (sheet?.resources.slotsUsed[s.level - 1] ?? 0)
          : null;
      chips.spells.push({
        key: `s:${s.id}`,
        icon: fx.heal ? 'heal' : 'sparkle',
        name: s.name,
        detail: `${s.level === 0 ? 'cantrip' : `L${s.level} · ${left ?? 0} left`}${save ? ` · they save: ${save}` : ''}`,
        dice: [
          ...(toHit !== null ? [toHitRoll(toHit)] : []),
          ...(rolled
            ? [{ dice: rolled, label: fx.heal ? 'healing' : (fx.damage?.type ?? '') }]
            : []),
        ],
        cost: spellCost(s),
        tip: spellTip(
          s,
          fx.damage
            ? `Deals ${fx.damage.dice} ${fx.damage.type} damage.`
            : fx.heal
              ? `Heals ${fx.heal.dice}.`
              : undefined,
        ),
        choice: {
          use: { kind: 'spell', id: s.id },
          label: s.name,
          targeting: spellTargeting(s),
          heal: !!fx.heal,
          rolls: { toHit, save, dice: rolled },
        },
        disabledWhy: left !== null && left <= 0 ? 'No slots of this level left' : undefined,
      });
    }
  }
  if (actor.kind === 'monster') {
    for (const a of monsterActions(actor.monster).filter(
      (x) => x.toHit !== null || x.damage.length > 0 || x.save,
    )) {
      chips.attacks.push({
        key: `m:${a.name}`,
        icon: a.toHit !== null ? 'swords' : 'sparkle',
        name: a.name,
        detail: [
          a.toHit === null && a.save ? `they save: DC ${a.save.dc} ${a.save.ability}` : '',
          conditionalDamageLabel(a).trim(),
          a.section !== 'action' ? a.section : '',
        ]
          .filter(Boolean)
          .join(' · '),
        dice: [
          ...(a.toHit !== null ? [toHitRoll(a.toHit)] : []),
          ...a.damage.map((x) => ({ dice: x.dice, label: x.type })),
        ],
        cost: monsterCost(a.section, a.toHit !== null),
        tip: {
          title: a.name,
          kind:
            a.section === 'action'
              ? 'Action'
              : a.section.charAt(0).toUpperCase() + a.section.slice(1),
          text: a.text,
        },
        choice: {
          use: { kind: 'monster', name: a.name },
          label: `${actor.name}: ${a.name}`,
          targeting: monsterActionTargeting(a.text) ?? { rangeFt: 5 },
          heal: false,
          rolls: {
            toHit: a.toHit,
            save: a.toHit === null && a.save ? `DC ${a.save.dc} ${a.save.ability}` : undefined,
            dice: a.damage.map((x) => x.dice).join('+'),
          },
        },
      });
    }
  }
  // Everything this creature can do with its Bonus Action (owner request 2026-11-20): bonus
  // spells and monster bonus actions (also in their own tabs) and class / species features.
  chips.bonus = [...chips.attacks, ...chips.spells].filter((c) => c.cost === 'bonus');
  if (actor.kind === 'pc' && d) {
    // The Light weapon's extra attack (SRD 5.2.1, owner request 2026-11-30): a Bonus Action
    // after attacking with a Light weapon, with a different one; no positive modifier to damage.
    for (const a of offhandAllowed ? d.attacks.filter((x) => x.offhandDamage) : []) {
      const why = offhandRefusal(economy.log, d.attacks, a);
      chips.bonus.push({
        key: `o:${a.name}`,
        icon: 'sword',
        name: `${a.name} (off-hand)`,
        detail: '',
        dice: [toHitRoll(a.bonus), damageRoll(a.offhandDamage ?? '')],
        cost: 'bonus',
        tip: {
          title: `${a.name} (off-hand)`,
          kind: 'Bonus action · Light weapon',
          facts: [
            ['To hit', signed(a.bonus)],
            ['Damage', a.offhandDamage ?? ''],
            ['Range', rangeText(weaponTargeting(a.name))],
          ],
          effect:
            'After you attack with a Light weapon, one extra attack with a different Light weapon. Your ability modifier is not added to its damage (unless it is negative).',
        },
        choice: {
          use: { kind: 'weapon', name: a.name, offhand: true },
          label: `${a.name} (off-hand)`,
          targeting: weaponTargeting(a.name) ?? { rangeFt: 5 },
          heal: false,
          rolls: { toHit: a.bonus, dice: damageRoll(a.offhandDamage ?? '').dice },
        },
        disabledWhy: why ?? undefined,
      });
    }
  }
  if (actor.kind === 'pc' && d) {
    // Features that take effect on their own (owner request 2026-11-30).
    const left = (name: string, max: number) => {
      const t = sheet?.resources.trackers.find((k) => k.name.toLowerCase() === name.toLowerCase());
      return t ? t.max - t.used : max;
    };
    const auto: {
      feature: BonusFeature;
      icon: string;
      name: string;
      detail: string;
      max: number;
    }[] = [];
    const has = (n: string) => d.features.some((x) => x.name === n);
    if (has('Second Wind'))
      auto.push({
        feature: 'second-wind',
        icon: 'heart',
        name: 'Second Wind',
        detail: `heal 1d10+${d.level}`,
        max: secondWindUses(d.level),
      });
    if (has('Rage'))
      auto.push({
        feature: 'rage',
        icon: 'angry',
        name: 'Rage',
        detail: `+${rageDamage(d.level)} damage, resist B/P/S`,
        max: rageUses(d.level),
      });
    if (has('Cunning Action')) {
      auto.push({
        feature: 'cunning-dash',
        icon: 'wind',
        name: 'Dash',
        detail: 'Cunning Action: double move',
        max: 0,
      });
      auto.push({
        feature: 'cunning-disengage',
        icon: 'rabbit',
        name: 'Disengage',
        detail: 'Cunning Action: no opportunity attacks',
        max: 0,
      });
      auto.push({
        feature: 'cunning-hide',
        icon: 'eye-off',
        name: 'Hide',
        detail: 'Cunning Action: try to hide',
        max: 0,
      });
    }
    for (const a of auto) {
      const n = a.max ? left(a.feature === 'rage' ? 'Rage' : 'Second Wind', a.max) : null;
      chips.bonus.push({
        key: `b:${a.feature}`,
        icon: a.icon,
        name: a.name,
        detail: n !== null ? `${a.detail} · ${n} left` : a.detail,
        cost: 'bonus',
        effect: a.feature,
        choice: {
          use: { kind: 'weapon', name: a.name },
          label: a.name,
          targeting: { rangeFt: 0 },
          heal: false,
        },
        disabledWhy: n !== null && n <= 0 ? 'No uses left. Rest to get them back.' : undefined,
      });
    }
    // SRD 5.2.1 (2024 rules, owner confirmed 2026-12-16): drinking or giving a potion is a
    // Bonus Action, not "Use an object". Healing is applied from the sheet as before.
    chips.bonus.push({
      key: 'b:potion',
      icon: 'flask',
      name: 'Drink a potion',
      detail: 'drink one, or give one to a creature next to you',
      cost: 'bonus',
      feature: true,
      tip: {
        title: 'Drink a potion',
        kind: 'Bonus action',
        text: 'Drink a potion, or give one to a creature within 5 feet.',
        effect:
          'Marks your bonus action as used. Take the potion from your backpack and apply its effect (healing from your sheet), or ask the DM.',
      },
      choice: {
        use: { kind: 'weapon', name: 'Drink a potion' },
        label: 'Drink a potion',
        targeting: { rangeFt: 0 },
        heal: false,
      },
    });
    const handled = new Set(['Second Wind', 'Rage', 'Cunning Action']);
    for (const f of d.features.filter((x) => isBonusFeature(x.summary) && !handled.has(x.name))) {
      chips.bonus.push({
        key: `f:${f.name}`,
        icon: 'zap',
        name: f.name,
        detail: short(f.summary),
        cost: 'bonus',
        feature: true,
        tip: {
          title: f.name,
          kind: `Bonus action · ${f.source}`,
          text: f.summary,
          effect:
            'Using it marks your bonus action as used. Apply the effect from your sheet, or ask the DM.',
        },
        choice: {
          use: { kind: 'weapon', name: f.name },
          label: f.name,
          targeting: { rangeFt: 0 },
          heal: false,
        },
      });
    }
  }
  const tabs = (['attacks', 'spells', 'bonus', 'actions'] as const).filter(
    (t) => t === 'actions' || chips[t].length > 0,
  );
  // Only what can be used now counts as "a bonus action left" (an off-hand attack waits for
  // a Light-weapon attack first).
  // The potion is always there, so it does not count as a bonus action "left" to remind about.
  const bonusNames = chips.bonus
    .filter((c) => !c.disabledWhy && c.key !== 'b:potion')
    .map((c) => c.name);

  // ---- What is left of the turn, in plain words (checklist + coach line) ----
  const moveLeft = movementLeftFt ?? 0;
  const canMove = movementLeftFt !== null && moveLeft > 0;
  const actionLeft = !economy.actionUsed;
  const attacksLeft = economy.actionUsed && economy.attacksLeft > 0 ? economy.attacksLeft : 0;
  const bonusLeft = !economy.bonusUsed && bonusNames.length > 0;
  const leftParts = [
    canMove ? `${moveLeft} ft of movement` : null,
    actionLeft
      ? 'your action'
      : attacksLeft
        ? `${attacksLeft} more attack${attacksLeft > 1 ? 's' : ''}`
        : null,
    bonusLeft ? `a bonus action (${short(joinAnd(bonusNames.slice(0, 2)), 40)})` : null,
  ].filter((x): x is string => x !== null);
  const freshTurn = actionLeft && !economy.bonusUsed && rollCount(rolls, actor.name) === 0;
  const coach: { tone: 'start' | 'more' | 'done'; text: string } | null = deathSaves
    ? null
    : leftParts.length === 0
      ? { tone: 'done', text: "That's everything for this turn. Press End turn." }
      : freshTurn
        ? {
            tone: 'start',
            text: `${actor.kind === 'pc' ? 'Your turn! You' : `${actor.name}'s turn: it`} can move, take one action${bonusNames.length ? ' and a bonus action' : ''}, in any order.`,
          }
        : { tone: 'more', text: `Still your turn: you have ${joinAnd(leftParts)} left.` };
  const endTurn = () => {
    if (leftParts.length > 0 && !deathSaves && !readSkip()) setConfirmEnd(true);
    else onEndTurn();
  };
  const shown = tabs.includes(tab) ? tab : (tabs[0] ?? 'actions');

  // The last few results of this turn's actions.
  const recent = rolls.filter((r) => r.reason.includes(actor.name)).slice(0, 3);

  return (
    <div
      ref={panelRef}
      className={`turn-panel${collapsed ? ' collapsed' : ''}`}
      role="region"
      aria-label={`${actor.name}'s turn`}
      style={pos ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' } : undefined}
      onPointerDown={startDrag}
    >
      {onClose && (
        <button
          type="button"
          className="panel-close"
          aria-label="Close the turn panel"
          title="Close (click the name in the turn order to bring it back)"
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      )}
      <div className="turn-panel-top">
        <button
          type="button"
          className="panel-grip"
          title="Drag to move (double-click to dock bottom-right)"
          aria-label="Move the turn panel"
          onDoubleClick={dock}
        >
          <Icon name="grip" />
        </button>
        {actor.kind === 'pc' && sheet ? (
          <CharacterHover
            campaignId={campaignId}
            c={{
              name: sheet.name,
              playedBy: sheet.ownerDisplayName,
              classLabel: sheet.classLabel,
              portraitAssetId: sheet.portraitAssetId,
              healthBand:
                sheet.hpCurrent <= 0
                  ? 'down'
                  : sheet.hpCurrent < sheet.hpMax / 2
                    ? 'wounded'
                    : 'healthy',
              stats: {
                level: sheet.level,
                speciesLabel: sheet.speciesLabel,
                armorClass: sheet.armorClass,
                speed: sheet.speed,
                abilityScores: sheet.abilityScores,
                build: sheet.build,
                levels: sheet.levels,
              },
            }}
          >
            <strong className="turn-panel-name">{actor.name}</strong>
          </CharacterHover>
        ) : actor.kind === 'monster' ? (
          <HoverCard
            label={`${actor.name}: stat block`}
            width={340}
            card={<MonsterCard m={actor.monster} name={actor.name} hp={hp} />}
          >
            <strong className="turn-panel-name">{actor.name}</strong>
          </HoverCard>
        ) : (
          <strong className="turn-panel-name">{actor.name}</strong>
        )}
        {hp && (
          <span
            className={`panel-hp${hp.current <= 0 ? ' down' : hp.current <= hp.max / 2 ? ' low' : ''}`}
            title={`${hp.current} of ${hp.max} HP${hp.temp ? `, ${hp.temp} temporary` : ''}`}
          >
            <Icon name="heart" /> {hp.current}/{hp.max}
            {hp.temp > 0 && <span className="temp-hp">+{hp.temp}</span>}
          </span>
        )}
        <button
          type="button"
          className="panel-collapse"
          aria-label={collapsed ? 'Show the turn panel' : 'Shrink the turn panel'}
          title={collapsed ? 'Show' : 'Shrink'}
          onClick={() => setCollapsed((c) => !c)}
        >
          <Icon name={collapsed ? 'chevron-up' : 'chevron-down'} />
        </button>
        <EconomyPips e={economy} onRestore={onRestore} />
        {movementLeftFt !== null && (
          <span className="small muted">
            <Icon name="footprints" /> {movementLeftFt} ft
          </span>
        )}
        <span className="seg" role="radiogroup" aria-label="Roll with">
          <SlidingPill />
          {(['normal', 'adv', 'dis'] as const).map((e) => (
            <button
              key={e}
              type="button"
              role="radio"
              aria-checked={edge === e}
              className={edge === e ? 'on' : ''}
              onClick={() => setEdge(e)}
            >
              {e === 'normal' ? 'Normal' : e === 'adv' ? 'Adv' : 'Dis'}
            </button>
          ))}
        </span>
        <select
          className="cover-pick"
          value={cover}
          aria-label="Target's cover"
          title="The target's cover: +2 / +5 to its AC and Dexterity saves"
          onChange={(e) => setCover(e.target.value as Cover)}
        >
          <option value="none">No cover</option>
          <option value="half">½ cover +2</option>
          <option value="three-quarters">¾ cover +5</option>
        </select>
        {actor.kind === 'monster' && (
          <label className={`crit-toggle${secret ? ' on' : ''}`} title="Only the DM sees the rolls">
            <input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} />{' '}
            Secret
          </label>
        )}
        <span className="turn-panel-end">
          {onUndo && (
            <button type="button" onClick={onUndo} title="Put back the HP from the last action">
              <Icon name="undo" /> Undo
            </button>
          )}
          <button
            type="button"
            className={`tray-roll${coach?.tone === 'done' ? ' end-ready' : ''}`}
            onClick={endTurn}
          >
            <Icon name="skip-forward" /> End turn
          </button>
        </span>
      </div>

      {!collapsed && confirmEnd && (
        <div className="end-check" role="alertdialog" aria-label="End your turn?">
          <span>
            You still have <strong>{joinAnd(leftParts)}</strong>. End your turn anyway?
          </span>
          <span className="row">
            <button
              type="button"
              className="primary"
              onClick={() => {
                setConfirmEnd(false);
                onEndTurn();
              }}
            >
              End turn
            </button>
            <button type="button" onClick={() => setConfirmEnd(false)}>
              Keep going
            </button>
            <button
              type="button"
              className="link-button small"
              onClick={() => {
                try {
                  localStorage.setItem(SKIP_END_CHECK, '1');
                } catch {
                  // not remembered
                }
                setConfirmEnd(false);
                onEndTurn();
              }}
            >
              Don&apos;t ask again
            </button>
          </span>
        </div>
      )}
      {!collapsed && !deathSaves && (
        <div className="turn-checklist" aria-label="What is left of this turn">
          {movementLeftFt !== null && (
            <span
              className={`turn-tile${canMove ? '' : ' used'}`}
              title="Drag your token on the map: the green area is how far you can go"
            >
              <span className="turn-tile-head">
                <Icon name="footprints" /> Move
              </span>
              <span className="turn-tile-body">
                {canMove ? (
                  `${moveLeft} ft left`
                ) : (
                  <>
                    <Icon name="check" /> Used up
                  </>
                )}
              </span>
            </span>
          )}
          <button
            type="button"
            className={`turn-tile${actionLeft || attacksLeft ? '' : ' used'}`}
            onClick={() => setTab(tabs.includes('attacks') ? 'attacks' : 'actions')}
            title="Your one action this turn: attack, cast a spell, Dash, Dodge, Help…"
          >
            <span className="turn-tile-head">
              <Icon name="swords" /> Action
            </span>
            <span className="turn-tile-body">
              {actionLeft ? (
                'Attack, spell, Dash…'
              ) : attacksLeft ? (
                `${attacksLeft} attack${attacksLeft > 1 ? 's' : ''} left`
              ) : (
                <>
                  <Icon name="check" /> Done
                </>
              )}
            </span>
          </button>
          <button
            type="button"
            className={`turn-tile${bonusLeft ? '' : ' used'}`}
            onClick={() => {
              if (bonusNames.length) setTab('bonus');
            }}
            title={
              bonusNames.length
                ? `Your bonus action: ${joinAnd(bonusNames)}`
                : 'Some classes and spells give bonus actions; you have none right now'
            }
          >
            <span className="turn-tile-head">
              <Icon name="zap" /> Bonus
            </span>
            <span className="turn-tile-body">
              {economy.bonusUsed ? (
                <>
                  <Icon name="check" /> Done
                </>
              ) : bonusNames.length ? (
                short(joinAnd(bonusNames.slice(0, 2)), 28)
              ) : (
                'None (normal)'
              )}
            </span>
          </button>
          <span
            className={`turn-tile turn-tile-small${economy.reactionUsed ? ' used' : ''}`}
            title="Once before your next turn, even on someone else's turn (e.g. an opportunity attack)"
          >
            <span className="turn-tile-head">
              <Icon name="reaction" /> Reaction
            </span>
            <span className="turn-tile-body">
              {economy.reactionUsed ? (
                <>
                  <Icon name="check" /> Used
                </>
              ) : (
                'Ready'
              )}
            </span>
          </span>
        </div>
      )}
      {!collapsed && coach && !confirmEnd && (
        <p className={`turn-coach turn-coach-${coach.tone}`} role="status">
          {coach.text}
        </p>
      )}

      {!collapsed && deathSaves && deathSaves.successes < 3 && deathSaves.failures < 3 ? (
        <div className="panel-dying" role="status">
          <span>
            <strong>{actor.name} is dying.</strong> Roll a death saving throw: {deathSaves.dc ?? 10}
            + succeeds, a 20 brings you back with 1 HP, a 1 counts as two failures.
            {deathSaves.successes === 2 && ' One more success and you are stable.'}
            {deathSaves.failures === 2 && ' One more failure and you die.'}
          </span>
          <span className="panel-dying-pips">
            <Icon name="check" />{' '}
            {[0, 1, 2].map((i) => (
              <span key={`s${i}`} className={`pip ok${i < deathSaves.successes ? ' on' : ''}`} />
            ))}{' '}
            <Icon name="x" />{' '}
            {[0, 1, 2].map((i) => (
              <span key={`f${i}`} className={`pip bad${i < deathSaves.failures ? ' on' : ''}`} />
            ))}
          </span>
          {onDeathSave && (
            <button type="button" className="tray-roll" onClick={onDeathSave}>
              <Icon name="dice" /> Roll death save
            </button>
          )}
        </div>
      ) : collapsed ? null : choosing ? (
        <div className="turn-panel-choosing" role="status">
          <Icon name="crosshair" />{' '}
          {choosing.tip ? (
            <ActionTip info={choosing.tip}>
              <strong className="has-tip">{choosing.label}</strong>
            </ActionTip>
          ) : (
            <strong>{choosing.label}</strong>
          )}
          :{' '}
          {choosing.targeting.area
            ? `place the ${choosing.targeting.area.feet}-ft ${choosing.targeting.area.shape} and click`
            : choosing.heal
              ? 'click who to heal'
              : 'click a target (lit up in range)'}
          <button type="button" className="link-button small" onClick={() => onChoose(null)}>
            Cancel
          </button>
          {onTargets && targets && (
            <div className="turn-panel-targets" role="group" aria-label="Targets">
              {targets.length === 0 ? (
                <span className="muted small">No one in range.</span>
              ) : choosing.targeting.area ? (
                <>
                  <span className="muted small">or tick who is caught in it:</span>
                  {targets.map((t) => (
                    <label key={t.id} className="target-chip">
                      <input
                        type="checkbox"
                        checked={areaPicks.has(t.id)}
                        onChange={(e) =>
                          setAreaPicks((was) => {
                            const next = new Set(was);
                            if (e.target.checked) next.add(t.id);
                            else next.delete(t.id);
                            return next;
                          })
                        }
                      />
                      {t.name}
                    </label>
                  ))}
                  <button
                    type="button"
                    className="primary small"
                    disabled={areaPicks.size === 0}
                    onClick={() => {
                      onTargets([...areaPicks]);
                      setAreaPicks(new Set());
                    }}
                  >
                    <Icon name="dice" /> Roll
                  </button>
                </>
              ) : (
                <>
                  <span className="muted small">or pick:</span>
                  {targets.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className="target-chip"
                      onClick={() => onTargets([t.id])}
                    >
                      <Icon name="crosshair" /> {t.name}
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="turn-panel-tabs" role="tablist" aria-label="What to do">
            <SlidingPill />
            {tabs.map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={shown === t}
                className={shown === t ? 'on' : ''}
                onClick={() => setTab(t)}
              >
                {t === 'attacks' ? (
                  'Attacks'
                ) : t === 'spells' ? (
                  'Spells'
                ) : t === 'bonus' ? (
                  <>
                    <Icon name="zap" /> Bonus
                  </>
                ) : (
                  'Actions'
                )}
              </button>
            ))}
          </div>
          <div className="turn-panel-chips">
            {shown !== 'actions' &&
              chips[shown].map((c) => {
                const blocked =
                  c.disabledWhy ??
                  (c.cost && !canUse(economy, c.cost)
                    ? `${c.cost === 'attack' ? 'No attacks' : `No ${c.cost}`} left this turn`
                    : undefined);
                const chip = (
                  <button
                    key={c.key}
                    type="button"
                    className="action-chip"
                    disabled={!!blocked}
                    title={
                      blocked ??
                      (c.tip
                        ? undefined
                        : c.feature
                          ? `${c.name}: uses your bonus action (apply its effect from your sheet, or ask the DM)`
                          : `${c.name}: choose, then click a target`)
                    }
                    onClick={() =>
                      c.effect
                        ? onFeature?.(c.effect)
                        : c.feature
                          ? onSpend?.('bonus', c.name)
                          : onChoose({ ...c.choice, tip: c.tip, edge, secret, cover })
                    }
                  >
                    <span className="chip-icon" aria-hidden="true">
                      <Icon name={c.icon} />
                    </span>
                    <span className="chip-text">
                      {/* The short card shows only while the mouse is on the name. */}
                      {c.tip ? (
                        <ActionTip info={c.tip}>
                          <strong className="has-tip">{c.name}</strong>
                        </ActionTip>
                      ) : (
                        <strong>{c.name}</strong>
                      )}
                      {!!c.dice?.length && (
                        <DiceLine rolls={c.dice.map((r) => withEdge(r, edge))} />
                      )}
                      {c.detail && <small>{c.detail}</small>}
                    </span>
                  </button>
                );
                return chip;
              })}
            {shown === 'actions' && (
              <>
                {onDash && (
                  <button
                    type="button"
                    className="action-chip"
                    onClick={onDash}
                    disabled={!canUse(economy, 'action')}
                  >
                    <span className="chip-icon">
                      <Icon name="wind" />
                    </span>
                    <span className="chip-text">
                      <strong>Dash</strong>
                      <small>double your movement</small>
                    </span>
                  </button>
                )}
                {(
                  [
                    ['dodge', 'shield', 'Dodge', 'attacks on you have disadvantage'],
                    ['disengage', 'rabbit', 'Disengage', 'no opportunity attacks'],
                    ['help', 'handshake', 'Help', 'give an ally advantage'],
                  ] as const
                ).map(([k, icon, name, detail]) => (
                  <button
                    key={k}
                    type="button"
                    className="action-chip"
                    disabled={!canUse(economy, 'action')}
                    onClick={() => onStandard(k)}
                  >
                    <span className="chip-icon">
                      <Icon name={icon} />
                    </span>
                    <span className="chip-text">
                      <strong>{name}</strong>
                      <small>{detail}</small>
                    </span>
                  </button>
                ))}
                {onSpend &&
                  (
                    [
                      ['Hide', 'eye-off', 'try to stay unseen (roll Stealth)'],
                      ['Use an object', 'flask', 'open a door, pull a lever, grab an item'],
                    ] as const
                  ).map(([name, icon, detail]) => (
                    <button
                      key={name}
                      type="button"
                      className="action-chip"
                      disabled={!canUse(economy, 'action')}
                      onClick={() => onSpend('action', name)}
                    >
                      <span className="chip-icon">
                        <Icon name={icon} />
                      </span>
                      <span className="chip-text">
                        <strong>{name}</strong>
                        <small>{detail}</small>
                      </span>
                    </button>
                  ))}
              </>
            )}
            {actor.kind === 'pc' && !d && (
              <p className="muted small">
                {sheet === null
                  ? 'Loading your character…'
                  : 'Build this character in the builder for one-click attacks.'}
              </p>
            )}
          </div>
        </>
      )}
      {!collapsed && recent.length > 0 && (
        <ul className="turn-panel-results" aria-label="Latest results">
          {recent.map((r) => (
            <li key={r.id}>
              <span>{r.reason}</span> <strong>{r.total}</strong>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
