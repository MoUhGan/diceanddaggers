'use client';

import type { TokenModelManifest } from '@vtt/shared';
import { useEffect, useRef, useState } from 'react';
import { loadModelManifest } from '../../../features/map/token-models/manifest';
import {
  footprintFor,
  type ModelStageStats,
  type TokenModelStage,
} from '../../../features/map/token-models/stage';

const CELL = 72; // preview pixels per grid cell

/** Each model on a little grid square, at its real footprint, with buttons for its clips. */
export function ModelsPreview() {
  const stage = useRef<TokenModelStage | null>(null);
  const holders = useRef(new Map<string, HTMLDivElement>());
  const [manifest, setManifest] = useState<TokenModelManifest | null>(null);
  const [stats, setStats] = useState<ModelStageStats | null>(null);
  const [bump, setBump] = useState(0);
  const [dead, setDead] = useState<Set<string>>(new Set());

  useEffect(() => {
    let live = true;
    void (async () => {
      const [m, { TokenModelStage: S }] = await Promise.all([
        loadModelManifest(),
        import('../../../features/map/token-models/stage'),
      ]);
      if (!live) return;
      const s = new S(() => setBump((n) => n + 1));
      s.setManifest(m);
      stage.current = s;
      Object.assign(window, { __modelStage: s });
      setManifest(m);
    })();
    const timer = setInterval(() => stage.current && setStats(stage.current.stats()), 1000);
    return () => {
      live = false;
      clearInterval(timer);
      stage.current?.dispose();
    };
  }, []);

  useEffect(() => {
    if (!manifest || !stage.current) return;
    stage.current.sync(
      manifest.models.map((m) => ({
        tokenId: m.id,
        modelId: m.id,
        footprint: footprintFor(m),
        state: dead.has(m.id) ? ('dead' as const) : undefined,
      })),
    );
  }, [manifest, dead]);

  // Put each token's live picture in its square.
  useEffect(() => {
    for (const [id, el] of holders.current) {
      const v = stage.current?.visual(id);
      if (v && v.canvas.parentElement !== el) {
        v.canvas.style.width = '100%';
        v.canvas.style.height = '100%';
        el.replaceChildren(v.canvas);
      }
    }
  }, [bump, manifest]);

  if (!manifest) return <p style={{ padding: 24 }}>Loading the model library…</p>;
  return (
    <main style={{ padding: 24, background: '#1d2329', color: '#eee', minHeight: '100vh' }}>
      <h1 style={{ fontSize: 20 }}>3D token models ({manifest.models.length})</h1>
      <p data-testid="model-stats" style={{ fontFamily: 'monospace', fontSize: 12 }}>
        {stats
          ? `instances ${stats.instances} · loaded ${stats.modelsLoaded} · ${stats.drawsPerSecond} draws/s · ${stats.drawMs} ms/draw · ${stats.triangles} tris · geo ${stats.geometries} · tex ${stats.textures}${stats.failed.length ? ` · FAILED ${stats.failed.join(', ')}` : ''}`
          : '…'}
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18 }}>
        {manifest.models.map((m) => {
          const f = footprintFor(m);
          const box = CELL * f * 1.3;
          return (
            <figure key={m.id} style={{ margin: 0, width: Math.max(150, box) }}>
              <div
                style={{
                  position: 'relative',
                  width: box,
                  height: box,
                  backgroundImage:
                    'linear-gradient(#ffffff22 1px, transparent 1px), linear-gradient(90deg, #ffffff22 1px, transparent 1px)',
                  backgroundSize: `${CELL}px ${CELL}px`,
                  backgroundPosition: `${(box - CELL * f) / 2}px ${(box - CELL * f) / 2}px`,
                  backgroundColor: '#2f3a2c',
                }}
              >
                <div
                  data-model={m.id}
                  ref={(el) => {
                    if (el) holders.current.set(m.id, el);
                    else holders.current.delete(m.id);
                  }}
                  style={{ position: 'absolute', inset: 0 }}
                />
              </div>
              <figcaption style={{ fontSize: 12 }}>
                <b>{m.name}</b> · {m.category} · {m.size}
                <br />
                <code style={{ fontSize: 10 }}>{m.id}</code>
                <br />
                <button onClick={() => stage.current?.moved(m.id, 1, 0)}>walk</button>
                <button onClick={() => stage.current?.moved(m.id, -6, 0)}>run</button>
                <button onClick={() => stage.current?.act(m.id, 'attack')}>attack</button>
                <button onClick={() => stage.current?.act(m.id, 'hit')}>hit</button>
                <button
                  onClick={() =>
                    setDead((d) => {
                      const n = new Set(d);
                      if (n.has(m.id)) n.delete(m.id);
                      else n.add(m.id);
                      return n;
                    })
                  }
                >
                  {dead.has(m.id) ? 'revive' : 'die'}
                </button>
              </figcaption>
            </figure>
          );
        })}
      </div>
    </main>
  );
}
