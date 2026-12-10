import { DEFAULT_LANG, t, type Lang, type MessageKey } from './i18n/index.js';

export const consciousnessLevels = ['A', 'C', 'V', 'P', 'U'] as const;
export type Consciousness = typeof consciousnessLevels[number];
export type PatientGroup = 'adult' | 'child' | 'pregnant';
export type Vitals = Partial<{
  respiratoryRate: number; spo2: number; oxygen: boolean; systolicBp: number;
  pulse: number; consciousness: Consciousness; temperature: number;
}>;
export type Risk = 'low' | 'low-medium' | 'medium' | 'high';
const parameters = ['respiratoryRate', 'spo2', 'oxygen', 'systolicBp', 'pulse', 'consciousness', 'temperature'] as const;
type Parameter = typeof parameters[number];

export type News2 =
  | { applicable: false; notApplicable: true; reason: string; reasonCode: MessageKey }
  | {
    applicable: true; notApplicable: false; scale: 1; total: number; risk: Risk | null; riskLabel: string | null;
    scores: Partial<Record<Parameter, number>>; missing: Parameter[]; complete: boolean;
  };

// Royal College of Physicians NEWS2 thresholds, SpO2 scale 1.
const scorers: { [K in Parameter]: (value: NonNullable<Vitals[K]>) => number } = {
  respiratoryRate: v => (v <= 8 ? 3 : v <= 11 ? 1 : v <= 20 ? 0 : v <= 24 ? 2 : 3),
  spo2: v => (v <= 91 ? 3 : v <= 93 ? 2 : v <= 95 ? 1 : 0),
  oxygen: v => (v ? 2 : 0),
  systolicBp: v => (v <= 90 ? 3 : v <= 100 ? 2 : v <= 110 ? 1 : v <= 219 ? 0 : 3),
  pulse: v => (v <= 40 ? 3 : v <= 50 ? 1 : v <= 90 ? 0 : v <= 110 ? 1 : v <= 130 ? 2 : 3),
  consciousness: v => (v === 'A' ? 0 : 3),
  temperature: v => (v <= 35 ? 3 : v <= 36 ? 1 : v <= 38 ? 0 : v <= 39 ? 1 : 2),
};

export function computeNews2(vitals: Vitals, group: PatientGroup = 'adult', lang: Lang = DEFAULT_LANG): News2 {
  if (group !== 'adult') {
    const reasonCode = group === 'child' ? 'news2.na.child' : 'news2.na.pregnant';
    return { applicable: false, notApplicable: true, reason: t(reasonCode, {}, lang), reasonCode };
  }
  const scores: Partial<Record<Parameter, number>> = {};
  const missing: Parameter[] = [];
  for (const key of parameters) {
    const value = vitals[key];
    if (value === undefined) missing.push(key);
    else scores[key] = (scorers[key] as (v: unknown) => number)(value);
  }
  const values = Object.values(scores);
  const total = values.reduce((sum, item) => sum + item, 0);
  let risk: Risk | null = null;
  if (values.length > 0) {
    risk = total >= 7 ? 'high' : total >= 5 ? 'medium' : values.includes(3) ? 'low-medium' : 'low';
  }
  return {
    applicable: true, notApplicable: false, scale: 1, total, risk,
    riskLabel: risk && t(`news2.risk.${risk === 'low-medium' ? 'low_medium' : risk}`, {}, lang), scores, missing,
    complete: missing.length === 0,
  };
}
