import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient, QueryResultRow } from 'pg';
import { isOversight } from './admin.js';
import { computeAnalytics, type AuditFacts, type CaseFacts } from './analytics.js';
import { seedFixtures } from './database.js';
import { findDemoRecord, searchDemoRecords } from './demoHistory.js';
import { DEFAULT_LANG, t, type Lang, type MessageKey, type Params } from './i18n/index.js';
import {
  capabilityLabel, facilityLabel, localizeAed, localizeBrigade, localizeEntry, type LocalizedEntry,
} from './localize.js';
import { isOpenAt, localDate, localHour } from './geo.js';
import { latLng, plotResponder, responderRoute, routeSeconds, type LatLng, type ResponderKind, type ResponderMarker } from './map.js';
import { forgetRoutes } from './roads.js';
import { smsUri, type MedicalId } from './medicalId.js';
import { presetsFor, renderPreset } from './presets.js';
import {
  ambulanceEta, MAX_ACCEPTED, nextRole, planAed, selectInvitees, type VolunteerCandidate,
} from './responders.js';
import {
  apiError, brigadeOfCrew, brigades, capabilityList, conflict, crewStatuses, forbidden, hospitalActorFacility, notFound,
  type Actor, type Aed, type Assignment, type Brigade, type Breathing, type Capability, type Category,
  type CrewStatus, type Hospital, type Load, type NewCase, type Point, type Priority, type Source, type Status,
  type VolunteerStatus, type Wellbeing, type YesNoUnknown,
} from './model.js';
import { computeNews2, type News2, type PatientGroup, type Vitals } from './news2.js';
import {
  etaMinutes, readinessFor, readinessLabel, recommendBrigades, recommendHospitals, type Readiness,
} from './recommend.js';
import { demandForHour, suggestPrepositioning, COVERAGE_KM } from './prepositioning.js';
import type { SimAmbulance, SimVolunteer } from './simulation.js';
import { triage } from './triage.js';

type CaseRow = {
  id: string;
  patient_id: string;
  request_hash: string;
  category: Category;
  priority: Priority;
  volunteer_alert: boolean;
  lat: number | null;
  lng: number | null;
  status: Status;
  brigade_id: string | null;
  hospital_id: string | null;
  created_at: string;
  updated_at: string;
  source: Source;
  conscious: YesNoUnknown | null;
  breathing: Breathing | null;
  red_flag: YesNoUnknown | null;
  suspected_arrest: boolean;
  triage_reason: string | null;
  cant_speak: boolean;
  medical_id_consent: boolean;
  worsened_at: string | null;
  created_offline_at: string | null;
  crew_status: CrewStatus | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
};
type AssignmentRow = { actor_id: string; role: Assignment; aed_id: string | null; wellbeing: Wellbeing | null };
type PositionRow = Point & { responder: string };
type InvitationRow = { actor_id: string; rank: number; distance_m: number; status: string };
type EventRow = { actor_id: string; status: VolunteerStatus; at: string };
type MessageRow = {
  id: string; sender_role: string; preset_id: string; number: number | null; text: string; created_at: string;
};

type VitalsRow = {
  patient_group: PatientGroup | null; readings: Vitals; checklist: Record<string, boolean> | null;
  notes: string | null; created_at: string;
};
type CrewLink = { primary: boolean; brigadeId: string };
type HistoryRow = { demo_id: string; confirmed_at: string; shared_entry_ids: string[] };

export interface VitalsInput {
  vitals: Vitals; patientGroup?: PatientGroup; checklist?: Record<string, boolean>; notes?: string;
}
export interface NewCaseInput extends NewCase { medicalId?: MedicalId; medicalIdSource?: 'app' | 'qr' }
export type SimulationInfo = { running: boolean; speed: number };
/** What a case view carries: the simulator flag plus the rule 8.4 label the UI must show. */
export type SimulationView = SimulationInfo & { label: string; labelCode: MessageKey };
/** Rule 6.6 sentence attached to every recommendation. */
type DecisionSupport = { decisionSupport: string; decisionSupportCode: MessageKey };
export interface SimulationSnapshot {
  caseId: string; hospital?: Point;
  patient: Point; priority: Priority; dispatched: boolean; crewStatus: CrewStatus | null; brigadeId: string | null;
  ambulances: SimAmbulance[]; volunteers: SimVolunteer[];
}
export interface CapabilityInput { capabilities?: Partial<Record<Capability, boolean>>; load?: Load }
/** A hospital as the API returns it: runtime capabilities and load plus their localized labels. */
export type HospitalView = Hospital & { capabilityLabels: string[]; loadLabel: string };

export interface VitalsView {
  current: Vitals;
  patientGroup: PatientGroup;
  updatedAt: string;
  news2: News2;
  history: ({ at: string } & Vitals)[];
}
export interface HistoryView {
  label: string;
  /** Dictionary key of `label` (history.label). */
  labelCode: MessageKey;
  demoId?: string;
  firstName?: string;
  lastName?: string;
  entries: LocalizedEntry[];
  sharedEntryIds?: string[];
}

function invalid(key: MessageKey, params?: Params): never {
  throw apiError(400, 'INVALID_REQUEST', key, params);
}

/** Dispatcher plus the read-only oversight roles (admin, super admin): analytics, audit, pre-positioning. */
const operationsReader = (actor: Actor) => actor.role === 'dispatcher' || isOversight(actor);
/** Demo controls (reset, simulation): the dispatcher on stage and the super admin in the panel. */
const demoOperator = (actor: Actor) => actor.role === 'dispatcher' || actor.role === 'superadmin';
/** Oversight roles read the dispatcher's projection; they never act on a case. */
const asDispatcher = (actor: Actor): Actor => ({ id: actor.id, role: 'dispatcher' });

/** GET /api/audit returns at most this many entries: the newest ones, oldest first. */
export const AUDIT_LIMIT = 1000;

export interface VolunteerView {
  state: 'invited' | 'assigned' | 'released';
  assignment?: Assignment;
  distanceM?: number;
  distance?: string;
  aedId?: string;
  aed?: Aed;
  status?: string;
  events?: { status: string; at: string }[];
  message?: string;
  messageCode?: MessageKey;
  /** What the volunteer should do (rendered) and its dictionary key + params. */
  instruction?: string;
  instructionCode?: MessageKey;
  instructionParams?: Params;
}

export interface CaseView {
  id: string;
  status: Status;
  priority: Priority;
  createdAt: string;
  updatedAt: string;
  category?: Category;
  suspectedArrest?: boolean;
  volunteerAlert?: boolean;
  triageReason?: string;
  /** Dictionary key of the reason template and the keys of its {factors}; see triage.ts. */
  triageReasonCode?: MessageKey;
  triageReasonFactors?: MessageKey[];
  triage?: { conscious: YesNoUnknown | null; breathing: Breathing | null; redFlag: YesNoUnknown | null };
  source?: Source;
  cantSpeak?: boolean;
  medicalIdConsent?: boolean;
  worsened?: boolean;
  worsenedAt?: string;
  createdOffline?: string;
  crewStatus?: CrewStatus;
  /** received, en_route, on_scene, transporting, closed or cancelled: the one progress line every screen shows. */
  phase?: Phase;
  cancelled?: boolean;
  cancelReason?: string;
  location?: Point;
  responders?: ResponderMarker[];
  brigadeId?: string;
  brigadeIds?: string[];
  hospitalId?: string;
  messages?: { id: string; from: string; presetId: string; number?: number; text: string; textCode: MessageKey; at: string }[];
  invitations?: { actorId: string; rank: number; distanceM: number; status: string }[];
  volunteers?: {
    actorId?: string; markerId: string; ordinal: number; role: Assignment; status: string; aedId?: string;
    events: { status: string; at: string }[];
  }[];
  volunteerSupport?: { count: number; stage: string; text: string; textCode: MessageKey };
  /** Patient only, once the case is closed: location sharing has stopped. */
  locationSharingEnded?: { text: string; textCode: MessageKey };
  volunteer?: VolunteerView;
  debrief?: {
    thanks: string; thanksCode: MessageKey; wellbeing: Wellbeing | null; supportContact: string; supportContactCode: MessageKey;
  };
  /** Minutes (and, while transporting, live seconds) until the crew reaches the hospital. */
  hospitalEtaMinutes?: { minutes: number; seconds?: number; estimate: true };
  readiness?: Readiness[];
  readinessLabels?: string[];
  vitals?: VitalsView;
  priorityReviewSuggested?: boolean;
  callCard?: { checklist: Record<string, boolean>; notes?: string };
  history?: HistoryView;
  medicalIdAttached?: boolean;
  medicalId?: MedicalId;
  simulation?: SimulationView;
  /** Driver only, once a hospital is pre-alerted: where to drive next (logistics, never clinical data). */
  destination?: { hospitalId: string; label: string; location: Point; etaMinutes?: number; estimate: true };
}

