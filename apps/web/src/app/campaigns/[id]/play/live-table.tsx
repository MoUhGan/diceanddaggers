'use client';

import { PartyReview } from '../../../../features/characters/party-review';
import {
  useCampaignDetail,
  useReviewQueue,
} from '../../../../features/characters/use-review-count';
import { Icon } from '../../../../features/ui/icon';
import { iconImageUrl } from '../../../../features/ui/icon-image';
import {
  cellAt,
  deriveSheet,
  gridDistanceCells,
  tokenGapCells,
  monsterForCombatant,
  sceneGridBounds,
  snapCenter,
  type Cell,
  type CellRect,
  type CharacterBuild,
  type LevelEntry,
  type Point,
} from '@vtt/game-engine';
import type { CharacterSheet } from '@vtt/shared';
import type {
  MapSceneView,
  RenderObject,
  RenderToken,
  AoeTemplate,
  MoveRange,
  RangeRings,
} from '@vtt/map-renderer';
import { templateContains } from '@vtt/map-renderer';
import {
  ActorListResponse,
  AssetAccess,
  FOG_PAINT_RECTS_MAX,
  SceneListResponse,
  TOKEN_SIZE_VALUES,
  type ActorSummary,
  type Scene,
  conditionInfo,
} from '@vtt/shared';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MapBoard, type MapBoardTokens } from '../../../../features/map/map-board';
import {
  useCampaignLive,
  type AnyObject,
  type AnyToken,
  type CommandResult,
  type LiveStatus,
} from '../../../../features/live/use-campaign-live';
import { callGameApi } from '../../../../lib/game-api';
import { AddToMap, LayerLocks, ObjectList, ObjectPanel, toRenderObject } from './map-objects';
import { ChatPanel } from './chat';
import { CombatPanel, type OffFightToken } from './combat';
import { DicePanel } from './dice';
import { FogControls } from './fog';
import { Party } from './party';
import { StoryTab } from './story-tab';
import { CheatSheet } from '../../../../features/characters/cheat-sheet';
import { MySheetButton } from '../../../../features/characters/sheet-modal';
import { DownBanner } from '../../../../features/combat/down-banner';
import { GiftPopup } from '../../../../features/characters/gift-popup';
import { StoryCardPopup } from '../../../../features/story/story-card-popup';
import { WhatsNext } from '../../../../features/story/table-story';
import { KeeperPanel } from '../../../../features/story/keeper-panel';
import { LevelUpCallout } from '../../../../features/characters/level-up-callout';
import { GiveLootButton } from '../../../../features/characters/give-loot';
import { DM_TOKEN_COLOR, useTokenPortraits } from '../../../../features/map/token-portraits';
import { FigurePicker } from '../../../../features/map/token-models/figure-picker';
import { sceneCells, startFor, useSceneStarts } from '../../../../features/map/start-spots';
import { playTock } from '../../../../features/map/table-sounds';
import { startSpot } from '@vtt/shared';
import { useTokenModels } from '../../../../features/map/token-models/use-token-models';
import type { ModelStageStats } from '../../../../features/map/token-models/stage';
import { PartyHealth } from '../../../../features/live/party-health';
import { TabIcon } from '../../../../features/live/tab-icons';
import { useTableLayout } from '../../../../features/live/table-layout';
import { setPlace } from '../../../../features/live/place-store';
import { SlidingPill } from '../../../../features/ui/sliding-pill';
import {
  armDice,
  diceKinds,
  diceWaitOn,
  DiceOverlay,
  fighterColor,
} from '../../../../features/dice/dice-overlay';
import type { DieKind } from '../../../../features/dice/dice3d/shapes';
import type { AimRequest } from '../../../../features/map/aim';
import { EconomyPips } from '../../../../features/combat/economy';
import { RulePrompts } from '../../../../features/combat/rule-prompts';
import { RollRequestCard } from '../../../../features/combat/roll-request';
import { InitiativePrompt } from '../../../../features/combat/initiative-prompt';
import { TurnBanner } from '../../../../features/combat/turn-banner';
import { FateMoments, FightEnd } from '../../../../features/combat/fate';
import { PlayerReactions } from '../../../../features/combat/player-reactions';
import { TurnPanel, type Choice, type MenuActor } from '../../../../features/combat/turn-panel';
import { TurnOrder } from '../../../../features/combat/turn-order';
import { MilestoneControl } from '../../../../features/story/milestone';
import { EnemyTray, type EnemyDrop } from '../../../../features/story/enemy-tray';
import { TokenHoverCard, type HoverInfo } from '../../../../features/map/token-hover-card';

/**
 * The live table (T2.32; tokens T2.34; map objects and layer locks T2.35). Everyone sees
 * the scene in play, its tokens and map objects,
 * each exactly as the server projected them for this viewer. Moves are requests: the token
 * is shown at its new spot at once, then confirmed by the server — or put back with a
 * message if refused. DM controls appear only when the snapshot says `canManageScenes`.
 */

// Party and Chat are one tab (owner request 2026-12-19): who is here on top, the talk below.
const TABLE_TABS = ['party', 'combat', 'dice', 'map', 'story'] as const;
type TableTab = (typeof TABLE_TABS)[number];
const TAB_KEY = 'vtt.table.tab';

const STATUS_TEXT: Record<LiveStatus, string> = {
  connecting: 'Connecting…',
  syncing: 'Catching up…',
  live: 'Live',
  reconnecting: 'Reconnecting…',
  gone: 'Not available',
  'not-ready': 'Not ready yet',
  'signed-out': 'Signed out',
  error: 'Connection problem',
};

const cellText = (p: Point) => {
  const c = cellAt(p);
  return `square ${c.col}, ${c.row}`;
};

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

/**
 * Put MY chosen character on the scene in play (T2.17). Hidden once it is there — the
 * snapshot tells this player which token is theirs, so a reload or reconnect never offers a
 * second one, and the server refuses duplicates anyway.
 */
function PlaceMine({
  character,
  onScene,
  command,
  onDone,
}: {
  character: { id: string; name: string };
  onScene: boolean;
  command: Command;
  onDone: (message: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  if (onScene) return null;
  return (
    <section aria-labelledby="place-mine-heading" data-testid="place-mine">
      <h2 id="place-mine-heading" className="small">
        Your character
      </h2>
      <button
        type="button"
        className="primary"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void command('token.place_own', {}).then((r) => {
            setBusy(false);
            onDone(r.ok ? null : r.message);
          });
        }}
      >
        {busy ? 'Placing…' : `Place ${character.name} on the map`}
      </button>
    </section>
  );
}

/** Whose damage dice this viewer rolls: their own characters; the DM, the monsters. */
function rollsFor(c: { isMine: boolean; pc: unknown }, manage: boolean): boolean {
  return c.isMine || (manage && !c.pc);
}

/** A target's Armor Class for the DM's roll screen, or null when it is not known here. */
function armorOf(
  c: { tokenId: string | null; statBlock?: string | null | undefined; name: string; pc?: unknown },
  tokens: readonly AnyToken[],
  sheets: ReadonlyMap<string, CharacterSheet>,
): number | null {
  const actorId = tokens.find((t) => t.id === c.tokenId)?.actorId;
  const sheet = actorId ? sheets.get(actorId) : undefined;
  if (!sheet) return c.pc ? null : (monsterForCombatant(c.statBlock ?? c.name)?.ac ?? null);
  try {
    const b = sheet.build as CharacterBuild | null | undefined;
    if (b) return deriveSheet(b, (sheet.levels ?? []) as LevelEntry[]).armorClass;
  } catch {
    // an unfinished build: use the number typed on the sheet
  }
  return sheet.armorClass ?? null;
}

