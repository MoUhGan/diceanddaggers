'use client';

import { Icon } from '../ui/icon';
import { ResourceResponse, type CharacterSheet, type ResourceRequest } from '@vtt/shared';
import { useState } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';

/**
 * Spell slots, hit dice, custom counters and rests on the cheat sheet (owner request
 * 2026-11-18). Every change goes to the server, which rolls the short-rest hit dice.
 */
export function ResourcesPanel({
  campaignId,
  sheet,
  slotMax,
  hitDie,
  onSheet,
}: {
  campaignId: string;
  sheet: CharacterSheet;
  /** Slots per spell level from the builder's rules (empty for non-casters / hand-filled). */
  slotMax: number[];
  hitDie: number | null;
  onSheet: (s: CharacterSheet) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [dice, setDice] = useState(1);
  const r = sheet.resources;
  const level = sheet.level ?? 1;
  const hdLeft = Math.max(0, level - r.hitDiceUsed);

  const send = async (body: ResourceRequest) => {
    setBusy(true);
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(sheet.id)}/resources`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      const d = ResourceResponse.parse(json).data;
      onSheet(d.sheet);
      setMsg({ ok: true, text: d.message });
    } catch (err) {
      setMsg({ ok: false, text: describeFailure(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cheat-resources">
      {slotMax.some((n) => n > 0) && (
        <div className="res-block">
          <span className="stat-label">Spell slots</span>
          {slotMax.map((max, i) => {
            if (!max) return null;
            const usedN = r.slotsUsed[i] ?? 0;
            return (
              <div key={i} className="res-row">
                <span className="small">Level {i + 1}</span>
                <span className="pips">
                  {Array.from({ length: max }, (_, k) => {
                    const available = k < max - usedN;
                    return (
                      <button
                        key={k}
                        type="button"
                        disabled={busy}
                        className={`slot-pip${available ? ' on' : ''}`}
                        aria-label={
                          available ? `Use a level ${i + 1} slot` : `Get a level ${i + 1} slot back`
                        }
                        title={available ? 'Use this slot' : 'Get it back'}
                        onClick={() =>
                          void send({ op: 'slot', level: i + 1, delta: available ? 1 : -1 })
                        }
                      />
                    );
                  })}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {r.trackers.length > 0 && (
        <div className="res-block">
          <span className="stat-label">Abilities</span>
          {r.trackers.map((t) => (
            <div key={t.name} className="res-row">
              <span className="small">
                {t.name}{' '}
                <span className="muted">({t.reset === 'short' ? 'short' : 'long'} rest)</span>
              </span>
              <span className="pips">
                {Array.from({ length: t.max }, (_, k) => {
                  const available = k < t.max - t.used;
                  return (
                    <button
                      key={k}
                      type="button"
                      disabled={busy}
                      className={`slot-pip tracker${available ? ' on' : ''}`}
                      aria-label={available ? `Use ${t.name}` : `Get a use of ${t.name} back`}
                      onClick={() =>
                        void send({ op: 'tracker', name: t.name, delta: available ? 1 : -1 })
                      }
                    />
                  );
                })}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="res-block">
        <div className="res-row">
          <span className="small">
            <strong>Hit dice</strong> {hdLeft} of {level}
            {hitDie ? ` (d${hitDie})` : ''}
          </span>
        </div>
        <div className="rest-row">
          <span className="rest-short">
            <input
              type="number"
              min={0}
              max={hdLeft}
              value={Math.min(dice, hdLeft)}
              aria-label="Hit dice to spend"
              onChange={(e) => setDice(Math.max(0, Math.trunc(Number(e.target.value)) || 0))}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void send({ op: 'shortRest', hitDice: Math.min(dice, hdLeft) })}
              title="Spend that many hit dice (rolled for you) and reset short-rest abilities"
            >
              <Icon name="coffee" /> Short rest
            </button>
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (window.confirm('Take a long rest? HP, spell slots and abilities are restored.'))
                void send({ op: 'longRest' });
            }}
          >
            <Icon name="moon" /> Long rest
          </button>
        </div>
      </div>

      <button type="button" className="link-button small" onClick={() => setEditing((e) => !e)}>
        {editing ? 'Done editing abilities' : '+ Track an ability (Rage, Second Wind…)'}
      </button>
      {editing && (
        <TrackerEditor
          trackers={r.trackers}
          busy={busy}
          onSave={(trackers) => void send({ op: 'trackers', trackers })}
        />
      )}
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`small ${msg.ok ? 'res-msg' : 'alert'}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}

function TrackerEditor({
  trackers,
  busy,
  onSave,
}: {
  trackers: CharacterSheet['resources']['trackers'];
  busy: boolean;
  onSave: (t: CharacterSheet['resources']['trackers']) => void;
}) {
  const [name, setName] = useState('');
  const [max, setMax] = useState(1);
  const [reset, setReset] = useState<'short' | 'long'>('long');
  return (
    <div className="tracker-editor stack small">
      {trackers.map((t) => (
        <div key={t.name} className="row">
          <span>
            {t.name} · {t.max}/{t.reset} rest
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => onSave(trackers.filter((x) => x.name !== t.name))}
          >
            Remove
          </button>
        </div>
      ))}
      <div className="row">
        <input
          value={name}
          maxLength={40}
          placeholder="Name (e.g. Rage)"
          aria-label="Ability name"
          onChange={(e) => setName(e.target.value)}
        />
        <input
          type="number"
          min={1}
          max={99}
          value={max}
          aria-label="Uses"
          style={{ width: '3.5rem' }}
          onChange={(e) =>
            setMax(Math.max(1, Math.min(99, Math.trunc(Number(e.target.value)) || 1)))
          }
        />
        <select
          value={reset}
          aria-label="Comes back on"
          onChange={(e) => setReset(e.target.value as 'short' | 'long')}
        >
          <option value="long">per long rest</option>
          <option value="short">per short rest</option>
        </select>
        <button
          type="button"
          disabled={busy || !name.trim() || trackers.some((t) => t.name === name.trim())}
          onClick={() => {
            onSave([...trackers, { name: name.trim(), max, used: 0, reset }]);
            setName('');
          }}
        >
          Add
        </button>
      </div>
    </div>
  );
}
