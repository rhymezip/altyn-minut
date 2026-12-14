import { ambulanceKmhFor, bearingDegrees, haversineKm } from './geo.js';
import { t, type Lang, type MessageKey, type Params } from './i18n/index.js';
import type { Point, Priority } from './model.js';
import { remainingRoute, travel, type Route } from './roads.js';
import { ambulanceKmh, volunteerKmh } from './simulation.js';

/**
 * Map geometry for the Leaflet frontend. Pure functions only: the case projection gathers the facts, this module
 * turns them into markers. Routes follow the street network when the road graph is loaded (straight segments
 * otherwise) and every ETA is an estimate (concept: "Always labelled estimate"); the speeds are the simulator's, so
 * a simulated marker reaches its target when its ETA reaches 0.
 */

/** Leaflet order: [lat, lng]. */
export type LatLng = [number, number];
export type ResponderKind = 'ambulance' | 'ambulance2' | 'cpr' | 'aed';

/** A responder this close to the patient counts as arrived even without a status report (GPS jitter). */
export const ARRIVAL_RADIUS_M = 25;

export interface ResponderFacts {
  kind: ResponderKind;
  position: Point;
  /** Volunteers only: 1 for the first accepted volunteer, 2 for the second, ... (never an identity). */
  ordinal?: number;
  /** AED runner only: the AED to collect, until `aed_picked` is reported. */
  aed?: Point;
  aedPicked?: boolean;
  /** The responder (or the primary crew) has reported arrival: crew `arrived`, volunteer `arrived`/`aed_arrived`. */
  reportedArrival: boolean;
  /** Where it is heading when not the patient: the hospital, for the primary crew while transporting. */
  target?: Point;
  /** Stable key (case id + responder) so a moving marker keeps its computed route between updates. */
  routeKey?: string;
}

export interface ResponderMarker {
  responder: ResponderKind;
  lat: number;
  lng: number;
  /** Stable React/Leaflet key, identity free: `ambulance`, `ambulance2`, `cpr-1`, `aed-2`. */
  markerId: string;
  label: string;
  labelCode: MessageKey;
  labelParams: Params;
  /** Remaining waypoints along the streets (straight without a road graph), current position first; AED runners go via the AED until it is collected. Empty once arrived. */
  route: LatLng[];
  estimate: true;
  /** Remaining route length in metres, rounded to 10 m. */
  remainingM: number;
  /** Remaining travel time in whole seconds at the role's speed (0 once arrived). */
  etaSeconds: number;
  /** `etaSeconds` in whole minutes for display, rounded like the recommendation (at least 1 until arrived). */
  etaMinutes: number;
  arrived: boolean;
  /** Heading towards the next waypoint in whole degrees (0 = north); null once arrived. */
  bearing: number | null;
  /** `hospital` while the crew takes the patient to hospital; otherwise the patient. */
  heading: 'patient' | 'hospital';
}

const COORDINATE_PLACES = 6;
const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;
export const latLng = (point: Point): LatLng => [round(point.lat, COORDINATE_PLACES), round(point.lng, COORDINATE_PLACES)];

/**
 * Speed along a route: 45/35 km/h on the street network; on a straight line the ambulance speed is divided by the
 * 1.35 road factor so the time matches the ETA rule. Volunteers walk 7 km/h either way.
 */
export function responderKmh(kind: ResponderKind, priority: Priority, road = false): number {
  if (kind === 'ambulance' || kind === 'ambulance2') return road ? ambulanceKmhFor(priority) : ambulanceKmh(priority);
  return volunteerKmh;
}

export const modeOf = (kind: ResponderKind) => (kind === 'ambulance' || kind === 'ambulance2' ? 'car' as const : 'foot' as const);

/** Remaining route of a responder to its target, via the AED while an AED runner has not collected it. */
export function responderRoute(kind: ResponderKind, position: Point, target: Point, via: Point | undefined, key?: string): Route {
  const mode = modeOf(kind);
  const first = key ? remainingRoute(key, position, via ?? target, mode) : travel(position, via ?? target, mode);
  if (!via) return first;
  const second = travel(via, target, mode);
  return { points: [...first.points, ...second.points.slice(1)], km: first.km + second.km, road: first.road && second.road };
}

