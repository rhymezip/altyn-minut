// Pure translation between the app's types and the Altyn Minut backend (backend/, docs/API.md).
// No React Native imports here, so it runs under the node test runner.

import { distanceM, driveEtaMin, offsetM, walkEtaMin } from '../core/geo';
import type {
  AedPoint,
  BrigadeProfile,
  Category,
  ChatMessage,
  LatLng,
  MedicalIdSummary,
  NewCall,
  PatientCallView,
  Priority,
  QuickMessageKey,
  ReleaseReason,
  VolunteerAlert,
  VolunteerMission,
  VolunteerPhase,
} from '../core/types';

export type BackendCategory = 'heart' | 'trauma' | 'child' | 'pregnancy' | 'other';
export type BackendStatus = 'open' | 'dispatched' | 'pre_alerted' | 'ready' | 'closed';

/** The parts of a backend role view the user app reads. Everything is optional except the base fields. */
export interface BackendCase {
  id: string;
  status: BackendStatus;
  priority: Priority;
  createdAt: string;
  updatedAt: string;
  category?: BackendCategory;
  suspectedArrest?: boolean;
  cancelled?: boolean;
  crewStatus?: 'en_route' | 'arrived' | 'transporting' | 'handover';
  /** The server's single progress line (newer servers): received → en_route → on_scene → transporting → closed. */
  phase?: 'received' | 'en_route' | 'on_scene' | 'transporting' | 'closed' | 'cancelled';
  location?: LatLng;
  responders?: { responder: string; lat: number; lng: number }[];
  messages?: { id: string; from: string; presetId: string; number?: number; text: string; at: string }[];
  volunteerSupport?: { count: number; stage: string; text?: string };
  volunteer?: {
    state: 'invited' | 'assigned' | 'released';
    distanceM?: number;
    assignment?: 'cpr' | 'aed';
    status?: string;
    events?: { status: string; at: string }[];
    aedId?: string;
    aed?: { id: string; label: string; location: LatLng; hours?: { open: string; close: string } };
  };
  simulation?: { running: boolean; speed: number };
}

export interface BackendMedicalId {
  bloodType: string;
  allergies: string[];
  chronicConditions: string[];
  medications?: string[];
  emergencyContact?: { name: string; phone: string };
}

/** What the service remembers about a call it created (persisted so a restart can resume tracking). */
export interface CallLink {
  serverId: string;
  location: LatLng;
  profile: BrigadeProfile;
}

const CATEGORY_TO_BACKEND: Record<Category, BackendCategory> = {
  heart: 'heart',
  trauma: 'trauma',
  child: 'child',
  obstetric: 'pregnancy',
  breathing: 'other', // the backend has no breathing category; the breathing answer still drives priority
  other: 'other',
};

export function toBackendCategory(c: Category): BackendCategory {
  return CATEGORY_TO_BACKEND[c];
}

export function fromBackendCategory(c: BackendCategory | undefined): Category {
  if (c === 'pregnancy') return 'obstetric';
  return c ?? 'other';
}

const BLOOD_TYPES = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

/** Split a free-text field ("Penicillin, aspirin") into the backend's list format: ≤ 8 items, ≤ 40 chars each. */
function toList(s?: string): string[] {
  return (s ?? '')
    .split(/[,;\n]/)
    .map((x) => x.replace(/[\u0000-\u001f\u007f]/g, '').trim())
    .filter(Boolean)
    .slice(0, 8)
    .map((x) => x.slice(0, 40).trim());
}

/**
 * Convert the on-device Medical ID to the backend schema (strict: unknown fields are rejected).
 * The full name is never sent — the backend schema has no name field on purpose.
 */
export function toBackendMedicalId(m: MedicalIdSummary): BackendMedicalId {
  const blood = (m.bloodType ?? '').toUpperCase().replace(/\s/g, '').replace('−', '-');
  const out: BackendMedicalId = {
    bloodType: BLOOD_TYPES.includes(blood) ? blood : 'unknown',
    allergies: toList(m.allergies),
    chronicConditions: toList(m.chronic),
  };
  const meds = toList(m.medications);
  if (meds.length) out.medications = meds;
  const phone = (m.emergencyContactPhone ?? '').trim();
  const digits = phone.replace(/\D/g, '');
  if (/^\+?[0-9][0-9 ()-]{4,24}$/.test(phone) && digits.length >= 7 && digits.length <= 15) {
    const name = (m.emergencyContactLabel ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 64);
    out.emergencyContact = { name: name || 'Kontakt', phone };
  }
  return out;
}

