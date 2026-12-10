import { bearingDegrees, haversineKm } from './geo.js';
import { t, type Lang, type MessageKey, type Params } from './i18n/index.js';
import type { Point, Priority } from './model.js';
import { ambulanceKmh, volunteerKmh } from './simulation.js';

/**
 * Map geometry for the Leaflet frontend. Pure functions only: the case projection gathers the facts, this module
 * turns them into markers. Routes are straight segments and every ETA is an estimate (concept: "Always labelled
 * estimate"); the speeds are the simulator's, so a simulated marker reaches the patient when its ETA reaches 0.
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
  /** The responder (or the primary crew) has reported arrival: crew `arrived`/`handover`, volunteer `arrived`/`aed_arrived`. */
  reportedArrival: boolean;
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
  /** Remaining straight-line waypoints, current position first; AED runners go via the AED until it is collected. Empty once arrived. */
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
}

const COORDINATE_PLACES = 6;
const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;
export const latLng = (point: Point): LatLng => [round(point.lat, COORDINATE_PLACES), round(point.lng, COORDINATE_PLACES)];

/** Straight-line km/h of a responder; the ambulance speed matches the 45/35 km/h road-factor ETA rule. */
export function responderKmh(kind: ResponderKind, priority: Priority): number {
  return kind === 'ambulance' || kind === 'ambulance2' ? ambulanceKmh(priority) : volunteerKmh;
}

function labelOf(facts: ResponderFacts): { labelCode: MessageKey; labelParams: Params } {
  if (facts.kind === 'ambulance') return { labelCode: 'marker.ambulance', labelParams: {} };
  if (facts.kind === 'ambulance2') return { labelCode: 'marker.ambulance2', labelParams: {} };
  return { labelCode: `marker.volunteer.${facts.kind}`, labelParams: { n: facts.ordinal ?? 1 } };
}

export function plotResponder(facts: ResponderFacts, patient: Point, priority: Priority, lang: Lang): ResponderMarker {
  const viaAed = facts.kind === 'aed' && facts.aed !== undefined && !facts.aedPicked;
  const nearPatient = haversineKm(facts.position, patient) * 1000 <= ARRIVAL_RADIUS_M;
  const arrived = facts.reportedArrival || (nearPatient && !viaAed);
  const waypoints = arrived ? [] : [facts.position, ...(viaAed ? [facts.aed as Point] : []), patient];
  let km = 0;
  for (let index = 1; index < waypoints.length; index++) km += haversineKm(waypoints[index - 1], waypoints[index]);
  const etaSeconds = arrived ? 0 : Math.ceil(km / responderKmh(facts.kind, priority) * 3600);
  const { labelCode, labelParams } = labelOf(facts);
  return {
    responder: facts.kind, lat: facts.position.lat, lng: facts.position.lng,
    markerId: facts.ordinal === undefined ? facts.kind : `${facts.kind}-${facts.ordinal}`,
    label: t(labelCode, labelParams, lang), labelCode, labelParams,
    route: waypoints.map(latLng), estimate: true,
    remainingM: Math.round(km * 100) * 10, etaSeconds, etaMinutes: arrived ? 0 : Math.max(1, Math.round(etaSeconds / 60)),
    arrived, bearing: arrived ? null : bearingDegrees(facts.position, waypoints[1]),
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
