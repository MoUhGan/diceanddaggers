'use client';

import { useEffect, useRef, useState } from 'react';
import type { DiceStage, ThrownDie } from '../../../features/dice/dice3d/stage';

const ALL: ThrownDie[] = [
  { kind: 'd4', value: 3 },
  { kind: 'd6', value: 6 },
  { kind: 'd8', value: 7 },
  { kind: 'd10', value: 10 },
  { kind: 'd12', value: 11 },
  { kind: 'd20', value: 20, highlight: 'gold' },
  { kind: 'd20', value: 4, dropped: true },
  { kind: 'd10tens', value: 4 },
  { kind: 'd10units', value: 7 },
];

export function DicePreview() {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const stage = useRef<DiceStage | null>(null);
  const [state, setState] = useState('loading');
  const go = async () => {
    if (!canvas.current) return;
    try {
      if (!stage.current) {
        const { DiceStage: S } = await import('../../../features/dice/dice3d/stage');
        stage.current = new S(canvas.current);
        Object.assign(window, { __diceStage: stage.current });
      }
      setState('rolling');
      await stage.current.throw(ALL);
      setState('landed');
    } catch (e) {
      setState(`error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  useEffect(() => {
    void go();
  }, []);
  return (
    <main style={{ minHeight: '100vh', background: '#2b3a2e' }}>
      <canvas ref={canvas} className="dice-stage" aria-hidden="true" />
      <p data-state={state} style={{ position: 'relative', zIndex: 70, padding: 16 }}>
        <button type="button" onClick={() => void go()}>
          Throw again
        </button>{' '}
        <span>{state}</span>
      </p>
    </main>
  );
}
