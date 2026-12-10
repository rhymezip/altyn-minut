import type { DemoEntry } from './demoHistory.js';
import { hasKey, t, type Lang, type MessageKey } from './i18n/index.js';
import type { Aed, Brigade, Capability, Profile } from './model.js';

const tryKey = (key: string, lang: Lang, fallback: string) => (hasKey(key) ? t(key, {}, lang) : fallback);

/** Fixture ids never change; only the label text is localized (unknown ids keep the stored label). */
export function facilityLabel(id: string, stored: string, lang: Lang): string {
  const brigade = /^brigade-(\d+)$/.exec(id);
  if (brigade) return t('fixture.brigade', { n: brigade[1] }, lang);
  return tryKey(`fixture.${id}`, lang, tryKey(`fixture.${id}.label`, lang, stored));
}

export const profileLabel = (profile: Profile, lang: Lang) => t(`profile.${profile}`, {}, lang);
export const capabilityLabel = (capability: Capability, lang: Lang) => t(`capability.${capability}`, {}, lang);

export function localizeBrigade<T extends Pick<Brigade, 'id' | 'label' | 'profile'>>(item: T, lang: Lang) {
  return { ...item, label: facilityLabel(item.id, item.label, lang), profileLabel: profileLabel(item.profile, lang) };
}

export function localizeAed(aed: Aed, lang: Lang): Aed & { hoursText: string } {
  const always = aed.hours.open === '00:00' && aed.hours.close === '24:00';
  return {
    ...aed,
    label: facilityLabel(aed.id, aed.label, lang),
    locationText: tryKey(`fixture.${aed.id}.location`, lang, aed.locationText),
    hoursText: always ? t('fixture.hours.always', {}, lang) : aed.hoursText,
  };
}

export interface LocalizedEntry {
  id: string; kind: DemoEntry['kind']; date: string; source: string; department?: string; reason?: string; text?: string;
  /** Dictionary keys of the rendered fields, so a frontend can use its own dictionary. */
  codes: { source: MessageKey; department?: MessageKey; reason?: MessageKey; text?: MessageKey };
}

export function localizeEntry(entry: DemoEntry, lang: Lang): LocalizedEntry {
  const { id, kind, date, source, department, reason, text } = entry;
  return {
    id, kind, date, source: t(source, {}, lang),
    ...(department ? { department: t(department, {}, lang) } : {}),
    ...(reason ? { reason: t(reason, {}, lang) } : {}),
    ...(text ? { text: t(text, {}, lang) } : {}),
    codes: { source, ...(department ? { department } : {}), ...(reason ? { reason } : {}), ...(text ? { text } : {}) },
  };
}
