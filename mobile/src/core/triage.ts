import type { BrigadeProfile, Category, TriageAnswers, TriageReason, TriageResult } from './types';

/**
 * Triage rules (decision support only — the dispatcher can override).
 * Safety rule: an "unknown" answer never lowers priority.
 *
 *  P1 (red)    not breathing, OR unconscious, OR red-flag answer is yes
 *  P2 (amber)  any unknown answer, OR difficult breathing, OR heart / child / obstetric
 *  P3 (green)  everything else
 */
export function triage(a: TriageAnswers): TriageResult {
  const reasons: TriageReason[] = [];
  if (a.breathing === 'none') reasons.push('not_breathing');
  if (a.conscious === 'no') reasons.push('unconscious');
  if (a.redFlag === 'yes') reasons.push('red_flag');

  const suspectedArrest =
    a.conscious === 'no' && (a.breathing === 'none' || a.breathing === 'unknown');

  let priority: TriageResult['priority'];
  if (reasons.length > 0) {
    priority = 'P1';
  } else {
    const anyUnknown =
      a.conscious === 'unknown' || a.breathing === 'unknown' || a.redFlag === 'unknown';
    if (anyUnknown) reasons.push('unknown_answer');
    if (a.breathing === 'difficult') reasons.push('difficult_breathing');
    if (isRiskCategory(a.category)) reasons.push('risk_category');
    priority = reasons.length > 0 ? 'P2' : 'P3';
  }

  return { priority, suspectedArrest, profile: requiredProfile(a, suspectedArrest, priority), reasons };
}

function isRiskCategory(c: Category): boolean {
  return c === 'heart' || c === 'child' || c === 'obstetric';
}

export function requiredProfile(
  a: TriageAnswers,
  suspectedArrest: boolean,
  priority: TriageResult['priority'],
): BrigadeProfile {
  if (suspectedArrest) return 'reanimation';
  if (a.category === 'breathing' && priority === 'P1') return 'reanimation';
  switch (a.category) {
    case 'heart':
      return 'cardio';
    case 'trauma':
      return 'trauma';
    case 'child':
      return 'pediatric';
    default:
      return 'general';
  }
}

/** True when the first two answers already make the call P1, so the red-flag question can be skipped. */
export function canSkipRedFlag(conscious: TriageAnswers['conscious'], breathing: TriageAnswers['breathing']): boolean {
  return conscious === 'no' || breathing === 'none';
}

/** Categories that have a red-flag question. */
export function hasRedFlagQuestion(c: Category): boolean {
  return c !== 'other';
}
