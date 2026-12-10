import { DEFAULT_LANG, t, type Lang, type MessageKey } from './i18n/index.js';
import type { TriageAnswers } from './model.js';

export interface TriageResult {
  priority: 'P1' | 'P2' | 'P3';
  suspectedArrest: boolean;
  /** Rendered in the requested language. */
  reason: string;
  /** Dictionary key of the reason template: triage.p1 | triage.p1.arrest | triage.p2 | triage.p3. */
  reasonCode: MessageKey;
  /** Dictionary keys of the factors that fill the template's {factors} placeholder, in order. */
  reasonFactors: MessageKey[];
}

/** Concept table: P1 > P2 > P3. "unknown" never lowers priority. */
export function triage(answers: TriageAnswers, lang: Lang = DEFAULT_LANG): TriageResult {
  const { category, conscious, breathing, redFlag } = answers;
  const suspectedArrest = conscious === 'no' && (breathing === 'no' || breathing === 'unknown');
  const critical: MessageKey[] = [];
  if (breathing === 'no') critical.push('triage.factor.not_breathing');
  if (conscious === 'no') critical.push('triage.factor.unconscious');
  if (redFlag === 'yes') critical.push(`triage.factor.red_flag.${category}`);
  if (critical.length > 0) return build('P1', suspectedArrest, suspectedArrest ? 'triage.p1.arrest' : 'triage.p1', critical, lang);
  const urgent: MessageKey[] = [];
  if (conscious === 'unknown') urgent.push('triage.factor.unknown_consciousness');
  if (breathing === 'unknown') urgent.push('triage.factor.unknown_breathing');
  if (redFlag === 'unknown') urgent.push('triage.factor.unknown_red_flag');
  if (breathing === 'difficult') urgent.push('triage.factor.difficult_breathing');
  if (category === 'heart' || category === 'child' || category === 'pregnancy') {
    urgent.push(`triage.factor.category.${category}`);
  }
  if (urgent.length > 0) return build('P2', suspectedArrest, 'triage.p2', urgent, lang);
  return build('P3', suspectedArrest, 'triage.p3', [], lang);
}

/** Renders a stored reason code and factor list; used to re-render a case in the viewer's language. */
export function renderReason(code: MessageKey, factors: MessageKey[], lang: Lang): string {
  return t(code, { factors: factors.map(item => t(item, {}, lang)).join(', ') }, lang);
}

function build(
  priority: TriageResult['priority'], suspectedArrest: boolean, code: MessageKey, factors: MessageKey[], lang: Lang,
): TriageResult {
  return { priority, suspectedArrest, reason: renderReason(code, factors, lang), reasonCode: code, reasonFactors: factors };
}