export function LiveTable({ campaignId }: { campaignId: string }) {
  /** What the picked action rolls, for the roll screen of the command being sent. */
  const rollHint = useRef<{ label: string; expression: string; goal: string } | null>(null);
  const layout = useTableLayout();
  const {
    status,
    snapshot,
    ghosts,
    presence,
    rolls,
    messages,
    combat,
    pings,
    sendTrace,
    onTrace,
    activate,
    command: rawCommand,
    preview,
    patchToken,
  } = useCampaignLive(campaignId);
  // Click to roll (owner request 2026-11-18): any roll of yours waits for you to click the
  // dice before it is sent; the server then rolls it and the dice are thrown.
  const command = useCallback(
    async (type: string, payload: unknown, expectedVersion?: number): Promise<CommandResult> => {
      const p = (payload ?? {}) as {
        action?: string;
        expression?: string;
        reason?: string;
        use?: { name?: string; id?: string };
        scope?: string;
        natural?: number;
        attackerId?: string;
        combatantId?: string;
      };
      let kinds: DieKind[] | null = null;
      let label = '';
      let expression: string | undefined;
      let goal: string | undefined;
      if (type === 'roll.request' && p.expression) {
        kinds = diceKinds(p.expression);
        label = p.reason ?? '';
        expression = p.expression;
      } else if (type === 'combat.act' && p.action === 'resolve') {
        const hint = rollHint.current;
        rollHint.current = null;
        if (hint) {
          // What the button said you would roll; no dice (Light, Shield) means no roll screen.
          kinds = hint.expression ? diceKinds(hint.expression) : null;
          label = hint.label;
          expression = hint.expression;
          goal = hint.goal;
        } else {
          kinds = ['d20'];
          label = p.use?.name ?? p.use?.id?.replace(/-/g, ' ') ?? 'Attack';
        }
      } else if (type === 'combat.act' && p.action === 'damage') {
        // A hit's damage, rolled with its own click (owner request 2026-12-01).
        const h = combatRef.current?.combatants.find((c) => c.id === p.combatantId)
          ?.pendingDamage[0];
        if (h) {
          kinds = diceKinds(h.dice);
          expression = h.dice;
          label = `${h.with} damage to ${h.target}${h.crit ? ' (critical!)' : ''}`;
          goal = h.crit ? 'Critical hit: twice the dice!' : 'You hit! Now roll the damage.';
        }
      } else if (type === 'combat.act' && p.action === 'deathSave') {
        kinds = ['d20'];
        label = 'Death saving throw';
      } else if (
        type === 'combat.act' &&
        p.action === 'rollInitiative' &&
        p.scope === 'mine' &&
        p.natural === undefined
      ) {
        kinds = ['d20'];
        label = 'Initiative';
      }
      // The DM's bulk roll (owner request 2026-11-30): a d20 per fighter, each its own colour.
      let colors: number[] | undefined;
      if (type === 'combat.act' && p.action === 'rollInitiative' && p.scope !== 'mine') {
        // Monsters only: players roll their own.
        const n = (combatRef.current?.combatants ?? []).filter(
          (c) => !c.pc && (p.scope === 'all' || p.scope === 'monsters' || c.initiative === null),
        ).length;
        if (n > 0) {
          kinds = Array.from({ length: Math.min(n, 8) }, () => 'd20' as const);
          colors = kinds.map((_, i) => fighterColor(i));
          label = n === 1 ? 'Initiative' : `Initiative for ${n}`;
          expression = `${n}d20`;
        }
      }
      if (
        kinds &&
        !(await armDice(
          label,
          kinds,
          expression,
          colors,
          type === 'combat.act' && p.action === 'damage',
          goal,
        ))
      ) {
        return { ok: false, code: 'VALIDATION_FAILED', message: 'Roll cancelled.' };
      }
      // Joining a fight in progress needs the DM's OK (owner request 2026-11-28). One yes
      // covers a batch sent right after it (several goblins at once).
      if (
        type === 'combat.act' &&
        p.action === 'add' &&
        !(payload as { confirmed?: boolean }).confirmed &&
        Date.now() > joinOkUntil.current &&
        // Only once someone has had a turn: setting up a fight needs no question.
        !!combatRef.current &&
        (combatRef.current.activeCombatantId !== null || combatRef.current.round > 1)
      ) {
        const yes = await new Promise<boolean>((done) =>
          setJoinAsk((prev) => {
            prev?.done(false);
            return { name: (payload as { name?: string }).name ?? 'this', done };
          }),
        );
        setJoinAsk(null);
        if (!yes)
          return { ok: false, code: 'VALIDATION_FAILED', message: 'Not added to the fight.' };
        joinOkUntil.current = Date.now() + 8000;
      }
      if (type === 'combat.act' && p.action === 'add') {
        payload = { ...(payload as object), confirmed: true };
      }
      // Everyone rolls their own damage dice (owner request 2026-12-01): a hit waits for
      // its attacker's click. Players roll for their characters, the DM for the monsters.
      const attacker = combatRef.current?.combatants.find((c) => c.id === p.attackerId);
      if (
        type === 'combat.act' &&
        p.action === 'resolve' &&
        attacker &&
        rollsFor(attacker, manageRef.current)
      ) {
        payload = { ...(payload as object), deferDamage: true };
      }
      return rawCommand(type, payload, expectedVersion);
    },
    [rawCommand],
  );
  const manageRef = useRef(false);
  const joinOkUntil = useRef(0);
  const [joinAsk, setJoinAsk] = useState<{ name: string; done: (yes: boolean) => void } | null>(
    null,
  );
  const scene = snapshot?.scene ?? null;
  const canManage = snapshot?.viewer.canManageScenes ?? false;
  manageRef.current = canManage;
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}`;
  const sceneStarts = useSceneStarts(base, scene, canManage);
  const tokens: AnyToken[] = useMemo(() => snapshot?.tokens ?? [], [snapshot]);
  const objects: AnyObject[] = useMemo(() => snapshot?.objects ?? [], [snapshot]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  // DM group selection (Shift/Ctrl-click or the list checkboxes): hide/show/remove together.
  const [group, setGroup] = useState<ReadonlySet<string>>(new Set());
  const toggleGroup = useCallback((id: string) => {
    setGroup((g) => {
      const next = new Set(g);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const [pending, setPending] = useState<ReadonlyMap<string, Point>>(new Map());
  const [notice, setNotice] = useState<string | null>(null);
  const selected = tokens.find((t) => t.id === selectedId) ?? null;
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const selectedObject = objects.find((o) => o.id === selectedObjectId) ?? null;

  // Background: a short-lived authorized URL fetched per scene; never stored.
  const [bg, setBg] = useState<{ assetId: string; url: string } | null>(null);
  const assetId = scene?.backgroundAssetId ?? null;
  useEffect(() => {
    if (!assetId) return;
    let cancelled = false;
    callGameApi(`${base}/assets/${assetId}/access`)
      .then((r) => {
        const url = AssetAccess.parse((r.json as { data: unknown }).data).url;
        if (!cancelled) setBg({ assetId, url });
      })
      .catch(() => undefined); // the board still shows the grid
    return () => {
      cancelled = true;
    };
  }, [base, assetId]);
  const backgroundUrl = bg && bg.assetId === assetId ? bg.url : null;

  const view = useMemo<MapSceneView | null>(
    () =>
      scene && {
        widthPixels: scene.dimensions.widthPixels,
        heightPixels: scene.dimensions.heightPixels,
        grid:
          scene.grid.type === 'square'
            ? {
                cellPixels: scene.grid.cellPixels,
                originX: scene.grid.originX,
                originY: scene.grid.originY,
              }
            : null,
        backgroundUrl,
      },
    [scene, backgroundUrl],
  );

  const dmLayerIds = useMemo(
    () =>
      new Set((scene?.layers ?? []).filter((l) => l.defaultVisibility === 'dm').map((l) => l.id)),
    [scene],
  );
  // DM view: is a point under fog (players cannot see tokens whose centre is there)?
  const fogNow = scene?.fog ?? null;
  const inFog = useCallback(
    (p: Point) =>
      !!fogNow?.enabled &&
      !fogNow.reveals.some((r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h),
    [fogNow],
  );
  // Condition icons on tokens, from the combat tracker (by linked token, else by name).
  const conditionBadges = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const c of combat?.combatants ?? []) {
      if (!c.conditions.length) continue;
      const icons = c.conditions.slice(0, 4).map((x) => iconImageUrl(conditionInfo(x).icon));
      if (c.tokenId) m.set(c.tokenId, icons);
      m.set(`name:${c.name}`, icons);
    }
    return m;
  }, [combat]);
  const activeCombatant = combat?.combatants.find((c) => c.id === combat.activeCombatantId) ?? null;
  const tokenPortraits = useTokenPortraits(campaignId, tokens.length);
  // In combat, a token shows its combatant name ("Goblin B") so duplicates can be told apart.
  const combatNames = useMemo(
    () =>
      new Map(
        (combat?.combatants ?? []).flatMap((c) =>
          c.tokenId ? [[c.tokenId, c.name] as const] : [],
        ),
      ),
    [combat],
  );
  // Down / dead by token, from the combat (monsters at 0 HP are dead; characters at 0 are
  // down until three failed death saves).
  const tokenStates = useMemo(() => {
    const m = new Map<string, 'down' | 'dead'>();
    // Defeated in a fight that is over; a running fight's own word on it wins below.
    const fighting = new Set(combat?.combatants.map((c) => c.tokenId));
    for (const t of tokens) if (t.down && !fighting.has(t.id)) m.set(t.id, 'dead');
    for (const c of combat?.combatants ?? []) {
      if (!c.tokenId) continue;
      const zero = c.hp ? c.hp.current <= 0 : c.health === 'down';
      if (!zero) continue;
      const pc = c.movement !== null || c.pc !== null || c.deathSaves !== null;
      m.set(c.tokenId, !pc || (c.deathSaves?.failures ?? 0) >= 3 ? 'dead' : 'down');
    }
    return m;
  }, [combat, tokens]);
  // 3D figures (owner request 2026-12-16): tokens with a model show it, animated by play.
  const tokenModels = useTokenModels(tokens, tokenStates);
  const renderTokens = useMemo<RenderToken[]>(
    () =>
      tokens.map((t) => ({
        id: t.id,
        label: combatNames.get(t.id) ?? t.label,
        position: pending.get(t.id) ?? t.position,
        size: t.size,
        rotation: t.rotation,
        draggable: t.controlledByViewer,
        mine: !canManage && t.controlledByViewer,
        hiddenFromPlayers:
          'visibility' in t ? t.visibility !== 'party' || dmLayerIds.has(t.layerId) : false,
        inFog: canManage && inFog(pending.get(t.id) ?? t.position),
        badges: conditionBadges.get(t.id) ?? conditionBadges.get(`name:${t.label}`),
        imageUrl: t.actorId ? tokenPortraits.urls.get(t.actorId) : undefined,
        model: tokenModels.visual(t.id) ?? undefined,
        // Players' picks; everything the DM controls is red.
        color:
          t.actorId && tokenPortraits.pcs.has(t.actorId)
            ? tokenPortraits.colors.get(t.actorId)
            : DM_TOKEN_COLOR,
        state: tokenStates.get(t.id),
        stateIcon: tokenStates.has(t.id)
          ? iconImageUrl(tokenStates.get(t.id) === 'dead' ? 'skull' : 'x', '#ef4444')
          : undefined,
        grouped: group.has(t.id),
        active:
          !!activeCombatant &&
          (activeCombatant.tokenId === t.id || activeCombatant.name === t.label),
      })),
    [
      tokens,
      pending,
      canManage,
      dmLayerIds,
      inFog,
      conditionBadges,
      activeCombatant,
      tokenPortraits,
      tokenStates,
      group,
      combatNames,
      tokenModels,
    ],
  );

  // DM: tokens already on the scene (by label), and dropping a combatant onto the map.
  const onMapNames = useMemo(() => new Set(tokens.map((t) => t.label)), [tokens]);
  // DM: tokens on this map that are not in the fight yet (linked by token, or by name for
  // fighters whose token is on another map).
  const offFight = useMemo<OffFightToken[]>(() => {
    if (!canManage || !combat) return [];
    const linked = new Set(combat.combatants.map((c) => c.tokenId));
    const named = new Set(combat.combatants.map((c) => c.name));
    return tokens
      .filter((t) => !linked.has(t.id) && !named.has(t.label))
      .map((t) => ({
        id: t.id,
        label: t.label,
        isCharacter: !!t.actorId && tokenPortraits.pcs.has(t.actorId),
        hidden: 'visibility' in t ? t.visibility !== 'party' || dmLayerIds.has(t.layerId) : false,
      }));
  }, [canManage, combat, tokens, tokenPortraits.pcs, dmLayerIds]);
  const tokenLabels = useMemo(() => tokens.map((t) => t.label), [tokens]);
  const tokensRef = useRef(tokens);
  useEffect(() => {
    tokensRef.current = tokens;
  }, [tokens]);

  // DM: an enemy from the story's tray (owner request 2026-11-22). Its token goes on the map,
  // then it joins the fight linked to that token, with its (stand-in's) stats and initiative;
  // a fight starts first if none is running (with everyone already on the scene).
  const placeEnemy = useCallback(
    async (d: EnemyDrop, cell: Cell | null) => {
      if (!scene || !canManage) return;
      const size = [1, 2, 3, 4].includes(d.size) ? d.size : 1;
      const taken = new Set([
        ...tokensRef.current.map((t) => t.label.toLowerCase()),
        ...(combatRef.current?.combatants.map((c) => c.name.toLowerCase()) ?? []),
      ]);
      let name = d.name;
      for (let n = 2; taken.has(name.toLowerCase()) && n < 200; n++) name = `${d.name} ${n}`;
      let at: Point;
      if (cell) at = { x: cell.col + size / 2, y: cell.row + size / 2 };
      else {
        const b = sceneGridBounds(scene.dimensions, {
          cellPixels: scene.grid.cellPixels,
          originX: scene.grid.originX,
          originY: scene.grid.originY,
        });
        at = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
      }
      // Fog where the enemy stands (owner request 2026-12-02), before its token appears, so the
      // party finds it by exploring. Fog that was off starts fully revealed. Not for reinforcements
      // dropped into a fight already running, which the players should see arrive.
      if (!combatRef.current) {
        const pos = snapCenter(at, { width: size, height: size });
        const margin = 2;
        const x = Math.floor(pos.x - size / 2) - margin;
        const y = Math.floor(pos.y - size / 2) - margin;
        const steps = scene.fog.enabled
          ? []
          : [
              { op: 'reset' as const, revealAll: true },
              { op: 'enable' as const, enabled: true },
            ];
        for (const change of [
          ...steps,
          { op: 'hide' as const, x, y, w: size + margin * 2, h: size + margin * 2 },
        ]) {
          const f = await command('fog.update', { sceneId: scene.id, change });
          if (!f.ok) {
            setNotice(f.message);
            break;
          }
        }
      }
      if (!combatRef.current) {
        const s = await command('combat.act', { action: 'start', addSceneTokens: true });
        if (!s.ok) return setNotice(s.message);
      }
      const r = await command('token.create', {
        sceneId: scene.id,
        label: name,
        position: snapCenter(at, { width: size, height: size }),
        size: { width: size, height: size },
        visibility: d.hidden ? 'dm' : 'party',
      });
      if (!r.ok) return setNotice(r.message);
      // The new token arrives over the live connection; link the fighter to it.
      let tokenId: string | null = null;
      for (let i = 0; i < 30 && !tokenId; i++) {
        tokenId = tokensRef.current.find((t) => t.label === name)?.id ?? null;
        if (!tokenId) await new Promise((ok) => setTimeout(ok, 100));
      }
      const roll = new Uint32Array(1);
      crypto.getRandomValues(roll);
      const a = await command('combat.act', {
        action: 'add',
        name,
        tokenId,
        initiative: ((roll[0] ?? 0) % 20) + 1 + Math.floor((d.dex - 10) / 2),
        hpMax: d.hp,
        statBlock: d.statBlock,
        isHidden: d.hidden,
      });
      setNotice(a.ok ? null : a.message);
    },
    [scene, canManage, command],
  );

  const dropCombatant = useCallback(
    async (payload: string, cell: Cell) => {
      if (!scene || !canManage) return;
      let d: {
        name?: unknown;
        hidden?: unknown;
        size?: unknown;
        kind?: unknown;
        combatantId?: unknown;
      };
      try {
        d = JSON.parse(payload) as typeof d;
      } catch {
        return;
      }
      if (typeof d.name !== 'string' || !d.name) return;
      if (d.kind === 'enemy') return void placeEnemy(d as EnemyDrop, cell);
      const size = [1, 2, 3, 4].includes(Number(d.size)) ? Number(d.size) : 1;
      const position = snapCenter(
        { x: cell.col + size / 2, y: cell.row + size / 2 },
        { width: size, height: size },
      );
      const r = await command('token.create', {
        sceneId: scene.id,
        label: d.name.slice(0, 120),
        position,
        size: { width: size, height: size },
        visibility: d.hidden === true ? 'dm' : 'party',
      });
      if (!r.ok) return setNotice(r.message);
      setNotice(null);
      // The fighter now stands on this map: link it to the new token, so its moves count
      // against its speed (owner report 2026-11-28) and its hover card finds it.
      if (typeof d.combatantId !== 'string') return;
      const label = d.name.slice(0, 120);
      let tokenId: string | null = null;
      for (let i = 0; i < 30 && !tokenId; i++) {
        tokenId = tokensRef.current.find((t) => t.label === label)?.id ?? null;
        if (!tokenId) await new Promise((ok) => setTimeout(ok, 100));
      }
      if (!tokenId) return;
      const a = await command('combat.act', {
        action: 'update',
        combatantId: d.combatantId,
        tokenId,
      });
      if (!a.ok) setNotice(a.message);
    },
    [scene, canManage, command, placeEnemy],
  );

  const renderObjects = useMemo<RenderObject[]>(
    () => objects.map((o) => toRenderObject(o, dmLayerIds)),
    [objects, dmLayerIds],
  );

  const move = useCallback(
    async (id: string, target: Point) => {
      const t = tokens.find((x) => x.id === id);
      if (!t || t.version === undefined) return;
      if (t.position.x === target.x && t.position.y === target.y) return;
      setPending((p) => new Map(p).set(id, target)); // shown at once, confirmed by the server
      const r = await command('token.move', { tokenId: id, position: target }, t.version);
      if (r.ok && r.resourceVersion !== null) {
        patchToken(id, { position: target, version: r.resourceVersion });
      }
      setPending((p) => {
        const next = new Map(p);
        next.delete(id);
        return next;
      });
      setNotice(r.ok ? null : r.message);
    },
    [tokens, command, patchToken],
  );

  // Side panel tabs (remembered per browser; storage may be unavailable, which is fine).
  const [tab, setTab] = useState<TableTab>(() => {
    try {
      const t = window.localStorage.getItem(TAB_KEY);
      return TABLE_TABS.includes(t as TableTab) ? (t as TableTab) : 'party';
    } catch {
      return 'party';
    }
  });
  const beforeStory = useRef<TableTab>('party');
  const openTab = useCallback((t: TableTab) => {
    setTab((cur) => {
      if (t === 'story' && cur !== 'story') beforeStory.current = cur;
      return t;
    });
    try {
      window.localStorage.setItem(TAB_KEY, t);
    } catch {
      // private window or blocked storage: the tab simply is not remembered
    }
  }, []);
  // The story pop-out closes with Esc too.
  useEffect(() => {
    if (tab !== 'story') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') openTab(beforeStory.current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tab, openTab]);
  // Clicking a token that is in the fight opens the Combat tab at its card (owner request
  // 2026-11-22); other tokens open the Map tab's token tools as before.
  const [combatFocus, setCombatFocus] = useState<{ id: string; at: number } | null>(null);
  // "What's next?" (owner request 2026-12-02): opens for the DM when they close a fight (not
  // after the whole party fell), and from the Story tab.
  const [whatsNext, setWhatsNext] = useState<null | 'fight' | 'tab'>(null);
  const fightWas = useRef<{ aftermath: string | null } | null>(null);
  useEffect(() => {
    const was = fightWas.current;
    fightWas.current = combat ? { aftermath: combat.aftermath ?? null } : null;
    if (was && !combat && canManage && was.aftermath !== 'tpk') setWhatsNext('fight');
  }, [combat, canManage]);
  const [addSignal, setAddSignal] = useState(0);
  /** Combatants whose initiative pop-up this player skipped (rolling their own way). */
  const combatRef = useRef(combat);
  // Hidden is one switch (owner report 2026-11-28: the goblins could not be unhidden): a fighter
  // and its token are hidden or shown together, whichever side the DM changes.
  const syncTokenHidden = useCallback(
    async (tokenId: string | null, hidden: boolean) => {
      const t = tokensRef.current.find((x) => x.id === tokenId);
      if (!t || !('visibility' in t)) return;
      const want = hidden ? 'dm' : 'party';
      if ((t.visibility === 'party') === !hidden) return;
      const r = await command(
        'token.update',
        { tokenId: t.id, changes: { visibility: want } },
        t.version,
      );
      if (!r.ok) setNotice(r.message);
    },
    [command],
  );
  const syncFighterHidden = useCallback(
    async (tokenId: string, hidden: boolean) => {
      const c = combatRef.current?.combatants.find((x) => x.tokenId === tokenId);
      if (!c || !!c.isHidden === hidden) return;
      const r = await command('combat.act', {
        action: 'update',
        combatantId: c.id,
        isHidden: hidden,
      });
      if (!r.ok) setNotice(r.message);
    },
    [command],
  );
  useEffect(() => {
    combatRef.current = combat;
  }, [combat]);
  // A hit of yours (owner request 2026-12-01): once the d20 beat the AC, the damage dice come
  // up to click. Cancelled, they wait behind a "Roll damage" button instead.
  const heldMine =
    combat?.combatants.find((c) => rollsFor(c, canManage) && c.pendingDamage.length > 0) ?? null;
  // Someone else's hit waiting for its damage dice: the whole table sees it.
  const heldOther =
    combat?.combatants.find((c) => !rollsFor(c, canManage) && c.pendingDamage.length > 0) ?? null;
  const heldFirst = heldMine?.pendingDamage[0];
  const heldKey =
    heldMine && heldFirst
      ? `${heldMine.id}:${heldMine.pendingDamage.length}:${heldFirst.with}:${heldFirst.target}`
      : null;
  const [heldSkipped, setHeldSkipped] = useState<string | null>(null);
  const heldBusy = useRef(false);
  const rollHeld = useCallback(
    async (combatantId: string, key: string) => {
      if (heldBusy.current) return;
      heldBusy.current = true;
      try {
        const r = await command('combat.act', { action: 'damage', combatantId });
        if (!r.ok) {
          setHeldSkipped(key);
          if (r.message !== 'Roll cancelled.') setNotice(r.message);
        }
      } finally {
        heldBusy.current = false;
      }
    },
    [command],
  );
  useEffect(() => {
    // With the dice animation off there are no dice to click: the button rolls them.
    if (!heldMine || !heldKey || heldKey === heldSkipped || !diceWaitOn()) return;
    // Let the attack's d20 land first.
    const t = window.setTimeout(() => void rollHeld(heldMine.id, heldKey), 400);
    return () => window.clearTimeout(t);
  }, [heldMine, heldKey, heldSkipped, rollHeld]);
  // A fight starting opens everyone's Combat tab (owner decision 2026-11-19). Only on the
  // change from "no fight" to "fight": loading a page mid-fight keeps the remembered tab.
  const hadCombat = useRef<boolean | null>(null);
  const hasCombat = !!combat;
  useEffect(() => {
    if (!snapshot) return;
    if (hadCombat.current === false && hasCombat) openTab('combat');
    hadCombat.current = hasCombat;
  }, [snapshot, hasCombat, openTab]);
  // The header shows "Campaign · Scene ●" (owner request 2026-11-20); this page tells it.
  const sceneName = scene?.name ?? null;
  useEffect(() => {
    setPlace({
      campaignId,
      sceneName,
      live: status === 'live',
      statusText: STATUS_TEXT[status],
      status,
    });
  }, [campaignId, sceneName, status]);
  useEffect(() => () => setPlace(null), []);
  // Characters waiting for the DM: a count on the Party tab, where they are accepted.
  const reviewCampaign = useCampaignDetail(campaignId);
  const toAccept = useReviewQueue(reviewCampaign, null, 20_000).waiting.length;
  // Unread counts for Chat and Dice: what arrived while that tab was not open.
  const seen = useRef({ chat: -1, dice: -1 });
  if (seen.current.chat < 0 && messages.length) seen.current.chat = messages.length;
  if (seen.current.dice < 0 && rolls.length) seen.current.dice = rolls.length;
  if (tab === 'party') seen.current.chat = messages.length;
  if (tab === 'dice') seen.current.dice = rolls.length;
  const unread = {
    chat: Math.max(0, messages.length - Math.max(0, seen.current.chat)),
    dice: Math.max(0, rolls.length - Math.max(0, seen.current.dice)),
  };

  const sceneFog = scene?.fog ?? null;
  const fogView = useMemo(
    () =>
      sceneFog
        ? { enabled: sceneFog.enabled, reveals: sceneFog.reveals, opaque: !canManage }
        : null,
    [sceneFog, canManage],
  );
  // Map tools. While one is active, drags on the map go to it, not to selection.
  //   fog (DM, from the Map tab): press and drag a box to reveal it (or hide it);
  //   trace (DM): the glowing line that fades. The ruler, area, ping, start-spot and sound
  //   buttons were taken off the map (owner request 2026-12-19).
  type MapTool = 'none' | 'fog' | 'trace';
  const [tool, setTool] = useState<MapTool>('none');
  const [keeperOpen, setKeeperOpen] = useState(false);
  // Tracer (owner request 2026-12-19): the DM's glowing line that fades, seen by the table.
  const sceneIdForTrace = scene?.id ?? null;
  const traceOut = useCallback(
    (traceId: string, points: Point[]) => {
      if (sceneIdForTrace) sendTrace(sceneIdForTrace, traceId, points);
    },
    [sceneIdForTrace, sendTrace],
  );
  const [fogBrush, setFogBrush] = useState<'reveal' | 'hide'>('reveal');
  /** Squares across for the fog brush; 0 = drag a box. */
  const [fogSize, setFogSize] = useState(3);
  const chooseTool = useCallback((t: MapTool) => {
    setTool((cur) => (cur === t ? 'none' : t));
  }, []);
  const center = (c: { col: number; row: number }): Point => ({ x: c.col + 0.5, y: c.row + 0.5 });
  // Fog brush: the box the DM dragged on the map, revealed or hidden again.
  const fogArea = useCallback(
    (a: { col: number; row: number }, b: { col: number; row: number }, mode: 'reveal' | 'hide') => {
      if (!scene) return;
      void command('fog.update', {
        sceneId: scene.id,
        change: {
          op: mode,
          x: Math.min(a.col, b.col),
          y: Math.min(a.row, b.row),
          w: Math.abs(a.col - b.col) + 1,
          h: Math.abs(a.row - b.row) + 1,
        },
      }).then((r) => {
        if (!r.ok) setNotice(r.message);
      });
    },
    [scene, command],
  );
  const fogPaint = useCallback(
    async (cells: CellRect[], mode: 'reveal' | 'hide') => {
      if (!scene) return;
      for (let i = 0; i < cells.length; i += FOG_PAINT_RECTS_MAX) {
        const r = await command('fog.update', {
          sceneId: scene.id,
          change: { op: 'paint', mode, rects: cells.slice(i, i + FOG_PAINT_RECTS_MAX) },
        });
        if (!r.ok) {
          setNotice(r.message);
          return;
        }
      }
    },
    [scene, command],
  );
  const scenePings = useMemo(
    () => (scene ? pings.filter((p) => p.sceneId === scene.id).map((p) => p.position) : []),
    [pings, scene],
  );
  // ---- Aiming an attack or spell (owner request 2026-11-18) -------------------------------
  const [aim, setAim] = useState<AimRequest | null>(null);
  const [hoverCell, setHoverCell] = useState<{ col: number; row: number } | null>(null);
  // DM: the token under the mouse, for its attacks-and-spells card (owner request 2026-11-26).
  const [hoverToken, setHoverToken] = useState<string | null>(null);
  const [aimLocked, setAimLocked] = useState<Point | null>(null);
  const startAim = useCallback(
    (a: AimRequest) => {
      setAim(a);
      setAimLocked(null);
      setTool('none');
      openTab('map');
    },
    [openTab],
  );
  useEffect(() => {
    if (!aim) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAim(null);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [aim]);
  const upc = scene?.grid.unitsPerCell || 5;
  const aimSource = useMemo(
    () =>
      aim
        ? (tokens.find((t) => t.id === aim.tokenId) ??
          tokens.find((t) => !!aim.actorId && t.actorId === aim.actorId) ??
          null)
        : null,
    [aim, tokens],
  );
  const aimPoint = aimLocked ?? (hoverCell ? center(hoverCell) : null);
  const aimInfo = useMemo(() => {
    if (!aim || !aimSource) return null;
    const src = aimSource.position;
    const size = Math.max(aimSource.size.width, aimSource.size.height);
    const tg = aim.targeting;
    const area = tg.area;
    const rangeCells = tg.rangeFt ? tg.rangeFt / upc : 0;
    const rings: RangeRings | null =
      tg.rangeFt && !(area && tg.rangeFt === 0)
        ? {
            center: src,
            cells: rangeCells + size / 2,
            longCells: tg.longFt ? tg.longFt / upc + size / 2 : undefined,
          }
        : null;
    const distFt = aimPoint ? gridDistanceCells(src, aimPoint) * upc : null;
    let template: AoeTemplate | null = null;
    let measureLine: { from: Point; to: Point } | null = null;
    let verdict = '';
    if (area) {
      const cells = area.feet / upc;
      if (area.shape === 'emanation') {
        template = { kind: 'sphere', origin: src, toward: null, size: cells + size / 2 };
        verdict = `${area.feet}-ft emanation around ${aimSource.label || 'you'}`;
      } else if (area.shape === 'cone' || area.shape === 'line') {
        template = aimPoint
          ? { kind: area.shape, origin: src, toward: aimPoint, size: cells }
          : null;
        verdict = `${area.feet}-ft ${area.shape}: point it with the mouse`;
      } else if (aimPoint) {
        const out = tg.rangeFt !== null && distFt !== null && distFt > (tg.rangeFt || area.feet);
        template = { kind: area.shape, origin: aimPoint, toward: null, size: cells, blocked: out };
        verdict = out
          ? `Out of range (${distFt} ft of ${tg.rangeFt ?? 0})`
          : `${area.feet}-ft ${area.shape}, ${distFt} ft away`;
      }
    } else if (aimPoint) {
      measureLine = { from: src, to: aimPoint };
      const reach = tg.rangeFt ?? 0;
      verdict =
        distFt === null
          ? ''
          : distFt <= reach || (tg.reachFt !== undefined && distFt <= tg.reachFt)
            ? `${distFt} ft: in range`
            : tg.longFt && distFt <= tg.longFt
              ? `${distFt} ft: long range (disadvantage)`
              : `${distFt} ft: out of range`;
    }
    const caught =
      template && (template.kind === 'sphere' || template.kind === 'cube' || template.toward)
        ? renderTokens
            .filter((t) => t.id !== aimSource.id || area?.shape === 'sphere')
            .filter((t) => template && templateContains(template, t.position))
            .map((t) => t.label || 'token')
        : [];
    return { rings, template, measureLine, verdict, caught };
  }, [aim, aimSource, aimPoint, upc, renderTokens]);
  const choicePick = useRef<((c: { col: number; row: number }) => boolean) | null>(null);
  const pickCell = useCallback(
    (c: { col: number; row: number }) => {
      // Choosing a target for the turn panel: the click is the target.
      if (choicePick.current?.(c)) return;
      // Aiming: a click pins the aim where it is (click again to follow the mouse).
      if (aim) {
        setAimLocked((p) => (p ? null : center(c)));
      }
    },
    [aim],
  );

  // ---- Movement this turn (owner request 2026-11-18) -----------------------------------
  const acting = combat?.combatants.find((c) => c.id === combat.activeCombatantId) ?? null;
  // "You're up next" (owner request 2026-11-20): the creature after the acting one, in the
  // order this viewer sees, is this player's.
  const upNextMine = (() => {
    const order = combat?.combatants ?? [];
    const i = order.findIndex((c) => c.id === acting?.id);
    if (i < 0 || order.length < 2 || acting?.isMine) return false;
    return order[(i + 1) % order.length]?.isMine ?? false;
  })();
  // A character's movement, or (DM view) the DM's creature's: both use speed per turn.
  const actingMove = acting?.movement ?? acting?.creatureMovement ?? null;
  const actingToken = useMemo(() => {
    if (!actingMove || !acting) return null;
    return (
      tokens.find((t) => t.id === acting.tokenId) ??
      (acting.isMine ? tokens.find((t) => t.controlledByViewer && t.actorId) : undefined) ??
      null
    );
  }, [acting, actingMove, tokens]);
  const moveLeftFt = actingMove
    ? Math.max(0, actingMove.speedFt * (actingMove.dashed ? 2 : 1) - actingMove.usedFt)
    : 0;
  const moveRange = useMemo<MoveRange | null>(() => {
    if (!actingToken || !actingMove || !(acting?.isMine || canManage)) return null;
    // Measured from where it stands now (a drag in progress does not move the range); a drag
    // of this token stops at the range's edge (the server checks the same budget).
    return {
      center: actingToken.position,
      size: Math.max(actingToken.size.width, actingToken.size.height),
      cells: Math.floor(moveLeftFt / upc),
      tokenId: actingToken.id,
    };
  }, [actingToken, actingMove, acting?.isMine, canManage, moveLeftFt, upc]);

  // ---- The turn action menu (owner request 2026-11-18) ----------------------------------
  const actorToken = acting
    ? (tokens.find((t) => t.id === acting.tokenId) ??
      (acting.isMine ? tokens.find((t) => t.controlledByViewer && t.actorId) : undefined) ??
      null)
    : null;
  const menuActor = useMemo<MenuActor | null>(() => {
    if (!acting) return null;
    if (acting.isMine)
      return { kind: 'pc', name: acting.name, actorId: actorToken?.actorId ?? null };
    if (!canManage || acting.movement) return null;
    const monster = monsterForCombatant(acting.statBlock ?? acting.name);
    return monster
      ? { kind: 'monster', name: acting.name, monster, tokenId: acting.tokenId }
      : null;
  }, [acting, canManage, actorToken]);
  // ---- Action first, then the target (combat Phase C) -----------------------------------
  const [choice, setChoice] = useState<Choice | null>(null);
  // The turn panel can be closed; a click on the acting creature's name (or a new turn)
  // brings it back.
  const [panelOpen, setPanelOpen] = useState(true);
  useEffect(() => setPanelOpen(true), [combat?.activeCombatantId]);
  const pickCombatant = useCallback(
    (id: string) => {
      if (id === combat?.activeCombatantId) setPanelOpen(true);
    },
    [combat?.activeCombatantId],
  );
  const choose = useCallback(
    (c: Choice | null) => {
      setChoice(c);
      if (!c) {
        setAim(null);
        return;
      }
      setAim({
        label: c.label,
        tokenId: acting?.tokenId ?? null,
        actorId: actorToken?.actorId ?? null,
        targeting: c.targeting,
      });
      setAimLocked(null);
      setTool('none');
    },
    [acting, actorToken],
  );
  // Esc / Done on the aim bar also cancels the choice; a new turn clears it.
  useEffect(() => {
    if (!aim) setChoice(null);
  }, [aim]);
  useEffect(() => {
    setChoice(null);
    setAim(null);
  }, [combat?.activeCombatantId]);
  const combatantAtToken = useCallback(
    (tokenId: string) => combat?.combatants.find((x) => x.tokenId === tokenId) ?? null,
    [combat],
  );
  /** Feet from the acting token to this token (null when either is not on the map). */
  const distTo = useCallback(
    (t: { position: Point; size: { width: number; height: number } }) =>
      actorToken
        ? tokenGapCells(
            actorToken.position,
            Math.max(actorToken.size.width, actorToken.size.height),
            t.position,
            Math.max(t.size.width, t.size.height),
          ) * upc
        : null,
    [actorToken, upc],
  );
  // Which tokens the chosen action can target now (lit up on the map).
  const targetable = useMemo(() => {
    const out = new Set<string>();
    if (!choice || choice.targeting.area) return out;
    const reachFt = Math.max(
      choice.targeting.longFt ?? choice.targeting.rangeFt ?? 0,
      choice.targeting.reachFt ?? 0,
      5,
    );
    for (const t of tokens) {
      const c = combatantAtToken(t.id);
      if (!c) continue;
      const self = t.id === actorToken?.id;
      if (self && !choice.heal) continue;
      const zero = c.hp ? c.hp.current <= 0 : c.health === 'down';
      if (zero && !choice.heal) continue;
      const d = distTo(t);
      if (d === null || d <= reachFt) out.add(t.id);
    }
    return out;
  }, [choice, tokens, combatantAtToken, actorToken, distTo]);
  const resolveOn = useCallback(
    async (targetIds: string[], edge: Choice['edge']) => {
      if (!choice || !acting) return;
      const rolls = choice.rolls;
      if (rolls) {
        const targets = (combat?.combatants ?? []).filter((c) => targetIds.includes(c.id));
        const one = targets.length === 1 ? targets[0] : undefined;
        const at = one ? ` at ${one.name}` : '';
        const plus = (n: number) => (n ? (n > 0 ? `+${n}` : `${n}`) : '');
        if (rolls.toHit !== null) {
          // Only the DM is told the number to beat: a creature's armor is the DM's to give away.
          const armor = canManage && one ? armorOf(one, tokens, tokenPortraits.sheets) : null;
          const cover = choice.cover === 'half' ? 2 : choice.cover === 'three-quarters' ? 5 : 0;
          const need =
            armor === null ? null : Math.min(20, Math.max(2, armor + cover - rolls.toHit));
          rollHint.current = {
            label: `${choice.label}${at}`,
            expression: `${edge === 'adv' ? '2d20kh1' : edge === 'dis' ? '2d20kl1' : '1d20'}${plus(rolls.toHit)}`,
            goal:
              need !== null
                ? `Roll ${need} or higher on the d20 to hit`
                : 'Roll high to hit! A 20 always hits.',
          };
        } else {
          rollHint.current = {
            label: `${choice.label}${at}`,
            expression: rolls.dice,
            goal: rolls.save
              ? `Roll the damage. They roll to resist (${rolls.save}).`
              : choice.heal
                ? 'Roll the healing.'
                : 'No roll to hit: just roll the damage.',
          };
        }
      }
      const r = await command('combat.act', {
        action: 'resolve',
        attackerId: acting.id,
        targetIds,
        use: choice.use,
        edge,
        secret: choice.secret,
        cover: choice.cover,
      });
      if (!r.ok) setNotice(r.message);
      choose(null);
    },
    [choice, acting, command, choose, combat, canManage, tokens, tokenPortraits.sheets],
  );
  // The same choice as buttons in the turn panel (owner request 2026-11-30): with no map, or
  // a target without a token on it, a click on the map is impossible. On the map, only those
  // lit up in range; off it, anyone (the DM judges the distance).
  const panelTargets = useMemo(() => {
    if (!choice || !acting) return [];
    return (combat?.combatants ?? []).flatMap((c) => {
      const self = c.id === acting.id;
      if (self && (!choice.heal || choice.targeting.area)) return [];
      const zero = c.hp ? c.hp.current <= 0 : c.health === 'down';
      if (zero && !choice.heal) return [];
      const t = c.tokenId ? tokens.find((x) => x.id === c.tokenId) : undefined;
      if (!choice.targeting.area && t && actorToken && !targetable.has(t.id)) return [];
      return [{ id: c.id, name: c.name }];
    });
  }, [choice, acting, combat, tokens, actorToken, targetable]);
  const pickTargets = useCallback(
    (ids: string[]) => {
      if (!choice) return;
      void resolveOn(ids, choice.edge); // the server adds long range's disadvantage
    },
    [choice, resolveOn],
  );
  choicePick.current = !choice
    ? null
    : (cell) => {
        const at = center(cell);
        if (choice.targeting.area) {
          // Everyone caught in the template (as drawn on the map).
          const tpl = aimInfo?.template;
          if (!tpl) return true;
          const ids = tokens
            .filter((t) => templateContains(tpl, t.position))
            .flatMap((t) => {
              const c = combatantAtToken(t.id);
              return c && t.id !== actorToken?.id ? [c.id] : [];
            });
          if (tpl.blocked) setNotice('That spot is out of range.');
          else if (!ids.length) setNotice('No one is inside the area.');
          else void resolveOn(ids, choice.edge);
          return true;
        }
        const hit = tokens.find((t) => {
          const half = Math.max(t.size.width, t.size.height) / 2;
          return Math.abs(t.position.x - at.x) < half && Math.abs(t.position.y - at.y) < half;
        });
        if (!hit) return true;
        const c = combatantAtToken(hit.id);
        if (!c) {
          setNotice(`${hit.label || 'That token'} is not in the combat.`);
          return true;
        }
        if (!targetable.has(hit.id)) {
          setNotice(`${c.name} is out of range for ${choice.label}.`);
          return true;
        }
        void resolveOn([c.id], choice.edge); // the server adds long range's disadvantage
        return true;
      };
  // Tokens as the map draws them: the chosen action's targets light up.
  const boardTokens = useMemo(
    () =>
      targetable.size
        ? renderTokens.map((t) => (targetable.has(t.id) ? { ...t, targetable: true } : t))
        : renderTokens,
    [renderTokens, targetable],
  );
  // Colours for names in the chat's battle lines: players' token colours, the DM's creatures
  // violet (red is kept for damage, so a name never looks like a number of hit points).
  const nameColors = useMemo(() => {
    const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
    const m = new Map<string, string>();
    for (const c of combat?.combatants ?? []) {
      const t = c.tokenId ? tokens.find((x) => x.id === c.tokenId) : undefined;
      const actorId = t?.actorId ?? null;
      const pc =
        c.movement !== null || c.pc !== null || (actorId && tokenPortraits.pcs.has(actorId));
      const picked = actorId ? tokenPortraits.colors.get(actorId) : undefined;
      m.set(c.name, pc ? (picked !== undefined ? hex(picked) : '#60a5fa') : '#c084fc');
    }
    return m;
  }, [combat, tokens, tokenPortraits]);
  /** DM: apply a damage / healing roll to the creature it names. */
  const applyRoll = useCallback(
    async (target: string, delta: number) => {
      const c = combat?.combatants.find((x) => x.name === target);
      if (!c) {
        setNotice(`${target} is not in the combat.`);
        return false;
      }
      const r = await command('combat.act', { action: 'hp', combatantId: c.id, delta });
      if (!r.ok) setNotice(r.message);
      return r.ok;
    },
    [combat, command],
  );

  const startMarks = useMemo(() => {
    if (!canManage || !scene) return [];
    const { cols, rows } = sceneCells(scene);
    const st = sceneStarts.starts ?? { heroes: null, enemies: null };
    // Each badge goes once its side is on the map (owner request 2026-12-19): a hero's token
    // hides the shield, any other token (the DM's creatures) hides the skull.
    const isHero = (t: (typeof tokens)[number]) => !!t.actorId && tokenPortraits.pcs.has(t.actorId);
    const placed = {
      heroes: tokens.some(isHero),
      enemies: tokens.some((t) => !isHero(t)),
    };
    return (['heroes', 'enemies'] as const)
      .filter((side) => !placed[side])
      .map((side) => ({ side, at: startSpot(st, side, cols, rows) }));
  }, [canManage, scene, sceneStarts.starts, tokens, tokenPortraits]);
  const board = useMemo<MapBoardTokens>(
    () => ({
      tokens: boardTokens,
      selectedId,
      objects: renderObjects,
      selectedObjectId,
      ghosts,
      fog: fogView,
      onCellClick: pickCell,
      startMarks,
      onHoverCell: (c) => setHoverCell(c ? { col: c.col, row: c.row } : null),
      onHoverToken: canManage ? setHoverToken : undefined,
      moveRange,
      rangeRings: aimInfo?.rings ?? null,
      onExternalDrop: canManage ? (p, cell) => void dropCombatant(p, cell) : undefined,
      // The fog brushes draw on open map only, so token clicks still select while one is on.
      toolActive: (tool !== 'none' && tool !== 'fog' && tool !== 'trace') || !!aim,
      areaTool: tool === 'fog' && canManage && !aim ? fogBrush : null,
      brushSize: fogSize,
      onArea: fogArea,
      onPaint: (cells, mode) => void fogPaint(cells, mode),
      traceTool: canManage && tool === 'trace' && !aim,
      onTrace: traceOut,
      traceFeed: onTrace,
      measure: aimInfo?.measureLine ?? null,
      template: aimInfo?.template ?? null,
      pings: scenePings,
      onGroupToggle: canManage ? toggleGroup : undefined,
      onSelect: (id) => {
        setSelectedId(id);
        if (!id) return;
        const fighters = combatRef.current?.combatants ?? [];
        // A character joins the fight through its sheet, so a player's own token may not be
        // linked by id: their own token still opens their fighter (owner request 2026-11-28).
        const t = tokensRef.current.find((x) => x.id === id);
        const fighter =
          fighters.find((c) => c.tokenId === id) ??
          (!canManage && t?.controlledByViewer && t.actorId
            ? fighters.find((c) => c.isMine)
            : undefined);
        if (fighter) {
          openTab('combat');
          setCombatFocus({ id: fighter.id, at: Date.now() });
        } else if (combatRef.current && !canManage && t?.controlledByViewer) {
          // A player's own token during a fight they have not joined yet: still the fight.
          openTab('combat');
        } else openTab('map');
      },
      onDrag: (id, target) => preview(id, target),
      onDrop: (id, target) => void move(id, target),
      onLand: playTock,
      onNudge: (id, dx, dy) => {
        const t = renderTokens.find((x) => x.id === id);
        if (t) void move(id, { x: t.position.x + dx, y: t.position.y + dy });
      },
    }),
    [
      boardTokens,
      selectedId,
      renderObjects,
      selectedObjectId,
      ghosts,
      fogView,
      pickCell,
      startMarks,
      tool,
      fogBrush,
      fogArea,
      fogSize,
      fogPaint,
      traceOut,
      onTrace,
      aim,
      aimInfo,
      moveRange,
      scenePings,
      openTab,
      preview,
      move,
      dropCombatant,
      canManage,
      toggleGroup,
    ],
  );

  const hoverInfo: HoverInfo | null = (() => {
    if (!canManage || !hoverToken) return null;
    const t = tokens.find((x) => x.id === hoverToken);
    if (!t) return null;
    const fighter = combat?.combatants.find((c) => c.tokenId === t.id) ?? null;
    return {
      name: fighter?.name ?? t.label,
      sheet: (t.actorId && tokenPortraits.sheets.get(t.actorId)) || null,
      statBlock: fighter?.statBlock ?? null,
      hp: fighter?.hp ? { current: fighter.hp.current, max: fighter.hp.max } : null,
    };
  })();

  if (status === 'not-ready') {
    return (
      <div data-testid="live-not-ready">
        <h1>Your character is not ready for play yet</h1>
        <p>
          You can join the table once your character is ready
          {' — '}or the DM lets you play with it before it is finished.
        </p>
        <Link href={`/campaigns/${encodeURIComponent(campaignId)}`} className="button-link primary">
          See what is missing
        </Link>
      </div>
    );
  }
  if (status === 'gone') {
    return (
      <div data-testid="live-gone">
        <h1>Campaign not available</h1>
        <p className="muted">You are not part of this campaign any more, or it was closed.</p>
        <Link href="/campaigns">Back to your campaigns</Link>
      </div>
    );
  }
  if (status === 'signed-out') {
    return (
      <div>
        <h1>Signed out</h1>
        <Link href="/login">Sign in again</Link>
      </div>
    );
  }

  const isSpectator = snapshot?.viewer.role === 'spectator';
  const isDmSide = snapshot?.viewer.role === 'dm' || snapshot?.viewer.role === 'co_dm';
  // A remembered Story tab from a campaign where you were the DM: fall back to Party.
  if (snapshot && !isDmSide && tab === 'story') setTab('party');
  const myCharacter = !canManage ? (snapshot?.viewer.character ?? null) : null;
  const tabs: { id: TableTab; label: string; badge?: number }[] = [
    { id: 'party', label: 'Party & chat', badge: toAccept + unread.chat },
    { id: 'combat', label: combat ? 'Combat (in progress)' : 'Combat' },
    { id: 'dice', label: 'Dice', badge: unread.dice },
    { id: 'map', label: 'Map' },
    // The campaign story: DM side only (the server refuses it to anyone else).
    ...(isDmSide ? [{ id: 'story' as const, label: 'Story' }] : []),
  ];

  // Ask the Keeper (owner request 2026-12-19): no longer a side tab. A feather button at the
  // map's top-left opens it as a bubble of its own, closed with its X. It stays mounted while
  // closed, so the last answer is still there when it opens again.
  const keeperBubble = isDmSide ? (
    <>
      {!keeperOpen && (
        <button
          type="button"
          className="keeper-fab"
          aria-label="Ask the Keeper"
          title="Ask the Keeper"
          onClick={() => setKeeperOpen(true)}
        >
          <TabIcon name="keeper" />
        </button>
      )}
      <section
        className="keeper-bubble"
        role="dialog"
        aria-label="Ask the Keeper"
        hidden={!keeperOpen}
      >
        <header className="keeper-bubble-head">
          <TabIcon name="keeper" />
          <strong>Ask the Keeper</strong>
          <button
            type="button"
            className="keeper-bubble-close"
            aria-label="Close the Keeper"
            title="Close"
            onClick={() => setKeeperOpen(false)}
          >
            <Icon name="x" />
          </button>
        </header>
        <div className="keeper-bubble-body">
          <KeeperPanel
            campaignId={campaignId}
            sceneId={scene?.id ?? null}
            sceneName={scene?.name ?? null}
          />
        </div>
      </section>
    </>
  ) : null;

  // The turn panel (attacks, spells, actions): over the map, or on its own without one.
  const turnPanel =
    menuActor && acting && panelOpen ? (
      <TurnPanel
        onClose={() => {
          setPanelOpen(false);
          choose(null);
        }}
        key={acting.id}
        campaignId={campaignId}
        refreshKey={combat?.version}
        offhandAllowed={combat?.offhandAttacks}
        actor={menuActor}
        economy={acting.economy}
        hp={acting.hp}
        deathSaves={acting.deathSaves}
        onDeathSave={() =>
          void command('combat.act', {
            action: 'deathSave',
            combatantId: acting.id,
          }).then((r) => !r.ok && setNotice(r.message))
        }
        rolls={rolls}
        choosing={choice}
        targets={panelTargets}
        onTargets={pickTargets}
        onFeature={(feature) =>
          void command('combat.act', {
            action: 'feature',
            combatantId: acting.id,
            feature,
          }).then((r) => !r.ok && setNotice(r.message))
        }
        movementLeftFt={actingMove ? moveLeftFt : null}
        onChoose={choose}
        onStandard={(kind) =>
          void command('combat.act', {
            action: 'standard',
            combatantId: acting.id,
            kind,
          }).then((r) => !r.ok && setNotice(r.message))
        }
        onDash={
          actingMove && !actingMove.dashed
            ? () =>
                void command('combat.act', {
                  action: 'dash',
                  combatantId: acting.id,
                }).then((r) => !r.ok && setNotice(r.message))
            : undefined
        }
        onSpend={(kind, note) =>
          void command('combat.act', {
            action: 'spend',
            combatantId: acting.id,
            kind,
            note,
          }).then((r) => !r.ok && setNotice(r.message))
        }
        onEndTurn={() =>
          combat &&
          void command('combat.act', { action: 'turn', direction: 'next' }, combat.version).then(
            (r) => !r.ok && setNotice(r.message),
          )
        }
        onUndo={
          canManage && combat?.canUndo
            ? () =>
                void command('combat.act', { action: 'undo' }).then(
                  (r) => !r.ok && setNotice(r.message),
                )
            : undefined
        }
        onRestore={
          canManage
            ? (kind) =>
                void command('combat.act', {
                  action: 'restore',
                  combatantId: acting.id,
                  kind,
                })
            : undefined
        }
      />
    ) : null;

  return (
    <section
      ref={layout.pageRef}
      aria-label={scene ? `The table: ${scene.name}` : 'The table'}
      className={`table-page${layout.fullscreen ? ' is-fullscreen' : ''}`}
    >
      {combat &&
        !isDmSide &&
        (() => {
          // A fight is starting: my characters still without initiative (owner request
          // 2026-11-23). Players always roll their own; the DM never rolls for them (2026-11-30).
          const mine = combat.combatants.filter((c) => c.isMine && c.initiative === null);
          return (
            <InitiativePrompt
              campaignId={campaignId}
              names={mine.map((c) => c.name)}
              onRoll={async () => {
                const r = await command('combat.act', { action: 'rollInitiative', scope: 'mine' });
                if (!r.ok && r.message !== 'Roll cancelled.') setNotice(r.message);
                return r.ok || r.message === 'Roll cancelled.';
              }}
              onOwnDice={async (natural) => {
                const r = await command('combat.act', {
                  action: 'rollInitiative',
                  scope: 'mine',
                  natural,
                });
                if (!r.ok) setNotice(r.message);
                return r.ok;
              }}
            />
          );
        })()}
      {combat && (
        <RollRequestCard
          campaignId={campaignId}
          refreshKey={combat.version}
          requests={combat.combatants.flatMap((c) =>
            c.isMine && c.rollRequest
              ? [{ combatantId: c.id, name: c.name, label: c.rollRequest.label }]
              : [],
          )}
          roll={async (expression, reason, rollMode) => {
            const r = await command('roll.request', { expression, reason, rollMode });
            if (!r.ok) setNotice(r.message);
            return r.ok;
          }}
        />
      )}
      <TurnBanner combat={combat} />
      <FateMoments combat={combat} campaignId={campaignId} canManage={canManage} />
      <FightEnd
        combat={combat}
        campaignId={campaignId}
        command={command}
        onRescue={() => {
          openTab('combat');
          setAddSignal((n) => n + 1);
        }}
      />
      {combat && !canManage && (
        <PlayerReactions
          campaignId={campaignId}
          combat={combat}
          tokens={tokens}
          upc={upc}
          resolve={async (attackerId, targetId, weapon) => {
            const r = await command('combat.act', {
              action: 'resolve',
              attackerId,
              targetIds: [targetId],
              use: { kind: 'weapon', name: weapon },
              asReaction: true,
            });
            return r.ok ? null : r.message;
          }}
          spendReaction={async (attackerId) => {
            const r = await command('combat.act', {
              action: 'spend',
              combatantId: attackerId,
              kind: 'reaction',
              note: 'opportunity attack',
            });
            return r.ok ? null : r.message;
          }}
        />
      )}
      {/* "Who downed whom", a pop-up in the middle of every screen. */}
      <DownBanner log={combat?.log} colors={nameColors} />
      {/* "You received a gift!" when the DM gives this player's character something. */}
      {myCharacter && <GiftPopup campaignId={campaignId} />}
      {/* A chapter title or narration the DM sends to every screen. */}
      {!canManage && <StoryCardPopup campaignId={campaignId} />}
      {isDmSide && whatsNext && (
        <WhatsNext
          campaignId={campaignId}
          fightEnded={whatsNext === 'fight'}
          onClose={() => setWhatsNext(null)}
          activeSceneId={scene?.isActive ? scene.id : null}
          activate={activate}
        />
      )}
      {/* Rolls show as 3D dice whether or not a map is up. */}
      <DiceOverlay
        rolls={rolls}
        viewerProfileId={null}
        onApply={canManage && combat ? applyRoll : undefined}
        onRoll={
          isSpectator
            ? undefined
            : async (expression, reason, rollMode) => {
                const r = await command('roll.request', { expression, reason, rollMode });
                if (!r.ok) setNotice(r.message);
              }
        }
      />
      {!heldMine && heldOther?.pendingDamage[0] && (
        <div className="held-damage" data-testid="held-damage-other" aria-live="polite">
          <p className="held-damage-other">
            <Icon name="dice" /> <strong>{heldOther.name}</strong> hit{' '}
            {heldOther.pendingDamage[0].target} with {heldOther.pendingDamage[0].with}
            {heldOther.pendingDamage[0].crit ? ' (critical!)' : ''}, rolling{' '}
            {heldOther.pendingDamage[0].dice} damage…
          </p>
        </div>
      )}
      {heldMine && heldFirst && heldKey && (heldKey === heldSkipped || !diceWaitOn()) && (
        <div className="held-damage" data-testid="held-damage">
          <button
            type="button"
            className="primary"
            onClick={() => {
              setHeldSkipped(null);
              void rollHeld(heldMine.id, heldKey);
            }}
          >
            <Icon name="dice" /> Roll damage: {heldFirst.with} → {heldFirst.target} (
            {heldFirst.dice}
            {heldFirst.crit ? ', critical' : ''})
          </button>
        </div>
      )}
      {status === 'error' && (
        <p role="alert" className="alert">
          Could not reach the game. It will retry automatically.
        </p>
      )}
      {joinAsk && (
        <div className="notice-backdrop" onClick={() => joinAsk.done(false)}>
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="join-ask-text"
            className="notice-popup join-ask"
            data-testid="join-ask"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key === 'Escape' && joinAsk.done(false)}
          >
            <p id="join-ask-text">
              <Icon name="swords" /> The fight has started. Add <strong>{joinAsk.name}</strong> to
              it now?
            </p>
            <span className="row">
              <button
                type="button"
                className="primary"
                autoFocus
                onClick={() => joinAsk.done(true)}
              >
                Add to the fight
              </button>
              <button type="button" onClick={() => joinAsk.done(false)}>
                Not now
              </button>
            </span>
          </div>
        </div>
      )}
      {notice && (
        // A real pop-up over the table (owner request 2026-11-20): it never pushes the page
        // around, and stays until it is closed.
        <div className="notice-backdrop" onClick={() => setNotice(null)}>
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="table-notice-text"
            className="notice-popup"
            data-testid="table-notice"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key === 'Escape' && setNotice(null)}
          >
            <p id="table-notice-text">{notice}</p>
            <button
              type="button"
              className="notice-x"
              aria-label="Close"
              autoFocus
              onClick={() => setNotice(null)}
            >
              <Icon name="x" />
            </button>
          </div>
        </div>
      )}

      <div
        ref={layout.layoutRef}
        className={`table-layout${layout.fullscreen ? ' is-fullscreen' : ''}`}
        style={layout.layoutStyle}
      >
        <div className="table-main">
          {view && scene ? (
            <>
              {combat && combat.combatants.length > 0 && (
                <TurnOrder
                  combat={combat}
                  onOpen={(id) => {
                    if (id === combat.activeCombatantId && menuActor) pickCombatant(id);
                    else openTab('combat');
                  }}
                />
              )}
              <PartyHealth campaignId={campaignId} refreshKey={combat?.version ?? null} />
              <div className="map-wrap">
                <TokenHoverCard info={hoverInfo} />
                <MapBoard
                  key={scene.id}
                  view={view}
                  title={scene.name}
                  live={board}
                  fullscreenControl={{
                    active: layout.fullscreen,
                    toggle: layout.toggleFullscreen,
                  }}
                />
                {canManage && combat && (
                  <RulePrompts
                    combat={combat}
                    tokens={tokens}
                    upc={upc}
                    act={(payload, v) => command('combat.act', payload, v)}
                    roll={async (expression, reason, rollMode) => {
                      const r = await command('roll.request', { expression, reason, rollMode });
                      if (!r.ok) setNotice(r.message);
                      return r.ok;
                    }}
                  />
                )}
                {menuActor && acting && !panelOpen && (
                  <button
                    type="button"
                    className="turn-reopen"
                    onClick={() => setPanelOpen(true)}
                    title="Open the turn panel"
                  >
                    <Icon name="swords" /> {acting.isMine ? 'Your turn' : `${acting.name}'s turn`}
                  </button>
                )}
                {turnPanel}
                {!menuActor && acting && combat?.combatants.some((c) => c.isMine) && (
                  <div className="turn-waiting" role="status">
                    <Icon name="hourglass" /> Waiting for <strong>{acting.name}</strong>
                    {upNextMine && (
                      <span className="up-next">
                        {' '}
                        · You're up next. Think about what you'll do!
                      </span>
                    )}
                  </div>
                )}
                {keeperBubble}
                <div className="map-tools" role="group" aria-label="Map tools">
                  <div className="map-tools-icons">
                    {canManage && (
                      <button
                        type="button"
                        aria-pressed={tool === 'trace'}
                        aria-label="Tracer"
                        title="Tracer: press and drag to show everyone a glowing line that fades in a second"
                        onClick={() => chooseTool('trace')}
                      >
                        <Icon name="wand-sparkles" />
                      </button>
                    )}
                  </div>
                  {tool !== 'none' && (
                    <div className="map-tools-status">
                      {tool === 'trace' && (
                        <span className="small muted" role="status">
                          Press and drag on the map: everyone sees the line for a second.
                        </span>
                      )}
                      {tool === 'fog' && (
                        <span className="small muted" role="status">
                          {fogBrush === 'reveal'
                            ? 'Revealing: press and paint over the area to uncover.'
                            : 'Hiding: press and paint over the area to cover with fog.'}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : (
            snapshot && (
              <>
                {keeperBubble && <div className="keeper-host">{keeperBubble}</div>}
                <div className="table-empty card" data-testid="live-empty">
                  <p className="muted">
                    {canManage
                      ? 'Nothing is in play. Open the Map tab and choose a scene to put on the table.'
                      : 'Waiting for the DM to put a scene on the table.'}
                  </p>
                </div>
                {/* No map: the turn panel still shows (owner request 2026-11-30). */}
                {turnPanel && <div className="turn-panel-host">{turnPanel}</div>}
              </>
            )
          )}
          {view && scene && (
            <>
              {aim && (
                <div className="aim-bar" role="status">
                  <span className="aim-title">
                    <Icon name="crosshair" /> {aim.label}
                  </span>
                  <span className="small">
                    {!aimSource
                      ? 'Put this token on the map to aim from it.'
                      : [
                          aim.targeting.rangeFt === 0
                            ? 'Self'
                            : aim.targeting.rangeFt === 5 && !aim.targeting.area
                              ? 'Reach 5 ft'
                              : aim.targeting.rangeFt
                                ? `Range ${aim.targeting.rangeFt}${aim.targeting.longFt ? `/${aim.targeting.longFt}` : ''} ft`
                                : 'No fixed range',
                          aimInfo?.verdict,
                          aimInfo?.caught.length ? `Caught: ${aimInfo.caught.join(', ')}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                  </span>
                  <span className="muted small">
                    {aimLocked ? 'Pinned: click to follow the mouse' : 'Click to pin'} · Esc to stop
                  </span>
                  <button type="button" className="link-button small" onClick={() => setAim(null)}>
                    Done
                  </button>
                </div>
              )}
              {moveRange && acting && (
                <div className="move-bar small" role="status">
                  <EconomyPips e={acting.economy} compact />
                  <Icon name="footprints" /> <strong>{acting.name}</strong>: {moveLeftFt} ft of
                  movement left
                  {actingMove?.dashed ? ' (dashed)' : ''}
                  {!actingMove?.dashed && (
                    <button
                      type="button"
                      className="link-button small"
                      onClick={() =>
                        void command('combat.act', { action: 'dash', combatantId: acting.id }).then(
                          (r) => !r.ok && setNotice(r.message),
                        )
                      }
                    >
                      <Icon name="wind" /> Dash
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {snapshot && <div {...layout.splitterProps} />}
        {snapshot && (
          <aside
            ref={layout.sideRef}
            className={`table-side${layout.collapsed ? ' is-collapsed' : ''}`}
            aria-label="Table panels"
            style={layout.sideStyle}
          >
            {layout.collapsed && (
              <button
                type="button"
                className="side-restore"
                onClick={() => layout.setCollapsed(false)}
                aria-label="Show the side panel"
                title="Show the side panel"
              >
                «
              </button>
            )}
            {layout.fullscreen && (
              <div className="side-grip" {...layout.moveProps}>
                <span aria-hidden="true" />
                <button
                  type="button"
                  className="side-minimize"
                  onClick={() => layout.setCollapsed(true)}
                  aria-label="Minimize the side panel"
                  title="Minimize the side panel"
                >
                  »
                </button>
              </div>
            )}
            <div className="side-tabs" role="tablist" aria-label="Table panels">
              <SlidingPill />
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  id={`tab-${t.id}`}
                  aria-selected={tab === t.id}
                  aria-controls={`panel-${t.id}`}
                  aria-label={t.label}
                  title={t.label}
                  className={t.id === 'combat' && combat ? 'tab-live' : undefined}
                  onClick={() => openTab(t.id)}
                >
                  <TabIcon name={t.id} />
                  {t.badge ? (
                    <span className="tab-badge" aria-label={`${t.badge} new`}>
                      {t.badge > 9 ? '9+' : t.badge}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
            <h2 className="side-title" {...layout.moveProps}>
              {tabs.find((t) => t.id === tab)?.label ?? ''}
            </h2>

            <div
              role="tabpanel"
              id="panel-party"
              aria-labelledby="tab-party"
              hidden={tab !== 'party'}
              className="side-panel party-chat"
            >
              {myCharacter && scene && (
                <PlaceMine
                  character={myCharacter}
                  onScene={tokens.some((t) => t.actorId === myCharacter.id)}
                  command={command}
                  onDone={setNotice}
                />
              )}
              {myCharacter && <LevelUpCallout campaignId={campaignId} />}
              {myCharacter && <MySheetButton campaignId={campaignId} />}
              {isDmSide && <PartyReview campaignId={campaignId} />}
              <Party campaignId={campaignId} presence={presence} dmSide={isDmSide} />
              {isDmSide && (
                <details className="fold">
                  <summary>DM tools: give items, level up</summary>
                  <div className="fold-body">
                    {snapshot.viewer.role === 'dm' && <GiveLootButton campaignId={campaignId} />}
                    <p className="small muted">Level up the party (milestone)</p>
                    <MilestoneControl campaignId={campaignId} />
                  </div>
                </details>
              )}
              {snapshot.viewer.role === 'player' && (
                <details className="fold">
                  <summary>My cheat sheet</summary>
                  <div className="fold-body">
                    <CheatSheet
                      onAim={scene ? startAim : undefined}
                      campaignId={campaignId}
                      refreshKey={combat?.version}
                      rolls={rolls}
                      rollInitiative={
                        combat?.combatants.some((c) => c.isMine)
                          ? () =>
                              void command('combat.act', {
                                action: 'rollInitiative',
                                scope: 'mine',
                              }).then((r) => {
                                if (!r.ok) setNotice(r.message);
                                else openTab('combat');
                              })
                          : undefined
                      }
                      roll={async (expression, reason, rollMode) => {
                        const r = await command('roll.request', { expression, reason, rollMode });
                        if (!r.ok) setNotice(r.message);
                        return r.ok;
                      }}
                    />
                  </div>
                </details>
              )}
              <h3 className="party-chat-head">Chat</h3>
              <ChatPanel
                log={combat?.log ?? []}
                colors={nameColors}
                campaignId={campaignId}
                messages={messages}
                command={command}
                canPost={!isSpectator}
              />
            </div>

            <div
              role="tabpanel"
              id="panel-combat"
              aria-labelledby="tab-combat"
              hidden={tab !== 'combat'}
              className="side-panel"
            >
              {canManage &&
                scene &&
                (snapshot.viewer.role === 'dm' || snapshot.viewer.role === 'co_dm') && (
                  <EnemyTray
                    campaignId={campaignId}
                    labels={tokenLabels}
                    onPlace={(d) => void placeEnemy(d, null)}
                    defaultOpen={!combat || combat.activeCombatantId === null}
                  />
                )}
              <CombatPanel
                onHidden={(c, hidden) => syncTokenHidden(c.tokenId, hidden)}
                onPick={pickCombatant}
                focus={combatFocus}
                addSignal={addSignal}
                onAim={scene ? startAim : undefined}
                campaignId={campaignId}
                combat={combat}
                command={command}
                canStart={snapshot.viewer.role === 'dm' || snapshot.viewer.role === 'co_dm'}
                canAct={!isSpectator}
                stripShown={!!view && !!scene && !!combat?.combatants.length}
                rolls={rolls}
                onMap={canManage && scene ? onMapNames : undefined}
                offFight={offFight}
              />
              {!combat && !canManage && <p className="muted small">No combat right now.</p>}
            </div>

            <div
              role="tabpanel"
              id="panel-dice"
              aria-labelledby="tab-dice"
              hidden={tab !== 'dice'}
              className="side-panel"
            >
              <DicePanel
                rolls={rolls}
                command={command}
                canRoll={!isSpectator}
                onApply={canManage && combat ? applyRoll : undefined}
                waitingFor={
                  !canManage &&
                  acting &&
                  !acting.isMine &&
                  combat?.combatants.some((c) => c.isMine) &&
                  !combat.combatants.some((c) => c.isMine && c.rollRequest)
                    ? acting.name
                    : null
                }
              />
            </div>

            {isDmSide &&
              typeof document !== 'undefined' &&
              createPortal(
                // The story pops out big for reading (owner request 2026-12-19): picking the
                // Story tab opens it over the table; its X (or Esc) goes back to the last tab.
                <div
                  className="story-pop-backdrop"
                  hidden={tab !== 'story'}
                  onClick={(e) => {
                    if (e.target === e.currentTarget) openTab(beforeStory.current);
                  }}
                >
                  <div
                    role="tabpanel"
                    id="panel-story"
                    aria-labelledby="tab-story"
                    aria-modal="true"
                    className="story-pop"
                  >
                    <header className="story-pop-head">
                      <TabIcon name="story" />
                      <strong>Story</strong>
                      <button
                        type="button"
                        className="story-pop-close"
                        aria-label="Close the story"
                        title="Close (Esc)"
                        onClick={() => openTab(beforeStory.current)}
                      >
                        <Icon name="x" />
                      </button>
                    </header>
                    <div className="story-pop-body">
                      <StoryTab
                        campaignId={campaignId}
                        active={tab === 'story'}
                        command={command}
                        combatRunning={!!combat}
                        onCombatStarted={() => {
                          openTab('combat');
                          // Jump to the table: bring the map into view (it sits above the
                          // panels on narrow screens).
                          document
                            .querySelector('.map-wrap')
                            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        activeSceneId={scene?.isActive ? scene.id : null}
                        activate={activate}
                        onWhatsNext={() => setWhatsNext('tab')}
                      />
                    </div>
                  </div>
                </div>,
                document.body,
              )}

            <div
              role="tabpanel"
              id="panel-map"
              aria-labelledby="tab-map"
              hidden={tab !== 'map'}
              className="side-panel"
            >
              {canManage && group.size > 0 && (
                <GroupBar
                  tokens={tokens.filter((t) => group.has(t.id))}
                  command={command}
                  onHidden={syncFighterHidden}
                  onClear={() => setGroup(new Set())}
                  onDone={(m) => m && setNotice(m)}
                />
              )}
              {selected && (
                <TokenPanel
                  key={selected.id}
                  token={selected}
                  canManage={canManage}
                  base={base}
                  command={command}
                  onHidden={syncFighterHidden}
                  onDone={setNotice}
                  onClose={() => setSelectedId(null)}
                  figureStats={tokenModels.stats}
                />
              )}
              {canManage && selectedObject && (
                <ObjectPanel
                  key={selectedObject.id}
                  object={selectedObject}
                  dmLayerIds={dmLayerIds}
                  command={command}
                  onDone={setNotice}
                  onClose={() => setSelectedObjectId(null)}
                />
              )}
              {canManage && (
                <details className="fold" open={!scene}>
                  <summary>
                    <span className="fold-icon" aria-hidden="true">
                      <Icon name="map" />
                    </span>{' '}
                    Scenes
                  </summary>
                  <div className="fold-body">
                    <SceneSwitcher
                      base={base}
                      activeId={scene?.isActive ? scene.id : null}
                      activate={activate}
                    />
                  </div>
                </details>
              )}
              {/* Right under Scenes (owner request 2026-11-28). */}
              {scene && (
                <details className="fold" open>
                  <summary>
                    <span className="fold-icon" aria-hidden="true">
                      <Icon name="drama" />
                    </span>{' '}
                    Tokens
                    <span className="fold-badge">{tokens.length}</span>
                  </summary>
                  <div className="fold-body">
                    <TokenList
                      tokens={tokens}
                      canManage={canManage}
                      selectedId={selectedId}
                      onSelect={setSelectedId}
                      dmLayerIds={dmLayerIds}
                      inFog={inFog}
                      group={canManage ? group : null}
                      onGroupToggle={toggleGroup}
                    />
                  </div>
                </details>
              )}
              {canManage && scene && (
                <>
                  <details className="fold">
                    <summary>
                      <span className="fold-icon" aria-hidden="true">
                        <Icon name="fog" />
                      </span>{' '}
                      Fog
                      {scene.fog.enabled && <span className="fold-badge">on</span>}
                    </summary>
                    <div className="fold-body">
                      <FogControls
                        scene={scene}
                        command={command}
                        onDone={setNotice}
                        brush={tool === 'fog' ? fogBrush : null}
                        size={fogSize}
                        setSize={setFogSize}
                        setBrush={(b) => {
                          if (b) setFogBrush(b);
                          if ((b !== null) !== (tool === 'fog')) chooseTool('fog');
                        }}
                      />
                    </div>
                  </details>
                  <details className="fold">
                    <summary>
                      <span className="fold-icon" aria-hidden="true">
                        <Icon name="plus" />
                      </span>{' '}
                      Add a token
                    </summary>
                    <div className="fold-body">
                      <AddToken
                        scene={scene}
                        command={command}
                        onDone={setNotice}
                        at={() => startFor(scene, sceneStarts.starts, 'enemies', 1, tokens)}
                      />
                    </div>
                  </details>
                  <details className="fold">
                    <summary>
                      <span className="fold-icon" aria-hidden="true">
                        <Icon name="pushpin" />
                      </span>{' '}
                      Add a pin, shape or note
                    </summary>
                    <div className="fold-body">
                      <AddToMap scene={scene} command={command} onDone={setNotice} />
                    </div>
                  </details>
                  <details className="fold">
                    <summary>
                      <span className="fold-icon" aria-hidden="true">
                        <Icon name="brick-wall" />
                      </span>{' '}
                      Layers
                    </summary>
                    <div className="fold-body">
                      <LayerLocks scene={scene} command={command} onDone={setNotice} />
                    </div>
                  </details>
                </>
              )}
              {scene && (
                <>
                  {objects.length > 0 && (
                    <details className="fold">
                      <summary>
                        <span className="fold-icon" aria-hidden="true">
                          <Icon name="pin" />
                        </span>{' '}
                        Pins, shapes and notes
                        <span className="fold-badge">{objects.length}</span>
                      </summary>
                      <div className="fold-body">
                        <ObjectList
                          objects={objects}
                          dmLayerIds={dmLayerIds}
                          selectedId={selectedObjectId}
                          onSelect={canManage ? setSelectedObjectId : null}
                        />
                      </div>
                    </details>
                  )}
                </>
              )}
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}

/** Screen-reader friendly list of what is on the table (the canvas itself is not). */
function TokenList({
  tokens,
  canManage,
  selectedId,
  onSelect,
  dmLayerIds,
  inFog,
  group,
  onGroupToggle,
}: {
  tokens: AnyToken[];
  canManage: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  dmLayerIds: ReadonlySet<string>;
  inFog: (p: Point) => boolean;
  group: ReadonlySet<string> | null;
  onGroupToggle: (id: string) => void;
}) {
  return (
    <section aria-labelledby="token-list-heading">
      <h2 id="token-list-heading" className="small">
        On the table ({tokens.length})
      </h2>
      <ul className="plain" data-testid="token-list">
        {tokens.map((t) => (
          <li key={t.id} data-token-id={t.id}>
            {group && (
              <input
                type="checkbox"
                aria-label={`Add ${t.label || 'token'} to the group`}
                checked={group.has(t.id)}
                onChange={() => onGroupToggle(t.id)}
              />
            )}{' '}
            <button
              type="button"
              className="link-button"
              aria-pressed={t.id === selectedId}
              onClick={() => onSelect(t.id)}
            >
              {t.label || 'Unnamed token'}
            </button>{' '}
            <span className="muted small" data-testid="token-cell">
              {cellText(t.position)}
            </span>
            {!canManage && t.controlledByViewer && <span className="chip small">yours</span>}
            {'visibility' in t && (t.visibility !== 'party' || dmLayerIds.has(t.layerId)) ? (
              <span className="chip small chip-hidden" title="Players cannot see this token">
                hidden
              </span>
            ) : canManage && inFog(t.position) ? (
              <span className="chip small chip-fog" title="Under fog: players cannot see it">
                in fog
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** DM: act on several tokens at once (each change is its own versioned command). */
function GroupBar({
  tokens,
  command,
  onHidden,
  onClear,
  onDone,
}: {
  tokens: AnyToken[];
  command: Command;
  /** Keep a token's fighter hidden / shown with it. */
  onHidden: (tokenId: string, hidden: boolean) => Promise<void>;
  onClear: () => void;
  onDone: (msg: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: (t: AnyToken) => Promise<{ ok: boolean; message?: string }>) => {
    setBusy(true);
    const results = await Promise.all(tokens.map(fn));
    setBusy(false);
    const failed = results.filter((r) => !r.ok).length;
    onDone(failed ? `${failed} of ${tokens.length} tokens could not be changed.` : null);
  };
  const vis = (v: 'dm' | 'party') =>
    run(async (t) => {
      if (!('visibility' in t)) return { ok: false };
      const r = await command(
        'token.update',
        { tokenId: t.id, changes: { visibility: v } },
        t.version,
      );
      if (r.ok) await onHidden(t.id, v === 'dm');
      return r;
    });
  return (
    <div className="group-bar" role="group" aria-label="Group of tokens">
      <strong className="small">{tokens.length} selected</strong>
      <button type="button" disabled={busy} onClick={() => void vis('dm')}>
        <Icon name="eye-off" /> Hide
      </button>
      <button type="button" disabled={busy} onClick={() => void vis('party')}>
        <Icon name="eye" /> Show
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          if (!window.confirm(`Remove ${tokens.length} tokens from the map?`)) return;
          void run((t) => command('token.delete', { tokenId: t.id }, t.version)).then(onClear);
        }}
      >
        <Icon name="trash" /> Remove
      </button>
      <button type="button" className="link-button small" onClick={onClear}>
        Clear
      </button>
      <span className="muted small">Shift-click tokens on the map to add more.</span>
    </div>
  );
}

function AddToken({
  scene,
  command,
  onDone,
  at,
}: {
  scene: Scene;
  command: Command;
  /** Where it starts: the free squares by the enemy start spot. */
  at: () => { x: number; y: number };
  onDone: (msg: string | null) => void;
}) {
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const place = async () => {
    // Start by the enemy start spot; the DM then drags it where it belongs.
    const centre = at();
    setBusy(true);
    const r = await command('token.create', {
      sceneId: scene.id,
      label: label.trim(),
      position: centre,
    });
    setBusy(false);
    onDone(r.ok ? null : r.message);
    if (r.ok) setLabel('');
  };
  return (
    <form
      className="stack"
      aria-label="Add a token"
      onSubmit={(e) => {
        e.preventDefault();
        void place();
      }}
    >
      <label>
        New token name{' '}
        <input value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <button type="submit" disabled={busy}>
        Add token
      </button>
    </form>
  );
}

function TokenPanel({
  token,
  canManage,
  base,
  command,
  onHidden,
  onDone,
  onClose,
  figureStats,
}: {
  token: AnyToken;
  canManage: boolean;
  base: string;
  command: Command;
  /** The 3D figures readout (DM). */
  figureStats?: () => ModelStageStats | null;
  /** Keep the token's fighter hidden / shown with it. */
  onHidden: (tokenId: string, hidden: boolean) => Promise<void>;
  onDone: (msg: string | null) => void;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(token.label);
  const [busy, setBusy] = useState(false);
  const [actors, setActors] = useState<ActorSummary[] | null>(null);
  const manager = 'visibility' in token ? token : null;

  useEffect(() => {
    if (!canManage) return;
    let cancelled = false;
    callGameApi(`${base}/actors`)
      .then((r) => {
        if (!cancelled) setActors(ActorListResponse.parse(r.json).data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [canManage, base]);

  const update = async (changes: Record<string, unknown>) => {
    if (token.version === undefined) return;
    setBusy(true);
    const r = await command('token.update', { tokenId: token.id, changes }, token.version);
    setBusy(false);
    onDone(r.ok ? null : r.message);
    return r.ok;
  };
  const remove = async () => {
    setBusy(true);
    const r = await command('token.delete', { tokenId: token.id }, token.version);
    setBusy(false);
    onDone(r.ok ? null : r.message);
    if (r.ok) onClose();
  };

  return (
    <section className="card" aria-labelledby="token-panel-heading" data-testid="token-panel">
      <h2 id="token-panel-heading" className="small">
        {token.label || 'Unnamed token'} <span className="muted">({cellText(token.position)})</span>
      </h2>
      {/* No turn left / right: facing does not matter (owner 2026-11-28). */}
      {!token.controlledByViewer && (
        <p className="muted small">You can look, but this token is not yours to move.</p>
      )}
      {token.controlledByViewer && token.version !== undefined && (
        <FigurePicker
          modelId={token.modelId ?? null}
          size={token.size.width}
          canManage={canManage}
          busy={busy}
          onChange={(changes) => void update(changes)}
          stats={figureStats}
        />
      )}
      {canManage && manager && (
        <div className="stack">
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void update({ label: label.trim() });
            }}
          >
            <label>
              Name{' '}
              <input value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
            </label>{' '}
            <button type="submit" disabled={busy || label.trim() === token.label}>
              Rename
            </button>
          </form>
          <label>
            Size{' '}
            <select
              value={String(token.size.width)}
              disabled={busy}
              onChange={(e) => {
                const v = Number(e.target.value);
                void update({ size: { width: v, height: v } });
              }}
            >
              {TOKEN_SIZE_VALUES.map((v) => (
                <option key={v} value={v}>
                  {v === 0.5 ? 'Tiny (½ square)' : `${v} × ${v} squares`}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={manager.visibility !== 'party'}
              disabled={busy}
              onChange={(e) => {
                const hide = e.target.checked;
                void update({ visibility: hide ? 'dm' : 'party' }).then(async (ok) => {
                  if (ok) await onHidden(token.id, hide);
                });
              }}
            />{' '}
            Hidden from players
          </label>
          <label>
            <input
              type="checkbox"
              checked={manager.isLocked}
              disabled={busy}
              onChange={(e) => void update({ isLocked: e.target.checked })}
            />{' '}
            Locked (players cannot move it)
          </label>
          <label>
            <input
              type="checkbox"
              checked={!!token.down}
              disabled={busy}
              onChange={(e) => void update({ down: e.target.checked })}
            />{' '}
            Defeated (lies on the map, stays out of the next fight)
          </label>
          <label>
            Belongs to{' '}
            <select
              data-testid="token-actor"
              value={manager.actorId ?? ''}
              disabled={busy || !actors}
              onChange={(e) => void update({ actorId: e.target.value || null })}
            >
              <option value="">Nobody (DM only)</option>
              {(actors ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.ownerDisplayName ? ` — ${a.ownerDisplayName}` : ''}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>
            Remove token
          </button>
        </div>
      )}
      <p>
        <button type="button" className="link-button" onClick={onClose}>
          Close
        </button>
      </p>
    </section>
  );
}

function SceneSwitcher({
  base,
  activeId,
  activate,
}: {
  base: string;
  activeId: string | null;
  activate: (sceneId: string | null) => Promise<string | null>;
}) {
  const [scenes, setScenes] = useState<Scene[] | null>(null);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    callGameApi(`${base}/scenes`)
      .then((r) => {
        if (!cancelled) setScenes(SceneListResponse.parse(r.json).data);
      })
      .catch(() => {
        if (!cancelled) setProblem('Could not load your scenes.');
      });
    return () => {
      cancelled = true;
    };
  }, [base]);

  const run = async (sceneId: string | null) => {
    setBusy(true);
    setProblem(await activate(sceneId));
    setBusy(false);
  };

  return (
    <form
      className="row"
      aria-label="Scene in play"
      onSubmit={(e) => {
        e.preventDefault();
        if (choice) void run(choice);
      }}
    >
      <label>
        Scene{' '}
        <select
          data-testid="scene-choice"
          value={choice}
          onChange={(e) => setChoice(e.target.value)}
          disabled={!scenes || busy}
        >
          <option value="">Choose a scene…</option>
          {(scenes ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {s.id === activeId ? ' (in play)' : ''}
            </option>
          ))}
        </select>
      </label>{' '}
      <button type="submit" disabled={!choice || busy || choice === activeId}>
        Put in play
      </button>{' '}
      <button type="button" disabled={busy || !activeId} onClick={() => void run(null)}>
        Clear the table
      </button>
      {problem && (
        <p role="alert" className="alert">
          {problem}
        </p>
      )}
    </form>
  );
}
