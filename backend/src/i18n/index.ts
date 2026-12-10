import { en, type Dictionary, type MessageKey } from './en.js';
import { ru } from './ru.js';
import { tk } from './tk.js';

export type { Dictionary, MessageKey } from './en.js';

export const languages = ['tk', 'ru', 'en'] as const;
export type Lang = typeof languages[number];
/** The competition language (rule 1.5) is Turkmen. */
export const DEFAULT_LANG: Lang = 'tk';
export type Params = Record<string, string | number>;

export const dictionaries: Record<Lang, Dictionary> = { tk, ru, en };

export function isLang(value: unknown): value is Lang {
  return languages.some(item => item === value);
}

export const hasKey = (key: string): key is MessageKey => Object.hasOwn(en, key);

/** Renders `key` in `lang`, replacing {name} placeholders; an unknown placeholder name stays as is. */
export function t(key: MessageKey, params: Params = {}, lang: Lang = DEFAULT_LANG): string {
  return dictionaries[lang][key].replace(/\{(\w+)\}/g, (match, name: string) => (
    Object.hasOwn(params, name) ? String(params[name]) : match
  ));
}

/** First supported language tag of an Accept-Language header (q-values respected); `*` and unknown tags are ignored. */
export function langFromHeader(header: string | undefined): Lang | undefined {
  if (!header) return;
  const ranked = header.split(',').map((part, index) => {
    const [tag, ...rest] = part.trim().split(';');
    const q = Number(rest.map(item => item.trim()).find(item => item.startsWith('q='))?.slice(2) ?? 1);
    return { base: tag.trim().toLowerCase().split('-')[0], q: Number.isNaN(q) ? 0 : q, index };
  }).filter(item => item.q > 0).sort((a, b) => b.q - a.q || a.index - b.index);
  return ranked.map(item => item.base).find(isLang);
}
