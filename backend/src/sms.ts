import { DEFAULT_LANG, t, type Lang } from './i18n/index.js';
import type { Category, Priority, TriageAnswers } from './model.js';

export const DEFAULT_SMS_NUMBER = '03';

const CATEGORY_CODE: Record<Category, string> = { heart: 'H', trauma: 'T', child: 'C', pregnancy: 'P', other: 'O' };
const YES_NO_CODE = { yes: '1', no: '0', unknown: '?' } as const;
const BREATHING_CODE = { normal: '1', difficult: '2', no: '0', unknown: '?' } as const;

/** Short coded SMS, e.g. `AM H P1 37.93800,58.39500 C0 B0 R?` (category, priority, coordinates, answers). */
export function buildSmsCode(answers: TriageAnswers, priority: string, lat: number, lng: number): string {
  return [
    'AM', CATEGORY_CODE[answers.category], priority, `${lat.toFixed(5)},${lng.toFixed(5)}`,
    `C${YES_NO_CODE[answers.conscious]}`, `B${BREATHING_CODE[answers.breathing]}`, `R${YES_NO_CODE[answers.redFlag]}`,
  ].join(' ');
}

/** Human-readable summary of the coded SMS, for the confirmation screen (the coded text stays machine-readable). */
export function buildSmsHumanText(
  answers: TriageAnswers, priority: Priority, lat: number, lng: number, lang: Lang = DEFAULT_LANG,
): string {
  return t('sms.human', {
    category: t(`category.${answers.category}`, {}, lang), priority: t(`priority.${priority}`, {}, lang),
    lat: lat.toFixed(5), lng: lng.toFixed(5),
    conscious: t(`answer.${answers.conscious}`, {}, lang), breathing: t(`breathing.${answers.breathing}`, {}, lang),
    redFlag: t(`answer.${answers.redFlag}`, {}, lang),
  }, lang);
}
