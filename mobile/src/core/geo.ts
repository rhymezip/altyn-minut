import type { LatLng } from './types';

const R = 6_371_000; // earth radius, m

export function distanceM(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Point offset from `origin` by metres east (dx) and north (dy). */
export function offsetM(origin: LatLng, dxEast: number, dyNorth: number): LatLng {
  const lat = origin.lat + (dyNorth / R) * (180 / Math.PI);
  const lng = origin.lng + ((dxEast / R) * (180 / Math.PI)) / Math.cos((origin.lat * Math.PI) / 180);
  return { lat, lng };
}

/** Move from `from` towards `to` by at most `stepM` metres. Returns the new point and whether `to` was reached. */
export function stepTowards(from: LatLng, to: LatLng, stepM: number): { point: LatLng; arrived: boolean } {
  const d = distanceM(from, to);
  if (d <= stepM || d < 1) return { point: { ...to }, arrived: true };
  const f = stepM / d;
  return {
    point: { lat: from.lat + (to.lat - from.lat) * f, lng: from.lng + (to.lng - from.lng) * f },
    arrived: false,
  };
}

/** Road distance estimate from straight-line distance (no live traffic data — always shown as an estimate). */
export const ROAD_FACTOR = 1.35;
export const WALK_KMH = 7;

export function driveEtaMin(a: LatLng, b: LatLng, kmh: number): number {
  return ((distanceM(a, b) * ROAD_FACTOR) / 1000 / kmh) * 60;
}

export function walkEtaMin(a: LatLng, b: LatLng): number {
  return (distanceM(a, b) / 1000 / WALK_KMH) * 60;
}

export function formatDistance(m: number): string {
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
}

/** Demo anchor point in Ashgabat (fictional scenario, synthetic data). */
export const DEMO_LOCATION: LatLng = { lat: 37.938, lng: 58.379 };
