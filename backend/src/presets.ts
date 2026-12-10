import { DEFAULT_LANG, t, type Lang, type MessageKey } from './i18n/index.js';
import type { Role } from './model.js';

/** `key` is the dictionary key of the text; {n} marks the number of a numbered preset. */
export interface Preset { id: string; key: MessageKey; numbered?: { min: number; max: number } }

export const patientPresets: Preset[] = [
  { id: 'door_open', key: 'preset.door_open' },
  { id: 'floor_n', key: 'preset.floor_n', numbered: { min: 1, max: 30 } },
  { id: 'cant_speak', key: 'preset.cant_speak' },
  { id: 'alone', key: 'preset.alone' },
  { id: 'child_present', key: 'preset.child_present' },
];

export const dispatcherPresets: Preset[] = [
  { id: 'help_coming', key: 'preset.help_coming' },
  { id: 'unlock_door', key: 'preset.unlock_door' },
  { id: 'which_floor', key: 'preset.which_floor' },
  { id: 'stay_calm', key: 'preset.stay_calm' },
  { id: 'start_cpr', key: 'preset.start_cpr' },
];

export const presetsFor = (role: Role): Preset[] =>
  role === 'patient' ? patientPresets : role === 'dispatcher' ? dispatcherPresets : [];

export function renderPreset(preset: Preset, number?: number, lang: Lang = DEFAULT_LANG): string {
  return t(preset.key, preset.numbered ? { n: String(number) } : {}, lang);
}

/** Preset list for the API: numbered presets keep a literal {n} placeholder in `text`. */
export function presetList(role: Role, lang: Lang) {
  return presetsFor(role).map(item => ({
    id: item.id, key: item.key, text: t(item.key, item.numbered ? { n: '{n}' } : {}, lang),
    ...(item.numbered ? { numbered: item.numbered } : {}),
  }));
}
