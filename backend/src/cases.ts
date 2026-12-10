import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient, QueryResultRow } from 'pg';
import { DEMO_LABEL, findDemoRecord, searchDemoRecords, type DemoEntry } from './demoHistory.js';
import {
  aed, brigadeOfCrew, brigades, capabilityList, conflict, forbidden, hospitalActorFacility, notFound,
  volunteerStarts,
  type Actor, type Assignment, type Brigade, type Capability, type Category, type Hospital, type Load,
  type NewCase, type Point, type Priority, type Status,
} from './model.js';
import { computeNews2, type News2, type PatientGroup, type Vitals } from './news2.js';
import {
  etaMinutes, readinessFor, recommendBrigades, recommendHospitals, type Readiness,
} from './recommend.js';

type Responder = 'ambulance' | 'ambulance2' | Assignment;
type CaseRow = {
  id: string;
  patient_id: string;
  request_hash: string;
  category: Category;
  priority: Priority;
  volunteer_alert: boolean;
  suspected_arrest: boolean;
  lat: number | null;
  lng: number | null;
  status: Status;
  brigade_id: string | null;
  hospital_id: string | null;
  created_at: string;
  updated_at: string;
};
type AssignmentRow = { actor_id: string; role: Assignment };
type PositionRow = Point & { responder: Responder };
type VitalsRow = {
  patient_group: PatientGroup | null; readings: Vitals; checklist: Record<string, boolean> | null;
  notes: string | null; created_at: string;
};
type CrewLink = { primary: boolean; brigadeId: string };
type HistoryRow ={ demo_id: string; confirmed_at: string; shared_entry_ids: string[] };

export interface VitalsInput {
  vitals: Vitals; patientGroup?: PatientGroup; checklist?: Record<string, boolean>; notes?: string;
}
export interface CapabilityInput { capabilities?: Partial<Record<Capability, boolean>>; load?: Load }

export interface VitalsView {
  current: Vitals;
  patientGroup: PatientGroup;
  updatedAt: string;
  news2: News2;
  history: ({ at: string } & Vitals)[];
}
export interface HistoryView {
  label: string;
  demoId?: string;
  firstName?: string;
  lastName?: string;
  entries: DemoEntry[];
  sharedEntryIds?: string[];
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
  location?: Point;
  responders?: PositionRow[];
  brigadeId?: string;
  brigadeIds?: string[];
  hospitalId?: string;
  hospitalEtaMinutes?: { minutes: number; estimate: true };
  readiness?: Readiness[];
  vitals?: VitalsView;
  priorityReviewSuggested?: boolean;
  callCard?: { checklist: Record<string, boolean>; notes?: string };
  history?: HistoryView;
  volunteer?: { state: 'invited' } | { state: 'assigned'; assignment: Assignment; aedId?: string };
}

const groupFor = (category: Category): PatientGroup => (
  category === 'child' ? 'child' : category === 'pregnancy' ? 'pregnant' : 'adult'
);

export class Cases {
  constructor(private readonly db: PoolClient) {}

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

  private async hospitalList(): Promise<Hospital[]> {
    const rows = await this.all<{ id: string; data: { label: string; location: Point }; capabilities: Capability[] | null; load: Load | null }>(`
      SELECT f.id, f.data, s.capabilities, s.load FROM facilities f
      LEFT JOIN hospital_state s ON s.hospital_id = f.id WHERE f.kind = 'hospital' ORDER BY f.id
    `);
    return rows.map(row => ({
      id: row.id, label: row.data.label, location: row.data.location,
      capabilities: row.capabilities ?? [], load: row.load ?? 'normal',
    }));
  }

  private async busyBrigades(): Promise<Set<string>> {
    const rows = await this.all<{ brigade_id: string }>(`
      SELECT cb.brigade_id FROM case_brigades cb JOIN cases c ON c.id = cb.case_id WHERE c.status <> 'closed'
    `);
    return new Set(rows.map(row => row.brigade_id));
  }

