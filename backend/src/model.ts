import { t, type MessageKey, type Params } from './i18n/index.js';

export const roles = ['patient', 'volunteer', 'dispatcher', 'driver', 'medic', 'hospital', 'admin', 'superadmin'] as const;
export type Role = typeof roles[number];
export type Actor = { id: string; role: Role };
export type Point = { lat: number; lng: number };
export const categories = ['heart', 'trauma', 'child', 'pregnancy', 'other'] as const;
export type Category = typeof categories[number];
export const priorities = ['P1', 'P2', 'P3'] as const;
export type Priority = typeof priorities[number];
export type Status = 'open' | 'dispatched' | 'pre_alerted' | 'ready' | 'closed';
export type Assignment = 'cpr' | 'aed';

export const sources = ['app', 'sms', 'qr'] as const;
export type Source = typeof sources[number];
export const yesNoUnknown = ['yes', 'no', 'unknown'] as const;
export type YesNoUnknown = typeof yesNoUnknown[number];
export const breathingAnswers = ['normal', 'difficult', 'no', 'unknown'] as const;
export type Breathing = typeof breathingAnswers[number];
export type TriageAnswers = {
  category: Category; conscious: YesNoUnknown; breathing: Breathing; redFlag: YesNoUnknown;
};

export interface NewCase extends TriageAnswers {
  location: Point;
  locationConsent: true;
  source: Source;
  cantSpeak: boolean;
  medicalIdConsent: boolean;
  createdOffline?: string;
}

export const volunteerStatuses = ['en_route', 'arrived', 'cpr_started', 'aed_picked', 'aed_arrived'] as const;
export type VolunteerStatus = typeof volunteerStatuses[number];
/** en_route -> arrived (on scene) -> transporting (patient on board, to hospital) -> handover (at hospital; closes the case). */
export const crewStatuses = ['en_route', 'arrived', 'transporting', 'handover'] as const;
export type CrewStatus = typeof crewStatuses[number];
export const wellbeingAnswers = ['ok', 'need_support'] as const;
export type Wellbeing = typeof wellbeingAnswers[number];

export const profiles = ['reanimation', 'cardiology', 'trauma', 'pediatric', 'general'] as const;
export type Profile = typeof profiles[number];
export const capabilityList = ['cardiology', 'stroke', 'trauma', 'pediatrics', 'maternity', 'icu', 'general'] as const;
export type Capability = typeof capabilityList[number];
export const loads = ['normal', 'busy', 'full'] as const;
export type Load = typeof loads[number];

export interface Brigade {
  id: string; label: string; profile: Profile; location: Point;
  crew: { driver: string; medic: string };
}
export interface Hospital {
  id: string; label: string; capabilities: Capability[]; load: Load; location: Point;
}

const brigadeFixtures: [Profile, Point][] = [
  // Every base is >= 4 km from the demo patient (37.938, 58.395) so an AED runner can beat the ambulance,
  // while the dispatch test case at (37.96, 58.38) keeps brigade-5 nearest and brigade-1 the best profile match.
  ['reanimation', { lat: 37.925, lng: 58.345 }],
  ['general', { lat: 37.92, lng: 58.355 }],
  ['cardiology', { lat: 37.985, lng: 58.42 }],
  ['trauma', { lat: 37.9, lng: 58.43 }],
  ['pediatric', { lat: 37.975, lng: 58.372 }],
];
export const brigades: Brigade[] = brigadeFixtures.map(([profile, location], index) => ({
  id: `brigade-${index + 1}`, label: `Demo Brigade ${index + 1}`, profile, location,
  crew: { driver: `driver-${index + 1}`, medic: `medic-${index + 1}` },
}));

// Crew authorization derives from the brigade -> crew mapping above.
export function brigadeOfCrew(actor: Actor): string | undefined {
  if (actor.role !== 'driver' && actor.role !== 'medic') return;
  const role = actor.role;
  return brigades.find(item => item.crew[role] === actor.id)?.id;
}

export const hospitals: Hospital[] = [
  {
    id: 'hospital-1', label: 'Demo ICU Hospital', load: 'normal',
    capabilities: ['icu', 'cardiology', 'stroke', 'general'], location: { lat: 37.945, lng: 58.385 },
  },
  {
    id: 'hospital-2', label: 'Demo General Hospital', load: 'normal',
    capabilities: ['general', 'trauma', 'pediatrics'], location: { lat: 37.923, lng: 58.402 },
  },
  {
    id: 'hospital-3', label: 'Demo Regional Hospital', load: 'normal',
    capabilities: ['cardiology', 'icu', 'maternity', 'pediatrics', 'general'], location: { lat: 37.9, lng: 58.42 },
  },
];
// Explicit mapping from hospital login actors to the facility each one operates.
export const hospitalActorFacility: Record<string, string> = {
  'hospital-1': 'hospital-1', 'hospital-2': 'hospital-2', 'hospital-3': 'hospital-3',
};

export type Hours = { open: string; close: string };
export interface Aed {
  id: string; label: string; location: Point; locationText: string; hours: Hours; hoursText: string;
}
export const aeds: Aed[] = [
  {
    id: 'aed-1', label: 'Demo AED', location: { lat: 37.939, lng: 58.393 },
    locationText: 'Demo Bazaar, main entrance (synthetic)', hours: { open: '00:00', close: '24:00' }, hoursText: '24/7',
  },
  {
    id: 'aed-2', label: 'Demo Pharmacy AED', location: { lat: 37.943, lng: 58.399 },
    locationText: 'Demo Pharmacy, front desk (synthetic)', hours: { open: '09:00', close: '18:00' }, hoursText: '09:00-18:00',
  },
  {
    id: 'aed-3', label: 'Demo School AED', location: { lat: 37.935, lng: 58.388 },
    locationText: 'Demo School, hall (synthetic)', hours: { open: '07:00', close: '15:00' }, hoursText: '07:00-15:00',
  },
];