/** Body for POST /api/cases (or /api/cases/sync when the call was saved offline). */
export function toCaseBody(call: NewCall, offline: boolean, now = Date.now()): Record<string, unknown> {
  const body: Record<string, unknown> = {
    category: toBackendCategory(call.answers.category),
    conscious: call.answers.conscious,
    breathing: call.answers.breathing === 'none' ? 'no' : call.answers.breathing,
    redFlag: call.answers.redFlag,
    location: { lat: call.location.lat, lng: call.location.lng },
    locationConsent: true, // the app only sends a call after the user allowed location (or chose the demo point)
    cantSpeak: call.cannotSpeak,
  };
  if (offline) {
    body.createdOffline = new Date(Math.min(call.createdAt, now)).toISOString();
    return body; // the backend refuses medical data on the offline sync path
  }
  if (call.channel === 'qr') body.source = 'qr';
  if (call.channel === 'qr' && call.qrPayload) {
    body.qrPayload = call.qrPayload; // the backend decodes the sticker itself (consent = the sticker owner's)
    return body;
  }
  if (call.medicalId) {
    body.medicalIdConsent = true;
    body.medicalId = toBackendMedicalId(call.medicalId);
  }
  return body;
}

// ---- quick messages ----------------------------------------------------------------------------------

/** The patient quick messages the backend knows (it has no free text, by design). */
export const BACKEND_PATIENT_MESSAGES: QuickMessageKey[] = ['door_open', 'floor_3', 'cannot_speak', 'alone', 'child_present'];

export function presetFor(key: QuickMessageKey): { presetId: string; number?: number } | undefined {
  switch (key) {
    case 'door_open':
      return { presetId: 'door_open' };
    case 'floor_3':
      return { presetId: 'floor_n', number: 3 };
    case 'cannot_speak':
      return { presetId: 'cant_speak' };
    case 'alone':
      return { presetId: 'alone' };
    case 'child_present':
      return { presetId: 'child_present' };
    default:
      return undefined;
  }
}

const PRESET_TO_KEY: Record<string, QuickMessageKey> = {
  door_open: 'door_open',
  floor_n: 'floor_3',
  cant_speak: 'cannot_speak',
  alone: 'alone',
  child_present: 'child_present',
  help_coming: 'disp_help_coming',
  unlock_door: 'disp_unlock_door',
  start_cpr: 'disp_start_cpr',
  stay_calm: 'disp_stay_with_patient',
  which_floor: 'disp_help_coming',
};

function toChat(m: NonNullable<BackendCase['messages']>[number]): ChatMessage {
  return {
    at: Date.parse(m.at) || Date.now(),
    from: m.from === 'dispatcher' ? 'dispatcher' : 'patient',
    key: PRESET_TO_KEY[m.presetId] ?? 'disp_help_coming',
    text: m.text, // already in the session language
  };
}

// ---- patient view ------------------------------------------------------------------------------------

/** Where the call is, from the crew's progress (a hospital pre-alert alone does not mean the patient left). */
export function backendPhase(b: Pick<BackendCase, 'status' | 'cancelled' | 'crewStatus' | 'phase'>): NonNullable<BackendCase['phase']> {
  if (b.status === 'closed') return b.cancelled ? 'cancelled' : 'closed';
  if (b.phase) return b.phase;
  if (b.crewStatus === 'transporting' || b.crewStatus === 'handover') return 'transporting';
  if (b.crewStatus === 'arrived') return 'on_scene';
  return b.status === 'open' ? 'received' : 'en_route';
}

const ON_SCENE_M = 30;

export interface PatientMemo {
  cprStartedAt?: number;
}

export function patientView(link: CallLink, clientId: string, b: BackendCase, memo: PatientMemo, now = Date.now()): PatientCallView {
  const patient = b.location ?? link.location;
  const phase = backendPhase(b);
  const status: PatientCallView['status'] =
    phase === 'cancelled' ? 'cancelled'
      : phase === 'closed' ? 'closed'
        : phase === 'transporting' ? 'transporting'
          : phase === 'on_scene' ? 'on_scene'
            : phase === 'en_route' ? 'dispatched'
              : 'received';

  const markers = b.responders ?? [];
  const amb = markers.find((r) => r.responder === 'ambulance');
  const brigade = amb
    ? {
        profile: link.profile,
        position: { lat: amb.lat, lng: amb.lng },
        etaMin: status === 'on_scene' ? 0 : driveEtaMin({ lat: amb.lat, lng: amb.lng }, patient, b.priority === 'P1' ? 45 : 35),
      }
    : undefined;

  const volunteers: PatientCallView['volunteers'] = markers
    .filter((r) => r.responder === 'cpr' || r.responder === 'aed')
    .map((r) => {
      const position = { lat: r.lat, lng: r.lng };
      const d = distanceM(position, patient);
      return {
        role: r.responder === 'aed' ? ('aed_runner' as const) : ('cpr' as const),
        phase: d <= ON_SCENE_M ? ('on_scene' as const) : ('to_patient' as const),
        position,
        etaMin: d <= ON_SCENE_M ? 0 : walkEtaMin(position, patient),
      };
    });

  // No live positions (simulation off, no GPS reports) but volunteers accepted: say so without a map pin.
  const support = b.volunteerSupport;
  if (volunteers.length === 0 && support && support.count > 0) {
    const onScene = support.stage === 'arrived' || support.stage === 'cpr_started';
    for (let i = 0; i < support.count; i++) {
      volunteers.push({ role: 'cpr', phase: onScene ? 'on_scene' : 'to_patient', position: patient, etaMin: 0, positionKnown: false });
    }
  }
  if (support?.stage === 'cpr_started' && memo.cprStartedAt === undefined) memo.cprStartedAt = now;

  const aed = markers.find((r) => r.responder === 'aed');
  return {
    callId: clientId,
    status,
    priority: b.priority,
    suspectedArrest: Boolean(b.suspectedArrest),
    patientLocation: patient,
    brigade,
    volunteers,
    aedOnScene: aed ? distanceM({ lat: aed.lat, lng: aed.lng }, patient) <= ON_SCENE_M : false,
    cprStartedAt: memo.cprStartedAt,
    messages: (b.messages ?? []).map(toChat),
    locationSharingEnded: b.status === 'closed',
    simulated: b.simulation?.running ? true : undefined,
    updatedAt: Date.parse(b.updatedAt) || now,
  };
}