  async roster(actor: Actor) {
    const readFacilities = async (kind: string) => (
      await this.all<{ data: unknown }>('SELECT data FROM facilities WHERE kind = $1 ORDER BY id', kind)
    ).map(row => row.data);
    let brigadeList: unknown[] = [];
    if (actor.role === 'dispatcher') {
      const busy = await this.busyBrigades();
      brigadeList = (await readFacilities('brigade')).map(item => {
        const { id } = item as Brigade;
        return { ...(item as Brigade), availability: busy.has(id) ? 'busy' : 'free' };
      });
    }
    let hospitalList: Hospital[] = [];
    if (['dispatcher', 'medic'].includes(actor.role)) hospitalList = await this.hospitalList();
    else if (actor.role === 'hospital') {
      hospitalList = (await this.hospitalList()).filter(item => item.id === hospitalActorFacility[actor.id]);
    }
    return {
      brigades: brigadeList,
      hospitals: hospitalList,
      aeds: ['dispatcher', 'volunteer'].includes(actor.role) ? await readFacilities('aed') : [],
    };
  }

  async setCapabilities(actor: Actor, input: CapabilityInput): Promise<Hospital> {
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
    const now = new Date().toISOString();
    await this.run(`
      INSERT INTO hospital_state (hospital_id, capabilities, load, updated_at) VALUES ($1, $2, $3, $4)
      ON CONFLICT (hospital_id) DO UPDATE SET capabilities = excluded.capabilities,
        load = excluded.load, updated_at = excluded.updated_at
    `, facilityId, JSON.stringify(capabilities), load, now);
    await this.audit(actor, null, 'capabilities', { capabilities, load }, now);
    return { ...current, capabilities, load };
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
    const now = new Date().toISOString();
    await this.run(`
      INSERT INTO cases (
        id, patient_id, idempotency_key, request_hash, category, priority, volunteer_alert,
        lat, lng, status, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'open', $10, $11)
    `, id, actor.id, key, fingerprint, input.category, input.priority, input.volunteerAlert,
      input.location.lat, input.location.lng, now, now);
    await this.audit(actor, id, 'create', undefined, now);
    return { created: true, item: await this.get(actor, id) };
  }

  async accept(actor: Actor, id: string): Promise<CaseView> {
    if (actor.role !== 'volunteer') forbidden();
    const row = await this.find(id);
    const assignments = await this.assignments(id);
    const current = assignments.find(item => item.actor_id === actor.id);
    if (current) return this.get(actor, id);
    if (!row.volunteer_alert || !Object.hasOwn(volunteerStarts, actor.id) || row.status === 'closed') notFound();
    if (assignments.length >= 2) conflict('The two volunteer assignments are filled.');
    const busy = await this.first('SELECT 1 FROM assignments WHERE actor_id = $1 AND active', actor.id);
    if (busy) conflict('This volunteer already has an active assignment.');
    const role = assignments.length === 0 ? 'cpr' : 'aed';
    await this.run('INSERT INTO assignments (case_id, actor_id, role) VALUES ($1, $2, $3)', id, actor.id, role);
    await this.recordPosition(id, role, volunteerStarts[actor.id]);
    await this.audit(actor, id, 'accept');
    return this.get(actor, id);
  }

  async recommendation(actor: Actor, id: string) {
    if (actor.role !== 'dispatcher') forbidden();
    const row = await this.find(id);
    if (row.status === 'closed' || row.lat === null || row.lng === null) conflict('This case is closed.');
    const taken = await this.busyBrigades();
    return recommendBrigades({
      category: row.category, priority: row.priority, suspectedArrest: row.suspected_arrest,
      location: { lat: row.lat, lng: row.lng },
      freeBrigades: brigades.filter(item => !taken.has(item.id)),
    });
  }

  async hospitalRecommendation(actor: Actor, id: string) {
    const row = await this.find(id);
    if (actor.role === 'medic') await this.primaryMedic(actor, id);
    else if (actor.role !== 'dispatcher') forbidden();
    if (row.status === 'closed' || row.lat === null || row.lng === null) conflict('This case is closed.');
    return recommendHospitals({
      category: row.category, priority: row.priority, suspectedArrest: row.suspected_arrest,
      location: { lat: row.lat, lng: row.lng }, hospitals: await this.hospitalList(),
    });
  }

