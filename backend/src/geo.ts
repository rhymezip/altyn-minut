import type { Hours, Point, Priority } from './model.js';

export const TIME_ZONE = 'Asia/Ashgabat';
export const WALKING_KMH = 7;
/** Concept "Brigade recommendation": road time = straight line x 1.35 at 45 km/h (P1) or 35 km/h (P2, P3). */
export const SPEED_P1_KMH = 45;
export const SPEED_OTHER_KMH = 35;
export const ROAD_FACTOR = 1.35;

export function haversineKm(a: Point, b: Point): number {
  const rad = (degrees: number) => degrees * Math.PI / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const distanceMeters = (a: Point, b: Point) => Math.round(haversineKm(a, b) * 1000);

export const walkingMinutes = (km: number) => km / WALKING_KMH * 60;

export const ambulanceKmhFor = (priority: Priority) => (priority === 'P1' ? SPEED_P1_KMH : SPEED_OTHER_KMH);

/** Straight-line distance inflated by the road factor, driven at the priority's ambulance speed (estimate). */
export const ambulanceMinutes = (km: number, priority: Priority) => km * ROAD_FACTOR / ambulanceKmhFor(priority) * 60;

/** Initial great-circle bearing from a to b in whole degrees (0 = north, 90 = east). */
export function bearingDegrees(a: Point, b: Point): number {
  const rad = (degrees: number) => degrees * Math.PI / 180;
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return (Math.round(Math.atan2(y, x) * 180 / Math.PI) + 360) % 360;
}

function zonedParts(now: Date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).formatToParts(now).map(part => [part.type, part.value]));
  return parts as Record<'year' | 'month' | 'day' | 'hour' | 'minute', string>;
}

/** Calendar date (YYYY-MM-DD) on the Ashgabat wall clock. */
export function localDate(now: Date): string {
  const { year, month, day } = zonedParts(now);
  return `${year}-${month}-${day}`;
}

export const localHour = (now: Date) => Number(zonedParts(now).hour);

function minutesOf(text: string): number {
  const [hours, minutes] = text.split(':').map(Number);
  return hours * 60 + minutes;
}

/** HH:MM bounds on the Ashgabat clock. Overnight windows (open > close) wrap midnight. */
export function isOpenAt(hours: Hours, now: Date): boolean {
  const parts = zonedParts(now);
  const current = Number(parts.hour) * 60 + Number(parts.minute);
  const open = minutesOf(hours.open);
  const close = minutesOf(hours.close);
  if (open === close) return true;
  return open < close ? current >= open && current < close : current >= open || current < close;
}
