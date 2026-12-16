import { renderToStaticMarkup } from 'react-dom/server';
import { lookup } from './icon';

/**
 * An icon as an image URL, for the map canvas (tokens), where React cannot draw. Kept out of
 * icon.tsx so server pages that show <Icon> never pull in react-dom/server (Next refuses it).
 */
const urls = new globalThis.Map<string, string>();
export function iconImageUrl(name: string, color = '#ffffff'): string {
  const key = `${name}|${color}`;
  const hit = urls.get(key);
  if (hit) return hit;
  const C = lookup(name);
  const svg = renderToStaticMarkup(<C size={64} color={color} strokeWidth={2.4} />);
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  urls.set(key, url);
  return url;
}