  async dispatch(actor: Actor, id: string, brigadeId: string): Promise<CaseView> {
    if (actor.role !== 'dispatcher') forbidden();
    const row = await this.find(id);
    if (row.status !== 'open' && row.status !== 'dispatched') {
      conflict('Only an open or dispatched case can be dispatched.');
    }
    const chosen = brigades.find(item => item.id === brigadeId) ?? notFound();
    const sent = await this.all<{ brigade_id: string }>('SELECT brigade_id FROM case_brigades WHERE case_id = $1', id);
    if (sent.some(item => item.brigade_id === brigadeId)) conflict('This brigade is already dispatched to the case.');
    if (sent.length >= 2) conflict('At most two brigades can be dispatched to one case.');
    if ((await this.busyBrigades()).has(brigadeId)) conflict('This brigade already has an active case.');
    const primary = sent.length === 0;
    const now = new Date().toISOString();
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
    let responder: Responder = 'ambulance';
    if (actor.role === 'volunteer') {
      const assignment = (await this.assignments(id)).find(item => item.actor_id === actor.id);
      responder = assignment?.role ?? notFound();
    } else {
      const link = await this.crewLink(actor, id) ?? notFound();
      responder = link.primary ? 'ambulance' : 'ambulance2';
    }
    if (row.status === 'closed') conflict('Location sharing has ended for this case.');
    await this.recordPosition(id, responder, point);
    await this.audit(actor, id, 'location');
    return this.get(actor, id);
  }

  async preAlert(actor: Actor, id: string, hospitalId: string): Promise<CaseView> {
    if (actor.role !== 'medic') forbidden();
    const row = await this.find(id);
    await this.primaryMedic(actor, id);
    if (!['dispatched', 'pre_alerted', 'ready'].includes(row.status)) {
      conflict('Only a dispatched case can be pre-alerted.');
    }
    if (!await this.first("SELECT 1 FROM facilities WHERE id = $1 AND kind = 'hospital'", hospitalId)) notFound();
    if (row.hospital_id === hospitalId) conflict('This hospital is already pre-alerted.');
    await this.run("UPDATE cases SET hospital_id = $1, status = 'pre_alerted' WHERE id = $2", hospitalId, id);
    if (row.hospital_id) await this.audit(actor, id, 'pre_alert_retarget', { from: row.hospital_id, to: hospitalId });
    else await this.audit(actor, id, 'pre_alert');
    return this.get(actor, id);
  }

  async ready(actor: Actor, id: string): Promise<CaseView> {
    if (actor.role !== 'hospital') forbidden();
    const row = await this.find(id);
    if (!row.hospital_id || row.hospital_id !== hospitalActorFacility[actor.id]) notFound();
    if (row.status !== 'pre_alerted') conflict('Only a pre-alerted case can be marked ready.');
    await this.run("UPDATE cases SET status = 'ready' WHERE id = $1", id);
    await this.audit(actor, id, 'ready');
    return this.get(actor, id);
  }

  async close(actor: Actor, id: string): Promise<CaseView> {
    if (actor.role !== 'dispatcher') forbidden();
    const row = await this.find(id);
    if (row.status !== 'ready') conflict('Only a ready case can be closed.');
    await this.run("UPDATE cases SET status = 'closed', lat = NULL, lng = NULL WHERE id = $1", id);
    await this.run('DELETE FROM positions WHERE case_id = $1', id);
    await this.run('UPDATE assignments SET active = FALSE WHERE case_id = $1', id);
    await this.audit(actor, id, 'close');
    return this.get(actor, id);
  }

  async setPriority(actor: Actor, id: string, priority: Priority, reason: string): Promise<CaseView> {
    if (actor.role !== 'dispatcher') forbidden();
    const row = await this.find(id);
    if (row.status === 'closed') conflict('A closed case cannot be changed.');
    if (row.priority === priority) conflict('The case already has this priority.');
    await this.run('UPDATE cases SET priority = $1 WHERE id = $2', priority, id);
    await this.audit(actor, id, 'priority_override', { from: row.priority, to: priority, reason });
    return this.get(actor, id);
  }

  async addVitals(actor: Actor, id: string, input: VitalsInput): Promise<CaseView> {
    if (actor.role !== 'medic') forbidden();
    const row = await this.find(id);
    await this.primaryMedic(actor, id);
    if (row.status === 'closed') conflict('A closed case cannot be changed.');
    const now = new Date().toISOString();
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
    const base = { label: DEMO_LABEL, matchCount: matches.length };
    if (matches.length === 0) {
      return { ...base, result: 'none' as const, candidates: [], message: 'No demo record found. Continue the call card.' };
    }
    if (matches.length > 1) {
      return {
        ...base, result: 'several' as const, candidates: [],
        message: 'Several patients share this name. Ask for the demo patient ID before opening any history.',
      };
    }
    const [match] = matches;
    return {
      ...base, result: 'single' as const,
      candidates: [{ demoId: match.demoId, firstName: match.firstName, lastName: match.lastName }],
      message: 'Confirm the demo patient ID and record consent to open the history.',
    };
  }

