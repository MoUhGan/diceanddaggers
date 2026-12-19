'use client';

import { Icon } from '../../../../features/ui/icon';
import { cellAt, sceneGridBounds, snapCenter } from '@vtt/game-engine';
import type { RenderObject } from '@vtt/map-renderer';
import type { Scene } from '@vtt/shared';
import { useState } from 'react';
import type { AnyObject, CommandResult } from '../../../../features/live/use-campaign-live';

/**
 * Map objects and layer locks on the live table (T2.35). Everything here is a REQUEST to
 * the server; what the page shows comes back from it, projected for this viewer. Players
 * and spectators only ever receive objects meant for them — DM-only ones never arrive.
 */

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

const KIND_TEXT: Record<AnyObject['kind'], string> = {
  pin: 'Marker',
  shape: 'Area',
  text: 'Note',
  drawing: 'Drawing',
};

export const objectText = (o: AnyObject) =>
  o.kind === 'text' ? o.properties.text : o.kind === 'drawing' ? '' : o.properties.label;

/** Is this object hidden from players? Only a manager's view can say so. */
export const objectHidden = (o: AnyObject, dmLayerIds: ReadonlySet<string>) =>
  'visibility' in o ? o.visibility !== 'party' || dmLayerIds.has(o.layerId) : false;

export function toRenderObject(o: AnyObject, dmLayerIds: ReadonlySet<string>): RenderObject {
  return {
    id: o.id,
    kind: o.kind,
    ...o.transform,
    text: objectText(o),
    color: o.properties.color,
    hiddenFromPlayers: objectHidden(o, dmLayerIds),
    ...(o.kind === 'drawing'
      ? {
          points: o.properties.points.map(([x, y]) => ({ x, y })),
          lineWidth: o.properties.width,
        }
      : {}),
  };
}

const squareText = (o: AnyObject) => {
  const c = cellAt({ x: o.transform.x, y: o.transform.y });
  return `square ${c.col}, ${c.row}`;
};

