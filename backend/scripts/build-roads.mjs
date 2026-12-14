#!/usr/bin/env node
// Builds backend/assets/roads.json.gz, the offline road graph the backend routes on, from an OpenStreetMap extract:
//
//   curl -LO https://download.geofabrik.de/asia/turkmenistan-latest.osm.pbf
//   node scripts/build-roads.mjs turkmenistan-latest.osm.pbf
//
// Only the Ashgabat demo area is kept. Data © OpenStreetMap contributors, ODbL (https://www.openstreetmap.org/copyright).
// No dependencies: a minimal reader for the OSM PBF format (protobuf + zlib) is below.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync, gzipSync } from 'node:zlib';

const BBOX = { south: 37.87, west: 58.27, north: 38.02, east: 58.5 };
// Car network and the extra ways a person on foot can use. Footways are where volunteers take short cuts.
const CAR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street',
  'service', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'road']);
const FOOT_ONLY = new Set(['pedestrian', 'footway', 'path', 'steps', 'track', 'cycleway']);
const NO_FOOT = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link']);

const source = process.argv[2];
if (!source) {
  console.error('usage: node scripts/build-roads.mjs <extract.osm.pbf>');
  process.exit(2);
}

// ---- protobuf --------------------------------------------------------------------------------------------
function* fields(buf, start = 0, end = buf.length) {
  let pos = start;
  const varint = () => {
    let result = 0n;
    let shift = 0n;
    for (;;) {
      const byte = buf[pos++];
      result |= BigInt(byte & 0x7f) << shift;
      if (byte < 0x80) return result;
      shift += 7n;
    }
  };
  while (pos < end) {
    const key = Number(varint());
    const field = key >> 3;
    const type = key & 7;
    if (type === 0) yield [field, varint()];
    else if (type === 2) {
      const length = Number(varint());
      yield [field, buf.subarray(pos, pos + length)];
      pos += length;
    } else if (type === 1) { yield [field, buf.subarray(pos, pos + 8)]; pos += 8; }
    else if (type === 5) { yield [field, buf.subarray(pos, pos + 4)]; pos += 4; }
    else throw new Error(`wire type ${type}`);
  }
}
function packed(buf) {
  const out = [];
  let pos = 0;
  while (pos < buf.length) {
    let result = 0n;
    let shift = 0n;
    for (;;) {
      const byte = buf[pos++];
      result |= BigInt(byte & 0x7f) << shift;
      if (byte < 0x80) break;
      shift += 7n;
    }
    out.push(result);
  }
  return out;
}
const zigzag = value => (value >> 1n) ^ -(value & 1n);

// ---- OSM PBF ---------------------------------------------------------------------------------------------
const file = readFileSync(source);
const nodes = new Map(); // id -> [lat, lng], inside the box only
const ways = []; // { refs: bigint[], highway, oneway }