  async confirmHistory(actor: Actor, id: string, demoId: string): Promise<HistoryView> {
    await this.historyAccess(actor, id);
    const record = findDemoRecord(demoId);
    if (!record) notFound();
    const now = new Date().toISOString();
    await this.run(`
      INSERT INTO case_history (case_id, demo_id, confirmed_by, confirmed_at, shared_entry_ids)
      VALUES ($1, $2, $3, $4, '[]')
      ON CONFLICT (case_id) DO UPDATE SET demo_id = excluded.demo_id, confirmed_by = excluded.confirmed_by,
        confirmed_at = excluded.confirmed_at, shared_entry_ids = '[]'
    `, id, record.demoId, actor.id, now);
    await this.audit(actor, id, 'history_confirm', { demoId: record.demoId, consent: true }, now);
    return { label: DEMO_LABEL, demoId: record.demoId, firstName: record.firstName, lastName: record.lastName,
      entries: record.entries, sharedEntryIds: [] };
  }

  async shareHistory(actor: Actor, id: string, entryIds: string[]): Promise<CaseView> {
    await this.historyAccess(actor, id);
    const confirmed = await this.first<HistoryRow>('SELECT * FROM case_history WHERE case_id = $1', id);
    if (!confirmed) conflict('Confirm a demo patient before sharing history.');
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
    if (row.status === 'closed') conflict('A closed case cannot be changed.');
    const hospital = (await this.hospitalList()).find(item => item.id === row.hospital_id)
      ?? conflict('Select a hospital before notifying family.');
    await this.audit(actor, id, 'family_notification', { hospitalId: hospital.id, consent: true });
    return {
      hospitalName: hospital.label,
      smsText: `Altyn Minut: your relative is being taken to ${hospital.label}. `
        + 'Please go to the hospital reception. This is an automatic message without medical details.',
      note: 'Opens a pre-filled SMS; the sender taps send.',
    };
  }

  private async historyAccess(actor: Actor, id: string) {
    if (actor.role !== 'medic') forbidden();
    const row = await this.find(id);
    await this.primaryMedic(actor, id);
    if (row.status === 'closed') conflict('A closed case cannot be changed.');
  }

  private async find(id: string): Promise<CaseRow> {
    return (await this.first<CaseRow>('SELECT * FROM cases WHERE id = $1', id)) ?? notFound();
  }

  private assignments(id: string) {
    return this.all<AssignmentRow>('SELECT actor_id, role FROM assignments WHERE case_id = $1', id);
  }

  /** Crew authorization: the actor's brigade (from the brigade -> crew mapping) must be linked to the case. */
  private async crewLink(actor: Actor, id: string): Promise<CrewLink | undefined> {
    const brigadeId = brigadeOfCrew(actor);
    if (!brigadeId) return;
    const link = await this.first<{ is_primary: boolean }>(
      'SELECT is_primary FROM case_brigades WHERE case_id = $1 AND brigade_id = $2', id, brigadeId,
    );
    return link && { primary: link.is_primary, brigadeId };
  }

  private async primaryMedic(actor: Actor, id: string) {
    const link = await this.crewLink(actor, id);
    if (actor.role !== 'medic' || !link?.primary) notFound();
  }

  private async recordPosition(id: string, responder: Responder, point: Point) {
    await this.run(`
      INSERT INTO positions (case_id, responder, lat, lng) VALUES ($1, $2, $3, $4)
      ON CONFLICT(case_id, responder) DO UPDATE SET lat = excluded.lat, lng = excluded.lng
    `, id, responder, point.lat, point.lng);
  }

