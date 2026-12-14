import { ambulanceKmhFor, distanceMeters, haversineKm, isOpenAt, ROAD_FACTOR, walkingMinutes } from './geo.js';
import { driveMinutes } from './roads.js';
import type { Aed, Point, Priority } from './model.js';

export const INVITE_RADIUS_M = 800;
export const MAX_INVITES = 4;
export const MAX_ACCEPTED = 3;
export const AED_MIN_GAIN_MINUTES = 1;

export interface VolunteerCandidate extends Point {
  id: string; verified: boolean; certExpires: string; available: boolean;
}
export interface Invitee { id: string; distanceM: number }

/** `today` is YYYY-MM-DD on the Ashgabat clock; a certificate is valid through its expiry date. */
export function eligible(volunteer: VolunteerCandidate, today: string): boolean {
  return volunteer.available && volunteer.verified && volunteer.certExpires >= today;
}

export function selectInvitees(candidates: VolunteerCandidate[], patient: Point, today: string): Invitee[] {
  return candidates
    .filter(volunteer => eligible(volunteer, today))
    .map(volunteer => ({ id: volunteer.id, distanceM: distanceMeters(volunteer, patient) }))
    .filter(invitee => invitee.distanceM <= INVITE_RADIUS_M)
    .sort((a, b) => a.distanceM - b.distanceM || a.id.localeCompare(b.id))
    .slice(0, MAX_INVITES);
}

/** Minutes until an ambulance reaches the patient, from the nearest of the given start points (priority speed). */
export function ambulanceEta(starts: Point[], patient: Point, priority: Priority): number {
  if (starts.length === 0) return Number.POSITIVE_INFINITY;
  return Math.min(...starts.map(start => driveMinutes(start, patient, ambulanceKmhFor(priority), ROAD_FACTOR)));
}

export interface AedPlan { aed: Aed; walkMinutes: number; gainMinutes: number }

/** Best open AED if volunteer -> AED -> patient is at least a minute faster than the ambulance. */
export function planAed(volunteer: Point, patient: Point, aeds: Aed[], etaMinutes: number, now: Date): AedPlan | undefined {
  let best: AedPlan | undefined;
  for (const aed of aeds.filter(item => isOpenAt(item.hours, now))) {
    const walkMinutes = walkingMinutes(haversineKm(volunteer, aed.location) + haversineKm(aed.location, patient));
    if (!best || walkMinutes < best.walkMinutes) best = { aed, walkMinutes, gainMinutes: etaMinutes - walkMinutes };
  }
  return best && best.gainMinutes >= AED_MIN_GAIN_MINUTES ? best : undefined;
}

/** First volunteer -> cpr; next -> aed when feasible and no aed runner yet, otherwise cpr. */
export function nextRole(roles: string[], plan: AedPlan | undefined): 'cpr' | 'aed' {
  if (!roles.includes('cpr')) return 'cpr';
  return !roles.includes('aed') && plan ? 'aed' : 'cpr';
}