/**
 * Stage location of the live demo (concept "Live demo script"; also the patient point of most tests).
 * Volunteer distances from here: volunteer-1 420 m, volunteer-4 500 m, volunteer-2 600 m, volunteer-3 700 m,
 * volunteer-7 770 m; volunteer-2 and volunteer-4 pass the AED rule via aed-1 (24/7) before any ambulance.
 */
export const STAGE_LOCATION: Point = { lat: 37.938, lng: 58.395 };

export interface VolunteerFixture extends Point {
  id: string; verified: boolean; certExpires: string;
  /** Synthetic name and past record (rating) so the demo leaderboard is not empty. */
  name?: string; pastPoints?: number; pastMissions?: number;
}
const VALID_CERT = '2030-12-31';
export const volunteerFixtures: VolunteerFixture[] = [
  { id: 'volunteer-1', lat: 37.9407, lng: 58.39835, verified: true, certExpires: VALID_CERT, name: 'Aýna Muradowa', pastPoints: 215, pastMissions: 17 }, // 420 m
  { id: 'volunteer-2', lat: 37.94214, lng: 58.39061, verified: true, certExpires: VALID_CERT, name: 'Merdan Ataýew', pastPoints: 180, pastMissions: 13 }, // 600 m, AED runner
  { id: 'volunteer-3', lat: 37.93395, lng: 58.38889, verified: true, certExpires: VALID_CERT, name: 'Jeren Baýramowa', pastPoints: 95, pastMissions: 8 }, // 700 m, backup
  { id: 'volunteer-4', lat: 37.94041, lng: 58.39019, verified: true, certExpires: VALID_CERT, name: 'Döwlet Kakaýew', pastPoints: 120, pastMissions: 10 }, // 500 m
  // Near the demo case but excluded: expired certificate, unverified.
  { id: 'volunteer-5', lat: 37.9385, lng: 58.3955, verified: true, certExpires: '2025-06-30', name: 'Bahar Saparowa', pastPoints: 60, pastMissions: 5 },
  { id: 'volunteer-6', lat: 37.9382, lng: 58.3952, verified: false, certExpires: VALID_CERT, name: 'Myrat Orazow', pastPoints: 0, pastMissions: 0 },
  // Valid and within 800 m (770 m) but farthest of five: proves the cap of four invitations.
  { id: 'volunteer-7', lat: 37.9389, lng: 58.4037, verified: true, certExpires: VALID_CERT, name: 'Maýsa Rejepowa', pastPoints: 45, pastMissions: 4 },
  // More than 800 m away.
  { id: 'volunteer-8', lat: 37.96, lng: 58.42, verified: true, certExpires: VALID_CERT, name: 'Batyr Hojaýew', pastPoints: 30, pastMissions: 3 },
  { id: 'volunteer-9', lat: 37.92, lng: 58.37, verified: true, certExpires: VALID_CERT, name: 'Leýli Çaryýewa', pastPoints: 20, pastMissions: 2 },
];

/** Patient account that owns calls arriving as SMS through the Android gateway. It can never log in. */
export const SMS_INBOX_ACTOR = 'sms-inbox';

/** Fixture accounts. `displayName` is set on first seed only; `disabled` fixtures can never be enabled. */
export const actors: (Actor & { displayName?: string; disabled?: boolean })[] = [
  { id: 'patient-1', role: 'patient' },
  { id: 'patient-2', role: 'patient' },
  { id: SMS_INBOX_ACTOR, role: 'patient', displayName: 'SMS', disabled: true },
  { id: 'dispatcher-1', role: 'dispatcher', displayName: 'Dispetçer 1' },
  { id: 'admin-1', role: 'admin', displayName: 'Admin' },
  { id: 'superadmin-1', role: 'superadmin', displayName: 'Super admin' },
  ...brigades.flatMap(item => [
    { id: item.crew.driver, role: 'driver' as const },
    { id: item.crew.medic, role: 'medic' as const },
  ]),
  ...Object.keys(hospitalActorFacility).map(id => ({ id, role: 'hospital' as const })),
  ...volunteerFixtures.map(({ id, name }) => ({ id, role: 'volunteer' as const, displayName: name })),
];

export class ApiError extends Error {
  /** `messageKey`/`params` let the HTTP layer render `message` in the caller's language. */
  constructor(
    public readonly status: number, public readonly code: string, message: string,
    public readonly messageKey?: MessageKey, public readonly params?: Params,
  ) {
    super(message);
  }
}

/** ApiError whose English `message` comes from the dictionary; the HTTP layer re-renders it per language. */
export function apiError(status: number, code: string, key: MessageKey, params?: Params): ApiError {
  return new ApiError(status, code, t(key, params, 'en'), key, params);
}

export function forbidden(): never {
  throw apiError(403, 'FORBIDDEN', 'error.forbidden');
}

export function notFound(): never {
  throw apiError(404, 'NOT_FOUND', 'error.not_found');
}

/** Every conflict message is a dictionary key, so the HTTP layer can render it in the viewer's language. */
export function conflict(key: MessageKey, params?: Params): never {
  throw apiError(409, 'CONFLICT', key, params);
}
