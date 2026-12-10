import type { Capability, Category, Load, Point, Priority, Profile } from './model.js';

export const ROAD_FACTOR = 1.35;
export const SPEED_P1_KMH = 45;
export const SPEED_OTHER_KMH = 35;
export const BUSY_PENALTY_MIN = 5;
export const DUAL_DISPATCH_GAP_MIN = 5;

export function haversineKm(a: Point, b: Point): number {
  const rad = (degrees: number) => degrees * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Estimated road time in minutes (unrounded): straight line x 1.35 at 45 km/h (P1) or 35 km/h. */
export function etaMinutes(from: Point, to: Point, priority: Priority): number {
  const speed = priority === 'P1' ? SPEED_P1_KMH : SPEED_OTHER_KMH;
  return haversineKm(from, to) * ROAD_FACTOR / speed * 60;
}

export function neededProfile(category: Category, suspectedArrest: boolean): Profile {
  if (suspectedArrest) return 'reanimation';
  return ({
    heart: 'cardiology', trauma: 'trauma', child: 'pediatric', pregnancy: 'general', other: 'general',
  } as const)[category];
}

export function neededCapability(category: Category, suspectedArrest: boolean): Capability {
  if (suspectedArrest) return 'icu';
  return ({
    heart: 'cardiology', trauma: 'trauma', child: 'pediatrics', pregnancy: 'maternity', other: 'general',
  } as const)[category];
}

export function mismatchPenalty(needed: Profile, actual: Profile): number {
  if (needed === actual) return 0;
  return actual === 'general' ? 4 : 8;
}

const cap = (text: string) => text[0].toUpperCase() + text.slice(1);
const minutes = (value: number) => Math.round(value);
const tenth = (value: number) => Math.round(value * 10) / 10;

export interface BrigadeCandidate { id: string; label: string; profile: Profile; location: Point }
export interface BrigadeOption {
  brigadeId: string; label: string; profile: Profile; etaMinutes: number; penaltyMinutes: number;
  score: number; profileMatch: boolean; reason: string;
}
export interface BrigadeRecommendation {
  estimate: true;
  neededProfile: Profile;
  options: BrigadeOption[];
  dualDispatch: { suggested: boolean; brigadeIds: string[]; reason: string };
}

export function recommendBrigades(input: {
  category: Category; priority: Priority; suspectedArrest: boolean; location: Point;
  freeBrigades: BrigadeCandidate[];
}): BrigadeRecommendation {
  const needed = neededProfile(input.category, input.suspectedArrest);
  const scored = input.freeBrigades.map(item => {
    const eta = etaMinutes(item.location, input.location, input.priority);
    const penalty = mismatchPenalty(needed, item.profile);
    const why = penalty === 0 ? 'profile matches'
      : penalty === 4 ? 'general brigade for a specialised case (+4 min)' : 'profile mismatch (+8 min)';
    const option: BrigadeOption = {
      brigadeId: item.id, label: item.label, profile: item.profile, etaMinutes: minutes(eta),
      penaltyMinutes: penalty, score: tenth(eta + penalty), profileMatch: penalty === 0,
      reason: `${item.id} ${cap(item.profile)} — ${minutes(eta)} min, ${why}`,
    };
    return { eta, penalty, score: eta + penalty, option };
  }).sort((a, b) => a.score - b.score || a.option.brigadeId.localeCompare(b.option.brigadeId));

  let dual = { suggested: false, brigadeIds: [] as string[], reason: 'Single dispatch is sufficient.' };
  if (input.priority === 'P1' && scored.length > 1) {
    const nearest = scored.reduce((best, item) => (item.eta < best.eta ? item : best));
    const exact = scored.filter(item => item.penalty === 0).sort((a, b) => a.eta - b.eta)[0];
    if (exact && exact !== nearest && exact.eta - nearest.eta > DUAL_DISPATCH_GAP_MIN) {
      dual = {
        suggested: true, brigadeIds: [exact.option.brigadeId, nearest.option.brigadeId],
        reason: `${exact.option.brigadeId} (right profile) is ${minutes(exact.eta - nearest.eta)} min slower than `
          + `${nearest.option.brigadeId} (nearest): consider sending both.`,
      };
    }
  }
  return {
    estimate: true, neededProfile: needed, options: scored.slice(0, 3).map(item => item.option), dualDispatch: dual,
  };
}

export interface HospitalCandidate {
  id: string; label: string; capabilities: Capability[]; load: Load; location: Point;
}
export interface HospitalOption {
  hospitalId: string; label: string; etaMinutes: number; load: Load; score: number; reason: string;
}

export function recommendHospitals(input: {
  category: Category; priority: Priority; suspectedArrest: boolean; location: Point;
  hospitals: HospitalCandidate[];
}) {
  const needed = neededCapability(input.category, input.suspectedArrest);
  const options = input.hospitals
    .filter(item => item.capabilities.includes(needed) && item.load !== 'full')
    .map(item => {
      const eta = etaMinutes(item.location, input.location, input.priority);
      const busy = item.load === 'busy' ? BUSY_PENALTY_MIN : 0;
      const option: HospitalOption = {
        hospitalId: item.id, label: item.label, etaMinutes: minutes(eta), load: item.load,
        score: tenth(eta + busy),
        reason: `${item.label} — ${minutes(eta)} min, ${needed} available`
          + (busy ? `, busy (+${BUSY_PENALTY_MIN} min)` : ''),
      };
      return { score: eta + busy, option };
    }).sort((a, b) => a.score - b.score || a.option.hospitalId.localeCompare(b.option.hospitalId));
  return {
    estimate: true as const, neededCapability: needed,
    recommended: options[0]?.option ?? null, runnerUp: options[1]?.option ?? null,
  };
}

export type Readiness = 'ecg' | 'shock_room' | 'trauma_bay' | 'pediatric_resus' | 'maternity';
export function readinessFor(category: Category, suspectedArrest: boolean, priority: Priority): Readiness[] {
  const result: Readiness[] = [];
  if (suspectedArrest) result.push('ecg', 'shock_room');
  else if (category === 'heart') result.push('ecg');
  if (category === 'trauma') result.push('trauma_bay');
  if (category === 'trauma' && priority === 'P1' && !result.includes('shock_room')) result.push('shock_room');
  if (category === 'child') result.push('pediatric_resus');
  if (category === 'pregnancy') result.push('maternity');
  return result;
}
