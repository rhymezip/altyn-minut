import type { MedicalIdSummary } from './types';

// Demo-only QR payload: the summary itself, URL-encoded, behind the app's deep link.
// In production the QR would hold only an opaque ID that the server resolves with consent.
const PREFIX = 'altynminut://patient?mid=';

const KEYS: (keyof MedicalIdSummary)[] = [
  'fullName',
  'bloodType',
  'allergies',
  'chronic',
  'medications',
  'emergencyContactLabel',
  'emergencyContactPhone',
];

export function encodeMedicalId(m: MedicalIdSummary): string {
  const compact: Record<string, string> = {};
  for (const k of KEYS) if (m[k]) compact[k] = m[k]!;
  return PREFIX + encodeURIComponent(JSON.stringify(compact));
}

export function decodeMedicalIdParam(param: string | undefined): MedicalIdSummary | undefined {
  if (!param) return undefined;
  try {
    const raw: unknown = JSON.parse(decodeURIComponent(param));
    if (!raw || typeof raw !== 'object') return undefined;
    const out: MedicalIdSummary = {};
    for (const k of KEYS) {
      const v = (raw as Record<string, unknown>)[k];
      if (typeof v === 'string' && v.length <= 200) out[k] = v;
    }
    return Object.keys(out).length ? out : undefined;
  } catch {
    return undefined;
  }
}

/** Accepts a scanned QR string; returns the summary if it is one of ours. */
export function decodeMedicalIdQr(data: string): MedicalIdSummary | undefined {
  if (!data.startsWith(PREFIX)) return undefined;
  return decodeMedicalIdParam(data.slice(PREFIX.length));
}
