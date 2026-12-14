// Leaflet wrapper. Tiles come from the backend's cache first; without internet the map keeps a plain grid and every
// marker and route. Markers and route lines are updated in place: nothing is rebuilt when nothing changed.
import { icon as lucide } from './icons.js';
import { t } from './i18n.js';

const DEFAULT = { center: [37.9425, 58.3875], zoom: 13 };
let tilesReachable = null;
const TILE_PROVIDERS = [
  // The backend's tile cache: same origin, fast on the LAN and still there when the venue has no internet.
  { url: '/tiles/{z}/{x}/{y}.png', options: { maxZoom: 19, attribution: '© OpenStreetMap contributors' } },
  // Direct OpenStreetMap (the panel sends its origin as Referer, which OSM requires), then Esri.
  { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', options: { maxZoom: 19, attribution: '© OpenStreetMap contributors' } },
  {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    options: { maxZoom: 19, attribution: 'Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors' },
  },
];

/** Marker kinds: CSS class, Lucide icon (or short text) and size in px. */
export const MARKERS = {
  patient: { cls: 'patient', icon: 'siren', size: 34 },
  ambulance: { cls: 'ambulance', icon: 'ambulance', size: 36 },
  ambulance2: { cls: 'ambulance2', icon: 'ambulance', size: 32 },
  cpr: { cls: 'cpr', icon: 'heart', size: 30 },
  aed: { cls: 'aedrunner', icon: 'zap', size: 30 },
  aedPoint: { cls: 'aed', icon: 'zap', size: 26 },
  hospital: { cls: 'hospital', icon: 'hospital', size: 30 },
  brigade: { cls: 'brigade', size: 26 },
  volunteer: { cls: 'vol', size: 14 },
};

function divIcon({ cls, icon, text, size, rotate }) {
  const el = document.createElement('div');
  el.className = `mk ${cls}`;
  if (icon) el.append(lucide(icon, { size: Math.round(size * 0.56), stroke: 2.4 }));
  else if (text) el.textContent = text;
  if (rotate !== undefined) {
    const arrow = document.createElement('span');
    arrow.className = 'mk-arrow';
    arrow.style.transform = `translateY(-50%) rotate(${rotate}deg) translateY(-${size / 2 + 9}px)`;
    arrow.style.color = cls.includes('aedrunner') ? 'var(--amber)' : cls.includes('cpr') ? 'var(--brand)' : 'var(--ink)';
    el.append(arrow);
  }
  return window.L.divIcon({ className: '', html: el, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
}

export function createMap(container, { center, zoom, bounds } = {}) {
  const L = window.L;
  const detached = !container.isConnected;
  const map = L.map(container, { zoomControl: true, attributionControl: true, preferCanvas: false, zoomSnap: 0.5 });
  // Leaflet reads the computed position at creation; a container that is not in the page yet gets an inline
  // "position: relative" that would override our absolute layout (zero height). Let the stylesheet decide.
  if (detached) container.style.removeProperty('position');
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

  // Basemap chain: backend tile cache → OpenStreetMap → Esri → offline grid. A provider counts as down when nothing
  // has loaded and several tiles failed; markers and routes never depend on it.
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
    const layer = L.tileLayer(url, { ...options, keepBuffer: 4, updateWhenZooming: false });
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
  const lines = new Map();

  const api = {
    map,
    invalidate: () => setTimeout(() => map.invalidateSize(), 0),
    clear(name) {
      groups[name]?.clearLayers();
      for (const key of [...markers.keys(), ...lines.keys()]) if (key.startsWith(`${name}:`)) { markers.delete(key); lines.delete(key); }
    },
    /** Creates or moves a marker; its icon is rebuilt only when the look changed (class, icon, bearing). */
    marker(name, id, latlng, { kind, cls, icon, text, size, label, rotate, onClick, permanent = false } = {}) {
      const base = kind ? MARKERS[kind] : {};
      const look = { cls: cls ?? base.cls, icon: icon === undefined ? base.icon : icon, text, size: size ?? base.size ?? 26,
        rotate: rotate === undefined ? undefined : Math.round(rotate / 5) * 5 };
      const signature = JSON.stringify(look);
      const key = `${name}:${id}`;
      let marker = markers.get(key);
      if (marker && group(name).hasLayer(marker)) {
        marker.setLatLng(latlng);
        if (marker.signature !== signature) marker.setIcon(divIcon(look));
      } else {
        marker = L.marker(latlng, { icon: divIcon(look), keyboard: false, title: label ?? '' });
        if (onClick) marker.on('click', onClick);
        group(name).addLayer(marker);
        markers.set(key, marker);
      }
      marker.signature = signature;
      if (label) {
        if (marker.getTooltip()) {
          if (marker.labelText !== label) marker.setTooltipContent(label);
        } else marker.bindTooltip(label, { className: 'mk-label', direction: 'top', offset: [0, -look.size / 2 - 2], permanent });
        marker.labelText = label;
      }
      return marker;
    },
    keepOnly(name, ids) {
      const wanted = new Set(ids.map(id => `${name}:${id}`));
      for (const [key, marker] of markers) {
        if (key.startsWith(`${name}:`) && !wanted.has(key)) {
          groups[name]?.removeLayer(marker);
          markers.delete(key);
        }
      }
    },
    /** Keyed polyline, updated in place. */
    route(name, id, points, style) {
      const key = `${name}:${id}`;
      let line = lines.get(key);
      if (line && group(name).hasLayer(line)) {
        line.setLatLngs(points);
        line.setStyle(style);
      } else {
        line = L.polyline(points, { weight: 4, opacity: 0.9, lineCap: 'round', ...style });
        group(name).addLayer(line);
        lines.set(key, line);
      }
      return line;
    },
    keepRoutes(name, ids) {
      const wanted = new Set(ids.map(id => `${name}:${id}`));
      for (const [key, line] of lines) {
        if (key.startsWith(`${name}:`) && !wanted.has(key)) {
          groups[name]?.removeLayer(line);
          lines.delete(key);
        }
      }
    },
    circle(name, latlng, radius, style) {
      return L.circle(latlng, { radius, weight: 1.5, fillOpacity: 0.12, ...style }).addTo(group(name));
    },
    line(name, points, style) {
      return L.polyline(points, { weight: 4, opacity: 0.85, ...style }).addTo(group(name));
    },
    fit(points, maxZoom = 16) {
      const valid = points.filter(Boolean);
      if (valid.length === 0) return;
      pendingFit = valid.length === 1 ? { center: valid[0], zoom: Math.min(maxZoom, 16) } : { bounds: valid, maxZoom };
      if (sized) applyFit();
    },
  };
  return api;
}

const ROUTE_COLOR = { ambulance: '#0B1324', ambulance2: '#33496B', cpr: '#0F766E', aed: '#D97706' };

/** Draws a case: patient, live responders with routes, and optionally AED points and hospitals. */
export function drawCase(view, item, { aeds = [], hospitals = [], focus = false } = {}) {
  if (!item?.location) {
    view.keepOnly('case', []);
    view.keepRoutes('routes', []);
    return;
  }
  const patient = [item.location.lat, item.location.lng];
  view.marker('case', 'patient', patient, { kind: 'patient', label: t('map.patient') });
  const ids = ['patient'];
  const routeIds = [];
  for (const responder of item.responders ?? []) {
    const kind = MARKERS[responder.responder] ? responder.responder : 'cpr';
    const eta = responder.arrived ? '✓' : `${responder.etaMinutes} min`;
    view.marker('case', responder.markerId, [responder.lat, responder.lng], {
      kind, cls: `${MARKERS[kind].cls}${responder.arrived ? ' arrived' : ''}`, label: `${responder.label} · ${eta}`,
      rotate: responder.arrived ? undefined : responder.bearing,
    });
    ids.push(responder.markerId);
    if (!responder.arrived && responder.route?.length > 1) {
      const vehicle = responder.responder.startsWith('ambulance');
      view.route('routes', responder.markerId, responder.route, {
        color: responder.heading === 'hospital' ? '#2563EB' : ROUTE_COLOR[responder.responder] ?? ROUTE_COLOR.cpr,
        dashArray: vehicle ? null : '6 8', weight: vehicle ? 5 : 4, opacity: vehicle ? 0.8 : 0.9,
      });
      routeIds.push(responder.markerId);
      if (responder.heading === 'hospital') {
        view.marker('case', 'destination', responder.route[responder.route.length - 1], { kind: 'hospital' });
        ids.push('destination');
      }
    }
  }
  view.keepOnly('case', ids);
  view.keepRoutes('routes', routeIds);
  for (const aed of aeds) {
    const at = aed.location ?? (aed.position ? { lat: aed.position[0], lng: aed.position[1] } : null);
    if (at) view.marker('aeds', aed.id, [at.lat, at.lng], { kind: 'aedPoint', cls: `aed${aed.openNow === false ? ' closed' : ''}`, label: `${aed.label}${aed.hoursText ? ` · ${aed.hoursText}` : ''}` });
  }
  for (const hospital of hospitals) {
    const at = hospital.location ?? (hospital.position ? { lat: hospital.position[0], lng: hospital.position[1] } : null);
    if (at) view.marker('hospitals', hospital.id, [at.lat, at.lng], { kind: 'hospital', label: hospital.label });
  }
  if (focus) {
    // On the way to hospital the scene no longer matters: frame the ambulance and the hospital.
    const transport = (item.responders ?? []).find(entry => entry.heading === 'hospital' && entry.route?.length > 1);
    view.fit(transport ? [[transport.lat, transport.lng], transport.route[transport.route.length - 1]]
      : [patient, ...(item.responders ?? []).map(entry => [entry.lat, entry.lng])]);
  }
}
