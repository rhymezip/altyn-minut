import { ApiError } from './model.js';

/**
 * QR Medical ID: validated, bounded medical data plus a compact versioned QR payload.
 * Payload format `AM1:<base64url(JSON)>`. The data travels inside the QR so the demo works without
 * a lookup service. Production would put only an opaque ID in the QR and resolve it server side
 * after consent. Demo stickers must carry synthetic data only.
 */
export const bloodTypes = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown'] as const;
export type BloodType = typeof bloodTypes[number];

export interface MedicalId {
  bloodType: BloodType;
  allergies: string[];
  chronicConditions: string[];
  medications: string[];
  emergencyContact?: { name: string; phone: string };
  birthYear?: number;
  notes?: string;
}

export const QR_PREFIX = 'AM1:';
export const MAX_QR_LENGTH = 2400;
const MAX_LIST = 8;
const MAX_ITEM = 40;
const MAX_NAME = 64;
const MAX_NOTES = 120;
const FIRST_BIRTH_YEAR = 1900;

function invalid(message: string): never {
  throw new ApiError(400, 'INVALID_REQUEST', message);
}

function plainObject(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

function onlyKeys(data: Record<string, unknown>, allowed: readonly string[], label: string) {
  if (Object.keys(data).some(key => !allowed.includes(key))) invalid(`${label} has an unexpected field.`);
}

function text(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string') invalid(`${label} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > max || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    invalid(`${label} must be 1 to ${max} printable characters.`);
  }
  return trimmed;
}

function list(value: unknown, label: string, required: boolean): string[] {
  if (value === undefined && !required) return [];
  if (!Array.isArray(value) || value.length > MAX_LIST) invalid(`${label} must be a list of up to ${MAX_LIST} items.`);
  return value.map(item => text(item, `${label} item`, MAX_ITEM));
}

/** Loose phone check: optional +, 7 to 15 digits, spaces, dashes and brackets allowed. */
export function normalizePhone(value: unknown): string {
  if (typeof value !== 'string' || !/^\+?[0-9][0-9 ()-]{4,24}$/.test(value.trim())) {
    invalid('emergencyContact.phone must look like +993 12 345678.');
  }
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) invalid('emergencyContact.phone must have 7 to 15 digits.');
  return `${trimmed.startsWith('+') ? '+' : ''}${digits}`;
}

export function validateMedicalId(value: unknown): MedicalId {
  const data = plainObject(value, 'medicalId');
  onlyKeys(data, ['bloodType', 'allergies', 'chronicConditions', 'medications', 'emergencyContact', 'birthYear', 'notes'],
    'medicalId');
  const bloodType = bloodTypes.find(item => item === data.bloodType);
  if (!bloodType) invalid(`bloodType must be one of: ${bloodTypes.join(', ')}.`);
  const result: MedicalId = {
    bloodType,
    allergies: list(data.allergies, 'allergies', true),
    chronicConditions: list(data.chronicConditions, 'chronicConditions', true),
    medications: list(data.medications, 'medications', false),
  };
  if (data.emergencyContact !== undefined) {
    const contact = plainObject(data.emergencyContact, 'emergencyContact');
    onlyKeys(contact, ['name', 'phone'], 'emergencyContact');
    result.emergencyContact = {
      name: text(contact.name, 'emergencyContact.name', MAX_NAME), phone: normalizePhone(contact.phone),
    };
  }
  if (data.birthYear !== undefined) {
    const year = data.birthYear;
    if (typeof year !== 'number' || !Number.isInteger(year) || year < FIRST_BIRTH_YEAR
      || year > new Date().getUTCFullYear()) {
      invalid(`birthYear must be an integer from ${FIRST_BIRTH_YEAR} to the current year.`);
    }
    result.birthYear = year;
  }
  if (data.notes !== undefined) result.notes = text(data.notes, 'notes', MAX_NOTES);
  return result;
}

/** Compact keys keep the QR small. Field order is fixed so equal data gives an equal payload. */
export function encodeQr(medicalId: MedicalId): string {
  const checked = validateMedicalId(medicalId);
  const compact = {
    b: checked.bloodType, a: checked.allergies, c: checked.chronicConditions, m: checked.medications,
    ...(checked.emergencyContact ? { e: [checked.emergencyContact.name, checked.emergencyContact.phone] } : {}),
    ...(checked.birthYear === undefined ? {} : { y: checked.birthYear }),
    ...(checked.notes === undefined ? {} : { n: checked.notes }),
  };
  const payload = QR_PREFIX + Buffer.from(JSON.stringify(compact), 'utf8').toString('base64url');
  if (payload.length > MAX_QR_LENGTH) invalid('The medical ID is too large for a QR sticker.');
  return payload;
}

export function decodeQr(payload: unknown): MedicalId {
  const unreadable = (): never => invalid('Unreadable QR medical ID (expected an AM1: payload).');
  if (typeof payload !== 'string' || !payload.startsWith(QR_PREFIX) || payload.length > MAX_QR_LENGTH) unreadable();
  const encoded = (payload as string).slice(QR_PREFIX.length);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) unreadable();
  let compact: Record<string, unknown>;
  try {
    compact = plainObject(JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')), 'QR payload');
  } catch {
    return unreadable();
  }
  onlyKeys(compact, ['b', 'a', 'c', 'm', 'e', 'y', 'n'], 'QR payload');
  const contact = compact.e;
  if (contact !== undefined && (!Array.isArray(contact) || contact.length !== 2)) unreadable();
  return validateMedicalId({
    bloodType: compact.b, allergies: compact.a, chronicConditions: compact.c, medications: compact.m,
    ...(contact === undefined ? {} : { emergencyContact: { name: (contact as unknown[])[0], phone: (contact as unknown[])[1] } }),
    ...(compact.y === undefined ? {} : { birthYear: compact.y }),
    ...(compact.n === undefined ? {} : { notes: compact.n }),
  });
}

/** `sms:` URI with a pre-filled body. The user still taps send. */
export function smsUri(phone: string, body: string): string {
  return `sms:${phone}?body=${encodeURIComponent(body)}`;
}
