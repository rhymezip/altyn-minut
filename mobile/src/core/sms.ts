import type { NewCall } from './types';

/**
 * Compact SOS SMS used when there is no internet. Line 1 uses the team backend's official SMS code
 * (backend/src/sms.ts, docs/API.md): `AM H P1 37.93800,58.39500 C0 B0 R?`
 *   category H heart · T trauma · C child · P pregnancy · O other, then priority, coordinates,
 *   C conscious (1/0/?), B breathing (1 normal, 2 difficult, 0 none, ?), R red flag (1/0/?).
 * Line 2 is for a human reader (plus STROKE for FAST calls and the call id).
 * A phone cannot send an SMS silently: the user always taps "send" themselves.
 */
const CATEGORY_CODE: Record<NewCall['answers']['category'], string> = {
  heart: 'H',
  trauma: 'T',
  breathing: 'O',
  child: 'C',
  obstetric: 'P',
  other: 'O',
};
const YES_NO = { yes: '1', no: '0', unknown: '?' } as const;
const BREATHING = { normal: '1', difficult: '2', none: '0', unknown: '?' } as const;

export function smsCode(call: Pick<NewCall, 'answers' | 'triage' | 'location'>): string {
  const a = call.answers;
  return [
    'AM',
    CATEGORY_CODE[a.category],
    call.triage.priority,
    `${call.location.lat.toFixed(5)},${call.location.lng.toFixed(5)}`,
    `C${YES_NO[a.conscious]}`,
    `B${BREATHING[a.breathing]}`,
    `R${YES_NO[a.redFlag]}`,
  ].join(' ');
}

export function buildSosSms(call: NewCall, humanLine: string): string {
  return `${smsCode(call)}\n${call.stroke ? 'STROKE. ' : ''}${humanLine} ${call.id}`;
}

/** Ambulance number for the SMS fallback — confirm with the organisers before the demo. */
export const EMERGENCY_SMS_NUMBER = '03';

export function newCallId(now = Date.now()): string {
  return `C-${now.toString(36).toUpperCase().slice(-6)}`;
}

/** Same number for a voice call (tel: link) — confirm with the organisers. */
export const EMERGENCY_PHONE = EMERGENCY_SMS_NUMBER;
