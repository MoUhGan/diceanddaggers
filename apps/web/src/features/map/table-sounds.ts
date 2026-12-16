'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Table sounds (owner request 2026-12-16): a soft wooden "tock" when a piece is set down on
 * the map, for everyone who sees it land. Made with Web Audio (a short knock and a low body),
 * so there is no sound file. Each device can turn it off.
 */
export const SOUNDS_PREF_KEY = 'vtt:table-sounds';
const SOUNDS_PREF_EVENT = 'vtt:table-sounds-changed';

export function tableSoundsOn(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(SOUNDS_PREF_KEY) !== 'off';
}

let ctx: AudioContext | null = null;
let lastTock = 0;

/** One tock. Several pieces landing together (a group move) make one sound, not a rattle. */
export function playTock(): void {
  if (!tableSoundsOn()) return;
  const now = performance.now();
  if (now - lastTock < 70) return;
  lastTock = now;
  try {
    ctx ??= new AudioContext();
    // Browsers keep audio asleep until the page has been clicked; a drag counts.
    if (ctx.state === 'suspended') void ctx.resume();
    const t = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = 0.32;
    out.connect(ctx.destination);

    // The knock: a very short burst of noise through a woody band-pass.
    const len = Math.floor(ctx.sampleRate * 0.05);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1100 + Math.random() * 250;
    band.Q.value = 3;
    noise.connect(band).connect(out);
    noise.start(t);

    // The body: a quick low tone that falls away.
    const body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(240, t);
    body.frequency.exponentialRampToValueAtTime(140, t + 0.08);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.5, t + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    body.connect(env).connect(out);
    body.start(t);
    body.stop(t + 0.12);
  } catch {
    // No audio on this device: the landing is still seen.
  }
}

/** The device's switch, kept in step across tabs. */
export function useTableSounds(): { on: boolean; toggle: () => void } {
  const [on, setOn] = useState(false);
  useEffect(() => {
    setOn(tableSoundsOn());
    const again = () => setOn(tableSoundsOn());
    window.addEventListener(SOUNDS_PREF_EVENT, again);
    window.addEventListener('storage', again);
    return () => {
      window.removeEventListener(SOUNDS_PREF_EVENT, again);
      window.removeEventListener('storage', again);
    };
  }, []);
  const toggle = useCallback(() => {
    const next = !tableSoundsOn();
    window.localStorage.setItem(SOUNDS_PREF_KEY, next ? 'on' : 'off');
    window.dispatchEvent(new Event(SOUNDS_PREF_EVENT));
    setOn(next);
    if (next) playTock(); // a sample, so they hear what they turned on
  }, []);
  return { on, toggle };
}