  private async audit(
    actor: Actor, id: string | null, action: string, detail?: unknown, now = new Date().toISOString(),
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
      news2: computeNews2(current, patientGroup),
      history: entries.filter(item => Object.keys(item.readings).length > 0)
        .map(item => ({ at: item.created_at, ...item.readings })),
    };
    return { vitals, callCard: { checklist, notes } };
  }

  private async project(actor: Actor, row: CaseRow): Promise<CaseView | undefined> {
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
        const assignments = await this.assignments(row.id);
        const own = assignments.find(item => item.actor_id === actor.id);
        if (own) {
          view.volunteer = { state: 'assigned', assignment: own.role };
          if (own.role === 'aed') view.volunteer.aedId = aed.id;
        } else if (Object.hasOwn(volunteerStarts, actor.id)
            && row.volunteer_alert && row.status !== 'closed' && assignments.length < 2) {
          const busy = await this.first('SELECT 1 FROM assignments WHERE actor_id = $1 AND active', actor.id);
          if (busy) return;
          view.volunteer = { state: 'invited' };
        } else {
          return;
        }
        break;
      }
    }

    if (actor.role !== 'driver') view.category = row.category;
    if (['patient', 'dispatcher', 'medic'].includes(actor.role)) view.volunteerAlert = Boolean(row.volunteer_alert);
    if (actor.role === 'driver' && link) view.brigadeId = link.brigadeId;
    else if (row.brigade_id && ['dispatcher', 'medic'].includes(actor.role)) view.brigadeId = row.brigade_id;
    if (['dispatcher', 'medic'].includes(actor.role) && row.brigade_id) {
      view.brigadeIds = (await this.all<{ brigade_id: string }>(
        'SELECT brigade_id FROM case_brigades WHERE case_id = $1 ORDER BY is_primary DESC, brigade_id', row.id,
      )).map(item => item.brigade_id);
    }
    if (row.hospital_id && ['dispatcher', 'medic', 'hospital'].includes(actor.role)) view.hospitalId = row.hospital_id;
    if (row.status !== 'closed' && actor.role !== 'hospital' && row.lat !== null && row.lng !== null) {
      view.location = { lat: row.lat, lng: row.lng };
      if (['patient', 'dispatcher', 'medic'].includes(actor.role)) {
        view.responders = await this.all<PositionRow>(
          'SELECT responder, lat, lng FROM positions WHERE case_id = $1 ORDER BY responder', row.id,
        );
      } else if (actor.role === 'driver') {
        view.responders = await this.all<PositionRow>(
          'SELECT responder, lat, lng FROM positions WHERE case_id = $1 AND responder = $2',
          row.id, link?.primary === false ? 'ambulance2' : 'ambulance',
        );
      }
    }
    if (['dispatcher', 'medic', 'hospital'].includes(actor.role)) await this.addClinical(actor, row, view);
    return view;
  }

  /** Clinical slice for dispatcher, assigned medic and the pre-alerted hospital only. */
  private async addClinical(actor: Actor, row: CaseRow, view: CaseView) {
    view.suspectedArrest = Boolean(row.suspected_arrest);
    const clinical = await this.vitalsFor(row);
    if (clinical) view.vitals = clinical.vitals;
    if (actor.role === 'medic' && clinical) view.callCard = clinical.callCard;
    if (actor.role === 'dispatcher') {
      view.priorityReviewSuggested = Boolean(
        view.vitals?.news2.applicable && view.vitals.news2.risk === 'high' && row.priority !== 'P1',
      );
    }
    if (row.hospital_id) {
      view.readiness = readinessFor(row.category, row.suspected_arrest, row.priority);
      const ambulance = row.status === 'closed' ? undefined : await this.first<Point>(
        "SELECT lat, lng FROM positions WHERE case_id = $1 AND responder = 'ambulance'", row.id,
      );
      const hospital = (await this.hospitalList()).find(item => item.id === row.hospital_id);
      if (ambulance && hospital) {
        view.hospitalEtaMinutes = {
          minutes: Math.round(etaMinutes(ambulance, hospital.location, row.priority)), estimate: true,
        };
      }
    }
    const confirmed = await this.first<HistoryRow>('SELECT * FROM case_history WHERE case_id = $1', row.id);
    const record = confirmed && findDemoRecord(confirmed.demo_id);
    if (!confirmed || !record) return;
    if (actor.role === 'medic') {
      view.history = {
        label: DEMO_LABEL, demoId: record.demoId, firstName: record.firstName, lastName: record.lastName,
        entries: record.entries, sharedEntryIds: confirmed.shared_entry_ids,
      };
    } else if (actor.role === 'hospital') {
      const entries = record.entries.filter(item => confirmed.shared_entry_ids.includes(item.id));
      if (entries.length > 0) view.history = { label: DEMO_LABEL, entries };
    }
  }
}
