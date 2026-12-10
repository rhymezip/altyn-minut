import type { TriageAnswers } from './model.js';

export interface TriageResult {
  priority: 'P1' | 'P2' | 'P3';
  suspectedArrest: boolean;
  reason: string;
}

const RED_FLAG_TEXT: Record<TriageAnswers['category'], string> = {
  heart: 'red flag for heart: chest pain or collapse',
  trauma: 'red flag for trauma: heavy bleeding or severe injury',
  child: 'red flag for child: seizure, blue lips or unresponsive',
  pregnancy: 'red flag for pregnancy: heavy bleeding or labour',
  other: 'red flag answered yes',
};

/** Concept table: P1 > P2 > P3. "unknown" never lowers priority. */
export function triage(answers: TriageAnswers): TriageResult {
  const { category, conscious, breathing, redFlag } = answers;
  const suspectedArrest = conscious === 'no' && (breathing === 'no' || breathing === 'unknown');
  const critical: string[] = [];
  if (breathing === 'no') critical.push('not breathing');
  if (conscious === 'no') critical.push('unconscious');
  if (redFlag === 'yes') critical.push(RED_FLAG_TEXT[category]);
  if (critical.length > 0) {
    const tail = suspectedArrest ? ' Suspected cardiac arrest: volunteer alert and reanimation brigade.' : '';
    return { priority: 'P1', suspectedArrest, reason: `P1: ${critical.join(', ')}.${tail}` };
  }
  const urgent: string[] = [];
  const unknowns = [
    conscious === 'unknown' && 'consciousness',
    breathing === 'unknown' && 'breathing',
    redFlag === 'unknown' && 'red flag',
  ].filter(Boolean);
  if (unknowns.length > 0) urgent.push(`unknown answer (${unknowns.join(', ')}) never lowers priority`);
  if (breathing === 'difficult') urgent.push('difficult breathing');
  if (['heart', 'child', 'pregnancy'].includes(category)) urgent.push(`${category} category`);
  if (urgent.length > 0) return { priority: 'P2', suspectedArrest, reason: `P2: ${urgent.join(', ')}.` };
  return { priority: 'P3', suspectedArrest, reason: 'P3: conscious, breathing normally, no red flag.' };
}
