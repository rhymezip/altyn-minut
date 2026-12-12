// Shared domain types for the Altyn Minut user app (patient + volunteer).
// The same shapes travel over the WebSocket protocol (see src/services/protocol.ts),
// so a backend implementation only needs to speak these types.

export type Priority = 'P1' | 'P2' | 'P3'; // Gyzyl / Sary / Ýaşyl
export type Category = 'heart' | 'trauma' | 'breathing' | 'child' | 'obstetric' | 'other';
export type YesNoUnknown = 'yes' | 'no' | 'unknown';
export type Breathing = 'normal' | 'difficult' | 'none' | 'unknown';
export type BrigadeProfile = 'general' | 'cardio' | 'reanimation' | 'pediatric' | 'trauma';
export type LatLng = { lat: number; lng: number };
export type CallChannel = 'app' | 'sms_fallback' | 'qr';

export interface TriageAnswers {
  category: Category;
  conscious: YesNoUnknown;
  breathing: Breathing;
  redFlag: YesNoUnknown; // category-specific question; 'unknown' when skipped
}

export interface TriageResult {
  priority: Priority;
  suspectedArrest: boolean;
  profile: BrigadeProfile;
  reasons: TriageReason[];
}

export type TriageReason =
  | 'not_breathing'
  | 'unconscious'
  | 'red_flag'
  | 'unknown_answer'
  | 'difficult_breathing'
  | 'risk_category'
  | 'stroke_suspected';

/** Result of the FAST stroke check (Face, Arm, Speech, Time). */
export interface StrokeCheck {
  face: YesNoUnknown; // one side of the face droops
  arm: YesNoUnknown; // one arm is weak or drifts down
  speech: YesNoUnknown; // slurred or strange speech
  onset: 'lt1h' | '1to4h' | 'gt4h' | 'unknown'; // when symptoms started — decides treatment options
}

export interface MedicalIdSummary {
  // Synthetic demo data only. Stays on the device unless the user consents per call.
  fullName?: string;
  bloodType?: string;
  allergies?: string;
  chronic?: string;
  medications?: string;
  emergencyContactLabel?: string;
  emergencyContactPhone?: string;
}

/** What the patient app sends when it creates a call. */
export interface NewCall {
  id: string; // client-generated, e.g. "C-LX3K9A"
  createdAt: number; // ms epoch
  location: LatLng;
  locationAccuracyM?: number;
  addressHint?: string;
  answers: TriageAnswers;
  triage: TriageResult;
  cannotSpeak: boolean;
  medicalId?: MedicalIdSummary; // only when the caller consented
  qrPayload?: string; // AM1 payload when the medical ID came from a scanned sticker
  familyConsent: boolean;
  channel: CallChannel;
  stroke?: StrokeCheck; // set when the call came from the FAST stroke check
}

export type CallStatus =
  | 'received' // server got it, dispatcher reviewing
  | 'dispatched' // brigade confirmed and on the way
  | 'on_scene'
  | 'transporting'
  | 'closed'
  | 'cancelled';

export type VolunteerRole = 'cpr' | 'aed_runner';
export type VolunteerPhase = 'to_aed' | 'to_patient' | 'on_scene' | 'released';

export type QuickMessageKey =
  | 'door_open'
  | 'floor_3'
  | 'entrance_2'
  | 'dog'
  | 'cannot_speak'
  | 'getting_worse'
  | 'cpr_started'
  | 'alone'
  | 'child_present'
  // dispatcher → patient
  | 'disp_help_coming'
  | 'disp_start_cpr'
  | 'disp_stay_with_patient'
  | 'disp_unlock_door';

export interface ChatMessage {
  at: number;
  from: 'patient' | 'dispatcher';
  key: QuickMessageKey;
  text?: string; // ready-made text from the backend, in the session language
}

/** What the patient sees about their call. Never contains crew or volunteer identities. */
export interface PatientCallView {
  callId: string;
  status: CallStatus;
  priority: Priority;
  suspectedArrest: boolean;
  patientLocation: LatLng;
  brigade?: { profile: BrigadeProfile; position: LatLng; etaMin: number };
  volunteers: { role: VolunteerRole; phase: VolunteerPhase; position: LatLng; etaMin: number; positionKnown?: boolean }[];
  aedOnScene: boolean;
  cprStartedAt?: number;
  hospitalName?: string;
  messages: ChatMessage[];
  locationSharingEnded: boolean;
  simulated?: boolean; // positions come from the backend's demo movement simulator
  updatedAt: number;
}

export type VolunteerKind = 'student' | 'nurse' | 'doctor' | 'village_health_worker';

export interface VolunteerProfile {
  id: string;
  displayName: string; // "Meýletinçi #12" — never a real name over the wire
  kind: VolunteerKind;
  verified: boolean;
  certificateValidUntil: string; // ISO date
  stats: { responses: number; trainingMinutes: number; beforeAmbulance?: number };
}

export interface AedPoint {
  id: string;
  name: string;
  position: LatLng;
  access: '24h' | 'business_hours';
  openFrom?: string; // "09:00"
  openTo?: string; // "21:00"
}

/** What a volunteer sees in an alert: location, category, priority — nothing personal. */
export interface VolunteerAlert {
  callId: string;
  category: Category;
  priority: Priority;
  location: LatLng;
  distanceM: number;
  createdAt: number;
  expiresAt: number;
}

export interface VolunteerMission {
  callId: string;
  role: VolunteerRole;
  phase: VolunteerPhase;
  category: Category;
  patientLocation: LatLng;
  position: LatLng; // simulated in demo mode
  etaMin: number;
  aed?: AedPoint;
  brigadeEtaMin?: number;
  otherVolunteers: number;
  startedAt: number;
}

export type ReleaseReason = 'covered' | 'brigade_arrived' | 'closed' | 'expired' | 'cancelled';
