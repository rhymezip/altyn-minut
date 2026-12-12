// Leaflet wrapper. Tiles are optional: without internet the map keeps a plain grid and every marker and route.
import { h } from './dom.js';

const DEFAULT = { center: [37.9425, 58.3875], zoom: 13 };
let tilesReachable = null;
const TILE_PROVIDERS = [
  // The backend's tile cache first: same origin, fast on the LAN and still there when the venue has no internet.
  {
    url: '/tiles/{z}/{x}/{y}.png',
    options: { maxZoom: 19, attribution: '© OpenStreetMap contributors' },
  },
  // Direct OpenStreetMap needs a Referer header (the panel sends its origin; without one OSM answers 200 with an
  // "Access blocked" picture). Esri is the last fallback.
  {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    options: { maxZoom: 19, attribution: '© OpenStreetMap contributors' },
  },
  {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    options: { maxZoom: 19, attribution: 'Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors' },
  },
];

function icon(className, text = '', size = 26, rotate) {
  const inner = h(`div.mk.${className.split(' ').join('.')}`, text);
  if (rotate !== undefined) {
    const arrow = h('span.mk-arrow', { style: { transform: `rotate(${rotate}deg) translateY(-22px)`, position: 'absolute', color: 'inherit' } });
    inner.append(arrow);
  }
  return window.L.divIcon({ className: '', html: inner, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
}

export function createMap(container, { center, zoom, bounds } = {}) {
  const L = window.L;
  const map = L.map(container, { zoomControl: true, attributionControl: true, preferCanvas: false });
  map.setView(center ?? DEFAULT.center, zoom ?? DEFAULT.zoom);
  // The container gets its real size only after layout: re-measure on every resize and apply the pending view then.
  let pendingFit = bounds ? { bounds } : null;
  let sized = false;
  const applyFit = () => {
    if (!pendingFit) return;
    if (pendingFit.bounds) map.fitBounds(pendingFit.bounds, { padding: [40, 40], maxZoom: pendingFit.maxZoom ?? 16 });
    else map.setView(pendingFit.center, pendingFit.zoom);
    pendingFit = null;
  };
  const observer = new ResizeObserver(() => {
    if (container.clientWidth === 0 || container.clientHeight === 0) return;
    map.invalidateSize();
    if (!sized) {
      sized = true;
      applyFit();
    }
  });
  observer.observe(container);
  map.on('unload', () => observer.disconnect());

  // Basemap chain: backend tile cache → OpenStreetMap → Esri → offline grid.
  // A provider counts as down when nothing has loaded and several tiles failed; markers and routes never depend on it.
  let provider = tilesReachable === false ? TILE_PROVIDERS.length : 0;
  let tiles = null;
  const useProvider = index => {
    if (tiles) map.removeLayer(tiles);
    tiles = null;
    if (index >= TILE_PROVIDERS.length) {
      tilesReachable = false;
      container.classList.add('offline-tiles');
      return;
    }
    const { url, options } = TILE_PROVIDERS[index];
    const layer = L.tileLayer(url, options);
    let errors = 0;
    let loads = 0;
    layer.on('tileerror', () => {
      errors += 1;
      if (errors >= 6 && loads === 0 && tiles === layer) useProvider(++provider);
    });
    layer.on('tileload', () => {
      loads += 1;
      tilesReachable = true;
    });
    tiles = layer.addTo(map);
    tiles.bringToBack();
  };
  useProvider(provider);

  const groups = {};
  const group = name => (groups[name] ??= L.layerGroup().addTo(map));
  const markers = new Map();

  const api = {
    map,
    invalidate: () => setTimeout(() => map.invalidateSize(), 0),
    clear(name) { groups[name]?.clearLayers(); },
    /** Updates or creates a marker in place (no flicker while the simulation moves it). */
    marker(name, id, latlng, { cls, text = '', size = 26, label, rotate, onClick, permanent = false }) {
      const key = `${name}:${id}`;
      let marker = markers.get(key);
      const ic = icon(cls, text, size, rotate);
      if (marker && group(name).hasLayer(marker)) {
        marker.setLatLng(latlng);
        marker.setIcon(ic);
      } else {
        marker = L.marker(latlng, { icon: ic, keyboard: true, title: label ?? '' });
        if (onClick) marker.on('click', onClick);
        group(name).addLayer(marker);
        markers.set(key, marker);
      }
      if (label) {
        if (marker.getTooltip()) marker.setTooltipContent(label);
        else marker.bindTooltip(label, { className: 'mk-label', direction: 'top', offset: [0, -size / 2], permanent });
      }
      return marker;
    },
    /** Removes markers of a group that were not touched in this render. */
    keepOnly(name, ids) {
      const wanted = new Set(ids.map(id => `${name}:${id}`));
      for (const [key, marker] of markers) {
        if (key.startsWith(`${name}:`) && !wanted.has(key)) {
          groups[name]?.removeLayer(marker);
          markers.delete(key);
        }
      }
    },
    line(name, points, style) {
      return L.polyline(points, { weight: 3, opacity: 0.85, ...style }).addTo(group(name));
    },
    circle(name, latlng, radius, style) {
      return L.circle(latlng, { radius, weight: 1.5, fillOpacity: 0.12, ...style }).addTo(group(name));
    },
    fit(points, maxZoom = 15) {
      const valid = points.filter(Boolean);
      if (valid.length === 0) return;
      pendingFit = valid.length === 1 ? { center: valid[0], zoom: Math.min(maxZoom, 15) } : { bounds: valid, maxZoom };
      if (sized) applyFit();
    },
  };
  return api;
}

export const markerStyle = {
  patient: { cls: 'patient', text: '!', size: 30 },
  ambulance: { cls: 'ambulance', text: '🚑', size: 30 },
  ambulance2: { cls: 'ambulance2', text: '🚑', size: 28 },
  cpr: { cls: 'cpr', text: '♥', size: 26 },
  aed: { cls: 'aedrunner', text: '⚡', size: 26 },
};

/** Draws a case: patient, live responders with routes, and optionally the AED points. */
export function drawCase(view, item, { aeds = [], hospitals = [], focus = false } = {}) {
  view.clear('routes');
  const ids = [];
  if (!item?.location) {
    view.keepOnly('case', []);
    return;
  }
  const patient = [item.location.lat, item.location.lng];
  view.marker('case', 'patient', patient, { ...markerStyle.patient, label: null });
  ids.push('patient');
  for (const responder of item.responders ?? []) {
    const style = markerStyle[responder.responder] ?? markerStyle.cpr;
    const eta = responder.arrived ? '✓' : `${responder.etaMinutes} min`;
    view.marker('case', responder.markerId, [responder.lat, responder.lng], {
      ...style, cls: `${style.cls}${responder.arrived ? ' arrived' : ''}`, label: `${responder.label} · ${eta}`,
      rotate: responder.arrived ? undefined : responder.bearing,
    });
    ids.push(responder.markerId);
    if (!responder.arrived && responder.route?.length > 1) {
      const color = responder.responder.startsWith('ambulance') ? '#0e1a2b' : responder.responder === 'aed' ? '#c8932a' : '#23915a';
      view.line('routes', responder.route, { color, dashArray: '6 6' });
    }
  }
  view.keepOnly('case', ids);
  for (const aed of aeds) {
    const at = aed.location ?? (aed.position ? { lat: aed.position[0], lng: aed.position[1] } : null);
    if (at) view.marker('aeds', aed.id, [at.lat, at.lng], { cls: `aed${aed.openNow === false ? ' closed' : ''}`, text: 'AED', size: 22, label: `${aed.label}${aed.hoursText ? ` · ${aed.hoursText}` : ''}` });
  }
  for (const hospital of hospitals) {
    const at = hospital.location ?? (hospital.position ? { lat: hospital.position[0], lng: hospital.position[1] } : null);
    if (at) view.marker('hospitals', hospital.id, [at.lat, at.lng], { cls: 'hospital', text: 'H', size: 24, label: hospital.label });
  }
  if (focus) view.fit([patient, ...(item.responders ?? []).map(item2 => [item2.lat, item2.lng])]);
}
