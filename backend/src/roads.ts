import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { haversineKm } from './geo.js';
import type { Point } from './model.js';

/**
 * Offline road routing on the Ashgabat street network (OpenStreetMap, built by scripts/build-roads.mjs into
 * assets/roads.json.gz). A* over the graph; ambulances use the car network (one-way streets respected when a route
 * exists), volunteers walk on streets and footways. Without a loaded graph every route is a straight line, which
 * keeps the pure tests and any other city working.
 */
export type TravelMode = 'car' | 'foot';
export interface Route { points: Point[]; km: number; road: boolean }

const CAR = 1;
const ONEWAY = 2;
const FOOT = 4;
const SLOW = 8;
/** Cars avoid service roads and living streets unless they save real distance. */
const SLOW_PENALTY = 1.6;
/** A walking route longer than this times the straight line is replaced by the straight line (short cut). */
const FOOT_DETOUR = 1.6;
/** Furthest a start or end point may be from the network before routing gives up (straight line instead). */
const MAX_SNAP_KM = 1.5;
const CELL = 0.002;

export const DEFAULT_ROADS_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'roads.json.gz');

class MinHeap {
  private readonly ids: number[] = [];
  private readonly keys: number[] = [];
  get size() { return this.ids.length; }
  push(id: number, key: number) {
    const { ids, keys } = this;
    let at = ids.length;
    ids.push(id);
    keys.push(key);
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (keys[parent] <= key) break;
      ids[at] = ids[parent];
      keys[at] = keys[parent];
      at = parent;
    }
    ids[at] = id;
    keys[at] = key;
  }
  pop(): number {
    const { ids, keys } = this;
    const top = ids[0];
    const lastId = ids.pop() as number;
    const lastKey = keys.pop() as number;
    if (ids.length > 0) {
      let at = 0;
      for (;;) {
        const left = at * 2 + 1;
        if (left >= ids.length) break;
        const child = left + 1 < ids.length && keys[left + 1] < keys[left] ? left + 1 : left;
        if (keys[child] >= lastKey) break;
        ids[at] = ids[child];
        keys[at] = keys[child];
        at = child;
      }
      ids[at] = lastId;
      keys[at] = lastKey;
    }
    return top;
  }
}

export class RoadGraph {
  private readonly lat: Float64Array;
  private readonly lng: Float64Array;
  private readonly start: Int32Array;
  private readonly target: Int32Array;
  private readonly length: Float32Array;
  /** Per directed half-edge: CAR when a car may drive it in this direction (ignoring one-way: CAR|ONEWAY when against it), FOOT, SLOW. */
  private readonly flags: Uint8Array;
  /** Main connected component per mode: points snap only onto it, so every route exists. */
  private readonly inCar: Uint8Array;
  private readonly inFoot: Uint8Array;
  private readonly grid = new Map<string, number[]>();
  readonly nodeCount: number;

  constructor(data: { lat: number[]; lng: number[]; edges: number[] }) {
    const count = data.lat.length;
    this.nodeCount = count;
    this.lat = new Float64Array(count);
    this.lng = new Float64Array(count);
    let la = 0;
    let lo = 0;
    for (let i = 0; i < count; i++) {
      la += data.lat[i];
      lo += data.lng[i];
      this.lat[i] = la / 1e6;
      this.lng[i] = lo / 1e6;
    }
    const edgeCount = data.edges.length / 3;
    const degree = new Int32Array(count + 1);
    for (let e = 0; e < edgeCount; e++) {
      degree[data.edges[e * 3]]++;
      degree[data.edges[e * 3 + 1]]++;
    }
    this.start = new Int32Array(count + 1);
    for (let i = 0; i < count; i++) this.start[i + 1] = this.start[i] + degree[i];
    const fill = this.start.slice(0, count);
    this.target = new Int32Array(edgeCount * 2);
    this.length = new Float32Array(edgeCount * 2);
    this.flags = new Uint8Array(edgeCount * 2);
    for (let e = 0; e < edgeCount; e++) {
      const a = data.edges[e * 3];
      const b = data.edges[e * 3 + 1];
      const f = data.edges[e * 3 + 2];
      const km = haversineKm(this.point(a), this.point(b));
      const base = (f & CAR ? CAR : 0) | (f & FOOT ? FOOT : 0) | (f & SLOW ? SLOW : 0);
      const forward = fill[a]++;
      this.target[forward] = b;
      this.length[forward] = km;
      this.flags[forward] = base;
      const backward = fill[b]++;
      this.target[backward] = a;
      this.length[backward] = km;
      // Against a one-way street: a car may not drive it (the router relaxes this only when nothing else exists).
      this.flags[backward] = base | (f & CAR && f & ONEWAY ? ONEWAY : 0);
    }
    this.inCar = this.mainComponent(CAR);
    this.inFoot = this.mainComponent(FOOT);
    for (let i = 0; i < count; i++) {
      if (!this.inCar[i] && !this.inFoot[i]) continue;
      const key = this.cell(this.lat[i], this.lng[i]);
      let list = this.grid.get(key);
      if (!list) this.grid.set(key, (list = []));
      list.push(i);
    }
  }

