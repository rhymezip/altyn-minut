import { Pool, type PoolClient } from 'pg';
import { actors, aed, brigade, hospitals } from './model.js';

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
];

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
      for (const actor of actors) {
        await client.query('INSERT INTO actors VALUES ($1, $2) ON CONFLICT DO NOTHING', [actor.id, actor.role]);
      }
      const facilities = [
        { facility: brigade, kind: 'brigade' },
        { facility: aed, kind: 'aed' },
        ...hospitals.map(facility => ({ facility, kind: 'hospital' })),
      ];
      for (const { facility, kind } of facilities) {
        await client.query('INSERT INTO facilities VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
          [facility.id, kind, JSON.stringify(facility)]);
      }
    });
  }

  close() {
    return this.pool.end();
  }
}
