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

export const crew = { driver: 'driver-1', medic: 'medic-1' } as const;

export const actors: Actor[] = [
  { id: 'patient-1', role: 'patient' },
  { id: 'patient-2', role: 'patient' },
  { id: 'dispatcher-1', role: 'dispatcher' },
  { id: crew.driver, role: 'driver' },
  { id: crew.medic, role: 'medic' },
  { id: 'hospital-1', role: 'hospital' },
  { id: 'hospital-2', role: 'hospital' },
  ...['volunteer-1', 'volunteer-2', 'volunteer-3', 'volunteer-4'].map(id => ({
    id, role: 'volunteer' as const,
  })),
];

export const brigade = {
  id: 'brigade-1', label: 'Demo Brigade 1', profile: 'reanimation',
  location: { lat: 37.931, lng: 58.388 },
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
