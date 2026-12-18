'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { playThud } from './front-thud';

const LANDING_MS = 672;

/**
 * The signed-out front page's stage (owner request 2026-12-18). Its entrance (the logo falling
 * in, then dust, tagline and buttons) waits until the logo image has loaded, so nothing plays
 * against an empty space on a slow connection. After 2.5 seconds it plays regardless.
 */
export function FrontStage({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const img = ref.current?.querySelector('img');
    const go = () => setReady(true);
    if (!img || img.complete) {
      go();
      return;
    }
    img.addEventListener('load', go, { once: true });
    img.addEventListener('error', go, { once: true });
    const timer = setTimeout(go, 2500);
    return () => {
      clearTimeout(timer);
      img.removeEventListener('load', go);
      img.removeEventListener('error', go);
    };
  }, []);
  // The thud as the logo hits its spot: 42% into the 1.6 s fall (see logo-fall-in).
  useEffect(() => {
    if (!ready || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setTimeout(() => void playThud().catch(() => undefined), LANDING_MS);
    return () => clearTimeout(timer);
  }, [ready]);
  return (
    <div ref={ref} className="home-screen home-front" data-ready={ready ? '' : undefined}>
      {children}
    </div>
  );
}
