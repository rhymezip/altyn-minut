export const roles = ['patient', 'volunteer', 'dispatcher', 'driver', 'medic', 'hospital'] as const;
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
export const crewStatuses = ['en_route', 'arrived', 'handover'] as const;
export type CrewStatus = typeof crewStatuses[number];
export const wellbeingAnswers = ['ok', 'need_support'] as const;
export type Wellbeing = typeof wellbeingAnswers[number];

export const crew = { driver: 'driver-1', medic: 'medic-1' } as const;

export const brigade = {
  id: 'brigade-1', label: 'Demo Brigade 1', profile: 'reanimation',
  // About 4 km from the demo patient so a nearby AED can beat the ambulance (ETA ~8 min).
  location: { lat: 37.905, lng: 58.37 },
};
export const hospitals = [
  {
    id: 'hospital-1', label: 'Demo ICU Hospital', capabilities: ['icu', 'cardiology'],
    location: { lat: 37.945, lng: 58.385 },
  },
  {
    id: 'hospital-2', label: 'Demo General Hospital', capabilities: ['general', 'trauma'],
    location: { lat: 37.923, lng: 58.402 },
  },
];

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

export interface VolunteerFixture extends Point { id: string; verified: boolean; certExpires: string }
const VALID_CERT = '2030-12-31';
export const volunteerFixtures: VolunteerFixture[] = [
  { id: 'volunteer-1', lat: 37.939, lng: 58.396, verified: true, certExpires: VALID_CERT },
  { id: 'volunteer-2', lat: 37.937, lng: 58.391, verified: true, certExpires: VALID_CERT },
  { id: 'volunteer-3', lat: 37.94, lng: 58.391, verified: true, certExpires: VALID_CERT },
  { id: 'volunteer-4', lat: 37.939, lng: 58.394, verified: true, certExpires: VALID_CERT },
  // Near the demo case but excluded: expired certificate, unverified.
  { id: 'volunteer-5', lat: 37.9385, lng: 58.3955, verified: true, certExpires: '2025-06-30' },
  { id: 'volunteer-6', lat: 37.9382, lng: 58.3952, verified: false, certExpires: VALID_CERT },
  // Valid and within 800 m but farthest of five: proves the cap of four invitations.
  { id: 'volunteer-7', lat: 37.942, lng: 58.401, verified: true, certExpires: VALID_CERT },
  // More than 800 m away.
  { id: 'volunteer-8', lat: 37.96, lng: 58.42, verified: true, certExpires: VALID_CERT },
  { id: 'volunteer-9', lat: 37.92, lng: 58.37, verified: true, certExpires: VALID_CERT },
];

export const actors: Actor[] = [
  { id: 'patient-1', role: 'patient' },
  { id: 'patient-2', role: 'patient' },
  { id: 'dispatcher-1', role: 'dispatcher' },
  { id: crew.driver, role: 'driver' },
  { id: crew.medic, role: 'medic' },
  { id: 'hospital-1', role: 'hospital' },
  { id: 'hospital-2', role: 'hospital' },
  ...volunteerFixtures.map(({ id }) => ({ id, role: 'volunteer' as const })),
];

export class ApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

export function forbidden(): never {
  throw new ApiError(403, 'FORBIDDEN', 'This action is unavailable for this role.');
}

export function notFound(): never {
  throw new ApiError(404, 'NOT_FOUND', 'Resource not found.');
}

export function conflict(message: string): never {
  throw new ApiError(409, 'CONFLICT', message);
}
