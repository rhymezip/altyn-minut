import type { NewCall } from './types';

/**
 * Compact SOS SMS used when there is no internet.
 * Line 1 is machine-readable for the dispatch system, line 2 is human-readable Turkmen.
 *   AM1|P1|HEART|C0B0R1|37.95021,58.38214|14:32|C-LX3K9A
 * C = conscious (1 yes, 0 no, ? unknown), B = breathing (1 normal, D difficult, 0 none, ?), R = red flag.
 * A browser or app cannot send an SMS silently: the user always taps "send" themselves.
 */
export function buildSosSms(call: NewCall, humanLine: string): string {
  const a = call.answers;
  const c = a.conscious === 'yes' ? '1' : a.conscious === 'no' ? '0' : '?';
  const b =
    a.breathing === 'normal' ? '1' : a.breathing === 'difficult' ? 'D' : a.breathing === 'none' ? '0' : '?';
  const r = a.redFlag === 'yes' ? '1' : a.redFlag === 'no' ? '0' : '?';
  const t = new Date(call.createdAt);
  const hh = String(t.getHours()).padStart(2, '0');
  const mm = String(t.getMinutes()).padStart(2, '0');
  const coords = `${call.location.lat.toFixed(5)},${call.location.lng.toFixed(5)}`;
  const code = [
    'AM1',
    call.triage.priority,
    call.stroke ? 'STROKE' : a.category.toUpperCase(),
    `C${c}B${b}R${r}`,
    coords,
    `${hh}:${mm}`,
    call.id,
  ].join('|');
  return `${code}\n${humanLine} ${coords}`;
}

/** Ambulance number for the SMS fallback — confirm with the organisers before the demo. */
export const EMERGENCY_SMS_NUMBER = '03';

export function newCallId(now = Date.now()): string {
  return `C-${now.toString(36).toUpperCase().slice(-6)}`;
}

/** Same number for a voice call (tel: link) — confirm with the organisers. */
export const EMERGENCY_PHONE = EMERGENCY_SMS_NUMBER;
