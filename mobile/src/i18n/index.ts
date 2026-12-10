import { useCallback } from 'react';
import type { Category } from '../core/types';
import { useApp, type Lang } from '../store/app';
import { ru } from './ru';
import { tk, type Dict } from './tk';

export type TKey = keyof Dict;
const dicts: Record<Lang, Dict> = { tk, ru };

export function translate(lang: Lang, key: TKey, params?: Record<string, string | number>): string {
  let s = dicts[lang][key] ?? tk[key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.replace(`{${k}}`, String(v));
  return s;
}

export function useT() {
  const lang = useApp((s) => s.settings.lang);
  const t = useCallback((key: TKey, params?: Record<string, string | number>) => translate(lang, key, params), [lang]);
  return { t, lang };
}

const CATEGORY_LABEL: Record<Category, TKey> = {
  heart: 'catHeart',
  trauma: 'catTrauma',
  breathing: 'catBreathing',
  child: 'catChild',
  obstetric: 'catObstetric',
  other: 'catOther',
};

export function categoryLabel(c: Category): TKey {
  return CATEGORY_LABEL[c];
}