/** Accessible list of map objects (all viewers; only what they were sent). */
export function ObjectList({
  objects,
  dmLayerIds,
  selectedId,
  onSelect,
}: {
  objects: AnyObject[];
  dmLayerIds: ReadonlySet<string>;
  selectedId: string | null;
  onSelect: ((id: string) => void) | null;
}) {
  if (objects.length === 0) return null;
  return (
    <section aria-labelledby="object-list-heading">
      <h2 id="object-list-heading" className="small">
        On the map ({objects.length})
      </h2>
      <ul className="plain" data-testid="object-list">
        {objects.map((o) => (
          <li key={o.id} data-object-id={o.id}>
            {onSelect ? (
              <button
                type="button"
                className="link-button"
                aria-pressed={o.id === selectedId}
                onClick={() => onSelect(o.id)}
              >
                {objectText(o) || KIND_TEXT[o.kind]}
              </button>
            ) : (
              <span>{objectText(o) || KIND_TEXT[o.kind]}</span>
            )}{' '}
            <span className="muted small">
              {KIND_TEXT[o.kind]} · {squareText(o)}
            </span>
            {objectHidden(o, dmLayerIds) && <span className="chip chip-muted small">DM only</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** DM: place a marker, area or note in the middle of the map (then move it). */
export function AddToMap({
  scene,
  command,
  onDone,
}: {
  scene: Scene;
  command: Command;
  onDone: (msg: string | null) => void;
}) {
  const [kind, setKind] = useState<AnyObject['kind']>('pin');
  const [text, setText] = useState('');
  const [dmOnly, setDmOnly] = useState(false);
  const [busy, setBusy] = useState(false);

  const add = async () => {
    const b = sceneGridBounds(scene.dimensions, {
      cellPixels: scene.grid.cellPixels,
      originX: scene.grid.originX,
      originY: scene.grid.originY,
    });
    const size = kind === 'shape' ? 2 : 1;
    const c = snapCenter(
      { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 },
      { width: size, height: size },
    );
    const object =
      kind === 'text'
        ? { kind, properties: { text: text.trim() || 'Note' } }
        : { kind, properties: { label: text.trim() } };
    setBusy(true);
    const r = await command('object.create', {
      sceneId: scene.id,
      layer: dmOnly ? 'gm' : 'objects',
      transform: { x: c.x, y: c.y, width: size, height: size },
      object,
    });
    setBusy(false);
    onDone(r.ok ? null : r.message);
    if (r.ok) setText('');
  };

  return (
    <form
      className="stack"
      aria-label="Add to the map"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <label>
        What to add{' '}
        <select value={kind} onChange={(e) => setKind(e.target.value as AnyObject['kind'])}>
          <option value="pin">Marker</option>
          <option value="shape">Area</option>
          <option value="text">Note</option>
        </select>
      </label>
      <label>
        {kind === 'text' ? 'Note text' : 'Map label'}{' '}
        <input
          value={text}
          maxLength={kind === 'text' ? 500 : 120}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <label>
        <input type="checkbox" checked={dmOnly} onChange={(e) => setDmOnly(e.target.checked)} /> DM
        only (players never receive it)
      </label>
      <button type="submit" disabled={busy}>
        Add to map
      </button>
    </form>
  );
}

/** DM: move, rename, hide/show and remove a selected object. */
export function ObjectPanel({
  object,
  dmLayerIds,
  command,
  onDone,
  onClose,
}: {
  object: AnyObject;
  dmLayerIds: ReadonlySet<string>;
  command: Command;
  onDone: (msg: string | null) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(objectText(object));
  const [busy, setBusy] = useState(false);
  const version = 'version' in object ? object.version : undefined;
  const onDmLayer = dmLayerIds.has(object.layerId);

  const update = async (changes: Record<string, unknown>) => {
    if (version === undefined) return;
    setBusy(true);
    const r = await command('object.update', { objectId: object.id, changes }, version);
    setBusy(false);
    onDone(r.ok ? null : r.message);
  };
  const nudge = (dx: number, dy: number) =>
    void update({
      transform: { ...object.transform, x: object.transform.x + dx, y: object.transform.y + dy },
    });
  const rename = () =>
    void update({
      properties:
        object.kind === 'text'
          ? { text: text.trim() || 'Note', color: object.properties.color }
          : { label: text.trim(), color: object.properties.color },
    });
  const remove = async () => {
    setBusy(true);
    const r = await command('object.delete', { objectId: object.id }, version);
    setBusy(false);
    onDone(r.ok ? null : r.message);
    if (r.ok) onClose();
  };

  return (
    <section className="card" aria-labelledby="object-panel-heading" data-testid="object-panel">
      <h2 id="object-panel-heading" className="small">
        {objectText(object) || KIND_TEXT[object.kind]}{' '}
        <span className="muted">
          ({KIND_TEXT[object.kind]}, {squareText(object)})
        </span>
      </h2>
      <p className="row" aria-label="Move">
        <button type="button" disabled={busy} onClick={() => nudge(-1, 0)} aria-label="Move left">
          <Icon name="arrow-left" />
        </button>
        <button type="button" disabled={busy} onClick={() => nudge(0, -1)} aria-label="Move up">
          <Icon name="arrow-up" />
        </button>
        <button type="button" disabled={busy} onClick={() => nudge(0, 1)} aria-label="Move down">
          <Icon name="arrow-down" />
        </button>
        <button type="button" disabled={busy} onClick={() => nudge(1, 0)} aria-label="Move right">
          <Icon name="arrow-right" />
        </button>
      </p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          rename();
        }}
      >
        <label>
          {object.kind === 'text' ? 'Text' : 'Label'}{' '}
          <input
            value={text}
            maxLength={object.kind === 'text' ? 500 : 120}
            onChange={(e) => setText(e.target.value)}
          />
        </label>{' '}
        <button type="submit" disabled={busy || text.trim() === objectText(object)}>
          Save
        </button>
      </form>
      <label>
        <input
          type="checkbox"
          checked={onDmLayer}
          disabled={busy}
          onChange={(e) => void update({ layer: e.target.checked ? 'gm' : 'objects' })}
        />{' '}
        DM only (on the DM layer)
      </label>
      <p className="row">
        <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>
          Remove from map
        </button>{' '}
        <button type="button" className="link-button" onClick={onClose}>
          Close
        </button>
      </p>
    </section>
  );
}

const LOCKABLE = [
  { key: 'tokens', text: 'Tokens' },
  { key: 'objects', text: 'Map objects' },
  { key: 'gm', text: 'DM layer' },
] as const;

/** DM: lock layers. A locked layer refuses every change — for the DM too — until unlocked. */
export function LayerLocks({
  scene,
  command,
  onDone,
}: {
  scene: Scene;
  command: Command;
  onDone: (msg: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const set = async (layer: string, isLocked: boolean) => {
    setBusy(true);
    const r = await command('layer.update', { sceneId: scene.id, layer, isLocked });
    setBusy(false);
    onDone(r.ok ? null : r.message);
  };
  return (
    <fieldset className="plain-fieldset" data-testid="layer-locks">
      <legend className="small">Lock layers</legend>
      {LOCKABLE.map(({ key, text }) => {
        const layer = scene.layers.find((l) => l.key === key);
        if (!layer) return null;
        return (
          <label key={key}>
            <input
              type="checkbox"
              checked={layer.isLocked}
              disabled={busy}
              onChange={(e) => void set(key, e.target.checked)}
            />{' '}
            {text} locked
          </label>
        );
      })}
    </fieldset>
  );
}
