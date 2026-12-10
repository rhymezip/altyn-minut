import type { Role } from './model.js';

export interface Preset { id: string; text: string; numbered?: { min: number; max: number } }

export const patientPresets: Preset[] = [
  { id: 'door_open', text: 'The door is open.' },
  { id: 'floor_n', text: 'I am on floor {n}.', numbered: { min: 1, max: 30 } },
  { id: 'cant_speak', text: 'I cannot speak.' },
  { id: 'alone', text: 'I am alone.' },
  { id: 'child_present', text: 'A child is present.' },
];

export const dispatcherPresets: Preset[] = [
  { id: 'help_coming', text: 'Help is on the way.' },
  { id: 'unlock_door', text: 'Please unlock the door.' },
  { id: 'which_floor', text: 'Which floor are you on?' },
  { id: 'stay_calm', text: 'Stay calm. Stay where you are.' },
  { id: 'start_cpr', text: 'Follow the CPR guide on your screen.' },
];

export const presetsFor = (role: Role): Preset[] =>
  role === 'patient' ? patientPresets : role === 'dispatcher' ? dispatcherPresets : [];

export function renderPreset(preset: Preset, number?: number): string {
  return preset.numbered ? preset.text.replace('{n}', String(number)) : preset.text;
}
