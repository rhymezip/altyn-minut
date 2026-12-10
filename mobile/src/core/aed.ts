import { distanceM, offsetM, walkEtaMin } from './geo';
import type { AedPoint, LatLng } from './types';

// Demo AED registry. Synthetic points placed around the user so the demo works anywhere;
// a real deployment would load the national AED registry (roadmap stage 2).
const DEMO_AEDS: { id: string; name: string; dx: number; dy: number; access: AedPoint['access']; openFrom?: string; openTo?: string }[] = [
  { id: 'AED-1', name: 'Dermanhana №12', dx: 180, dy: -220, access: '24h' },
  { id: 'AED-2', name: 'Söwda merkezi, 1-nji gat', dx: -260, dy: 140, access: 'business_hours', openFrom: '09:00', openTo: '21:00' },
  { id: 'AED-3', name: 'Sport toplumy, giriş', dx: 520, dy: 310, access: 'business_hours', openFrom: '07:00', openTo: '23:00' },
  { id: 'AED-4', name: 'Mekdep №45, garawul otagy', dx: -480, dy: -390, access: '24h' },
  { id: 'AED-5', name: 'Awtobus menzili «Merkez»', dx: 820, dy: -120, access: '24h' },
  { id: 'AED-6', name: 'Lukmançylyk uniwersiteti, baş bina', dx: -900, dy: 650, access: 'business_hours', openFrom: '08:00', openTo: '18:00' },
];

export function demoAedsAround(center: LatLng): AedPoint[] {
  return DEMO_AEDS.map(({ dx, dy, ...a }) => ({ ...a, position: offsetM(center, dx, dy) }));
}

function minutesOfDay(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function isAedOpen(aed: AedPoint, at: Date): boolean {
  if (aed.access === '24h') return true;
  if (!aed.openFrom || !aed.openTo) return false;
  const now = at.getHours() * 60 + at.getMinutes();
  const from = minutesOfDay(aed.openFrom);
  const to = minutesOfDay(aed.openTo);
  return from <= to ? now >= from && now < to : now >= from || now < to; // overnight ranges
}

export interface RankedAed {
  aed: AedPoint;
  distanceM: number;
  walkMin: number;
  open: boolean;
}

/** Nearest first; closed AEDs go to the end because nobody can reach them now. */
export function rankAeds(aeds: AedPoint[], from: LatLng, at: Date): RankedAed[] {
  return aeds
    .map((aed) => ({ aed, distanceM: distanceM(from, aed.position), walkMin: walkEtaMin(from, aed.position), open: isAedOpen(aed, at) }))
    .sort((a, b) => Number(b.open) - Number(a.open) || a.distanceM - b.distanceM);
}