function primitiveBlock(block) {
  const strings = [];
  const groups = [];
  let granularity = 100n;
  let latOffset = 0n;
  let lonOffset = 0n;
  for (const [field, value] of fields(block)) {
    if (field === 1) for (const [f, s] of fields(value)) if (f === 1) strings.push(Buffer.from(s).toString('utf8'));
    if (field === 2) groups.push(value);
    if (field === 17) granularity = value;
    if (field === 19) latOffset = value;
    if (field === 20) lonOffset = value;
  }
  const coordinate = (raw, offset) => Number(offset + granularity * raw) / 1e9;
  for (const group of groups) {
    for (const [field, value] of fields(group)) {
      if (field === 2) { // DenseNodes
        let ids = [];
        let lats = [];
        let lons = [];
        for (const [f, v] of fields(value)) {
          if (f === 1) ids = packed(v);
          if (f === 8) lats = packed(v);
          if (f === 9) lons = packed(v);
        }
        let id = 0n;
        let lat = 0n;
        let lon = 0n;
        for (let i = 0; i < ids.length; i++) {
          id += zigzag(ids[i]);
          lat += zigzag(lats[i]);
          lon += zigzag(lons[i]);
          const la = coordinate(lat, latOffset);
          const lo = coordinate(lon, lonOffset);
          if (la >= BBOX.south && la <= BBOX.north && lo >= BBOX.west && lo <= BBOX.east) nodes.set(id, [la, lo]);
        }
      } else if (field === 3) { // Way
        let keys = [];
        let vals = [];
        let refs = [];
        for (const [f, v] of fields(value)) {
          if (f === 2) keys = packed(v);
          if (f === 3) vals = packed(v);
          if (f === 8) refs = packed(v);
        }
        const tags = {};
        keys.forEach((k, i) => { tags[strings[Number(k)]] = strings[Number(vals[i])]; });
        const highway = tags.highway;
        if (!highway || (!CAR.has(highway) && !FOOT_ONLY.has(highway))) continue;
        if (tags.area === 'yes' || tags.access === 'private' || tags.access === 'no') continue;
        let ref = 0n;
        const ids = refs.map(delta => (ref += zigzag(delta)));
        ways.push({ refs: ids, highway, oneway: tags.oneway === 'yes' || tags.oneway === '1' || tags.junction === 'roundabout' || highway === 'motorway' });
      }
    }
  }
}

let pos = 0;
while (pos < file.length) {
  const headerLength = file.readUInt32BE(pos);
  pos += 4;
  let type = '';
  let dataSize = 0;
  for (const [field, value] of fields(file, pos, pos + headerLength)) {
    if (field === 1) type = Buffer.from(value).toString();
    if (field === 3) dataSize = Number(value);
  }
  pos += headerLength;
  const blob = file.subarray(pos, pos + dataSize);
  pos += dataSize;
  if (type !== 'OSMData') continue;
  let data;
  for (const [field, value] of fields(blob)) {
    if (field === 1) data = value;
    if (field === 3) data = inflateSync(value);
  }
  primitiveBlock(data);
}

// ---- graph -----------------------------------------------------------------------------------------------
// flags: 1 = cars may use it, 2 = one way for cars (a -> b), 4 = people on foot may use it, 8 = slow lane for cars
// (service road, living street): routing prefers real streets.
const index = new Map();
const lat = [];
const lng = [];
const edges = [];
const nodeIndex = id => {
  let at = index.get(id);
  if (at === undefined) {
    at = lat.length;
    index.set(id, at);
    const [la, lo] = nodes.get(id);
    lat.push(Math.round(la * 1e6));
    lng.push(Math.round(lo * 1e6));
  }
  return at;
};
for (const way of ways) {
  const flags = (CAR.has(way.highway) ? 1 : 0) | (CAR.has(way.highway) && way.oneway ? 2 : 0) | (NO_FOOT.has(way.highway) ? 0 : 4)
    | (way.highway === 'service' || way.highway === 'living_street' ? 8 : 0);
  for (let i = 1; i < way.refs.length; i++) {
    const a = way.refs[i - 1];
    const b = way.refs[i];
    if (!nodes.has(a) || !nodes.has(b)) continue;
    edges.push(nodeIndex(a), nodeIndex(b), flags);
  }
}
const delta = values => values.map((value, i) => (i === 0 ? value : value - values[i - 1]));
const graph = {
  source: 'OpenStreetMap contributors, ODbL', bbox: BBOX, builtFrom: source.split('/').pop(), version: 1,
  lat: delta(lat), lng: delta(lng), edges,
};
const target = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'roads.json.gz');
mkdirSync(dirname(target), { recursive: true });
const zipped = gzipSync(JSON.stringify(graph), { level: 9 });
writeFileSync(target, zipped);
console.log(`ways ${ways.length}, nodes ${lat.length}, edges ${edges.length / 3}, ${(zipped.length / 1e6).toFixed(2)} MB -> ${target}`);
