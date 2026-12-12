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

const invert = <K extends string>(map: Record<K, string>) => Object.fromEntries(
  Object.entries(map).map(([key, code]) => [code, key])) as Record<string, K>;
const CATEGORY_BY_CODE = invert(CATEGORY_CODE);
const YES_NO_BY_CODE = invert(YES_NO_CODE);
const BREATHING_BY_CODE = invert(BREATHING_CODE);
const SMS_CODE = /^AM\s+([HTCPO])\s+P[123]\s+(-?\d{1,2}\.\d{1,7}),(-?\d{1,3}\.\d{1,7})\s+C([10?])\s+B([120?])\s+R([10?])\s*$/i;

/**
 * Inverse of buildSmsCode for an SMS that reached the server through the Android gateway. The priority in the
 * text is ignored: the server re-runs triage on the answers, so a hand-edited SMS cannot raise or lower it.
 */
export function parseSmsCode(text: string): { answers: TriageAnswers; lat: number; lng: number } | undefined {
  const match = SMS_CODE.exec(text.trim());
  if (!match) return;
  const [, category, latText, lngText, conscious, breathing, redFlag] = match;
  const lat = Number(latText);
  const lng = Number(lngText);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
  return {
    answers: {
      category: CATEGORY_BY_CODE[category.toUpperCase()], conscious: YES_NO_BY_CODE[conscious],
      breathing: BREATHING_BY_CODE[breathing], redFlag: YES_NO_BY_CODE[redFlag],
    },
    lat, lng,
  };
}
