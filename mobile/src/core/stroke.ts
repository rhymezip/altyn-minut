import type { StrokeCheck, TriageAnswers, TriageResult } from './types';

/**
 * FAST stroke check → call answers and triage.
 * Any "yes" means a suspected stroke: P1, because clot-dissolving treatment only works in the first hours.
 * "Unknown" never lowers priority: an unclear check is still P2, never P3.
 */
export function strokePositive(s: StrokeCheck): boolean {
  return s.face === 'yes' || s.arm === 'yes' || s.speech === 'yes';
}

export function strokeTriage(s: StrokeCheck): { answers: TriageAnswers; triage: TriageResult } {
  const positive = strokePositive(s);
  const unclear = !positive && (s.face === 'unknown' || s.arm === 'unknown' || s.speech === 'unknown');
  const answers: TriageAnswers = { category: 'other', conscious: 'yes', breathing: 'normal', redFlag: positive ? 'yes' : unclear ? 'unknown' : 'no' };
  const triage: TriageResult = {
    priority: positive ? 'P1' : unclear ? 'P2' : 'P3',
    suspectedArrest: false,
    profile: 'general',
    reasons: positive ? ['stroke_suspected'] : unclear ? ['unknown_answer'] : [],
  };
  return { answers, triage };
}
