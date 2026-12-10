import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient, QueryResultRow } from 'pg';
import {
  aed, brigade, conflict, crew, forbidden, notFound, volunteerStarts,
  type Actor, type Assignment, type Category, type NewCase, type Point, type Priority, type Status,
} from './model.js';

type Responder = 'ambulance' | Assignment;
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
};
type AssignmentRow = { actor_id: string; role: Assignment };
type PositionRow = Point & { responder: Responder };

function isAssignedCrew(actor: Actor, row: CaseRow): boolean {
  return (actor.role === 'driver' || actor.role === 'medic')
    && actor.id === crew[actor.role] && row.brigade_id === brigade.id;
}

export interface CaseView {
  id: string;
  status: Status;
  priority: Priority;
  createdAt: string;
  updatedAt: string;
  category?: Category;
  volunteerAlert?: boolean;
  location?: Point;
  responders?: PositionRow[];
  brigadeId?: string;
  hospitalId?: string;
  volunteer?: { state: 'invited' } | { state: 'assigned'; assignment: Assignment; aedId?: string };
}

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
    const now = new Date().toISOString();
    await this.run(`
      INSERT INTO cases (
        id, patient_id, idempotency_key, request_hash, category, priority, volunteer_alert,
        lat, lng, status, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'open', $10, $11)
    `, id, actor.id, key, fingerprint, input.category, input.priority, input.volunteerAlert,
      input.location.lat, input.location.lng, now, now);
    await this.audit(actor, id, 'create', now);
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
    let responder: Responder = 'ambulance';
    if (actor.role === 'volunteer') {
      const assignment = (await this.assignments(id)).find(item => item.actor_id === actor.id);
      responder = assignment?.role ?? notFound();
    } else if (!isAssignedCrew(actor, row)) {
      notFound();
    }
    if (row.status === 'closed') conflict('Location sharing has ended for this case.');
    await this.recordPosition(id, responder, point);
    await this.audit(actor, id, 'location');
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
    await this.run("UPDATE cases SET status = 'closed', lat = NULL, lng = NULL WHERE id = $1", id);
    await this.run('DELETE FROM positions WHERE case_id = $1', id);
    await this.run('UPDATE assignments SET active = FALSE WHERE case_id = $1', id);
    await this.audit(actor, id, 'close');
    return this.get(actor, id);
  }

  private async find(id: string): Promise<CaseRow> {
    return (await this.first<CaseRow>('SELECT * FROM cases WHERE id = $1', id)) ?? notFound();
  }

  private assignments(id: string) {
    return this.all<AssignmentRow>('SELECT actor_id, role FROM assignments WHERE case_id = $1', id);
  }

  private async recordPosition(id: string, responder: Responder, point: Point) {
    await this.run(`
      INSERT INTO positions (case_id, responder, lat, lng) VALUES ($1, $2, $3, $4)
      ON CONFLICT(case_id, responder) DO UPDATE SET lat = excluded.lat, lng = excluded.lng
    `, id, responder, point.lat, point.lng);
  }

  private async audit(actor: Actor, id: string, action: string, now = new Date().toISOString()) {
    await this.run('UPDATE cases SET updated_at = $1 WHERE id = $2', now, id);
    await this.run('INSERT INTO audit (case_id, actor_id, action, created_at) VALUES ($1, $2, $3, $4)',
      id, actor.id, action, now,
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
    if (row.brigade_id && ['dispatcher', 'driver', 'medic'].includes(actor.role)) view.brigadeId = row.brigade_id;
    if (row.hospital_id && ['dispatcher', 'medic', 'hospital'].includes(actor.role)) view.hospitalId = row.hospital_id;
    if (row.status !== 'closed' && actor.role !== 'hospital' && row.lat !== null && row.lng !== null) {
      view.location = { lat: row.lat, lng: row.lng };
      if (['patient', 'dispatcher', 'medic'].includes(actor.role)) {
        view.responders = await this.all<PositionRow>(
          'SELECT responder, lat, lng FROM positions WHERE case_id = $1 ORDER BY responder', row.id,
        );
      } else if (actor.role === 'driver') {
        view.responders = await this.all<PositionRow>(
          "SELECT responder, lat, lng FROM positions WHERE case_id = $1 AND responder = 'ambulance'", row.id,
        );
      }
    }
    return view;
  }
}