  static load(file = DEFAULT_ROADS_FILE): RoadGraph | undefined {
    if (!existsSync(file)) return;
    return new RoadGraph(JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')));
  }

  private point(i: number): Point {
    return { lat: this.lat[i], lng: this.lng[i] };
  }

  private cell(lat: number, lng: number) {
    return `${Math.floor(lat / CELL)}:${Math.floor(lng / CELL)}`;
  }

  /** Undirected component that holds most nodes, over the edges a mode may use. */
  private mainComponent(mode: number): Uint8Array {
    const label = new Int32Array(this.nodeCount).fill(-1);
    const sizes: number[] = [];
    const stack: number[] = [];
    for (let seed = 0; seed < this.nodeCount; seed++) {
      if (label[seed] !== -1) continue;
      let usable = false;
      for (let e = this.start[seed]; e < this.start[seed + 1]; e++) if (this.flags[e] & mode) usable = true;
      if (!usable) continue;
      const id = sizes.length;
      let size = 0;
      label[seed] = id;
      stack.push(seed);
      while (stack.length) {
        const node = stack.pop() as number;
        size++;
        for (let e = this.start[node]; e < this.start[node + 1]; e++) {
          const next = this.target[e];
          if (this.flags[e] & mode && label[next] === -1) {
            label[next] = id;
            stack.push(next);
          }
        }
      }
      sizes.push(size);
    }
    const best = sizes.indexOf(Math.max(...sizes));
    const member = new Uint8Array(this.nodeCount);
    for (let i = 0; i < this.nodeCount; i++) member[i] = label[i] === best ? 1 : 0;
    return member;
  }

  /** Nearest node of the mode's main network, or undefined when the point is too far from any street. */
  snap(point: Point, mode: TravelMode): number | undefined {
    const member = mode === 'car' ? this.inCar : this.inFoot;
    const row = Math.floor(point.lat / CELL);
    const column = Math.floor(point.lng / CELL);
    let best = -1;
    let bestKm = Infinity;
    for (let ring = 0; ring <= Math.ceil(MAX_SNAP_KM / 0.17); ring++) {
      for (let r = row - ring; r <= row + ring; r++) {
        for (let c = column - ring; c <= column + ring; c++) {
          if (Math.max(Math.abs(r - row), Math.abs(c - column)) !== ring) continue;
          for (const node of this.grid.get(`${r}:${c}`) ?? []) {
            if (!member[node]) continue;
            const km = haversineKm(point, this.point(node));
            if (km < bestKm) {
              bestKm = km;
              best = node;
            }
          }
        }
      }
      // A node found in ring n is at most (n+1) cells away; one more ring settles ties across the cell border.
      if (best >= 0 && bestKm < ring * CELL * 111 * 0.8) break;
    }
    return best >= 0 && bestKm <= MAX_SNAP_KM ? best : undefined;
  }

  /** The nearest network point itself. */
  snapPoint(point: Point, mode: TravelMode): Point | undefined {
    const node = this.snap(point, mode);
    return node === undefined ? undefined : this.point(node);
  }

  /** A* between two nodes; strict honours one-way streets for cars. */
  private search(from: number, to: number, mode: TravelMode, strict: boolean): number[] | undefined {
    if (from === to) return [from];
    const need = mode === 'car' ? CAR : FOOT;
    const cost = new Float64Array(this.nodeCount).fill(Infinity);
    const previous = new Int32Array(this.nodeCount).fill(-1);
    const done = new Uint8Array(this.nodeCount);
    const goal = this.point(to);
    const heap = new MinHeap();
    cost[from] = 0;
    heap.push(from, haversineKm(this.point(from), goal));
    while (heap.size) {
      const node = heap.pop();
      if (done[node]) continue;
      if (node === to) break;
      done[node] = 1;
      for (let e = this.start[node]; e < this.start[node + 1]; e++) {
        const f = this.flags[e];
        if (!(f & need)) continue;
        if (mode === 'car' && strict && f & ONEWAY) continue;
        const next = this.target[e];
        if (done[next]) continue;
        const step = this.length[e] * (mode === 'car' && f & SLOW ? SLOW_PENALTY : 1);
        const candidate = cost[node] + step;
        if (candidate < cost[next]) {
          cost[next] = candidate;
          previous[next] = node;
          heap.push(next, candidate + haversineKm(this.point(next), goal));
        }
      }
    }
    if (previous[to] === -1) return;
    const path: number[] = [];
    for (let node = to; node !== -1; node = previous[node]) path.push(node);
    return path.reverse();
  }

  route(from: Point, to: Point, mode: TravelMode): Route | undefined {
    const a = this.snap(from, mode);
    const b = this.snap(to, mode);
    if (a === undefined || b === undefined) return;
    const nodes = this.search(a, b, mode, true) ?? (mode === 'car' ? this.search(a, b, mode, false) : undefined);
    if (!nodes) return;
    const points: Point[] = [from];
    for (const node of nodes) points.push(this.point(node));
    points.push(to);
    return { points: tidy(points), km: lengthKm(tidy(points)), road: true };
  }
}

/** Drops repeated points (closer than 1 m), so every segment has a direction. */
function tidy(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const point of points) if (!out.length || haversineKm(out[out.length - 1], point) > 0.001) out.push(point);
  if (out.length === 1) out.push(points[points.length - 1]);
  return out;
}