/** Seconds a route takes at the responder's speed. */
export function routeSeconds(kind: ResponderKind, route: Route, priority: Priority): number {
  return route.km / responderKmh(kind, priority, route.road) * 3600;
}

function labelOf(facts: ResponderFacts): { labelCode: MessageKey; labelParams: Params } {
  if (facts.kind === 'ambulance') return { labelCode: 'marker.ambulance', labelParams: {} };
  if (facts.kind === 'ambulance2') return { labelCode: 'marker.ambulance2', labelParams: {} };
  return { labelCode: `marker.volunteer.${facts.kind}`, labelParams: { n: facts.ordinal ?? 1 } };
}

export function plotResponder(facts: ResponderFacts, patient: Point, priority: Priority, lang: Lang): ResponderMarker {
  const target = facts.target ?? patient;
  const viaAed = facts.kind === 'aed' && facts.aed !== undefined && !facts.aedPicked;
  const nearTarget = haversineKm(facts.position, target) * 1000 <= ARRIVAL_RADIUS_M;
  const arrived = facts.target ? nearTarget : facts.reportedArrival || (nearTarget && !viaAed);
  const route = arrived ? undefined : responderRoute(facts.kind, facts.position, target, viaAed ? facts.aed : undefined, facts.routeKey);
  const waypoints = route?.points ?? [];
  const km = route?.km ?? 0;
  const etaSeconds = route ? Math.ceil(routeSeconds(facts.kind, route, priority)) : 0;
  const { labelCode, labelParams } = labelOf(facts);
  return {
    responder: facts.kind, lat: facts.position.lat, lng: facts.position.lng,
    markerId: facts.ordinal === undefined ? facts.kind : `${facts.kind}-${facts.ordinal}`,
    label: t(labelCode, labelParams, lang), labelCode, labelParams,
    route: waypoints.map(latLng), estimate: true,
    remainingM: Math.round(km * 100) * 10, etaSeconds, etaMinutes: arrived ? 0 : Math.max(1, Math.round(etaSeconds / 60)),
    arrived, bearing: arrived ? null : bearingDegrees(facts.position, waypoints[1]),
    heading: facts.target ? 'hospital' : 'patient',
  };
}

export interface MapConfig {
  center: LatLng;
  zoom: number;
  /** Leaflet `fitBounds` order: [[south, west], [north, east]]. */
  bounds: [LatLng, LatLng];
}

/** Viewport the zoom is chosen for (a projector laptop window); `fitBounds(bounds)` adapts to any other size. */
const VIEW_PX = { width: 1024, height: 640 };
const TILE_PX = 256;

/** Bounds around every point plus a 10 % margin, and the largest whole zoom at which they fit the viewport. */
export function mapConfig(points: Point[]): MapConfig {
  const lats = points.map(item => item.lat);
  const lngs = points.map(item => item.lng);
  const [south, north, west, east] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const padLat = Math.max((north - south) * 0.1, 0.005);
  const padLng = Math.max((east - west) * 0.1, 0.005);
  const bounds: [LatLng, LatLng] = [
    latLng({ lat: south - padLat, lng: west - padLng }), latLng({ lat: north + padLat, lng: east + padLng }),
  ];
  const mercatorY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  const lngFraction = (bounds[1][1] - bounds[0][1]) / 360;
  const latFraction = (mercatorY(bounds[1][0]) - mercatorY(bounds[0][0])) / (2 * Math.PI);
  const zoom = Math.floor(Math.min(
    Math.log2(VIEW_PX.width / TILE_PX / lngFraction), Math.log2(VIEW_PX.height / TILE_PX / latFraction),
  ));
  return {
    center: latLng({ lat: (bounds[0][0] + bounds[1][0]) / 2, lng: (bounds[0][1] + bounds[1][1]) / 2 }),
    zoom: Math.max(3, Math.min(18, zoom)),
    bounds,
  };
}
