import { Pool, type PoolClient } from 'pg';
import { actors, aeds, brigades, hospitals, volunteerFixtures } from './model.js';

export const DEFAULT_DATABASE_URL = 'postgres://altyn:altyn_demo@127.0.0.1:54329/altyn_minut';

const migrations = [
  `
    CREATE TABLE actors (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('patient','volunteer','dispatcher','driver','medic','hospital'))
    );
    CREATE TABLE facilities (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('brigade','hospital','aed')),
      data JSONB NOT NULL
    );
    CREATE TABLE cases (
      id UUID PRIMARY KEY,
      patient_id TEXT NOT NULL REFERENCES actors(id),
      idempotency_key TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('heart','trauma','child','pregnancy','other')),
      priority TEXT NOT NULL CHECK (priority IN ('P1','P2','P3')),
      volunteer_alert BOOLEAN NOT NULL,
      lat DOUBLE PRECISION,
      lng DOUBLE PRECISION,
      status TEXT NOT NULL CHECK (status IN ('open','dispatched','pre_alerted','ready','closed')),
      brigade_id TEXT REFERENCES facilities(id),
      hospital_id TEXT REFERENCES facilities(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(patient_id, idempotency_key)
    );
    CREATE UNIQUE INDEX active_brigade ON cases(brigade_id)
      WHERE status <> 'closed' AND brigade_id IS NOT NULL;
    CREATE TABLE assignments (
      case_id UUID NOT NULL REFERENCES cases(id),
      actor_id TEXT NOT NULL REFERENCES actors(id),
      role TEXT NOT NULL CHECK (role IN ('cpr','aed')),
      active BOOLEAN NOT NULL DEFAULT TRUE,
      PRIMARY KEY(case_id, actor_id),
      UNIQUE(case_id, role)
    );
    CREATE UNIQUE INDEX active_volunteer ON assignments(actor_id) WHERE active;
    CREATE TABLE positions (
      case_id UUID NOT NULL REFERENCES cases(id),
      responder TEXT NOT NULL CHECK (responder IN ('ambulance','cpr','aed')),
      lat DOUBLE PRECISION NOT NULL,
      lng DOUBLE PRECISION NOT NULL,
      PRIMARY KEY(case_id, responder)
    );
    CREATE TABLE audit (
      seq BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      case_id UUID NOT NULL REFERENCES cases(id),
      actor_id TEXT NOT NULL REFERENCES actors(id),
      action TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `,
  // Field operations: server triage, volunteers, messages, crew status, cancel.
  `
    ALTER TABLE cases
      ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app','sms','qr')),
      ADD COLUMN IF NOT EXISTS conscious TEXT CHECK (conscious IN ('yes','no','unknown')),
      ADD COLUMN IF NOT EXISTS breathing TEXT CHECK (breathing IN ('normal','difficult','no','unknown')),
      ADD COLUMN IF NOT EXISTS red_flag TEXT CHECK (red_flag IN ('yes','no','unknown')),
      ADD COLUMN IF NOT EXISTS suspected_arrest BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS triage_reason TEXT,
      ADD COLUMN IF NOT EXISTS cant_speak BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS medical_id_consent BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS worsened_at TEXT,
      ADD COLUMN IF NOT EXISTS created_offline_at TEXT,
      ADD COLUMN IF NOT EXISTS crew_status TEXT CHECK (crew_status IN ('en_route','arrived','handover')),
      ADD COLUMN IF NOT EXISTS cancelled_at TEXT,
      ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
    UPDATE cases SET suspected_arrest = TRUE WHERE volunteer_alert AND NOT suspected_arrest;
    ALTER TABLE audit ADD COLUMN IF NOT EXISTS detail JSONB;
    ALTER TABLE assignments DROP CONSTRAINT IF EXISTS assignments_case_id_role_key;
    ALTER TABLE assignments ADD COLUMN IF NOT EXISTS aed_id TEXT;
    ALTER TABLE assignments ADD COLUMN IF NOT EXISTS wellbeing TEXT CHECK (wellbeing IN ('ok','need_support'));
    ALTER TABLE positions DROP CONSTRAINT IF EXISTS positions_responder_check;
    CREATE TABLE IF NOT EXISTS volunteers (
      actor_id TEXT PRIMARY KEY REFERENCES actors(id),
      lat DOUBLE PRECISION NOT NULL,
      lng DOUBLE PRECISION NOT NULL,
      verified BOOLEAN NOT NULL,
      cert_expires TEXT NOT NULL,
      available BOOLEAN NOT NULL DEFAULT TRUE
    );
    CREATE TABLE IF NOT EXISTS invitations (
      case_id UUID NOT NULL REFERENCES cases(id),
      actor_id TEXT NOT NULL REFERENCES actors(id),
      rank INTEGER NOT NULL,
      distance_m INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','accepted','declined','released')),
      PRIMARY KEY(case_id, actor_id)
    );
    CREATE TABLE IF NOT EXISTS volunteer_events (
      seq BIGINT GENERATED ALWAYS AS IDENTITY,
      case_id UUID NOT NULL REFERENCES cases(id),
      actor_id TEXT NOT NULL REFERENCES actors(id),
      status TEXT NOT NULL CHECK (status IN ('en_route','arrived','cpr_started','aed_picked','aed_arrived')),
      at TEXT NOT NULL,
      PRIMARY KEY(case_id, actor_id, status)
    );
    CREATE TABLE IF NOT EXISTS messages (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      case_id UUID NOT NULL REFERENCES cases(id),
      sender_id TEXT NOT NULL REFERENCES actors(id),
      sender_role TEXT NOT NULL CHECK (sender_role IN ('patient','dispatcher')),
      preset_id TEXT NOT NULL,
      number INTEGER,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `,
  // Dispatch and clinical: dual dispatch, hospital runtime state, vitals, demo history.
  `
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS suspected_arrest BOOLEAN NOT NULL DEFAULT FALSE;
    CREATE TABLE case_brigades (
      case_id UUID NOT NULL REFERENCES cases(id),
      brigade_id TEXT NOT NULL REFERENCES facilities(id),
      is_primary BOOLEAN NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(case_id, brigade_id)
    );
    INSERT INTO case_brigades (case_id, brigade_id, is_primary, created_at)
      SELECT id, brigade_id, TRUE, created_at FROM cases WHERE brigade_id IS NOT NULL;
    -- positions.responder is free text: 'ambulance', 'ambulance2', 'cpr:<actorId>', 'aed:<actorId>'.
    ALTER TABLE positions DROP CONSTRAINT IF EXISTS positions_responder_check;
    ALTER TABLE audit ALTER COLUMN case_id DROP NOT NULL;
    ALTER TABLE audit ADD COLUMN IF NOT EXISTS detail JSONB;
    CREATE TABLE hospital_state (
      hospital_id TEXT PRIMARY KEY REFERENCES facilities(id),
      capabilities JSONB NOT NULL,
      load TEXT NOT NULL CHECK (load IN ('normal','busy','full')),
      updated_at TEXT NOT NULL
    );
    CREATE TABLE vitals (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      case_id UUID NOT NULL REFERENCES cases(id),
      actor_id TEXT NOT NULL REFERENCES actors(id),
      patient_group TEXT CHECK (patient_group IN ('adult','child','pregnant')),
      readings JSONB NOT NULL,
      checklist JSONB,
      notes TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX vitals_case ON vitals(case_id, id);
    CREATE TABLE case_history (
      case_id UUID PRIMARY KEY REFERENCES cases(id),
      demo_id TEXT NOT NULL,
      confirmed_by TEXT NOT NULL REFERENCES actors(id),
      confirmed_at TEXT NOT NULL,
      shared_entry_ids JSONB NOT NULL DEFAULT '[]'
    );
  `,
  // QR Medical ID: consented medical data attached to a case (synthetic demo data only). Revoke deletes the row.
  `
    CREATE TABLE IF NOT EXISTS medical_ids (
      case_id UUID PRIMARY KEY REFERENCES cases(id) ON DELETE CASCADE,
      data JSONB NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('app','qr')),
      updated_at TEXT NOT NULL
    );
  `,
  // Acceptance order of volunteers: the map labels them "Volunteer 1, 2, 3" and lists keep a stable order.
  // Existing rows are numbered in their current physical order.
  `
    ALTER TABLE assignments ADD COLUMN IF NOT EXISTS seq BIGINT GENERATED ALWAYS AS IDENTITY;
  `,
  // Web panel: admin and super admin roles, own PINs (scrypt), disabled accounts, JWT revocation by
  // token_version, runtime settings and the persisted JWT signing secret.
  `
    ALTER TABLE actors DROP CONSTRAINT IF EXISTS actors_role_check;
    ALTER TABLE actors ADD CONSTRAINT actors_role_check CHECK (
      role IN ('patient','volunteer','dispatcher','driver','medic','hospital','admin','superadmin'));
    ALTER TABLE actors
      ADD COLUMN IF NOT EXISTS display_name TEXT,
      ADD COLUMN IF NOT EXISTS pin_hash TEXT,
      ADD COLUMN IF NOT EXISTS disabled BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS fixture BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS created_at TEXT,
      ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS server_secrets (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `,
  // Phone sign-in: a login phone per account and one-time codes (stored only as an HMAC, never in clear).
  `
    ALTER TABLE actors ADD COLUMN IF NOT EXISTS phone TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS actors_phone ON actors(phone) WHERE phone IS NOT NULL;
    CREATE TABLE IF NOT EXISTS login_codes (
      phone TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      sent_in_window INTEGER NOT NULL DEFAULT 0,
      window_start TEXT NOT NULL
    );
  `,
  // Volunteers registered from the mobile app by phone: what kind of responder they are.
  `
    ALTER TABLE volunteers ADD COLUMN IF NOT EXISTS kind TEXT
      CHECK (kind IN ('student','nurse','doctor','village_health_worker'));
  `,
  // Crew takes the patient to hospital: on scene -> transporting -> handover (handover closes the case).
  `
    ALTER TABLE cases DROP CONSTRAINT IF EXISTS cases_crew_status_check;
    ALTER TABLE cases ADD CONSTRAINT cases_crew_status_check
      CHECK (crew_status IN ('en_route','arrived','transporting','handover'));
  `,
  // Volunteer rating: a synthetic past for the demo volunteers (live missions are counted from the cases).
  `
    ALTER TABLE volunteers ADD COLUMN IF NOT EXISTS past_points INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE volunteers ADD COLUMN IF NOT EXISTS past_missions INTEGER NOT NULL DEFAULT 0;
  `,
];

