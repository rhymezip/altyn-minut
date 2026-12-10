import { ambulanceKmhFor, haversineKm, ROAD_FACTOR, WALKING_KMH } from './geo.js';
import type { Point, Priority } from './model.js';

/**
 * Pure movement stepping for the demo simulator. Straight-line travel, never overshoots a waypoint,
 * snaps exactly onto it on arrival. Everything here is synthetic and labelled "simulation" in views.
 */
export const MIN_SPEED = 1;
export const MAX_SPEED = 20;

/** Straight-line km/h that matches the ETA estimate (road factor applied to 45 km/h P1, 35 km/h otherwise). */
export const ambulanceKmh = (priority: Priority) => ambulanceKmhFor(priority) / ROAD_FACTOR;
export const volunteerKmh = WALKING_KMH;

export interface StepResult { point: Point; remaining: Point[]; reached: number }

/** Moves along `route` by `km`. `reached` counts waypoints reached (zero-length waypoints count even for 0 km). */
export function advance(from: Point, route: Point[], km: number): StepResult {
  let point = from;
  let budget = Math.max(0, km);
  let reached = 0;
  for (const target of route) {
    const distance = haversineKm(point, target);
    if (distance <= budget || distance < 1e-9) {
      budget -= distance;
      point = { lat: target.lat, lng: target.lng };
      reached++;
      continue;
    }
    const fraction = budget / distance;
    point = {
      lat: point.lat + (target.lat - point.lat) * fraction,
      lng: point.lng + (target.lng - point.lng) * fraction,
    };
    break;
  }
  return { point, remaining: route.slice(reached), reached };
}

export interface SimAmbulance { responder: 'ambulance' | 'ambulance2'; position: Point }
export interface SimVolunteer {
  actorId: string; role: 'cpr' | 'aed'; position: Point; aed?: Point; events: string[];
}
export interface SimInput {
  patient: Point;
  priority: Priority;
  dispatched: boolean;
  crewStatus: string | null;
  ambulances: SimAmbulance[];
  volunteers: SimVolunteer[];
  /** Simulated seconds that pass in this step (tick length times speed multiplier). */
  seconds: number;
}
export interface SimOutput {
  moves: { responder: string; point: Point }[];
  volunteerStatuses: { actorId: string; status: string }[];
  crewStatus?: 'en_route' | 'arrived';
  finished: boolean;
}

const CREW_DONE = ['arrived', 'handover'];

/** Stateless: the stage of each mover is derived from its position and its recorded status events. */
export function computeTick(input: SimInput): SimOutput {
  const hours = input.seconds / 3600;
  const out: SimOutput = { moves: [], volunteerStatuses: [], finished: false };
  let movers = 0;
  let travelling = 0;

  let primaryArrived = CREW_DONE.includes(input.crewStatus ?? '');
  const hasPrimary = input.ambulances.some(item => item.responder === 'ambulance');
  for (const ambulance of input.ambulances) {
    movers++;
    const isPrimary = ambulance.responder === 'ambulance';
    if (isPrimary && primaryArrived) continue;
    const step = advance(ambulance.position, [input.patient], ambulanceKmh(input.priority) * hours);
    if (step.point.lat !== ambulance.position.lat || step.point.lng !== ambulance.position.lng) {
      out.moves.push({ responder: ambulance.responder, point: step.point });
    }
    if (isPrimary && step.reached === 1) {
      out.crewStatus = 'arrived';
      primaryArrived = true;
    } else if (isPrimary && !input.crewStatus) {
      out.crewStatus = 'en_route';
    }
    if (step.reached === 0) travelling++;
  }
  // A primary crew that is still on the way (or has no marker yet) keeps the case unfinished.
  if (!hasPrimary && input.dispatched) travelling++;

  for (const volunteer of input.volunteers) {
    movers++;
    const done = volunteer.role === 'aed' ? 'aed_arrived' : 'arrived';
    if (volunteer.events.includes(done)) continue;
    const events = new Set(volunteer.events);
    const post = (status: string) => {
      if (!events.has(status)) {
        events.add(status);
        out.volunteerStatuses.push({ actorId: volunteer.actorId, status });
      }
    };
    post('en_route');
    const pickUp = volunteer.role === 'aed' && volunteer.aed !== undefined && !events.has('aed_picked');
    const route = pickUp ? [volunteer.aed as Point, input.patient] : [input.patient];
    const step = advance(volunteer.position, route, volunteerKmh * hours);
    out.moves.push({ responder: `${volunteer.role}:${volunteer.actorId}`, point: step.point });
    if (volunteer.role === 'aed') {
      if (pickUp && step.reached >= 1) post('aed_picked');
      if (step.remaining.length === 0) {
        post('aed_picked'); // no-op when already picked; keeps aed_arrived valid even without an AED point
        post('aed_arrived');
      }
    } else if (step.remaining.length === 0) {
      post('arrived');
      post('cpr_started');
    }
    if (step.remaining.length > 0) travelling++;
  }
  out.finished = input.dispatched && movers > 0 && travelling === 0;
  return out;
}
