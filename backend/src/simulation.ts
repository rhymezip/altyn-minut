import { ambulanceKmhFor, haversineKm, ROAD_FACTOR, WALKING_KMH } from './geo.js';
import type { Point, Priority } from './model.js';
import { remainingRoute, travel, type Route, type TravelMode } from './roads.js';

/**
 * Movement stepping for the demo simulator. Movers follow their route (streets when the road graph is loaded,
 * straight lines otherwise), never overshoot a waypoint and snap exactly onto it on arrival. Everything here is
 * synthetic and labelled "simulation" in views.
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
  /** Prefix of the route keys (the case id), shared with the map projection so both use the same line. */
  caseId?: string;
  patient: Point;
  /** The pre-alerted hospital; the primary crew drives there while `transporting`. */
  hospital?: Point;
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
  crewStatus?: 'en_route' | 'arrived' | 'handover';
  finished: boolean;
}

const ON_SCENE = ['arrived', 'handover'];

/** Route from a mover's position; keyed per case and mover when a case id is given. */
function routeFor(input: SimInput, mover: string, from: Point, to: Point, mode: TravelMode): Route {
  return input.caseId ? remainingRoute(`${input.caseId}:${mover}`, from, to, mode) : travel(from, to, mode);
}

const kmhOn = (route: Route, roadKmh: number, straightKmh: number) => (route.road ? roadKmh : straightKmh);

/** Stateless: the stage of each mover is derived from its position and its recorded status events. */
export function computeTick(input: SimInput): SimOutput {
  const hours = input.seconds / 3600;
  const out: SimOutput = { moves: [], volunteerStatuses: [], finished: false };
  let movers = 0;
  let travelling = 0;

  let primaryArrived = ON_SCENE.includes(input.crewStatus ?? '');
  const transporting = input.crewStatus === 'transporting' && input.hospital !== undefined;
  const hasPrimary = input.ambulances.some(item => item.responder === 'ambulance');
  for (const ambulance of input.ambulances) {
    movers++;
    const isPrimary = ambulance.responder === 'ambulance';
    if (isPrimary && primaryArrived) continue;
    if (isPrimary && input.crewStatus === 'transporting' && !transporting) continue;
    // The secondary crew stays on scene once the primary crew has left with the patient.
    if (!isPrimary && input.crewStatus === 'transporting') continue;
    const target = isPrimary && transporting ? input.hospital as Point : input.patient;
    const route = routeFor(input, ambulance.responder, ambulance.position, target, 'car');
    const kmh = kmhOn(route, ambulanceKmhFor(input.priority), ambulanceKmh(input.priority));
    const step = advance(ambulance.position, route.points.slice(1), kmh * hours);
    if (step.point.lat !== ambulance.position.lat || step.point.lng !== ambulance.position.lng) {
      out.moves.push({ responder: ambulance.responder, point: step.point });
    }
    const reached = step.remaining.length === 0;
    if (isPrimary && reached) {
      out.crewStatus = transporting ? 'handover' : 'arrived';
      primaryArrived = true;
    } else if (isPrimary && !input.crewStatus) {
      out.crewStatus = 'en_route';
    }
    if (!reached) travelling++;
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
    const key = `${volunteer.role}:${volunteer.actorId}`;
    const first = routeFor(input, key, volunteer.position, pickUp ? volunteer.aed as Point : input.patient, 'foot');
    const route = pickUp ? [...first.points.slice(1), ...travel(volunteer.aed as Point, input.patient, 'foot').points.slice(1)]
      : first.points.slice(1);
    const aedIndex = first.points.length - 2; // index in `route` of the AED waypoint
    const step = advance(volunteer.position, route, volunteerKmh * hours);
    out.moves.push({ responder: key, point: step.point });
    if (volunteer.role === 'aed') {
      if (pickUp && step.reached > aedIndex) post('aed_picked');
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
