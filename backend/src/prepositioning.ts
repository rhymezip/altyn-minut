import { ambulanceMinutes, haversineKm } from './geo.js';
import { DEFAULT_LANG, t, type Lang, type MessageKey } from './i18n/index.js';
import { categories, type Category, type Point } from './model.js';

/**
 * Pre-positioning decision support. The history below is a SYNTHETIC fixture generated from a fixed seed:
 * it is not real call data and it never feeds live analytics. Output is an estimate; nothing moves automatically.
 */
export const COVERAGE_KM = 3;
export const SYNTHETIC_CALL_COUNT = 300;
const SEED = 20261215;

export interface District { id: string; name: string; centroid: Point; weight: number; peakHour: number }
export const districts: District[] = [
  { id: 'district-center', name: 'Demo Center', centroid: { lat: 37.95, lng: 58.38 }, weight: 5, peakHour: 12 },
  { id: 'district-north', name: 'Demo North', centroid: { lat: 37.995, lng: 58.375 }, weight: 2, peakHour: 8 },
  { id: 'district-south', name: 'Demo South', centroid: { lat: 37.905, lng: 58.385 }, weight: 3, peakHour: 18 },
  { id: 'district-east', name: 'Demo East', centroid: { lat: 37.955, lng: 58.44 }, weight: 3, peakHour: 20 },
  { id: 'district-west', name: 'Demo West', centroid: { lat: 37.94, lng: 58.32 }, weight: 2, peakHour: 7 },
  { id: 'district-market', name: 'Demo Market', centroid: { lat: 37.93, lng: 58.41 }, weight: 4, peakHour: 15 },
];

export interface HistoricalCall { id: string; districtId: string; hour: number; category: Category }

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CATEGORY_WEIGHTS: Record<Category, number> = { heart: 4, trauma: 3, child: 1.5, pregnancy: 1, other: 3 };

function pick<T>(items: readonly T[], weights: number[], random: () => number): T {
  const total = weights.reduce((sum, item) => sum + item, 0);
  let roll = random() * total;
  for (const [index, item] of items.entries()) {
    roll -= weights[index];
    if (roll < 0) return item;
  }
  return items[items.length - 1];
}

/** Deterministic: the same seed always yields the same list. Hours cluster around each district's peak hour. */
export function generateSyntheticCalls(count = SYNTHETIC_CALL_COUNT, seed = SEED): HistoricalCall[] {
  const random = mulberry32(seed);
  const hours = Array.from({ length: 24 }, (_, hour) => hour);
  const calls: HistoricalCall[] = [];
  for (let index = 0; index < count; index++) {
    const district = pick(districts, districts.map(item => item.weight), random);
    const hourWeights = hours.map(hour => {
      const gap = Math.min(Math.abs(hour - district.peakHour), 24 - Math.abs(hour - district.peakHour));
      return 0.4 + 4 * Math.exp(-(gap * gap) / 8);
    });
    calls.push({
      id: `synthetic-${index + 1}`, districtId: district.id, hour: pick(hours, hourWeights, random),
      category: pick(categories, categories.map(item => CATEGORY_WEIGHTS[item]), random),
    });
  }
  return calls;
}

export const syntheticCalls: HistoricalCall[] = generateSyntheticCalls();

export interface DistrictDemand {
  districtId: string; name: string; centroid: Point; windowCalls: number; expectedCallsPerHour: number;
}

/** Calls inside hour +-1 (wrapping midnight), averaged per hour of the three-hour window. */
export function demandForHour(hour: number, calls: HistoricalCall[] = syntheticCalls, lang: Lang = DEFAULT_LANG): DistrictDemand[] {
  const window = new Set([(hour + 23) % 24, hour, (hour + 1) % 24]);
  return districts.map(district => {
    const windowCalls = calls.filter(call => call.districtId === district.id && window.has(call.hour)).length;
    return {
      districtId: district.id, name: districtName(district.id, lang), centroid: district.centroid, windowCalls,
      expectedCallsPerHour: Math.round(windowCalls / window.size * 100) / 100,
    };
  });
}

export const districtName = (id: string, lang: Lang) => t(`prepos.district.${id}` as MessageKey, {}, lang);

export interface FreeBrigade { id: string; label: string; location: Point }
export interface Suggestion {
  brigadeId: string; brigadeLabel: string; districtId: string; districtName: string; from: Point; to: Point;
  distanceKm: number; estimatedMinutes: number; reason: string; reasonCode: 'prepos.reason';
  reasonParams: Record<string, string | number>;
}

const round = (value: number, places = 1) => Math.round(value * 10 ** places) / 10 ** places;

/**
 * Greedy: districts by demand (ties by id). A district already within `coverageKm` of a free brigade is covered
 * and that brigade stays put. Otherwise the nearest remaining free brigade is suggested to move there.
 */
export function suggestPrepositioning(
  hour: number, free: FreeBrigade[], calls: HistoricalCall[] = syntheticCalls, coverageKm = COVERAGE_KM,
  lang: Lang = DEFAULT_LANG,
) {
  const demand = demandForHour(hour, calls, lang)
    .sort((a, b) => b.expectedCallsPerHour - a.expectedCallsPerHour || a.districtId.localeCompare(b.districtId));
  const pool = [...free].sort((a, b) => a.id.localeCompare(b.id));
  const suggestions: Suggestion[] = [];
  const uncovered: string[] = [];
  const view = [];
  for (const item of demand) {
    const near = pool
      .map(brigade => ({ brigade, km: haversineKm(brigade.location, item.centroid) }))
      .sort((a, b) => a.km - b.km || a.brigade.id.localeCompare(b.brigade.id));
    let coveredBy: string | undefined;
    let note: string | undefined;
    if (near.length > 0 && item.windowCalls > 0 && near[0].km <= coverageKm) {
      coveredBy = near[0].brigade.id;
      pool.splice(pool.indexOf(near[0].brigade), 1);
    } else if (near.length > 0 && item.windowCalls > 0) {
      const { brigade, km } = near[0];
      pool.splice(pool.indexOf(brigade), 1);
      coveredBy = brigade.id;
      // A repositioning drive is not an emergency run: the non-P1 speed applies. Whole minutes, at least 1.
      const estimatedMinutes = Math.max(1, Math.round(ambulanceMinutes(km, 'P3')));
      note = 'move';
      const reasonParams = {
        district: item.name, calls: item.expectedCallsPerHour, hour: String(hour).padStart(2, '0'), coverage: coverageKm,
        brigade: brigade.label, km: round(km), minutes: estimatedMinutes,
      };
      suggestions.push({
        brigadeId: brigade.id, brigadeLabel: brigade.label, districtId: item.districtId, districtName: item.name,
        from: brigade.location, to: item.centroid, distanceKm: round(km), estimatedMinutes,
        reason: t('prepos.reason', reasonParams, lang), reasonCode: 'prepos.reason', reasonParams,
      });
    } else if (item.windowCalls > 0) {
      uncovered.push(item.districtId);
    }
    view.push({
      ...item, covered: coveredBy !== undefined, ...(coveredBy ? { coveredBy } : {}),
      ...(note ? { suggestedMove: true } : {}),
    });
  }
  return { demand: view, suggestions, uncoveredDistricts: uncovered, unusedBrigades: pool.map(item => item.id) };
}