/** Idempotent fixture upsert: changed fixtures reach existing databases. */
export async function seedFixtures(client: PoolClient) {
  for (const actor of actors) {
    // Name and PIN changes made in the panel survive re-seeding; a fixture marked disabled stays disabled.
    await client.query(`
      INSERT INTO actors (id, role, display_name, disabled, fixture) VALUES ($1, $2, $3, $4, TRUE)
      ON CONFLICT (id) DO UPDATE SET role = excluded.role, fixture = TRUE,
        display_name = COALESCE(actors.display_name, excluded.display_name),
        disabled = actors.disabled OR excluded.disabled
    `, [actor.id, actor.role, actor.displayName ?? null, actor.disabled ?? false]);
  }
  const facilities = [
    ...brigades.map(facility => ({ facility, kind: 'brigade' })),
    ...aeds.map(facility => ({ facility, kind: 'aed' })),
    ...hospitals.map(({ id, label, location }) => ({ facility: { id, label, location }, kind: 'hospital' })),
  ];
  for (const { facility, kind } of facilities) {
    await client.query(
      'INSERT INTO facilities VALUES ($1, $2, $3) ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, data = excluded.data',
      [facility.id, kind, JSON.stringify(facility)]);
  }
  for (const volunteer of volunteerFixtures) {
    await client.query(`
      INSERT INTO volunteers (actor_id, lat, lng, verified, cert_expires, past_points, past_missions)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (actor_id) DO UPDATE SET lat = excluded.lat, lng = excluded.lng,
        verified = excluded.verified, cert_expires = excluded.cert_expires,
        past_points = excluded.past_points, past_missions = excluded.past_missions
    `, [volunteer.id, volunteer.lat, volunteer.lng, volunteer.verified, volunteer.certExpires,
      volunteer.pastPoints ?? 0, volunteer.pastMissions ?? 0]);
  }
  // Runtime capability toggles live in hospital_state and are never overwritten here.
  for (const hospital of hospitals) {
    await client.query('INSERT INTO hospital_state VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [hospital.id, JSON.stringify(hospital.capabilities), hospital.load, new Date().toISOString()]);
  }
}

export class Database {
  private readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 10, connectionTimeoutMillis: 5000 });
    this.pool.on('error', () => console.error('An idle PostgreSQL connection was lost.'));
  }

  private async transaction<T>(begin: string, run: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let broken: Error | undefined;
    try {
      await client.query(begin);
      const result = await run(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        broken = new Error('Unable to roll back PostgreSQL transaction.');
      }
      throw error;
    } finally {
      client.release(broken);
    }
  }

  read<T>(run: (client: PoolClient) => Promise<T>) {
    return this.transaction('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', run);
  }

  write<T>(run: (client: PoolClient) => Promise<T>) {
    return this.transaction('BEGIN ISOLATION LEVEL READ COMMITTED', async client => {
      // Serialize demo writes across connections before checking state and assigning slots.
      await client.query('SELECT pg_advisory_xact_lock($1, $2)', [10126, 1]);
      return run(client);
    });
  }

  migrate() {
    return this.write(async client => {
      await client.query('CREATE TABLE IF NOT EXISTS schema_versions (version INTEGER PRIMARY KEY)');
      const { rows } = await client.query<{ version: number }>('SELECT version FROM schema_versions ORDER BY version');
      if (rows.some((row, index) => row.version !== index + 1) || rows.length > migrations.length) {
        throw new Error('Unsupported database schema version.');
      }
      for (let index = rows.length; index < migrations.length; index++) {
        await client.query(migrations[index]);
        await client.query('INSERT INTO schema_versions(version) VALUES ($1)', [index + 1]);
      }
      await seedFixtures(client);
    });
  }

  close() {
    return this.pool.end();
  }
}
