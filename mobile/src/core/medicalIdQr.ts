import { toBackendMedicalId } from '../services/backendMap';
import type { MedicalIdSummary } from './types';

/**
 * Medical ID QR, same format as the team backend (`AM1:` + base64url(JSON), compact keys), so a sticker made
 * in the app is read by the backend (`qrPayload`) and by the staff screens. Synthetic demo data only: in
 * production the QR would hold an opaque ID that the server resolves with consent.
 * The patient's name is never put in the QR.
 */
export const QR_PREFIX = 'AM1:';
const MAX_QR_LENGTH = 2400;

/** Older app stickers (deep link) are still read. */
const LEGACY_PREFIX = 'altynminut://patient?mid=';
const LEGACY_KEYS: (keyof MedicalIdSummary)[] = [
  'fullName',
  'bloodType',
  'allergies',
  'chronic',
  'medications',
  'emergencyContactLabel',
  'emergencyContactPhone',
];

// ---- UTF-8 + base64url without Buffer/TextEncoder (Hermes-safe) -------------------------------------------
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function utf8Bytes(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  return out;
}

function utf8String(bytes: number[]): string {
  let s = '';
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i];
    let cp: number;
    if (b < 0x80) (cp = b), (i += 1);
    else if (b < 0xe0) (cp = ((b & 31) << 6) | (bytes[i + 1] & 63)), (i += 2);
    else if (b < 0xf0) (cp = ((b & 15) << 12) | ((bytes[i + 1] & 63) << 6) | (bytes[i + 2] & 63)), (i += 3);
    else (cp = ((b & 7) << 18) | ((bytes[i + 1] & 63) << 12) | ((bytes[i + 2] & 63) << 6) | (bytes[i + 3] & 63)), (i += 4);
    s += String.fromCodePoint(cp);
  }
  return s;
}

export function base64UrlEncode(text: string): string {
  const b = utf8Bytes(text);
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    if (i + 1 < b.length) out += B64[(n >> 6) & 63];
    if (i + 2 < b.length) out += B64[n & 63];
  }
  return out;
}

export function base64UrlDecode(s: string): string | undefined {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return undefined;
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i += 4) {
    const v = [0, 1, 2, 3].map((k) => (i + k < s.length ? B64.indexOf(s[i + k]) : 0));
    const n = (v[0] << 18) | (v[1] << 12) | (v[2] << 6) | v[3];
    bytes.push((n >> 16) & 255);
    if (i + 2 < s.length) bytes.push((n >> 8) & 255);
    if (i + 3 < s.length) bytes.push(n & 255);
  }
  return utf8String(bytes);
}

// ---- encode / decode ----------------------------------------------------------------------------------------

export function encodeMedicalId(m: MedicalIdSummary): string {
  const b = toBackendMedicalId(m);
  const compact = {
    b: b.bloodType,
    a: b.allergies,
    c: b.chronicConditions,
    m: b.medications ?? [],
    ...(b.emergencyContact ? { e: [b.emergencyContact.name, b.emergencyContact.phone] } : {}),
  };
  return QR_PREFIX + base64UrlEncode(JSON.stringify(compact));
}

const strList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length <= 80).slice(0, 8) : []);

function decodeAm1(payload: string): MedicalIdSummary | undefined {
  if (payload.length > MAX_QR_LENGTH) return undefined;
  const json = base64UrlDecode(payload.slice(QR_PREFIX.length));
  if (!json) return undefined;
  try {
    const raw = JSON.parse(json) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const out: MedicalIdSummary = {};
    if (typeof raw.b === 'string' && raw.b !== 'unknown' && raw.b.length <= 4) out.bloodType = raw.b;
    const join = (v: unknown) => strList(v).join(', ') || undefined;
    if (join(raw.a)) out.allergies = join(raw.a);
    if (join(raw.c)) out.chronic = join(raw.c);
    if (join(raw.m)) out.medications = join(raw.m);
    if (Array.isArray(raw.e) && raw.e.length === 2 && typeof raw.e[0] === 'string' && typeof raw.e[1] === 'string') {
      out.emergencyContactLabel = raw.e[0].slice(0, 64);
      out.emergencyContactPhone = raw.e[1].slice(0, 25);
    }
    return Object.keys(out).length ? out : undefined;
  } catch {
    return undefined;
  }
}

export function decodeMedicalIdParam(param: string | undefined): MedicalIdSummary | undefined {
  if (!param) return undefined;
  try {
    const raw: unknown = JSON.parse(decodeURIComponent(param));
    if (!raw || typeof raw !== 'object') return undefined;
    const out: MedicalIdSummary = {};
    for (const k of LEGACY_KEYS) {
      const v = (raw as Record<string, unknown>)[k];
      if (typeof v === 'string' && v.length <= 200) out[k] = v;
    }
    return Object.keys(out).length ? out : undefined;
  } catch {
    return undefined;
  }
}

/** A scanned QR string → the summary, plus the raw payload when the backend can read it too. */
export function decodeMedicalIdQr(data: string): { summary: MedicalIdSummary; qrPayload?: string } | undefined {
  const text = data.trim();
  if (text.startsWith(QR_PREFIX)) {
    const summary = decodeAm1(text);
    return summary ? { summary, qrPayload: text } : undefined;
  }
  if (text.startsWith(LEGACY_PREFIX)) {
    const summary = decodeMedicalIdParam(text.slice(LEGACY_PREFIX.length));
    return summary ? { summary } : undefined;
  }
  return undefined;
}