// ---- volunteer view ----------------------------------------------------------------------------------

export type VolunteerUpdate =
  | { kind: 'alert'; alert: VolunteerAlert }
  | { kind: 'mission'; mission: VolunteerMission }
  | { kind: 'released'; reason: ReleaseReason }
  | { kind: 'none' };

/** Time a volunteer has to answer an invitation before the app stops ringing (the backend keeps it open). */
export const ALERT_RING_MS = 120_000;

export function toAed(a: NonNullable<NonNullable<BackendCase['volunteer']>['aed']>): AedPoint {
  const always = !a.hours || (a.hours.open === '00:00' && a.hours.close === '24:00');
  return always
    ? { id: a.id, name: a.label, position: a.location, access: '24h' }
    : { id: a.id, name: a.label, position: a.location, access: 'business_hours', openFrom: a.hours!.open, openTo: a.hours!.close };
}

/**
 * Where to draw the volunteer. The backend never sends a volunteer their own position, so:
 * the phone's location when it is plausibly near the scene, otherwise a point at the backend's
 * distance from the patient (demo actors live at fixture positions, not where the phone is).
 */
function startPoint(patient: LatLng, distance: number, device?: LatLng): LatLng {
  if (device && distanceM(device, patient) <= 3000) return device;
  const d = Math.max(50, distance);
  return offsetM(patient, -d * Math.SQRT1_2, -d * Math.SQRT1_2);
}

export function volunteerUpdate(b: BackendCase, ctx: { firstSeenAt: number; device?: LatLng; stage?: LatLng }, now = Date.now()): VolunteerUpdate {
  const v = b.volunteer;
  if (!v) return { kind: 'none' };
  if (v.state === 'released') return { kind: 'released', reason: 'covered' };
  const patient = b.location ?? ctx.stage;
  if (v.state === 'invited') {
    if (!patient) return { kind: 'none' };
    return {
      kind: 'alert',
      alert: {
        callId: b.id,
        category: fromBackendCategory(b.category),
        priority: b.priority,
        location: patient,
        distanceM: v.distanceM ?? 0,
        createdAt: Date.parse(b.createdAt) || now,
        expiresAt: ctx.firstSeenAt + ALERT_RING_MS,
      },
    };
  }
  // assigned
  if (b.status === 'closed') return { kind: 'released', reason: b.cancelled ? 'cancelled' : 'closed' };
  const callPhase = backendPhase(b);
  if (callPhase === 'on_scene' || callPhase === 'transporting' || b.status === 'ready') return { kind: 'released', reason: 'brigade_arrived' };
  if (!patient) return { kind: 'none' };

  const reached = new Set((v.events ?? []).map((e) => e.status));
  const role = v.assignment === 'aed' ? ('aed_runner' as const) : ('cpr' as const);
  const aed = v.aed ? toAed(v.aed) : undefined;
  let phase: VolunteerPhase;
  if (role === 'aed_runner') phase = reached.has('aed_arrived') ? 'on_scene' : reached.has('aed_picked') ? 'to_patient' : 'to_aed';
  else phase = reached.has('arrived') || reached.has('cpr_started') ? 'on_scene' : 'to_patient';

  const start = startPoint(patient, v.distanceM ?? 400, ctx.device);
  const position = phase === 'on_scene' ? patient : role === 'aed_runner' && phase === 'to_patient' && aed && !ctx.device ? aed.position : start;
  const target = phase === 'to_aed' && aed ? aed.position : patient;
  const firstEvent = v.events?.[0]?.at;
  return {
    kind: 'mission',
    mission: {
      callId: b.id,
      role,
      phase,
      category: fromBackendCategory(b.category),
      patientLocation: patient,
      position,
      etaMin: phase === 'on_scene' ? 0 : walkEtaMin(position, target),
      aed,
      otherVolunteers: 0, // not shared with volunteers by the backend (privacy)
      startedAt: (firstEvent && Date.parse(firstEvent)) || ctx.firstSeenAt,
    },
  };
}

/** Status the backend expects when a volunteer taps "I'm here". */
export function arrivalStatus(role: VolunteerMission['role']): 'arrived' | 'aed_arrived' {
  return role === 'aed_runner' ? 'aed_arrived' : 'arrived';
}
