import type { LatLng } from './types';

export type RouteMode = 'walk' | 'drive';

const fmt = (p: LatLng) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

/** Yandex Maps route links: the app first, the website as a fallback. */
export function yandexRouteUrls(from: LatLng, to: LatLng, mode: RouteMode): { app: string; web: string } {
  const q = `rtext=${fmt(from)}~${fmt(to)}&rtt=${mode === 'walk' ? 'pd' : 'auto'}`;
  return { app: `yandexmaps://maps.yandex.ru/?${q}`, web: `https://yandex.ru/maps/?${q}` };
}