/** GET /api/map/layers: role-scoped static map layers. Every list is always present (empty when not for this role). */
export interface MapLayers {
  role: Actor['role'];
  synthetic: true;
  label: string;
  labelCode: MessageKey;
  /** Hour (Asia/Ashgabat) of the district demand layer. */
  hour: number;
  brigades: {
    id: string; label: string; profile: Brigade['profile']; profileLabel: string; base: LatLng; position: LatLng;
    availability: 'free' | 'busy'; availabilityLabel: string; caseId?: string;
  }[];
  hospitals: {
    id: string; label: string; position: LatLng; capabilities: Capability[]; capabilityLabels: string[];
    load: Load; loadLabel: string;
  }[];
  aeds: (Aed & { position: LatLng; openNow: boolean; openLabel: string })[];
  volunteers: {
    markerId: string; label: string; labelCode: MessageKey; labelParams: Params; position: LatLng;
    status: 'available' | 'on_case'; statusLabel: string; caseId?: string;
  }[];
  districts: {
    districtId: string; name: string; centroid: LatLng; expectedCallsPerHour: number; windowCalls: number;
    synthetic: true; estimate: true;
  }[];
}


const groupFor = (category: Category): PatientGroup => (
  category === 'child' ? 'child' : category === 'pregnancy' ? 'pregnant' : 'adult'
);

/** Per-request context: response language, injectable clock (tests) and the simulator's in-memory info provider. */
export interface CasesOptions {
  lang?: Lang; clock?: () => Date; simulation?: (id: string) => SimulationInfo | undefined;
}

/** One progress line for every screen: what is happening to the patient now. */
export type Phase = 'received' | 'en_route' | 'on_scene' | 'transporting' | 'closed' | 'cancelled';
export const phases: Phase[] = ['received', 'en_route', 'on_scene', 'transporting', 'closed'];

export function phaseOf(row: { status: Status; cancelled_at: string | null; crew_status: CrewStatus | null; brigade_id: string | null }): Phase {
  if (row.status === 'closed') return row.cancelled_at ? 'cancelled' : 'closed';
  if (row.crew_status === 'transporting' || row.crew_status === 'handover') return 'transporting';
  if (row.crew_status === 'arrived') return 'on_scene';
  return row.brigade_id ? 'en_route' : 'received';
}

export class Cases {
  private readonly lang: Lang;
  private readonly clock: () => Date;
  private readonly simulationInfo: (id: string) => SimulationInfo | undefined;
  constructor(
    private readonly db: PoolClient, options: CasesOptions = {},
  ) {
    this.lang = options.lang ?? DEFAULT_LANG;
    this.clock = options.clock ?? (() => new Date());
    this.simulationInfo = options.simulation ?? (() => undefined);
  }

  private async all<T extends QueryResultRow>(sql: string, ...params: unknown[]): Promise<T[]> {
    return (await this.db.query<T>(sql, params)).rows;
  }