export function lengthKm(points: Point[]): number {
  let km = 0;
  for (let i = 1; i < points.length; i++) km += haversineKm(points[i - 1], points[i]);
  return km;
}

/** Distance from p to segment a-b in km (flat projection; fine at city scale). */
function segmentDistance(p: Point, a: Point, b: Point): { km: number; point: Point } {
  const scale = Math.cos(p.lat * Math.PI / 180);
  const ax = a.lng * scale; const ay = a.lat;
  const bx = b.lng * scale; const by = b.lat;
  const px = p.lng * scale; const py = p.lat;
  const dx = bx - ax; const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
  const point = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
  return { km: haversineKm(p, point), point };
}

let graph: RoadGraph | undefined;
/** Live route per moving responder: re-used while it stays on the line, so a tick never re-runs A*. */
const tracked = new Map<string, { to: Point; mode: TravelMode; points: Point[]; at: number }>();
const TRACK_LIMIT = 2000;
const OFF_ROUTE_KM = 0.04;

/** Turns road routing on (the server) or off (tests, other cities). */
export function useRoads(next: RoadGraph | undefined) {
  graph = next;
  tracked.clear();
}

export const roadsEnabled = () => graph !== undefined;

/** Route between two points; straight line when no graph is loaded or the points are off the network. */
export function travel(from: Point, to: Point, mode: TravelMode): Route {
  const straight = { points: [from, to], km: haversineKm(from, to), road: false };
  const routed = graph?.route(from, to, mode);
  if (!routed) return straight;
  // Footpaths in the map are incomplete: a person on foot cuts across a courtyard rather than walk around a block.
  if (mode === 'foot' && routed.km > straight.km * FOOT_DETOUR + 0.05) return straight;
  return routed;
}

/** Driving minutes (unrounded) on the road network, or the straight-line estimate without one. */
export function driveMinutes(from: Point, to: Point, kmh: number, straightFactor: number): number {
  const route = travel(from, to, 'car');
  return route.km * (route.road ? 1 : straightFactor) / kmh * 60;
}

/**
 * Remaining route for a responder that moves along it (`key` e.g. `case-id:ambulance`). The first call routes;
 * later calls cut the stored line at the current position, and route again only when the target changed or the
 * responder left the line (real GPS).
 */
export function remainingRoute(key: string, position: Point, to: Point, mode: TravelMode): Route {
  if (!graph) return travel(position, to, mode);
  const entry = tracked.get(key);
  if (entry && entry.mode === mode && haversineKm(entry.to, to) < 0.001) {
    let best = { km: Infinity, index: -1 };
    const last = Math.min(entry.points.length - 1, entry.at + 400);
    for (let i = entry.at; i < last; i++) {
      const { km } = segmentDistance(position, entry.points[i], entry.points[i + 1]);
      if (km < best.km) best = { km, index: i };
      if (km < 0.0005) break;
    }
    if (best.index >= 0 && best.km <= OFF_ROUTE_KM) {
      entry.at = best.index;
      const points = tidy([position, ...entry.points.slice(best.index + 1)]);
      return { points, km: lengthKm(points), road: true };
    }
  }
  const route = travel(position, to, mode);
  if (tracked.size >= TRACK_LIMIT) tracked.delete(tracked.keys().next().value as string);
  tracked.set(key, { to, mode, points: route.points, at: 0 });
  return route;
}

/** Forget the stored routes of a case (closed or reset). */
export function forgetRoutes(prefix: string) {
  for (const key of [...tracked.keys()]) if (key.startsWith(prefix)) tracked.delete(key);
}

/** Random network node within `radiusKm` of a point (car network), for patrols. */
export function randomRoadPoint(center: Point, radiusKm: number, accept: (point: Point) => boolean, random = Math.random): Point | undefined {
  if (!graph) return;
  for (let attempt = 0; attempt < 40; attempt++) {
    const angle = random() * Math.PI * 2;
    const distance = Math.sqrt(random()) * radiusKm;
    const candidate = {
      lat: center.lat + distance / 111.2 * Math.cos(angle),
      lng: center.lng + distance / (111.2 * Math.cos(center.lat * Math.PI / 180)) * Math.sin(angle),
    };
    const point = graph.snapPoint(candidate, 'car');
    if (point && accept(point)) return point;
  }
}
