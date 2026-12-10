import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient, QueryResultRow } from 'pg';
import { computeAnalytics, type AuditFacts, type CaseFacts } from './analytics.js';
import { seedFixtures } from './database.js';
import { localDate } from './geo.js';
import { presetsFor, renderPreset } from './presets.js';
import {
  ambulanceEta, MAX_ACCEPTED, nextRole, planAed, selectInvitees, type VolunteerCandidate,
} from './responders.js';
import {
  ApiError, brigade, conflict, crew, forbidden, notFound,
  type Actor, type Aed, type Assignment, type Category, type CrewStatus, type NewCase, type Point,
  type Priority, type Source, type Status, type VolunteerStatus, type Wellbeing, type YesNoUnknown,
  type Breathing,
} from './model.js';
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

export const SUPPORT_CONTACT = 'Psychological support line: +993 00 000000 (placeholder, verify before real use)';
const THANKS = 'Thank you for responding. Every minute you saved counts.';

/** Single place to plug in the brigade-to-crew mapping. */
function isAssignedCrew(actor: Actor, row: CaseRow): boolean {
  return (actor.role === 'driver' || actor.role === 'medic')
    && actor.id === crew[actor.role] && row.brigade_id === brigade.id;
}

function invalid(message: string): never {
  throw new ApiError(400, 'INVALID_REQUEST', message);
}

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
}

export interface CaseView {
  id: string;
  status: Status;
  priority: Priority;
  createdAt: string;
  updatedAt: string;
  category?: Category;
  volunteerAlert?: boolean;
  suspectedArrest?: boolean;
  triageReason?: string;
  triage?: { conscious: YesNoUnknown | null; breathing: Breathing | null; redFlag: YesNoUnknown | null };
  source?: Source;
  cantSpeak?: boolean;
  medicalIdConsent?: boolean;
  worsened?: boolean;
  worsenedAt?: string;
  createdOffline?: string;
  crewStatus?: CrewStatus;
  cancelled?: boolean;
  cancelReason?: string;
  location?: Point;
  responders?: PositionRow[];
  brigadeId?: string;
  hospitalId?: string;
  messages?: { id: string; from: string; presetId: string; number?: number; text: string; at: string }[];
  invitations?: { actorId: string; rank: number; distanceM: number; status: string }[];
  volunteers?: { actorId?: string; role: Assignment; status: string; aedId?: string; events: { status: string; at: string }[] }[];
  volunteerSupport?: { count: number; stage: string };
  volunteer?: VolunteerView;
  debrief?: { thanks: string; wellbeing: Wellbeing | null; supportContact: string };
}

export class Cases {
  constructor(private readonly db: PoolClient, private readonly clock: () => Date = () => new Date()) {}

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