  private async first<T extends QueryResultRow>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    return (await this.all<T>(sql, ...params))[0];
  }

  private async run(sql: string, ...params: unknown[]) {
    await this.db.query(sql, params);
  }

  actor(id: string) {
    return this.first<Actor>('SELECT id, role FROM actors WHERE id = $1', id);
  }

  private async hospitalList(): Promise<HospitalView[]> {
    const rows = await this.all<{ id: string; data: { label: string; location: Point }; capabilities: Capability[] | null; load: Load | null }>(`
      SELECT f.id, f.data, s.capabilities, s.load FROM facilities f
      LEFT JOIN hospital_state s ON s.hospital_id = f.id WHERE f.kind = 'hospital' ORDER BY f.id
    `);
    return rows.map(row => {
      const capabilities = row.capabilities ?? [];
      const load = row.load ?? 'normal';
      return {
        id: row.id, label: facilityLabel(row.id, row.data.label, this.lang), location: row.data.location,
        capabilities, load, ...this.hospitalLabels(capabilities, load),
      };
    });
  }

  private hospitalLabels(capabilities: Capability[], load: Load) {
    return {
      capabilityLabels: capabilities.map(item => capabilityLabel(item, this.lang)),
      loadLabel: t(`load.${load}`, {}, this.lang),
    };
  }

  private async busyBrigades(): Promise<Set<string>> {
    const rows = await this.all<{ brigade_id: string }>(`
      SELECT cb.brigade_id FROM case_brigades cb JOIN cases c ON c.id = cb.case_id WHERE c.status <> 'closed'
    `);
    return new Set(rows.map(row => row.brigade_id));
  }

  async roster(actor: Actor): Promise<{ brigades: unknown[]; hospitals: HospitalView[]; aeds: unknown[] }> {
    if (isOversight(actor)) return this.roster(asDispatcher(actor));
    const readFacilities = async (kind: string) => (
      await this.all<{ data: unknown }>('SELECT data FROM facilities WHERE kind = $1 ORDER BY id', kind)
    ).map(row => row.data);
    let brigadeList: unknown[] = [];
    if (actor.role === 'dispatcher') {
      const busy = await this.busyBrigades();
      brigadeList = (await readFacilities('brigade')).map(item => {
        const { id } = item as Brigade;
        return { ...localizeBrigade(item as Brigade, this.lang), availability: busy.has(id) ? 'busy' : 'free' };
      });
    }
    let hospitalList: HospitalView[] = [];
    if (['dispatcher', 'medic'].includes(actor.role)) hospitalList = await this.hospitalList();
    else if (actor.role === 'hospital') {
      hospitalList = (await this.hospitalList()).filter(item => item.id === hospitalActorFacility[actor.id]);
    }
    return {
      brigades: brigadeList,
      hospitals: hospitalList,
      aeds: ['dispatcher', 'volunteer'].includes(actor.role)
        ? (await readFacilities('aed')).map(item => localizeAed(item as Aed, this.lang)) : [],
    };
  }

  async setCapabilities(actor: Actor, input: CapabilityInput): Promise<HospitalView> {
    if (actor.role !== 'hospital') forbidden();
    const facilityId = hospitalActorFacility[actor.id] ?? notFound();
    const current = (await this.hospitalList()).find(item => item.id === facilityId) ?? notFound();
    const enabled = new Set<Capability>(current.capabilities);
    for (const [name, on] of Object.entries(input.capabilities ?? {})) {
      if (on) enabled.add(name as Capability);
      else enabled.delete(name as Capability);
    }
    const capabilities = capabilityList.filter(item => enabled.has(item));
    const load = input.load ?? current.load;
    const now = this.clock().toISOString();
    await this.run(`
      INSERT INTO hospital_state (hospital_id, capabilities, load, updated_at) VALUES ($1, $2, $3, $4)
      ON CONFLICT (hospital_id) DO UPDATE SET capabilities = excluded.capabilities,
        load = excluded.load, updated_at = excluded.updated_at
    `, facilityId, JSON.stringify(capabilities), load, now);
    await this.audit(actor, null, 'capabilities', { capabilities, load }, now);
    return { ...current, capabilities, load, ...this.hospitalLabels(capabilities, load) };
  }

  async list(actor: Actor): Promise<CaseView[]> {
    const rows = await this.all<CaseRow>(
      'SELECT * FROM cases ORDER BY created_at DESC, id',
    );
    const result: CaseView[] = [];
    for (const row of rows) {
      const view = await this.project(actor, row);
      if (view) result.push(view);
    }
    return result;
  }

  async get(actor: Actor, id: string): Promise<CaseView> {
    const item = await this.project(actor, await this.find(id));
    return item ?? notFound();
  }

  async create(actor: Actor, key: string, input: NewCaseInput): Promise<{ created: boolean; item: CaseView }> {
    if (actor.role !== 'patient') forbidden();
    const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const previous = await this.first<{ id: string; request_hash: string }>(
      'SELECT id, request_hash FROM cases WHERE patient_id = $1 AND idempotency_key = $2', actor.id, key,
    );
    if (previous) {
      if (previous.request_hash !== fingerprint) conflict('error.idempotency_conflict');
      return { created: false, item: await this.get(actor, String(previous.id)) };
    }

    const id = randomUUID();
    const now = this.clock().toISOString();
    const result = triage(input, 'en');
    await this.run(`
      INSERT INTO cases (
        id, patient_id, idempotency_key, request_hash, category, priority, volunteer_alert,
        lat, lng, status, created_at, updated_at, source, conscious, breathing, red_flag,
        suspected_arrest, triage_reason, cant_speak, medical_id_consent, created_offline_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'open', $10, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
    `, id, actor.id, key, fingerprint, input.category, result.priority, result.suspectedArrest,
      input.location.lat, input.location.lng, now, input.source, input.conscious, input.breathing,
      input.redFlag, result.suspectedArrest, result.reason, input.cantSpeak,
      input.medicalIdConsent || input.medicalId !== undefined,
      input.createdOffline ?? null);
    const invited = result.suspectedArrest ? await this.invite(id, input.location, now) : [];
    if (input.medicalId) await this.storeMedicalId(actor, id, input.medicalId, input.medicalIdSource ?? 'app', now);
    await this.audit(actor, id, 'create', {
      source: input.source, priority: result.priority, suspectedArrest: result.suspectedArrest,
      invited: invited.length, ...(input.createdOffline ? { createdOffline: input.createdOffline } : {}),
    }, now);
    return { created: true, item: await this.get(actor, id) };
  }

  /** Persists the invitation list once, so it stays stable for the whole case. */
  private async invite(id: string, patient: Point, now: string) {
    const candidates = await this.all<VolunteerCandidate>(`
      SELECT v.actor_id AS id, v.lat, v.lng, v.verified, v.cert_expires AS "certExpires",
        v.available AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.actor_id = v.actor_id AND a.active) AS available
      FROM volunteers v
    `);
    const invitees = selectInvitees(candidates, patient, localDate(new Date(now)));
    for (const [index, invitee] of invitees.entries()) {
      await this.run(
        'INSERT INTO invitations (case_id, actor_id, rank, distance_m) VALUES ($1, $2, $3, $4)',
        id, invitee.id, index + 1, invitee.distanceM);
    }
    return invitees;
  }

  async accept(actor: Actor, id: string): Promise<CaseView> {
    if (actor.role !== 'volunteer') forbidden();
    const row = await this.find(id);
    const assignments = await this.assignments(id);
    if (assignments.some(item => item.actor_id === actor.id)) return this.get(actor, id);
    const invitation = await this.first<InvitationRow>(
      'SELECT * FROM invitations WHERE case_id = $1 AND actor_id = $2', id, actor.id);
    if (!invitation || invitation.status === 'declined' || row.status === 'closed') notFound();
    if (row.status === 'ready' || row.crew_status === 'transporting' || row.crew_status === 'handover') conflict('error.volunteers_released');
    if (invitation.status === 'released' || assignments.length >= MAX_ACCEPTED) {
      conflict('error.assignments_filled');
    }
    const busy = await this.first('SELECT 1 FROM assignments WHERE actor_id = $1 AND active', actor.id);
    if (busy) conflict('error.volunteer_busy');

    const start = await this.first<Point>('SELECT lat, lng FROM volunteers WHERE actor_id = $1', actor.id) ?? notFound();
    const plan = await this.aedPlan(row, start);
    const role = nextRole(assignments.map(item => item.role), plan);
    const aedId = role === 'aed' ? plan?.aed.id ?? null : null;
    await this.run('INSERT INTO assignments (case_id, actor_id, role, aed_id) VALUES ($1, $2, $3, $4)', id, actor.id, role, aedId);
    await this.run("UPDATE invitations SET status = 'accepted' WHERE case_id = $1 AND actor_id = $2", id, actor.id);
    await this.recordPosition(id, `${role}:${actor.id}`, start);
    if (assignments.length + 1 >= MAX_ACCEPTED) await this.releaseWaitingVolunteers(id);
    await this.audit(actor, id, 'accept', { role, aedId });
    return this.get(actor, id);
  }

  async decline(actor: Actor, id: string): Promise<{ id: string; declined: true }> {
    if (actor.role !== 'volunteer') forbidden();
    const row = await this.find(id);
    const invitation = await this.first<InvitationRow>(
      'SELECT * FROM invitations WHERE case_id = $1 AND actor_id = $2', id, actor.id) ?? notFound();
    if (invitation.status === 'accepted') conflict('error.accepted_no_decline');
    // Declining twice, or after the call no longer needs volunteers, changes nothing and writes no audit entry.
    if (invitation.status === 'invited' && row.status !== 'closed') {
      await this.run("UPDATE invitations SET status = 'declined' WHERE case_id = $1 AND actor_id = $2", id, actor.id);
      await this.audit(actor, id, 'decline');
    }
    return { id, declined: true };
  }

  async volunteerStatus(actor: Actor, id: string, status: VolunteerStatus): Promise<CaseView> {
    if (actor.role !== 'volunteer') forbidden();
    const row = await this.find(id);
    const own = (await this.assignments(id)).find(item => item.actor_id === actor.id) ?? notFound();
    if (row.status === 'closed') conflict('error.case_closed');
    if (status.startsWith('aed_') && own.role !== 'aed') conflict('error.aed_only_runner');
    if (status === 'cpr_started' && own.role !== 'cpr') conflict('error.cpr_only');
    const reported = new Set((await this.all<EventRow>(
      'SELECT actor_id, status, at FROM volunteer_events WHERE case_id = $1 AND actor_id = $2', id, actor.id,
    )).map(item => item.status));
    // A repeated report (double tap, retry) is a no-op: no second event, no audit noise.
    if (reported.has(status)) return this.get(actor, id);
    if (status === 'aed_arrived' && !reported.has('aed_picked')) conflict('error.aed_not_picked');
    const now = this.clock().toISOString();
    await this.run('INSERT INTO volunteer_events (case_id, actor_id, status, at) VALUES ($1, $2, $3, $4)',
      id, actor.id, status, now);
    await this.audit(actor, id, 'volunteer_status', { status, role: own.role }, now);
    return this.get(actor, id);
  }

  async debrief(actor: Actor, id: string, wellbeing: Wellbeing): Promise<CaseView> {
    if (actor.role !== 'volunteer') forbidden();
    const row = await this.find(id);
    (await this.assignments(id)).find(item => item.actor_id === actor.id) ?? notFound();
    if (row.status !== 'closed') conflict('error.debrief_after_close');
    await this.run('UPDATE assignments SET wellbeing = $1 WHERE case_id = $2 AND actor_id = $3', wellbeing, id, actor.id);
    await this.audit(actor, id, 'debrief', { wellbeing });
    return this.get(actor, id);
  }

  private decisionSupport(): DecisionSupport {
    return { decisionSupport: t('label.decision_support', {}, this.lang), decisionSupportCode: 'label.decision_support' };
  }

  async recommendation(actor: Actor, id: string) {
    if (actor.role !== 'dispatcher') forbidden();
    const row = await this.find(id);
    if (row.status === 'closed' || row.lat === null || row.lng === null) conflict('error.case_closed');
    const taken = await this.busyBrigades();
    return {
      ...recommendBrigades({
        category: row.category, priority: row.priority, suspectedArrest: row.suspected_arrest,
        location: { lat: row.lat, lng: row.lng },
        freeBrigades: brigades.filter(item => !taken.has(item.id))
          .map(item => ({ ...item, label: facilityLabel(item.id, item.label, this.lang) })),
      }, this.lang),
      ...this.decisionSupport(),
    };
  }

  async hospitalRecommendation(actor: Actor, id: string) {
    const row = await this.find(id);
    if (actor.role === 'medic') await this.primaryMedic(actor, id);
    else if (actor.role !== 'dispatcher') forbidden();
    if (row.status === 'closed' || row.lat === null || row.lng === null) conflict('error.case_closed');
    return {
      ...recommendHospitals({
        category: row.category, priority: row.priority, suspectedArrest: row.suspected_arrest,
        location: { lat: row.lat, lng: row.lng }, hospitals: await this.hospitalList(),
      }, this.lang),
      ...this.decisionSupport(),
    };
  }

  async dispatch(actor: Actor, id: string, brigadeId: string): Promise<CaseView> {
    if (actor.role !== 'dispatcher') forbidden();
    const row = await this.find(id);
    if (row.status === 'closed') conflict('error.case_closed');
    if (row.status !== 'open' && row.status !== 'dispatched') conflict('error.dispatch_state');
    const chosen = brigades.find(item => item.id === brigadeId) ?? notFound();
    const sent = await this.all<{ brigade_id: string }>('SELECT brigade_id FROM case_brigades WHERE case_id = $1', id);
    if (sent.some(item => item.brigade_id === brigadeId)) conflict('error.brigade_already_sent');
    if (sent.length >= 2) conflict('error.brigade_max_two');
    if ((await this.busyBrigades()).has(brigadeId)) conflict('error.brigade_busy');
    const primary = sent.length === 0;
    const now = this.clock().toISOString();
    await this.run('INSERT INTO case_brigades (case_id, brigade_id, is_primary, created_at) VALUES ($1, $2, $3, $4)',
      id, brigadeId, primary, now);
    if (primary) {
      await this.run("UPDATE cases SET brigade_id = $1, status = 'dispatched' WHERE id = $2", brigadeId, id);
    }
    await this.recordPosition(id, primary ? 'ambulance' : 'ambulance2', chosen.location);
    await this.audit(actor, id, 'dispatch', { brigadeId, primary }, now);
    return this.get(actor, id);
  }

  async location(actor: Actor, id: string, point: Point): Promise<CaseView> {
    if (!['volunteer', 'driver', 'medic'].includes(actor.role)) forbidden();
    const row = await this.find(id);
    let responder = 'ambulance';
    if (actor.role === 'volunteer') {
      const assignment = (await this.assignments(id)).find(item => item.actor_id === actor.id);
      responder = `${assignment?.role ?? notFound()}:${actor.id}`;
    } else {
      const link = await this.crewLink(actor, id) ?? notFound();
      responder = link.primary ? 'ambulance' : 'ambulance2';
    }
    if (row.status === 'closed') conflict('error.location_ended');
    await this.recordPosition(id, responder, point);
    await this.audit(actor, id, 'location');
    return this.get(actor, id);
  }

  async crewStatus(actor: Actor, id: string, status: CrewStatus): Promise<CaseView> {
    if (actor.role !== 'driver' && actor.role !== 'medic') forbidden();
    const row = await this.find(id);
    // Case-level crew progress belongs to the primary brigade; a secondary crew only shares its location.
    if (!(await this.crewLink(actor, id))?.primary) notFound();
    if (row.status === 'closed') conflict('error.case_closed');
    if (row.crew_status === status) return this.get(actor, id);
    if (row.crew_status && crewStatuses.indexOf(status) < crewStatuses.indexOf(row.crew_status)) {
      conflict('error.crew_status_order', { current: row.crew_status, next: status });
    }
    if (status === 'transporting' && !row.hospital_id) await this.autoPreAlert(actor, row);
    await this.run('UPDATE cases SET crew_status = $1 WHERE id = $2', status, id);
    if (status === 'transporting' || status === 'handover') await this.releaseWaitingVolunteers(id);
    await this.audit(actor, id, 'crew_status', { status });
    if (status === 'handover') {
      // The patient is with the hospital: the call is done, brigade and volunteers are free again.
      await this.finish(id);
      await this.audit(actor, id, 'close', { auto: 'handover' });
    }
    return this.get(actor, id);
  }

  /** Leaving for hospital with no pre-alert yet: the recommended hospital is alerted, so it can still prepare. */
  private async autoPreAlert(actor: Actor, row: CaseRow) {
    if (row.lat === null || row.lng === null) return;
    const best = recommendHospitals({
      category: row.category, priority: row.priority, suspectedArrest: row.suspected_arrest,
      location: { lat: row.lat, lng: row.lng }, hospitals: await this.hospitalList(),
    }, this.lang).recommended;
    if (!best) return;
    await this.run("UPDATE cases SET hospital_id = $1, status = CASE WHEN status = 'dispatched' THEN 'pre_alerted' ELSE status END WHERE id = $2",
      best.hospitalId, row.id);
    await this.audit(actor, row.id, 'pre_alert', { hospitalId: best.hospitalId, auto: true });
  }

  async preAlert(actor: Actor, id: string, hospitalId: string): Promise<CaseView> {
    if (actor.role !== 'medic') forbidden();
    const row = await this.find(id);
    await this.primaryMedic(actor, id);
    if (row.status === 'closed') conflict('error.case_closed');
    if (!['dispatched', 'pre_alerted', 'ready'].includes(row.status)) conflict('error.prealert_state');
    if (!await this.first("SELECT 1 FROM facilities WHERE id = $1 AND kind = 'hospital'", hospitalId)) notFound();
    if (row.hospital_id === hospitalId) conflict('error.hospital_already');
    await this.run("UPDATE cases SET hospital_id = $1, status = 'pre_alerted' WHERE id = $2", hospitalId, id);
    if (row.hospital_id) await this.audit(actor, id, 'pre_alert_retarget', { from: row.hospital_id, to: hospitalId });
    else await this.audit(actor, id, 'pre_alert');
    return this.get(actor, id);
  }

  async ready(actor: Actor, id: string): Promise<CaseView> {
    if (actor.role !== 'hospital') forbidden();
    const row = await this.find(id);
    if (!row.hospital_id || row.hospital_id !== hospitalActorFacility[actor.id]) notFound();
    if (row.status === 'closed') conflict('error.case_closed');
    if (row.status !== 'pre_alerted') conflict('error.ready_state');
    await this.run("UPDATE cases SET status = 'ready' WHERE id = $1", id);
    await this.releaseWaitingVolunteers(id);
    await this.audit(actor, id, 'ready');
    return this.get(actor, id);
  }

  async close(actor: Actor, id: string): Promise<CaseView> {
    if (actor.role !== 'dispatcher') forbidden();
    const row = await this.find(id);
    if (row.status === 'closed') conflict('error.already_closed');
    if (row.status !== 'ready' && row.crew_status !== 'arrived' && row.crew_status !== 'transporting') conflict('error.close_state');
    await this.finish(id);
    await this.audit(actor, id, 'close');
    return this.get(actor, id);
  }

  async cancel(actor: Actor, id: string, reason: string): Promise<CaseView> {
    // Reason is validated (trimmed, 1-280) by the HTTP layer, like the priority override reason.
    if (actor.role !== 'dispatcher') forbidden();
    const row = await this.find(id);
    if (row.status === 'closed') conflict('error.already_closed');
    const now = this.clock().toISOString();
    await this.run('UPDATE cases SET cancelled_at = $1, cancel_reason = $2 WHERE id = $3', now, reason, id);
    await this.finish(id);
    await this.audit(actor, id, 'cancel', { reason }, now);
    return this.get(actor, id);
  }

  /**
   * Releases brigades (primary and secondary: busy means linked to a non-closed case), volunteers and
   * live locations incl. ambulance2. Vitals, history and case_brigades rows stay for the record.
   */
  private async finish(id: string) {
    await this.run("UPDATE cases SET status = 'closed', lat = NULL, lng = NULL WHERE id = $1", id);
    await this.run('DELETE FROM positions WHERE case_id = $1', id);
    await this.run('UPDATE assignments SET active = FALSE WHERE case_id = $1', id);
    await this.releaseWaitingVolunteers(id);
    forgetRoutes(`${id}:`);
  }

  /** Invited volunteers who have not answered are thanked and released (case full, crew took over, or closed). */
  private async releaseWaitingVolunteers(id: string) {
    await this.run("UPDATE invitations SET status = 'released' WHERE case_id = $1 AND status = 'invited'", id);
  }

  async worsened(actor: Actor, id: string): Promise<CaseView> {
    if (actor.role !== 'patient') forbidden();
    const row = await this.find(id);
    if (row.patient_id !== actor.id) notFound();
    if (row.status === 'closed') conflict('error.case_closed');
    const now = this.clock().toISOString();
    await this.run('UPDATE cases SET worsened_at = $1 WHERE id = $2', now, id);
    await this.audit(actor, id, 'worsened', undefined, now);
    return this.get(actor, id);
  }

  async message(actor: Actor, id: string, presetId: string, number?: number): Promise<CaseView> {
    if (actor.role !== 'patient' && actor.role !== 'dispatcher') forbidden();
    const row = await this.find(id);
    if (actor.role === 'patient' && row.patient_id !== actor.id) notFound();
    if (row.status === 'closed') conflict('error.case_closed');
    const preset = presetsFor(actor.role).find(item => item.id === presetId) ?? invalid('error.unknown_preset');
    if (preset.numbered) {
      const { min, max } = preset.numbered;
      if (!Number.isInteger(number) || number === undefined || number < min || number > max) {
        invalid('error.preset_number_range', { min, max });
      }
    } else if (number !== undefined) {
      invalid('error.preset_no_number');
    }
    const now = this.clock().toISOString();
    await this.run(`
      INSERT INTO messages (case_id, sender_id, sender_role, preset_id, number, text, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `, id, actor.id, actor.role, preset.id, number ?? null, renderPreset(preset, number, 'en'), now);
    await this.audit(actor, id, 'message', { presetId, ...(number === undefined ? {} : { number }) }, now);
    return this.get(actor, id);
  }

  async reset(actor: Actor): Promise<{ status: 'ok' }> {
    if (!demoOperator(actor)) forbidden();
    // CASCADE empties every table that references cases (assignments, positions, audit including
    // rows without a case, invitations, messages, volunteer_events, vitals, case_history, case_brigades).
    await this.run('TRUNCATE cases RESTART IDENTITY CASCADE');
    await this.run('DELETE FROM hospital_state');
    await seedFixtures(this.db);
    return { status: 'ok' };
  }

  async auditLog(actor: Actor, caseId?: string) {
    if (!operationsReader(actor)) forbidden();
    const rows = await this.all<{
      seq: string; case_id: string; actor_id: string; action: string; created_at: string; detail: unknown;
    }>(`
      SELECT * FROM (
        SELECT seq, case_id, actor_id, action, created_at, detail FROM audit
        WHERE ($1::uuid IS NULL OR case_id = $1) ORDER BY seq DESC LIMIT $2
      ) newest ORDER BY seq
    `, caseId ?? null, AUDIT_LIMIT + 1);
    // The newest entries matter during a rehearsal; older ones are dropped first.
    const truncated = rows.length > AUDIT_LIMIT;
    return {
      truncated,
      entries: rows.slice(truncated ? 1 : 0).map(row => ({
        seq: Number(row.seq), caseId: row.case_id, actorId: row.actor_id,
        action: row.action, at: row.created_at, detail: row.detail,
      })),
    };
  }

  async analytics(actor: Actor) {
    if (!operationsReader(actor)) forbidden();
    const cases = await this.all<CaseFacts>(
      'SELECT id, category, priority, suspected_arrest, status, cancelled_at, created_at FROM cases ORDER BY created_at, id');
    const audit = await this.all<AuditFacts>(
      'SELECT case_id, action, created_at, detail FROM audit ORDER BY seq');
    return computeAnalytics(cases, audit);
  }

  async setPriority(actor: Actor, id: string, priority: Priority, reason: string): Promise<CaseView> {
    if (actor.role !== 'dispatcher') forbidden();
    const row = await this.find(id);
    if (row.status === 'closed') conflict('error.closed_unchangeable');
    if (row.priority === priority) conflict('error.same_priority');
    await this.run('UPDATE cases SET priority = $1 WHERE id = $2', priority, id);
    await this.audit(actor, id, 'priority_override', { from: row.priority, to: priority, reason });
    return this.get(actor, id);
  }

  async addVitals(actor: Actor, id: string, input: VitalsInput): Promise<CaseView> {
    if (actor.role !== 'medic') forbidden();
    const row = await this.find(id);
    await this.primaryMedic(actor, id);
    if (row.status === 'closed') conflict('error.closed_unchangeable');
    const now = this.clock().toISOString();
    await this.run(`
      INSERT INTO vitals (case_id, actor_id, patient_group, readings, checklist, notes, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `, id, actor.id, input.patientGroup ?? null, JSON.stringify(input.vitals),
    input.checklist ? JSON.stringify(input.checklist) : null, input.notes ?? null, now);
    await this.audit(actor, id, 'vitals', { fields: Object.keys(input.vitals) }, now);
    return this.get(actor, id);
  }

  async searchHistory(actor: Actor, id: string, firstName: string, lastName: string) {
    await this.historyAccess(actor, id);
    const matches = searchDemoRecords(firstName, lastName);
    await this.audit(actor, id, 'history_search', { matches: matches.length });
    const base = { label: t('history.label', {}, this.lang), labelCode: 'history.label' as const, matchCount: matches.length };
    const said = (code: MessageKey) => ({ message: t(code, {}, this.lang), messageCode: code });
    if (matches.length === 0) {
      return { ...base, result: 'none' as const, candidates: [], ...said('history.none') };
    }
    if (matches.length > 1) {
      return { ...base, result: 'several' as const, candidates: [], ...said('history.several') };
    }
    const [match] = matches;
    return {
      ...base, result: 'single' as const,
      candidates: [{ demoId: match.demoId, firstName: match.firstName, lastName: match.lastName }],
      ...said('history.single'),
    };
  }

  async confirmHistory(actor: Actor, id: string, demoId: string): Promise<HistoryView> {
    await this.historyAccess(actor, id);
    const record = findDemoRecord(demoId);
    if (!record) notFound();
    const now = this.clock().toISOString();
    await this.run(`
      INSERT INTO case_history (case_id, demo_id, confirmed_by, confirmed_at, shared_entry_ids)
      VALUES ($1, $2, $3, $4, '[]')
      ON CONFLICT (case_id) DO UPDATE SET demo_id = excluded.demo_id, confirmed_by = excluded.confirmed_by,
        confirmed_at = excluded.confirmed_at, shared_entry_ids = '[]'
    `, id, record.demoId, actor.id, now);
    await this.audit(actor, id, 'history_confirm', { demoId: record.demoId, consent: true }, now);
    return {
      label: t('history.label', {}, this.lang), labelCode: 'history.label',
      demoId: record.demoId, firstName: record.firstName, lastName: record.lastName,
      entries: record.entries.map(item => localizeEntry(item, this.lang)), sharedEntryIds: [],
    };
  }

  async shareHistory(actor: Actor, id: string, entryIds: string[]): Promise<CaseView> {
    await this.historyAccess(actor, id);
    const confirmed = await this.first<HistoryRow>('SELECT * FROM case_history WHERE case_id = $1', id);
    if (!confirmed) conflict('error.history_confirm_first');
    const valid = new Set(findDemoRecord(confirmed.demo_id)?.entries.map(item => item.id));
    if (entryIds.some(item => !valid.has(item))) notFound();
    const unique = [...new Set(entryIds)];
    await this.run('UPDATE case_history SET shared_entry_ids = $1 WHERE case_id = $2', JSON.stringify(unique), id);
    await this.audit(actor, id, 'history_share', { entryIds: unique });
    return this.get(actor, id);
  }

  async familyNotification(actor: Actor, id: string) {
    if (actor.role !== 'medic') forbidden();
    const row = await this.find(id);
    await this.primaryMedic(actor, id);
    if (row.status === 'closed') conflict('error.closed_unchangeable');
    const hospital = (await this.hospitalList()).find(item => item.id === row.hospital_id)
      ?? conflict('error.family_hospital_first');
    const smsText = t('family.sms', { hospital: hospital.label }, this.lang);
    const contact = (await this.medicalIdOf(id))?.emergencyContact;
    await this.audit(actor, id, 'family_notification', { hospitalId: hospital.id, consent: true });
    return {
      hospitalName: hospital.label,
      smsText, smsTextCode: 'family.sms' as const, smsTextParams: { hospital: hospital.label },
      note: t('family.note', {}, this.lang), noteCode: 'family.note' as const,
      ...(contact ? { recipient: { name: contact.name, phone: contact.phone }, smsUri: smsUri(contact.phone, smsText) } : {}),
    };
  }

  /** Audit of an outbound SMS attempt (Android gateway). The phone number and text are never stored. */
  async recordDelivery(actor: Actor, id: string, action: 'family_sms', delivery: { channel: string; status: string }) {
    await this.audit(actor, id, action, { channel: delivery.channel, status: delivery.status });
  }

  // ---- QR Medical ID -------------------------------------------------------------------------------------

  private async medicalIdOf(id: string): Promise<MedicalId | undefined> {
    return (await this.first<{ data: MedicalId }>('SELECT data FROM medical_ids WHERE case_id = $1', id))?.data;
  }

  private async storeMedicalId(actor: Actor, id: string, data: MedicalId, source: 'app' | 'qr', now: string) {
    await this.run(`
      INSERT INTO medical_ids (case_id, data, source, updated_at) VALUES ($1, $2, $3, $4)
      ON CONFLICT (case_id) DO UPDATE SET data = excluded.data, source = excluded.source, updated_at = excluded.updated_at
    `, id, JSON.stringify(data), source, now);
    // Audit never carries the medical data itself.
    await this.audit(actor, id, source === 'qr' ? 'medical_id_from_qr' : 'medical_id_set', { consent: true }, now);
  }

  /** Owner patient attaches (consent) or revokes (no consent, data deleted) the medical ID of an open case. */
  async setMedicalId(actor: Actor, id: string, medicalId: MedicalId | null): Promise<CaseView> {
    if (actor.role !== 'patient') forbidden();
    const row = await this.find(id);
    if (row.patient_id !== actor.id) notFound();
    if (row.status === 'closed') conflict('error.case_closed');
    const now = this.clock().toISOString();
    if (medicalId) {
      await this.run('UPDATE cases SET medical_id_consent = TRUE WHERE id = $1', id);
      await this.storeMedicalId(actor, id, medicalId, 'app', now);
    } else {
      await this.run('UPDATE cases SET medical_id_consent = FALSE WHERE id = $1', id);
      await this.run('DELETE FROM medical_ids WHERE case_id = $1', id);
      await this.audit(actor, id, 'medical_id_revoked', { consent: false }, now);
    }
    return this.get(actor, id);
  }

  /**
   * Medical ID visibility: owner patient, the primary brigade's medic and the pre-alerted hospital (while it is
   * the target, case not closed). The dispatcher gets only the attached flag. Volunteers and drivers get nothing.
   */
  private async projectExtras(actor: Actor, row: CaseRow, view: CaseView, link: CrewLink | undefined) {
    const stored = await this.medicalIdOf(row.id);
    const open = row.status !== 'closed';
    if (actor.role === 'dispatcher') {
      view.medicalIdAttached = stored !== undefined;
    } else if (actor.role === 'patient') {
      view.medicalIdAttached = stored !== undefined;
      if (stored) view.medicalId = stored;
    } else if (stored && open && ((actor.role === 'medic' && link?.primary)
      || (actor.role === 'hospital' && row.hospital_id === hospitalActorFacility[actor.id]))) {
      view.medicalIdAttached = true;
      view.medicalId = stored;
    }
    if (['patient', 'dispatcher', 'medic'].includes(actor.role)) {
      const simulation = this.simulationInfo(row.id);
      if (simulation && open) {
        view.simulation = {
          running: simulation.running, speed: simulation.speed,
          label: t('label.simulation', {}, this.lang), labelCode: 'label.simulation',
        };
      }
    }
  }

  // ---- Demo simulation and pre-positioning -----------------------------------------------------------------

  /** Dispatcher start/stop gate: validates the case and writes the audit entry. */
  async simulationControl(actor: Actor, id: string, action: 'start' | 'stop', speed: number): Promise<void> {
    if (!demoOperator(actor)) forbidden();
    const row = await this.find(id);
    if (action === 'start' && row.status === 'closed') conflict('error.case_closed');
    await this.audit(actor, id, action === 'start' ? 'simulation_start' : 'simulation_stop',
      action === 'start' ? { speed } : undefined);
  }

  /** Everything one simulator tick needs. Undefined once the case is closed, cancelled or gone. */
  async simulationSnapshot(id: string): Promise<SimulationSnapshot | undefined> {
    const row = await this.first<CaseRow>('SELECT * FROM cases WHERE id = $1', id);
    if (!row || row.status === 'closed' || row.lat === null || row.lng === null) return;
    const positions = await this.all<{ responder: string; lat: number; lng: number }>(
      'SELECT responder, lat, lng FROM positions WHERE case_id = $1', id);
    const aeds = await this.aedLocations();
    const events = await this.all<EventRow>(
      'SELECT actor_id, status, at FROM volunteer_events WHERE case_id = $1 ORDER BY seq', id);
    const ambulances: SimAmbulance[] = positions
      .filter(item => item.responder === 'ambulance' || item.responder === 'ambulance2')
      .map(item => ({
        responder: item.responder as 'ambulance' | 'ambulance2', position: { lat: item.lat, lng: item.lng },
      }));
    const volunteers: SimVolunteer[] = [];
    for (const assignment of await this.assignments(id)) {
      const position = positions.find(item => item.responder === `${assignment.role}:${assignment.actor_id}`);
      if (!position) continue;
      const aed = assignment.aed_id ? aeds.get(assignment.aed_id) : undefined;
      volunteers.push({
        actorId: assignment.actor_id, role: assignment.role, position: { lat: position.lat, lng: position.lng },
        ...(aed ? { aed } : {}),
        events: events.filter(item => item.actor_id === assignment.actor_id).map(item => item.status),
      });
    }
    const hospital = row.hospital_id ? (await this.hospitalList()).find(item => item.id === row.hospital_id) : undefined;
    return {
      caseId: id, ...(hospital ? { hospital: hospital.location } : {}),
      patient: { lat: row.lat, lng: row.lng }, priority: row.priority, dispatched: row.brigade_id !== null,
      crewStatus: row.crew_status, brigadeId: row.brigade_id, ambulances, volunteers,
    };
  }

  /** Simulator position write: no per-tick audit entry, the start and stop are audited instead. */
  simulationMove(id: string, responder: string, point: Point) {
    return this.recordPosition(id, responder, point);
  }

  async prepositioning(actor: Actor, hour?: number) {
    if (!operationsReader(actor)) forbidden();
    const taken = await this.busyBrigades();
    const free = brigades.filter(item => !taken.has(item.id))
      .map(item => ({ id: item.id, label: facilityLabel(item.id, item.label, this.lang), location: item.location }));
    const at = hour ?? localHour(this.clock());
    return {
      hour: at, window: [(at + 23) % 24, at, (at + 1) % 24], estimate: true as const, synthetic: true as const,
      label: t('prepos.label', {}, this.lang), labelCode: 'prepos.label' as const,
      coverageKm: COVERAGE_KM, freeBrigades: free.map(item => item.id),
      ...suggestPrepositioning(at, free, undefined, undefined, this.lang),
      note: t('prepos.note', {}, this.lang), noteCode: 'prepos.note' as const,
    };
  }

  /** GET /api/map/layers. Labels are localized; volunteers appear only as "Volunteer N" with no identity. */
  async mapLayers(actor: Actor): Promise<MapLayers> {
    if (isOversight(actor)) return { ...(await this.mapLayers(asDispatcher(actor))), role: actor.role };
    const now = this.clock();
    const hour = localHour(now);
    const layers: MapLayers = {
      role: actor.role, synthetic: true, label: t('label.fictional', {}, this.lang), labelCode: 'label.fictional', hour,
      brigades: [], hospitals: [], aeds: [], volunteers: [], districts: [],
    };
    if (actor.role === 'dispatcher' || actor.role === 'medic' || actor.role === 'hospital') {
      const visible = (await this.hospitalList())
        .filter(item => actor.role !== 'hospital' || item.id === hospitalActorFacility[actor.id]);
      layers.hospitals = visible.map(item => ({
        id: item.id, label: item.label, position: latLng(item.location), capabilities: item.capabilities,
        capabilityLabels: item.capabilityLabels, load: item.load, loadLabel: item.loadLabel,
      }));
    }
    if (actor.role === 'dispatcher' || actor.role === 'volunteer') {
      layers.aeds = (await this.all<{ data: Aed }>("SELECT data FROM facilities WHERE kind = 'aed' ORDER BY id"))
        .map(({ data }) => {
          const openNow = isOpenAt(data.hours, now);
          return {
            ...localizeAed(data, this.lang), position: latLng(data.location), openNow,
            openLabel: t(openNow ? 'aed.open_now' : 'aed.closed_now', {}, this.lang),
          };
        });
    }
    if (actor.role !== 'dispatcher') return layers;

    // Brigades: base, live marker while linked to an open case, availability.
    const links = await this.all<{ brigade_id: string; case_id: string; is_primary: boolean; lat: number | null; lng: number | null }>(`
      SELECT cb.brigade_id, cb.case_id, cb.is_primary, p.lat, p.lng FROM case_brigades cb
      JOIN cases c ON c.id = cb.case_id AND c.status <> 'closed'
      LEFT JOIN positions p ON p.case_id = cb.case_id
        AND p.responder = CASE WHEN cb.is_primary THEN 'ambulance' ELSE 'ambulance2' END
    `);
    layers.brigades = brigades.map(item => {
      const link = links.find(entry => entry.brigade_id === item.id);
      const live = link && link.lat !== null && link.lng !== null ? { lat: link.lat, lng: link.lng } : item.location;
      const { label, profileLabel } = localizeBrigade(item, this.lang);
      return {
        id: item.id, label, profile: item.profile, profileLabel, base: latLng(item.location), position: latLng(live),
        availability: link ? 'busy' as const : 'free' as const,
        availabilityLabel: t(link ? 'availability.busy' : 'availability.free', {}, this.lang),
        ...(link ? { caseId: link.case_id } : {}),
      };
    });

    // Active volunteers: verified, certificate valid today, or currently on a case. Ordinal labels, no identity.
    const pool = await this.all<VolunteerCandidate & { case_id: string | null; role: Assignment | null }>(`
      SELECT v.actor_id AS id, v.lat, v.lng, v.verified, v.cert_expires AS "certExpires", v.available,
        a.case_id, a.role FROM volunteers v
      LEFT JOIN assignments a ON a.actor_id = v.actor_id AND a.active
      ORDER BY v.actor_id
    `);
    const live = new Map((await this.all<PositionRow>(
      "SELECT responder, lat, lng FROM positions WHERE responder LIKE 'cpr:%' OR responder LIKE 'aed:%'",
    )).map(item => [item.responder, { lat: item.lat, lng: item.lng }]));
    const today = localDate(now);
    const active = pool
      .filter(item => item.case_id !== null || (item.available && item.verified && item.certExpires >= today))
      .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
    layers.volunteers = active.map((item, index) => {
      const onCase = item.case_id !== null;
      const position = (onCase && live.get(`${item.role}:${item.id}`)) || { lat: item.lat, lng: item.lng };
      const labelParams = { n: index + 1 };
      return {
        markerId: `vol-${index + 1}`, label: t('map.volunteer', labelParams, this.lang),
        labelCode: 'map.volunteer' as const, labelParams, position: latLng(position),
        status: onCase ? 'on_case' as const : 'available' as const,
        statusLabel: t(onCase ? 'availability.on_case' : 'availability.available', {}, this.lang),
        ...(onCase && item.case_id ? { caseId: item.case_id } : {}),
      };
    });

    layers.districts = demandForHour(hour, undefined, this.lang).map(item => ({
      districtId: item.districtId, name: item.name, centroid: latLng(item.centroid),
      expectedCallsPerHour: item.expectedCallsPerHour, windowCalls: item.windowCalls, synthetic: true, estimate: true,
    }));
    return layers;
  }

  private async aedLocations(): Promise<Map<string, Point>> {
    return new Map((await this.all<{ data: Aed }>("SELECT data FROM facilities WHERE kind = 'aed'"))
      .map(item => [item.data.id, item.data.location]));
  }

  private async historyAccess(actor: Actor, id: string) {
    if (actor.role !== 'medic') forbidden();
    const row = await this.find(id);
    await this.primaryMedic(actor, id);
    if (row.status === 'closed') conflict('error.closed_unchangeable');
  }

  private async find(id: string): Promise<CaseRow> {
    return (await this.first<CaseRow>('SELECT * FROM cases WHERE id = $1', id)) ?? notFound();
  }

  private assignments(id: string) {
    // Acceptance order (migration 5). ctid is not stable: every UPDATE (debrief, close) moves the row.
    return this.all<AssignmentRow>(
      'SELECT actor_id, role, aed_id, wellbeing FROM assignments WHERE case_id = $1 ORDER BY seq', id);
  }

  /** Crew authorization: the actor's brigade (brigade -> crew mapping) must be linked to the case. */
  private async crewLink(actor: Actor, id: string): Promise<CrewLink | undefined> {
    const brigadeId = brigadeOfCrew(actor);
    if (!brigadeId) return;
    const link = await this.first<{ is_primary: boolean }>(
      'SELECT is_primary FROM case_brigades WHERE case_id = $1 AND brigade_id = $2', id, brigadeId,
    );
    return link && { primary: link.is_primary, brigadeId };
  }

  /** Only the medic of the primary brigade reads or writes clinical data and drives the case. */
  private async primaryMedic(actor: Actor, id: string) {
    const link = await this.crewLink(actor, id);
    if (actor.role !== 'medic' || !link?.primary) notFound();
  }

  /**
   * Ambulance ETA in minutes: 0 once the crew arrived; the dispatched primary brigade's live position,
   * else the nearest brigade that is not busy on another open case.
   */
  private async ambulanceEtaMinutes(row: CaseRow, patient: Point): Promise<number> {
    if (row.crew_status) {
      if (row.crew_status !== 'en_route') return 0;
    }
    if (row.brigade_id) {
      const live = await this.first<Point>(
        "SELECT lat, lng FROM positions WHERE case_id = $1 AND responder = 'ambulance'", row.id);
      const brigade = brigades.find(item => item.id === row.brigade_id);
      const base = brigade?.location;
      return ambulanceEta([live ?? base].flatMap(item => item ? [item] : []), patient, row.priority);
    }
    const taken = await this.busyBrigades();
    return ambulanceEta(brigades.filter(item => !taken.has(item.id)).map(item => item.location), patient, row.priority);
  }

  /** Live time to hospital while the crew is transporting: along the same route the map shows. */
  private async hospitalEta(row: CaseRow, hospital: Point): Promise<{ minutes: number; seconds: number } | undefined> {
    if (row.crew_status !== 'transporting' || row.status === 'closed') return;
    const ambulance = await this.first<Point>(
      "SELECT lat, lng FROM positions WHERE case_id = $1 AND responder = 'ambulance'", row.id);
    if (!ambulance) return;
    const route = responderRoute('ambulance', { lat: ambulance.lat, lng: ambulance.lng }, hospital, undefined, `${row.id}:ambulance`);
    const seconds = Math.ceil(routeSeconds('ambulance', route, row.priority));
    return { minutes: Math.max(seconds > 0 ? 1 : 0, Math.round(seconds / 60)), seconds };
  }

  private async aedPlan(row: CaseRow, volunteer: Point) {
    if (row.lat === null || row.lng === null) return undefined;
    const patient = { lat: row.lat, lng: row.lng };
    const aeds = (await this.all<{ data: Aed }>("SELECT data FROM facilities WHERE kind = 'aed' ORDER BY id")).map(item => item.data);
    return planAed(volunteer, patient, aeds, await this.ambulanceEtaMinutes(row, patient), this.clock());
  }

  private async recordPosition(id: string, responder: string, point: Point) {
    await this.run(`
      INSERT INTO positions (case_id, responder, lat, lng) VALUES ($1, $2, $3, $4)
      ON CONFLICT(case_id, responder) DO UPDATE SET lat = excluded.lat, lng = excluded.lng
    `, id, responder, point.lat, point.lng);
  }

  private async audit(
    actor: Actor, id: string | null, action: string, detail?: unknown, now = this.clock().toISOString(),
  ) {
    if (id) await this.run('UPDATE cases SET updated_at = $1 WHERE id = $2', now, id);
    await this.run('INSERT INTO audit (case_id, actor_id, action, created_at, detail) VALUES ($1, $2, $3, $4, $5)',
      id, actor.id, action, now, detail === undefined ? null : JSON.stringify(detail),
    );
  }

  private async vitalsFor(row: CaseRow) {
    const entries = await this.all<VitalsRow>('SELECT * FROM vitals WHERE case_id = $1 ORDER BY id', row.id);
    if (entries.length === 0) return;
    const current: Vitals = Object.assign({}, ...entries.map(item => item.readings));
    const latest = <T>(values: (T | null)[]): T | undefined => values.filter(item => item !== null).pop() ?? undefined;
    const patientGroup = latest(entries.map(item => item.patient_group)) ?? groupFor(row.category);
    const checklist: Record<string, boolean> = Object.assign({}, ...entries.map(item => item.checklist ?? {}));
    const notes = latest(entries.map(item => item.notes));
    const vitals: VitalsView = {
      current, patientGroup, updatedAt: entries[entries.length - 1].created_at,
      news2: computeNews2(current, patientGroup, this.lang),
      history: entries.filter(item => Object.keys(item.readings).length > 0)
        .map(item => ({ at: item.created_at, ...item.readings })),
    };
    return { vitals, callCard: { checklist, notes } };
  }

  private async project(actor: Actor, row: CaseRow): Promise<CaseView | undefined> {
    if (isOversight(actor)) {
      // Oversight reads the operational picture; patient-dispatcher messages stay between the two of them.
      const view = await this.project(asDispatcher(actor), row);
      if (view) delete view.messages;
      return view;
    }
    const view: CaseView = {
      id: row.id, status: row.status, priority: row.priority,
      createdAt: row.created_at, updatedAt: row.updated_at,
    };
    let link: CrewLink | undefined;

    switch (actor.role) {
      case 'patient':
        if (row.patient_id !== actor.id) return;
        break;
      case 'driver':
      case 'medic':
        link = await this.crewLink(actor, row.id);
        if (!link) return;
        break;
      case 'hospital':
        if (!row.hospital_id || row.hospital_id !== hospitalActorFacility[actor.id]) return;
        break;
      case 'volunteer': {
        const access = await this.projectVolunteer(actor, row, view);
        if (access === 'hidden') return;
        if (access === 'released') return view;
        break;
      }
    }

    view.phase = phaseOf(row);
    if (actor.role !== 'driver') view.category = row.category;
    if (['patient', 'dispatcher', 'medic'].includes(actor.role)) await this.projectClinical(actor, row, view);
    if (row.crew_status && ['patient', 'dispatcher', 'driver', 'medic'].includes(actor.role)) view.crewStatus = row.crew_status;
    if (actor.role === 'driver' && link) {
      view.brigadeId = link.brigadeId;
      if (row.hospital_id && row.status !== 'closed') {
        const hospital = (await this.hospitalList()).find(item => item.id === row.hospital_id);
        const from = row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : undefined;
        if (hospital) {
          const eta = await this.hospitalEta(row, hospital.location);
          view.destination = {
            hospitalId: hospital.id, label: hospital.label, location: hospital.location, estimate: true,
            ...(eta ? { etaMinutes: eta.minutes } : from ? { etaMinutes: Math.round(etaMinutes(from, hospital.location, row.priority)) } : {}),
          };
        }
      }
    }
    else if (row.brigade_id && ['dispatcher', 'medic'].includes(actor.role)) view.brigadeId = row.brigade_id;
    if (['dispatcher', 'medic'].includes(actor.role) && row.brigade_id) {
      view.brigadeIds = (await this.all<{ brigade_id: string }>(
        'SELECT brigade_id FROM case_brigades WHERE case_id = $1 ORDER BY is_primary DESC, brigade_id', row.id,
      )).map(item => item.brigade_id);
    }
    if (row.hospital_id && ['dispatcher', 'medic', 'hospital'].includes(actor.role)) view.hospitalId = row.hospital_id;
    if (row.status !== 'closed' && actor.role !== 'hospital' && row.lat !== null && row.lng !== null) {
      view.location = { lat: row.lat, lng: row.lng };
      // Markers per role: everyone (identity free) for patient, dispatcher and medic; the own ambulance for a
      // driver; the own marker (route via the own AED) for an assigned volunteer; none for an invited volunteer.
      if (['patient', 'dispatcher', 'medic'].includes(actor.role)) {
        view.responders = await this.responderMarkers(row, view.location);
      } else if (actor.role === 'driver') {
        view.responders = await this.responderMarkers(row, view.location, link?.primary === false ? 'ambulance2' : 'ambulance');
      } else if (actor.role === 'volunteer' && view.volunteer?.state === 'assigned') {
        view.responders = await this.responderMarkers(row, view.location, `${view.volunteer.assignment}:${actor.id}`);
      }
    }
    if (['dispatcher', 'medic', 'hospital'].includes(actor.role)) await this.addClinical(actor, row, view, link);
    await this.projectExtras(actor, row, view, link);
    return view;
  }

  /**
   * Live markers with route, ETA and bearing. `only` limits them to one positions.responder key. Volunteers are
   * numbered by acceptance order; markers never carry an actor id.
   */
  private async responderMarkers(row: CaseRow, patient: Point, only?: string): Promise<ResponderMarker[]> {
    const positions = await this.all<PositionRow>(
      'SELECT responder, lat, lng FROM positions WHERE case_id = $1 AND ($2::text IS NULL OR responder = $2)',
      row.id, only ?? null);
    if (positions.length === 0) return [];
    const assigned = await this.assignments(row.id);
    const events = await this.all<EventRow>('SELECT actor_id, status, at FROM volunteer_events WHERE case_id = $1', row.id);
    const aeds = await this.aedLocations();
    const crewArrived = row.crew_status === 'arrived' || row.crew_status === 'handover';
    const hospital = row.crew_status === 'transporting' && row.hospital_id
      ? (await this.hospitalList()).find(item => item.id === row.hospital_id)?.location : undefined;
    const markers = positions.map(item => {
      const [kind, actorId] = item.responder.split(':') as [ResponderKind, string | undefined];
      const position = { lat: item.lat, lng: item.lng };
      const routeKey = `${row.id}:${item.responder}`;
      if (kind === 'ambulance' && hospital) {
        return plotResponder({ kind, position, reportedArrival: false, target: hospital, routeKey }, patient, row.priority, this.lang);
      }
      if (kind === 'ambulance' || kind === 'ambulance2') {
        // The second crew stays with the scene once the first has left with the patient.
        const onScene = kind === 'ambulance' ? crewArrived : row.crew_status === 'transporting';
        return plotResponder({ kind, position, reportedArrival: onScene, routeKey }, patient, row.priority, this.lang);
      }
      const index = assigned.findIndex(entry => entry.actor_id === actorId);
      const reported = new Set(events.filter(entry => entry.actor_id === actorId).map(entry => entry.status));
      const aedId = assigned[index]?.aed_id;
      return plotResponder({
        kind, position, ...(index >= 0 ? { ordinal: index + 1 } : {}),
        ...(kind === 'aed' && aedId && aeds.has(aedId) ? { aed: aeds.get(aedId) } : {}),
        aedPicked: reported.has('aed_picked'), routeKey,
        reportedArrival: kind === 'aed' ? reported.has('aed_arrived') : reported.has('arrived') || reported.has('cpr_started'),
      }, patient, row.priority, this.lang);
    });
    const rank = (marker: ResponderMarker) => (marker.responder === 'ambulance' ? 0 : marker.responder === 'ambulance2' ? 1 : 2);
    return markers.sort((a, b) => rank(a) - rank(b) || Number(a.labelParams.n ?? 0) - Number(b.labelParams.n ?? 0));
  }

  /** Volunteers see only location, category, priority, assignment and AED; never identity or messages. */
  private async projectVolunteer(actor: Actor, row: CaseRow, view: CaseView): Promise<'full' | 'hidden' | 'released'> {
    const invitation = await this.first<InvitationRow>(
      'SELECT * FROM invitations WHERE case_id = $1 AND actor_id = $2', row.id, actor.id);
    const own = (await this.assignments(row.id)).find(item => item.actor_id === actor.id);
    const distanceM = invitation?.distance_m;
    if (own) {
      const events = await this.all<EventRow>(
        'SELECT actor_id, status, at FROM volunteer_events WHERE case_id = $1 AND actor_id = $2 ORDER BY seq', row.id, actor.id);
      view.volunteer = {
        state: 'assigned', assignment: own.role, distanceM, status: events.at(-1)?.status ?? 'accepted',
        events: events.map(item => ({ status: item.status, at: item.at })),
      };
      view.volunteer.instructionCode = 'volunteer.role.cpr';
      view.volunteer.instructionParams = {};
      if (own.role === 'aed' && own.aed_id) {
        view.volunteer.aedId = own.aed_id;
        const aed = await this.first<{ data: Aed }>("SELECT data FROM facilities WHERE id = $1 AND kind = 'aed'", own.aed_id);
        if (aed) {
          view.volunteer.aed = localizeAed(aed.data, this.lang);
          view.volunteer.instructionCode = 'volunteer.role.aed';
          view.volunteer.instructionParams = { aed: view.volunteer.aed.label };
        }
      }
      view.volunteer.instruction = t(view.volunteer.instructionCode, view.volunteer.instructionParams, this.lang);
      if (row.status === 'closed') {
        delete view.volunteer.instruction;
        delete view.volunteer.instructionCode;
        delete view.volunteer.instructionParams;
        view.debrief = {
          thanks: t('volunteer.thanks', {}, this.lang), thanksCode: 'volunteer.thanks', wellbeing: own.wellbeing,
          supportContact: t('volunteer.support_contact', {}, this.lang), supportContactCode: 'volunteer.support_contact',
        };
      }
      return 'full';
    }
    if (!invitation || row.status === 'closed') return 'hidden';
    if (invitation.status === 'released') {
      view.volunteer = { state: 'released', message: t('volunteer.released', {}, this.lang), messageCode: 'volunteer.released' };
      return 'released';
    }
    if (invitation.status !== 'invited') return 'hidden';
    if (await this.first('SELECT 1 FROM assignments WHERE actor_id = $1 AND active', actor.id)) return 'hidden';
    const distance = `${distanceM} m`;
    view.volunteer = {
      state: 'invited', distanceM, distance, instruction: t('volunteer.invite', { distance }, this.lang),
      instructionCode: 'volunteer.invite', instructionParams: { distance },
    };
    return 'full';
  }

  private async projectClinical(actor: Actor, row: CaseRow, view: CaseView) {
    view.volunteerAlert = Boolean(row.volunteer_alert);
    view.suspectedArrest = row.suspected_arrest;
    if (row.triage_reason) {
      // Re-rendered from the stored answers so the viewer's language applies; the stored text is the fallback.
      const result = row.conscious && row.breathing && row.red_flag
        ? triage({ category: row.category, conscious: row.conscious, breathing: row.breathing, redFlag: row.red_flag }, this.lang)
        : undefined;
      view.triageReason = result?.reason ?? row.triage_reason;
      if (result) {
        view.triageReasonCode = result.reasonCode;
        view.triageReasonFactors = result.reasonFactors;
      }
    }
    view.cantSpeak = row.cant_speak;
    view.medicalIdConsent = row.medical_id_consent;
    view.source = row.source;
    if (row.worsened_at) {
      view.worsened = true;
      view.worsenedAt = row.worsened_at;
    }
    if (row.cancelled_at) view.cancelled = true;
    const messages = await this.all<MessageRow>(
      'SELECT id, sender_role, preset_id, number, text, created_at FROM messages WHERE case_id = $1 ORDER BY id', row.id);
    view.messages = messages.map(item => {
      const preset = presetsFor(item.sender_role === 'dispatcher' ? 'dispatcher' : 'patient').find(entry => entry.id === item.preset_id);
      return {
        id: item.id, from: item.sender_role, presetId: item.preset_id,
        ...(item.number === null ? {} : { number: item.number }),
        text: preset ? renderPreset(preset, item.number ?? undefined, this.lang) : item.text,
        textCode: preset?.key ?? 'error.unknown_preset', at: item.created_at,
      };
    });
    const assigned = await this.assignments(row.id);
    const events = await this.all<EventRow>(
      'SELECT actor_id, status, at FROM volunteer_events WHERE case_id = $1 ORDER BY seq', row.id);
    if (actor.role === 'patient') {
      if (row.status === 'closed') {
        view.locationSharingEnded = { text: t('patient.location_stopped', {}, this.lang), textCode: 'patient.location_stopped' };
      }
      if (assigned.length > 0 && row.status !== 'closed') {
        const reached = new Set<string>(events.map(item => item.status));
        const stage = reached.has('cpr_started') ? 'cpr_started' : reached.has('arrived') ? 'arrived'
          : events.length > 0 ? 'en_route' : 'accepted';
        const textCode = `support.stage.${stage}` as const;
        view.volunteerSupport = { count: assigned.length, stage, text: t(textCode, {}, this.lang), textCode };
      }
      return;
    }
    view.triage = { conscious: row.conscious, breathing: row.breathing, redFlag: row.red_flag };
    if (row.created_offline_at) view.createdOffline = row.created_offline_at;
    if (actor.role === 'dispatcher' && row.cancel_reason) view.cancelReason = row.cancel_reason;
    view.volunteers = assigned.map((item, index) => {
      const own = events.filter(event => event.actor_id === item.actor_id);
      return {
        ...(actor.role === 'dispatcher' ? { actorId: item.actor_id } : {}),
        // Same numbering as the map markers (responders[].markerId), so a list row can highlight its marker.
        markerId: `${item.role}-${index + 1}`, ordinal: index + 1,
        role: item.role, status: own.at(-1)?.status ?? 'accepted',
        ...(item.aed_id ? { aedId: item.aed_id } : {}),
        events: own.map(event => ({ status: event.status, at: event.at })),
      };
    });
    if (actor.role === 'dispatcher') {
      const invitations = await this.all<InvitationRow>(
        'SELECT * FROM invitations WHERE case_id = $1 ORDER BY rank', row.id);
      view.invitations = invitations.map(item => ({
        actorId: item.actor_id, rank: item.rank, distanceM: item.distance_m, status: item.status,
      }));
    }
  }

  /**
   * Clinical slice for the dispatcher, the primary brigade's medic and the pre-alerted hospital only. A secondary
   * (dual dispatch) medic keeps the operational view but, like the medical ID, gets no vitals, call card or history.
   */
  private async addClinical(actor: Actor, row: CaseRow, view: CaseView, link: CrewLink | undefined) {
    view.suspectedArrest = Boolean(row.suspected_arrest);
    const clinicalReader = actor.role !== 'medic' || link?.primary === true;
    const clinical = clinicalReader ? await this.vitalsFor(row) : undefined;
    if (clinical) view.vitals = clinical.vitals;
    if (actor.role === 'medic' && clinical) view.callCard = clinical.callCard;
    if (actor.role === 'dispatcher') {
      view.priorityReviewSuggested = Boolean(
        view.vitals?.news2.applicable && view.vitals.news2.risk === 'high' && row.priority !== 'P1',
      );
    }
    if (row.hospital_id) {
      view.readiness = readinessFor(row.category, row.suspected_arrest, row.priority);
      view.readinessLabels = view.readiness.map(item => readinessLabel(item, this.lang));
      const ambulance = row.status === 'closed' ? undefined : await this.first<Point>(
        "SELECT lat, lng FROM positions WHERE case_id = $1 AND responder = 'ambulance'", row.id,
      );
      const hospital = (await this.hospitalList()).find(item => item.id === row.hospital_id);
      if (ambulance && hospital) {
        const live = await this.hospitalEta(row, hospital.location);
        view.hospitalEtaMinutes = live ? { ...live, estimate: true } : {
          minutes: Math.round(etaMinutes(ambulance, hospital.location, row.priority)), estimate: true,
        };
      }
    }
    if (!clinicalReader) return;
    const confirmed = await this.first<HistoryRow>('SELECT * FROM case_history WHERE case_id = $1', row.id);
    const record = confirmed && findDemoRecord(confirmed.demo_id);
    if (!confirmed || !record) return;
    if (actor.role === 'medic') {
      view.history = {
        label: t('history.label', {}, this.lang), labelCode: 'history.label',
        demoId: record.demoId, firstName: record.firstName, lastName: record.lastName,
        entries: record.entries.map(item => localizeEntry(item, this.lang)), sharedEntryIds: confirmed.shared_entry_ids,
      };
    } else if (actor.role === 'hospital') {
      const entries = record.entries.filter(item => confirmed.shared_entry_ids.includes(item.id));
      if (entries.length > 0) {
        view.history = {
          label: t('history.label', {}, this.lang), labelCode: 'history.label',
          entries: entries.map(item => localizeEntry(item, this.lang)),
        };
      }
    }
  }
}
