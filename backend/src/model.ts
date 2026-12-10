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

export interface NewCase {
  category: Category;
  priority: Priority;
  volunteerAlert: boolean;
  location: Point;
  locationConsent: true;
}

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
  ['reanimation', { lat: 37.931, lng: 58.388 }],
  ['general', { lat: 37.925, lng: 58.37 }],
  ['cardiology', { lat: 37.95, lng: 58.41 }],
  ['trauma', { lat: 37.92, lng: 58.4 }],
  ['pediatric', { lat: 37.96, lng: 58.38 }],
];
export const brigades: Brigade[] = brigadeFixtures.map(([profile, location], index) => ({
  id: `brigade-${index + 1}`, label: `Demo Brigade ${index + 1}`, profile, location,
  crew: { driver: `driver-${index + 1}`, medic: `medic-${index + 1}` },
}));
export const brigade = brigades[0];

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
    capabilities: ['cardiology', 'maternity', 'pediatrics', 'general'], location: { lat: 37.9, lng: 58.42 },
  },
];
// Explicit mapping from hospital login actors to the facility each one operates.
export const hospitalActorFacility: Record<string, string> = {
  'hospital-1': 'hospital-1', 'hospital-2': 'hospital-2', 'hospital-3': 'hospital-3',
};

export const actors: Actor[] = [
  { id: 'patient-1', role: 'patient' },
  { id: 'patient-2', role: 'patient' },
  { id: 'dispatcher-1', role: 'dispatcher' },
  ...brigades.flatMap(item => [
    { id: item.crew.driver, role: 'driver' as const },
    { id: item.crew.medic, role: 'medic' as const },
  ]),
  ...Object.keys(hospitalActorFacility).map(id => ({ id, role: 'hospital' as const })),
  ...['volunteer-1', 'volunteer-2', 'volunteer-3', 'volunteer-4'].map(id => ({
    id, role: 'volunteer' as const,
  })),
];

export const aed = {
  id: 'aed-1', label: 'Demo AED', location: { lat: 37.939, lng: 58.393 },
};
export const volunteerStarts: Record<string, Point> = {
  'volunteer-1': { lat: 37.939, lng: 58.396 },
  'volunteer-2': { lat: 37.937, lng: 58.391 },
  'volunteer-3': { lat: 37.94, lng: 58.391 },
  'volunteer-4': { lat: 37.939, lng: 58.394 },
};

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