  async roster(actor: Actor) {
    const readFacilities = async (kind: string) => (
      await this.all<{ data: unknown }>('SELECT data FROM facilities WHERE kind = $1 ORDER BY id', kind)
    ).map(row => row.data);
    return {
      brigades: actor.role === 'dispatcher' ? await readFacilities('brigade') : [],
      hospitals: ['dispatcher', 'medic'].includes(actor.role) ? await readFacilities('hospital') : [],
      aeds: ['dispatcher', 'volunteer'].includes(actor.role) ? await readFacilities('aed') : [],
    };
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

  async create(actor: Actor, key: string, input: NewCase): Promise<{ created: boolean; item: CaseView }> {
    if (actor.role !== 'patient') forbidden();
    const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const previous = await this.first<{ id: string; request_hash: string }>(
      'SELECT id, request_hash FROM cases WHERE patient_id = $1 AND idempotency_key = $2', actor.id, key,
    );
    if (previous) {
      if (previous.request_hash !== fingerprint) conflict('Idempotency key already used with a different case.');
      return { created: false, item: await this.get(actor, String(previous.id)) };
    }

    const id = randomUUID();
    const now = this.clock().toISOString();
    const result = triage(input);
    await this.run(`
      INSERT INTO cases (
        id, patient_id, idempotency_key, request_hash, category, priority, volunteer_alert,
        lat, lng, status, created_at, updated_at, source, conscious, breathing, red_flag,
        suspected_arrest, triage_reason, cant_speak, medical_id_consent, created_offline_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'open', $10, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
    `, id, actor.id, key, fingerprint, input.category, result.priority, result.suspectedArrest,
      input.location.lat, input.location.lng, now, input.source, input.conscious, input.breathing,
      input.redFlag, result.suspectedArrest, result.reason, input.cantSpeak, input.medicalIdConsent,
      input.createdOffline ?? null);
    const invited = result.suspectedArrest ? await this.invite(id, input.location, now) : [];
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
    if (invitation.status === 'released' || assignments.length >= MAX_ACCEPTED) {
      conflict('The volunteer assignments are filled.');
    }
    const busy = await this.first('SELECT 1 FROM assignments WHERE actor_id = $1 AND active', actor.id);
    if (busy) conflict('This volunteer already has an active assignment.');

    const start = await this.first<Point>('SELECT lat, lng FROM volunteers WHERE actor_id = $1', actor.id) ?? notFound();
    const plan = await this.aedPlan(row, start);
    const role = nextRole(assignments.map(item => item.role), plan);
    const aedId = role === 'aed' ? plan?.aed.id ?? null : null;
    await this.run('INSERT INTO assignments (case_id, actor_id, role, aed_id) VALUES ($1, $2, $3, $4)', id, actor.id, role, aedId);
    await this.run("UPDATE invitations SET status = 'accepted' WHERE case_id = $1 AND actor_id = $2", id, actor.id);
    await this.recordPosition(id, `${role}:${actor.id}`, start);
    if (assignments.length + 1 >= MAX_ACCEPTED) {
      await this.run("UPDATE invitations SET status = 'released' WHERE case_id = $1 AND status = 'invited'", id);
    }
    await this.audit(actor, id, 'accept', { role, aedId });
    return this.get(actor, id);
  }

  async decline(actor: Actor, id: string): Promise<{ id: string; declined: true }> {
    if (actor.role !== 'volunteer') forbidden();
    await this.find(id);
    const invitation = await this.first<InvitationRow>(
      'SELECT * FROM invitations WHERE case_id = $1 AND actor_id = $2', id, actor.id) ?? notFound();
    if (invitation.status === 'accepted') conflict('An accepted assignment cannot be declined.');
    if (invitation.status !== 'declined') {
      await this.run("UPDATE invitations SET status = 'declined' WHERE case_id = $1 AND actor_id = $2", id, actor.id);
      await this.audit(actor, id, 'decline');
    }
    return { id, declined: true };
  }

  async volunteerStatus(actor: Actor, id: string, status: VolunteerStatus): Promise<CaseView> {
    if (actor.role !== 'volunteer') forbidden();
    const row = await this.find(id);
    const own = (await this.assignments(id)).find(item => item.actor_id === actor.id) ?? notFound();
    if (row.status === 'closed') conflict('This case is closed.');
    if (status.startsWith('aed_') && own.role !== 'aed') conflict('Only the AED runner can report AED progress.');
    if (status === 'cpr_started' && own.role !== 'cpr') conflict('Only a CPR responder can report CPR started.');
    const now = this.clock().toISOString();
    await this.run(`
      INSERT INTO volunteer_events (case_id, actor_id, status, at) VALUES ($1, $2, $3, $4)
      ON CONFLICT (case_id, actor_id, status) DO NOTHING
    `, id, actor.id, status, now);
    await this.audit(actor, id, 'volunteer_status', { status, role: own.role }, now);
    return this.get(actor, id);
  }

  async debrief(actor: Actor, id: string, wellbeing: Wellbeing): Promise<CaseView> {
    if (actor.role !== 'volunteer') forbidden();
    const row = await this.find(id);
    (await this.assignments(id)).find(item => item.actor_id === actor.id) ?? notFound();
    if (row.status !== 'closed') conflict('The debrief opens after the case is closed.');
    await this.run('UPDATE assignments SET wellbeing = $1 WHERE case_id = $2 AND actor_id = $3', wellbeing, id, actor.id);
    await this.audit(actor, id, 'debrief', { wellbeing });
    return this.get(actor, id);
  }

  async dispatch(actor: Actor, id: string, brigadeId: string): Promise<CaseView> {
    if (actor.role !== 'dispatcher') forbidden();
    const row = await this.find(id);
    if (row.status !== 'open') conflict('Only an open case can be dispatched.');
    if (brigadeId !== brigade.id) notFound();
    const busy = await this.first("SELECT 1 FROM cases WHERE brigade_id = $1 AND status <> 'closed'", brigadeId);
    if (busy) conflict('This brigade already has an active case.');
    await this.run("UPDATE cases SET brigade_id = $1, status = 'dispatched' WHERE id = $2", brigadeId, id);
    await this.recordPosition(id, 'ambulance', brigade.location);
    await this.audit(actor, id, 'dispatch');
    return this.get(actor, id);
  }

  async location(actor: Actor, id: string, point: Point): Promise<CaseView> {
    if (!['volunteer', 'driver', 'medic'].includes(actor.role)) forbidden();
    const row = await this.find(id);
    let responder = 'ambulance';
    if (actor.role === 'volunteer') {
      const assignment = (await this.assignments(id)).find(item => item.actor_id === actor.id);
      responder = `${assignment?.role ?? notFound()}:${actor.id}`;
    } else if (!isAssignedCrew(actor, row)) {
      notFound();
    }
    if (row.status === 'closed') conflict('Location sharing has ended for this case.');
    await this.recordPosition(id, responder, point);
    await this.audit(actor, id, 'location');
    return this.get(actor, id);
  }

  async crewStatus(actor: Actor, id: string, status: CrewStatus): Promise<CaseView> {
    if (actor.role !== 'driver' && actor.role !== 'medic') forbidden();
    const row = await this.find(id);
    if (!isAssignedCrew(actor, row)) notFound();
    if (row.status === 'closed') conflict('This case is closed.');
    await this.run('UPDATE cases SET crew_status = $1 WHERE id = $2', status, id);
    await this.audit(actor, id, 'crew_status', { status });
    return this.get(actor, id);
  }

  async preAlert(actor: Actor, id: string, hospitalId: string): Promise<CaseView> {
    if (actor.role !== 'medic') forbidden();
    const row = await this.find(id);
    if (!isAssignedCrew(actor, row)) notFound();
    if (row.status !== 'dispatched') conflict('Only a dispatched case can be pre-alerted.');
    if (!await this.first("SELECT 1 FROM facilities WHERE id = $1 AND kind = 'hospital'", hospitalId)) notFound();
    await this.run("UPDATE cases SET hospital_id = $1, status = 'pre_alerted' WHERE id = $2", hospitalId, id);
    await this.audit(actor, id, 'pre_alert');
    return this.get(actor, id);
  }

  async ready(actor: Actor, id: string): Promise<CaseView> {
    if (actor.role !== 'hospital') forbidden();
    const row = await this.find(id);
    if (row.hospital_id !== actor.id) notFound();
    if (row.status !== 'pre_alerted') conflict('Only a pre-alerted case can be marked ready.');
    await this.run("UPDATE cases SET status = 'ready' WHERE id = $1", id);
    await this.audit(actor, id, 'ready');
    return this.get(actor, id);
  }

  async close(actor: Actor, id: string): Promise<CaseView> {
    if (actor.role !== 'dispatcher') forbidden();
    const row = await this.find(id);
    if (row.status !== 'ready') conflict('Only a ready case can be closed.');
    await this.finish(id);
    await this.audit(actor, id, 'close');
    return this.get(actor, id);
  }

  async cancel(actor: Actor, id: string, reason: string): Promise<CaseView> {
    if (actor.role !== 'dispatcher') forbidden();
    const row = await this.find(id);
    if (row.status === 'closed') conflict('This case is already closed.');
    const now = this.clock().toISOString();
    await this.run('UPDATE cases SET cancelled_at = $1, cancel_reason = $2 WHERE id = $3', now, reason, id);
    await this.finish(id);
    await this.audit(actor, id, 'cancel', { reason }, now);
    return this.get(actor, id);
  }

  /** Releases the brigade (closed cases never hold one), volunteers and live locations. */
  private async finish(id: string) {
    await this.run("UPDATE cases SET status = 'closed', lat = NULL, lng = NULL WHERE id = $1", id);
    await this.run('DELETE FROM positions WHERE case_id = $1', id);
    await this.run('UPDATE assignments SET active = FALSE WHERE case_id = $1', id);
    await this.run("UPDATE invitations SET status = 'released' WHERE case_id = $1 AND status = 'invited'", id);
  }

  async worsened(actor: Actor, id: string): Promise<CaseView> {
    if (actor.role !== 'patient') forbidden();
    const row = await this.find(id);
    if (row.patient_id !== actor.id) notFound();
    if (row.status === 'closed') conflict('This case is closed.');
    const now = this.clock().toISOString();
    await this.run('UPDATE cases SET worsened_at = $1 WHERE id = $2', now, id);
    await this.audit(actor, id, 'worsened', undefined, now);
    return this.get(actor, id);
  }

  async message(actor: Actor, id: string, presetId: string, number?: number): Promise<CaseView> {
    if (actor.role !== 'patient' && actor.role !== 'dispatcher') forbidden();
    const row = await this.find(id);
    if (actor.role === 'patient' && row.patient_id !== actor.id) notFound();
    if (row.status === 'closed') conflict('This case is closed.');
    const preset = presetsFor(actor.role).find(item => item.id === presetId) ?? invalid('Unknown message preset.');
    if (preset.numbered) {
      const { min, max } = preset.numbered;
      if (!Number.isInteger(number) || number === undefined || number < min || number > max) {
        invalid(`number must be an integer from ${min} to ${max}.`);
      }
    } else if (number !== undefined) {
      invalid('This preset does not take a number.');
    }
    const now = this.clock().toISOString();
    await this.run(`
      INSERT INTO messages (case_id, sender_id, sender_role, preset_id, number, text, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `, id, actor.id, actor.role, preset.id, number ?? null, renderPreset(preset, number), now);
    await this.audit(actor, id, 'message', { presetId, ...(number === undefined ? {} : { number }) }, now);
    return this.get(actor, id);
  }

  async reset(actor: Actor): Promise<{ status: 'ok' }> {
    if (actor.role !== 'dispatcher') forbidden();
    await this.run('TRUNCATE cases RESTART IDENTITY CASCADE');
    await seedFixtures(this.db);
    return { status: 'ok' };
  }

  async auditLog(actor: Actor, caseId?: string) {
    if (actor.role !== 'dispatcher') forbidden();
    const rows = await this.all<{
      seq: string; case_id: string; actor_id: string; action: string; created_at: string; detail: unknown;
    }>(`
      SELECT seq, case_id, actor_id, action, created_at, detail FROM audit
      WHERE ($1::uuid IS NULL OR case_id = $1) ORDER BY seq LIMIT 1000
    `, caseId ?? null);
    return {
      entries: rows.map(row => ({
        seq: Number(row.seq), caseId: row.case_id, actorId: row.actor_id,
        action: row.action, at: row.created_at, detail: row.detail,
      })),
    };
  }

  async analytics(actor: Actor) {
    if (actor.role !== 'dispatcher') forbidden();
    const cases = await this.all<CaseFacts>(
      'SELECT id, category, priority, suspected_arrest, status, cancelled_at, created_at FROM cases ORDER BY created_at, id');
    const audit = await this.all<AuditFacts>(
      'SELECT case_id, action, created_at, detail FROM audit ORDER BY seq');
    return computeAnalytics(cases, audit);
  }

  private async find(id: string): Promise<CaseRow> {
    return (await this.first<CaseRow>('SELECT * FROM cases WHERE id = $1', id)) ?? notFound();
  }

  private assignments(id: string) {
    return this.all<AssignmentRow>('SELECT actor_id, role, aed_id, wellbeing FROM assignments WHERE case_id = $1 ORDER BY ctid', id);
  }

  /** Ambulance ETA in minutes: live position once dispatched, else the nearest free brigade fixture. */
  private async ambulanceEtaMinutes(row: CaseRow, patient: Point): Promise<number> {
    if (row.crew_status === 'arrived' || row.crew_status === 'handover') return 0;
    if (row.brigade_id) {
      const live = await this.first<Point>(
        "SELECT lat, lng FROM positions WHERE case_id = $1 AND responder = 'ambulance'", row.id);
      if (live) return ambulanceEta([live], patient);
    }
    const free = await this.all<{ data: { location?: Point } }>(`
      SELECT data FROM facilities WHERE kind = 'brigade'
        AND id NOT IN (SELECT brigade_id FROM cases WHERE status <> 'closed' AND brigade_id IS NOT NULL)
    `);
    return ambulanceEta(free.flatMap(item => item.data.location ? [item.data.location] : []), patient);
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

  private async audit(actor: Actor, id: string, action: string, detail?: object, now = this.clock().toISOString()) {
    await this.run('UPDATE cases SET updated_at = $1 WHERE id = $2', now, id);
    await this.run('INSERT INTO audit (case_id, actor_id, action, created_at, detail) VALUES ($1, $2, $3, $4, $5)',
      id, actor.id, action, now, detail ? JSON.stringify(detail) : null,
    );
  }

  private async project(actor: Actor, row: CaseRow): Promise<CaseView | undefined> {
    const view: CaseView = {
      id: row.id, status: row.status, priority: row.priority,
      createdAt: row.created_at, updatedAt: row.updated_at,
    };

    switch (actor.role) {
      case 'patient':
        if (row.patient_id !== actor.id) return;
        break;
      case 'driver':
      case 'medic':
        if (!isAssignedCrew(actor, row)) return;
        break;
      case 'hospital':
        if (row.hospital_id !== actor.id) return;
        break;
      case 'volunteer': {
        const access = await this.projectVolunteer(actor, row, view);
        if (access === 'hidden') return;
        if (access === 'released') return view;
        break;
      }
    }

    if (actor.role !== 'driver') view.category = row.category;
    if (['patient', 'dispatcher', 'medic'].includes(actor.role)) await this.projectClinical(actor, row, view);
    if (row.crew_status && ['patient', 'dispatcher', 'driver', 'medic'].includes(actor.role)) view.crewStatus = row.crew_status;
    if (row.brigade_id && ['dispatcher', 'driver', 'medic'].includes(actor.role)) view.brigadeId = row.brigade_id;
    if (row.hospital_id && ['dispatcher', 'medic', 'hospital'].includes(actor.role)) view.hospitalId = row.hospital_id;
    if (row.status !== 'closed' && actor.role !== 'hospital' && row.lat !== null && row.lng !== null) {
      view.location = { lat: row.lat, lng: row.lng };
      if (['patient', 'dispatcher', 'medic'].includes(actor.role)) {
        view.responders = await this.responders(row.id);
      } else if (actor.role === 'driver') {
        view.responders = await this.responders(row.id, 'ambulance');
      }
    }
    return view;
  }

  private async responders(id: string, only?: string): Promise<PositionRow[]> {
    const rows = await this.all<PositionRow>(
      'SELECT responder, lat, lng FROM positions WHERE case_id = $1 AND ($2::text IS NULL OR responder = $2) ORDER BY responder',
      id, only ?? null);
    return rows.map(item => ({ responder: item.responder.split(':')[0], lat: item.lat, lng: item.lng }));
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
      if (own.role === 'aed' && own.aed_id) {
        view.volunteer.aedId = own.aed_id;
        const aed = await this.first<{ data: Aed }>("SELECT data FROM facilities WHERE id = $1 AND kind = 'aed'", own.aed_id);
        if (aed) view.volunteer.aed = aed.data;
      }
      if (row.status === 'closed') {
        view.debrief = { thanks: THANKS, wellbeing: own.wellbeing, supportContact: SUPPORT_CONTACT };
      }
      return 'full';
    }
    if (!invitation || row.status === 'closed') return 'hidden';
    if (invitation.status === 'released') {
      view.volunteer = { state: 'released', message: THANKS };
      return 'released';
    }
    if (invitation.status !== 'invited') return 'hidden';
    if (await this.first('SELECT 1 FROM assignments WHERE actor_id = $1 AND active', actor.id)) return 'hidden';
    view.volunteer = { state: 'invited', distanceM, distance: `${distanceM} m` };
    return 'full';
  }

  private async projectClinical(actor: Actor, row: CaseRow, view: CaseView) {
    view.volunteerAlert = Boolean(row.volunteer_alert);
    view.suspectedArrest = row.suspected_arrest;
    if (row.triage_reason) view.triageReason = row.triage_reason;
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
    view.messages = messages.map(item => ({
      id: item.id, from: item.sender_role, presetId: item.preset_id,
      ...(item.number === null ? {} : { number: item.number }), text: item.text, at: item.created_at,
    }));
    const assigned = await this.assignments(row.id);
    const events = await this.all<EventRow>(
      'SELECT actor_id, status, at FROM volunteer_events WHERE case_id = $1 ORDER BY seq', row.id);
    if (actor.role === 'patient') {
      if (assigned.length > 0 && row.status !== 'closed') {
        const reached = new Set<string>(events.map(item => item.status));
        const stage = reached.has('cpr_started') ? 'cpr_started' : reached.has('arrived') ? 'arrived'
          : events.length > 0 ? 'en_route' : 'accepted';
        view.volunteerSupport = { count: assigned.length, stage };
      }
      return;
    }
    view.triage = { conscious: row.conscious, breathing: row.breathing, redFlag: row.red_flag };
    if (row.created_offline_at) view.createdOffline = row.created_offline_at;
    if (actor.role === 'dispatcher' && row.cancel_reason) view.cancelReason = row.cancel_reason;
    view.volunteers = assigned.map(item => {
      const own = events.filter(event => event.actor_id === item.actor_id);
      return {
        ...(actor.role === 'dispatcher' ? { actorId: item.actor_id } : {}),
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
}
