import { ratings } from './rating.js';
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import type { PoolClient, QueryResultRow } from 'pg';
import { localDate } from './geo.js';
import { t, type Lang, type MessageKey, type Params } from './i18n/index.js';
import { apiError, forbidden, notFound, roles, type Actor, type Role } from './model.js';
import { DEFAULT_SMS_NUMBER } from './sms.js';

/**
 * Administration for the web panel: accounts and PINs (super admin), runtime settings (super admin),
 * volunteer verification (admin and super admin) and an operations overview. Synthetic demo data only.
 */

/** Shared demo PIN of every account that has no own PIN (fixtures). */
export const DEMO_PIN = '2026';
/** Roles that see the whole operation read-only (dispatcher-level case views, analytics, audit). */
export const oversightRoles = ['admin', 'superadmin'] as const;
/** Roles a super admin can create from the panel. Crew and hospital accounts are bound to fixtures. */
export const creatableRoles = ['admin', 'superadmin', 'dispatcher'] as const satisfies readonly Role[];
export type CreatableRole = typeof creatableRoles[number];

export const isOversight = (actor: Actor) => (oversightRoles as readonly Role[]).includes(actor.role);
export const isSuperadmin = (actor: Actor) => actor.role === 'superadmin';

const ACCOUNT_ID = /^[a-z][a-z0-9-]{2,31}$/;
const PIN = /^[0-9]{4,12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PHONE = /^\+?[0-9]{2,15}$/;
const LOGIN_PHONE = /^\+?[0-9]{6,15}$/;

/** Login phone number: spaces, dashes, dots and brackets are dropped; 6-15 digits with an optional leading +. */
export function normalizePhone(value: unknown): string {
  const phone = typeof value === 'string' ? value.replace(/[\s\-().]/g, '') : '';
  if (!LOGIN_PHONE.test(phone)) invalid('error.phone_format');
  return phone;
}

function invalid(key: MessageKey, params?: Params): never {
  throw apiError(400, 'INVALID_REQUEST', key, params);
}

function scrypt(pin: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(pin, salt, 32, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

/** `scrypt$<salt>$<key>` (base64url). The PIN itself is never stored. */
export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64url')}$${(await scrypt(pin, salt)).toString('base64url')}`;
}

/** Constant-time check against the stored hash, or the shared demo PIN when the account has none. */
export async function verifyPin(pin: string, stored: string | null): Promise<boolean> {
  if (stored === null) {
    const left = Buffer.from(pin);
    const right = Buffer.from(DEMO_PIN);
    return left.length === right.length && timingSafeEqual(left, right);
  }
  const [scheme, salt, key] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64url');
  const actual = await scrypt(pin, Buffer.from(salt, 'base64url'));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function validPinFormat(pin: unknown): pin is string {
  return typeof pin === 'string' && PIN.test(pin);
}

export interface Settings {
  /** Movement simulator may be started from the panel / stage console. */
  simulationEnabled: boolean;
  /** POST /api/demo/reset is allowed (dispatcher and super admin). */
  demoResetEnabled: boolean;
  /** Ambulance number shown in the offline SMS fallback (Turkmenistan: 03). */
  smsNumber: string;
}
const settingKeys = ['simulationEnabled', 'demoResetEnabled', 'smsNumber'] as const;

/** Environment switches that force a feature off regardless of the stored setting. */
function locks() {
  return {
    simulationEnabled: process.env.DEMO_SIMULATION === '0',
    demoResetEnabled: process.env.DEMO_RESET === '0',
  };
}

function defaults(): Settings {
  return { simulationEnabled: true, demoResetEnabled: true, smsNumber: process.env.EMS_SMS_NUMBER || DEFAULT_SMS_NUMBER };
}

export interface AccountRow {
  id: string; role: Role; display_name: string | null; pin_hash: string | null; disabled: boolean;
  fixture: boolean; created_at: string | null; token_version: number; phone: string | null;
}

export interface SettingsPatch { simulationEnabled?: boolean; demoResetEnabled?: boolean; smsNumber?: string }
export interface AccountInput { id: string; role: CreatableRole; displayName?: string; pin: string; phone?: string }
export interface AccountPatch { displayName?: string | null; pin?: string; disabled?: boolean; phone?: string | null }
export interface VolunteerPatch { verified?: boolean; certExpires?: string; available?: boolean }
export const volunteerKinds = ['student', 'nurse', 'doctor', 'village_health_worker'] as const;
export type VolunteerKind = typeof volunteerKinds[number];
/** First phone sign-in of a volunteer (mobile registration): what the app collected on the form. */
export interface VolunteerRegistration {
  displayName?: string; kind: VolunteerKind; certExpires: string; location: { lat: number; lng: number };
}

function certDate(value: unknown): string {
  if (typeof value !== 'string' || !DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    invalid('error.cert_date');
  }
  return value;
}

function latLng(value: unknown): { lat: number; lng: number } {
  const point = value as { lat?: unknown; lng?: unknown } | null;
  if (point === null || typeof point !== 'object' || Array.isArray(point)
    || Object.keys(point).some(key => key !== 'lat' && key !== 'lng')
    || typeof point.lat !== 'number' || !Number.isFinite(point.lat) || Math.abs(point.lat) > 90
    || typeof point.lng !== 'number' || !Number.isFinite(point.lng) || Math.abs(point.lng) > 180) {
    invalid('error.bad_coordinates');
  }
  return { lat: point.lat as number, lng: point.lng as number };
}

export function parseVolunteerRegistration(value: unknown): VolunteerRegistration {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid('error.expected_object');
  const data = value as Record<string, unknown>;
  if (Object.keys(data).some(key => !['role', 'displayName', 'kind', 'certExpires', 'location'].includes(key))) invalid('error.unexpected_field');
  if (data.role !== 'volunteer') invalid('error.register_role');
  const kind = volunteerKinds.find(item => item === data.kind) ?? invalid('error.choice', { field: 'kind', allowed: volunteerKinds.join(', ') });
  const name = data.displayName === undefined ? undefined : displayName(data.displayName) ?? undefined;
  return { kind, certExpires: certDate(data.certExpires), location: latLng(data.location), ...(name ? { displayName: name } : {}) };
}

/** POST /api/volunteers/me: the volunteer's standby position and "available now" switch from the app. */
export function parseVolunteerSelf(data: Record<string, unknown>): { location?: { lat: number; lng: number }; available?: boolean } {
  if (Object.keys(data).some(key => key !== 'location' && key !== 'available')) invalid('error.unexpected_field');
  const result: { location?: { lat: number; lng: number }; available?: boolean } = {};
  if (data.location !== undefined) result.location = latLng(data.location);
  if (data.available !== undefined) {
    if (typeof data.available !== 'boolean') invalid('error.boolean', { field: 'available' });
    result.available = data.available;
  }
  if (Object.keys(result).length === 0) invalid('error.nothing_to_change');
  return result;
}

export function parseSettingsPatch(data: Record<string, unknown>): SettingsPatch {
  if (Object.keys(data).some(key => !(settingKeys as readonly string[]).includes(key))) invalid('error.unexpected_field');
  const patch: SettingsPatch = {};
  for (const key of ['simulationEnabled', 'demoResetEnabled'] as const) {
    if (data[key] === undefined) continue;
    if (typeof data[key] !== 'boolean') invalid('error.boolean', { field: key });
    patch[key] = data[key];
  }
  if (data.smsNumber !== undefined) {
    if (typeof data.smsNumber !== 'string' || !PHONE.test(data.smsNumber)) invalid('error.sms_number');
    patch.smsNumber = data.smsNumber;
  }
  if (Object.keys(patch).length === 0) invalid('error.nothing_to_change');
  return patch;
}

function displayName(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > 60) invalid('error.display_name');
  return value.trim();
}

export function parseAccountInput(data: Record<string, unknown>): AccountInput {
  if (Object.keys(data).some(key => !['id', 'role', 'displayName', 'pin', 'phone'].includes(key))) invalid('error.unexpected_field');
  if (typeof data.id !== 'string' || !ACCOUNT_ID.test(data.id)) invalid('error.account_id');
  const role = creatableRoles.find(item => item === data.role) ?? invalid('error.account_role', { allowed: creatableRoles.join(', ') });
  if (!validPinFormat(data.pin)) invalid('error.pin_format');
  const name = data.displayName === undefined ? undefined : displayName(data.displayName) ?? undefined;
  const phone = data.phone === undefined ? undefined : normalizePhone(data.phone);
  return { id: data.id, role, pin: data.pin, ...(name ? { displayName: name } : {}), ...(phone ? { phone } : {}) };
}

export function parseAccountPatch(data: Record<string, unknown>): AccountPatch {
  if (Object.keys(data).some(key => !['displayName', 'pin', 'disabled', 'phone'].includes(key))) invalid('error.unexpected_field');
  const patch: AccountPatch = {};
  if (data.phone !== undefined) patch.phone = data.phone === null ? null : normalizePhone(data.phone);
  if (data.displayName !== undefined) patch.displayName = displayName(data.displayName);
  if (data.pin !== undefined) {
    if (!validPinFormat(data.pin)) invalid('error.pin_format');
    patch.pin = data.pin;
  }
  if (data.disabled !== undefined) {
    if (typeof data.disabled !== 'boolean') invalid('error.boolean', { field: 'disabled' });
    patch.disabled = data.disabled;
  }
  if (Object.keys(patch).length === 0) invalid('error.nothing_to_change');
  return patch;
}

export function parseVolunteerPatch(data: Record<string, unknown>): VolunteerPatch {
  if (Object.keys(data).some(key => !['verified', 'certExpires', 'available'].includes(key))) invalid('error.unexpected_field');
  const patch: VolunteerPatch = {};
  for (const key of ['verified', 'available'] as const) {
    if (data[key] === undefined) continue;
    if (typeof data[key] !== 'boolean') invalid('error.boolean', { field: key });
    patch[key] = data[key];
  }
  if (data.certExpires !== undefined) {
    const value = data.certExpires;
    if (typeof value !== 'string' || !DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))
      || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
      invalid('error.cert_date');
    }
    patch.certExpires = value;
  }
  if (Object.keys(patch).length === 0) invalid('error.nothing_to_change');
  return patch;
}

export class Admin {
  constructor(
    private readonly db: PoolClient, private readonly lang: Lang, private readonly clock: () => Date = () => new Date(),
  ) {}

  private async all<T extends QueryResultRow>(sql: string, ...params: unknown[]): Promise<T[]> {
    return (await this.db.query<T>(sql, params)).rows;
  }

  private async first<T extends QueryResultRow>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    return (await this.all<T>(sql, ...params))[0];
  }

  private async audit(actor: Actor, action: string, detail: unknown, now: string) {
    await this.db.query('INSERT INTO audit (case_id, actor_id, action, created_at, detail) VALUES (NULL, $1, $2, $3, $4)',
      [actor.id, action, now, JSON.stringify(detail)]);
  }

  /** Login lookup: the account with its PIN hash and disabled flag. */
  account(id: string) {
    return this.first<AccountRow>('SELECT * FROM actors WHERE id = $1', id);
  }

  /** Stored settings over the defaults; an environment lock forces a feature off. */
  async settings() {
    const rows = await this.all<{ key: string; value: unknown }>('SELECT key, value FROM settings');
    const stored = Object.fromEntries(rows.map(row => [row.key, row.value])) as Partial<Settings>;
    const merged: Settings = { ...defaults(), ...stored };
    const locked = locks();
    return {
      ...merged,
      simulationEnabled: merged.simulationEnabled && !locked.simulationEnabled,
      demoResetEnabled: merged.demoResetEnabled && !locked.demoResetEnabled,
      locked,
    };
  }

  async updateSettings(actor: Actor, patch: SettingsPatch) {
    if (!isSuperadmin(actor)) forbidden();
    const now = this.clock().toISOString();
    for (const [key, value] of Object.entries(patch)) {
      await this.db.query(`
        INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, $3)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `, [key, JSON.stringify(value), now]);
    }
    await this.audit(actor, 'settings', patch, now);
    return this.settings();
  }

  async accounts(actor: Actor, liveConnections: (id: string) => number) {
    if (!isSuperadmin(actor)) forbidden();
    const rows = await this.all<AccountRow>('SELECT * FROM actors');
    const order = (role: Role) => roles.indexOf(role);
    return {
      roles: roles.map(role => ({ role, label: t(`role.${role}`, {}, this.lang) })),
      creatableRoles,
      accounts: rows
        .sort((a, b) => order(a.role) - order(b.role) || a.id.localeCompare(b.id, 'en', { numeric: true }))
        .map(row => this.accountView(row, liveConnections(row.id))),
    };
  }

  /** `liveConnections`: open WebSocket subscriptions (JWT sessions themselves are stateless). */
  private accountView(row: AccountRow, liveConnections: number) {
    return {
      id: row.id, role: row.role, roleLabel: t(`role.${row.role}`, {}, this.lang),
      displayName: row.display_name, disabled: row.disabled, fixture: row.fixture,
      ownPin: row.pin_hash !== null, createdAt: row.created_at, liveConnections, phone: row.phone,
    };
  }

  /** The account a verified phone number signs in to. */
  accountByPhone(phone: string) {
    return this.first<AccountRow>('SELECT * FROM actors WHERE phone = $1', phone);
  }

  /** First sign-in with a new phone number: a caller (patient) account bound to that number. */
  async createPhoneAccount(phone: string): Promise<AccountRow> {
    const now = this.clock().toISOString();
    const id = `p-${randomBytes(4).toString('hex')}`;
    await this.db.query(`
      INSERT INTO actors (id, role, display_name, pin_hash, disabled, fixture, created_at, phone)
      VALUES ($1, 'patient', NULL, NULL, FALSE, FALSE, $2, $3)
    `, [id, now, phone]);
    await this.db.query('INSERT INTO audit (case_id, actor_id, action, created_at, detail) VALUES (NULL, $1, $2, $3, $4)',
      [id, 'account_create_phone', now, JSON.stringify({ id, role: 'patient' })]);
    return (await this.account(id))!;
  }

  /**
   * First phone sign-in from the mobile volunteer form: a volunteer account bound to the verified number. The phone
   * check stands in for identity in the demo; the certificate date decides alerts like for every volunteer.
   */
  async createPhoneVolunteer(phone: string, registration: VolunteerRegistration): Promise<AccountRow> {
    const now = this.clock().toISOString();
    const id = `v-${randomBytes(4).toString('hex')}`;
    await this.db.query(`
      INSERT INTO actors (id, role, display_name, pin_hash, disabled, fixture, created_at, phone)
      VALUES ($1, 'volunteer', $2, NULL, FALSE, FALSE, $3, $4)
    `, [id, registration.displayName ?? null, now, phone]);
    await this.db.query(`
      INSERT INTO volunteers (actor_id, lat, lng, verified, cert_expires, available, kind) VALUES ($1, $2, $3, TRUE, $4, TRUE, $5)
    `, [id, registration.location.lat, registration.location.lng, registration.certExpires, registration.kind]);
    await this.db.query('INSERT INTO audit (case_id, actor_id, action, created_at, detail) VALUES (NULL, $1, $2, $3, $4)',
      [id, 'account_create_phone', now, JSON.stringify({ id, role: 'volunteer', kind: registration.kind })]);
    return (await this.account(id))!;
  }

  /** A volunteer updates their own standby position and availability (used for the next alerts). */
  async updateOwnVolunteer(actor: Actor, patch: { location?: { lat: number; lng: number }; available?: boolean }) {
    if (actor.role !== 'volunteer') forbidden();
    if (!await this.first('SELECT 1 FROM volunteers WHERE actor_id = $1', actor.id)) notFound();
    if (patch.location) {
      await this.db.query('UPDATE volunteers SET lat = $1, lng = $2 WHERE actor_id = $3', [patch.location.lat, patch.location.lng, actor.id]);
    }
    if (patch.available !== undefined) await this.db.query('UPDATE volunteers SET available = $1 WHERE actor_id = $2', [patch.available, actor.id]);
    const row = await this.first<{ lat: number; lng: number; available: boolean; verified: boolean; cert_expires: string; kind: string | null }>(
      'SELECT lat, lng, available, verified, cert_expires, kind FROM volunteers WHERE actor_id = $1', actor.id);
    const today = localDate(this.clock());
    const rating = (await ratings(this.db, this.lang)).find(item => item.id === actor.id);
    return {
      ...(rating ? { rating } : {}),
      id: actor.id, location: { lat: row!.lat, lng: row!.lng }, available: row!.available, verified: row!.verified,
      certExpires: row!.cert_expires, certValid: row!.cert_expires >= today, kind: row!.kind,
      alertable: row!.available && row!.verified && row!.cert_expires >= today,
    };
  }

  private async phoneFree(phone: string, except?: string) {
    const owner = await this.accountByPhone(phone);
    if (owner && owner.id !== except) throw apiError(409, 'CONFLICT', 'error.phone_taken');
  }

  async createAccount(actor: Actor, input: AccountInput) {
    if (!isSuperadmin(actor)) forbidden();
    if (await this.account(input.id)) throw apiError(409, 'CONFLICT', 'error.account_exists');
    if (input.phone) await this.phoneFree(input.phone);
    const now = this.clock().toISOString();
    await this.db.query(`
      INSERT INTO actors (id, role, display_name, pin_hash, disabled, fixture, created_at, phone)
      VALUES ($1, $2, $3, $4, FALSE, FALSE, $5, $6)
    `, [input.id, input.role, input.displayName ?? null, await hashPin(input.pin), now, input.phone ?? null]);
    await this.audit(actor, 'account_create', { id: input.id, role: input.role }, now);
    return this.accountView((await this.account(input.id))!, 0);
  }

  async updateAccount(actor: Actor, id: string, patch: AccountPatch, liveConnections: (id: string) => number) {
    if (!isSuperadmin(actor)) forbidden();
    const row = await this.account(id) ?? notFound();
    if (patch.disabled === true) {
      if (row.id === actor.id) throw apiError(409, 'CONFLICT', 'error.self_disable');
      if (row.role === 'superadmin' && !row.disabled) {
        const others = await this.first<{ count: string }>(
          "SELECT count(*) FROM actors WHERE role = 'superadmin' AND NOT disabled AND id <> $1", id);
        if (Number(others?.count ?? 0) === 0) throw apiError(409, 'CONFLICT', 'error.last_superadmin');
      }
    }
    if (patch.phone) await this.phoneFree(patch.phone, id);
    const now = this.clock().toISOString();
    if (patch.phone !== undefined) await this.db.query('UPDATE actors SET phone = $1 WHERE id = $2', [patch.phone, id]);
    if (patch.displayName !== undefined) {
      await this.db.query('UPDATE actors SET display_name = $1 WHERE id = $2', [patch.displayName, id]);
    }
    if (patch.pin !== undefined) {
      await this.db.query('UPDATE actors SET pin_hash = $1 WHERE id = $2', [await hashPin(patch.pin), id]);
    }
    if (patch.disabled !== undefined) await this.db.query('UPDATE actors SET disabled = $1 WHERE id = $2', [patch.disabled, id]);
    // A new PIN or a disable revokes every token issued before (JWTs carry the version they were issued with).
    if (patch.pin !== undefined || patch.disabled === true) await this.revokeTokens(id);
    // The audit never records the PIN, only that it changed.
    await this.audit(actor, 'account_update', {
      id, ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
      ...(patch.pin !== undefined ? { pinChanged: true } : {}),
      ...(patch.disabled !== undefined ? { disabled: patch.disabled } : {}),
      ...(patch.phone !== undefined ? { phoneChanged: true } : {}),
    }, now);
    return this.accountView((await this.account(id))!, liveConnections(id));
  }

  /** Bumps token_version: every JWT of this account issued before is rejected from now on. */
  async revokeTokens(id: string) {
    await this.db.query('UPDATE actors SET token_version = token_version + 1 WHERE id = $1', [id]);
  }

  /** The secret JWTs are signed with when JWT_SECRET is not set: generated once and kept across restarts. */
  async jwtSecret(generate: () => string): Promise<string> {
    await this.db.query('INSERT INTO server_secrets (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING', ['jwt', generate()]);
    return (await this.first<{ value: string }>("SELECT value FROM server_secrets WHERE key = 'jwt'"))!.value;
  }

  /** Volunteer register for verification: certificate validity, availability and the current call. */
  async volunteers(actor: Actor) {
    if (!isOversight(actor)) forbidden();
    const today = localDate(this.clock());
    const rows = await this.all<{
      actor_id: string; lat: number; lng: number; verified: boolean; cert_expires: string; available: boolean;
      kind: string | null; disabled: boolean; case_id: string | null; role: string | null; accepted: string; completed: string;
    }>(`
      SELECT v.*, act.disabled, a.case_id, a.role,
        (SELECT count(*) FROM assignments x WHERE x.actor_id = v.actor_id) AS accepted,
        (SELECT count(*) FROM assignments x JOIN cases c ON c.id = x.case_id
          WHERE x.actor_id = v.actor_id AND c.status = 'closed' AND c.cancelled_at IS NULL) AS completed
      FROM volunteers v JOIN actors act ON act.id = v.actor_id
      LEFT JOIN assignments a ON a.actor_id = v.actor_id AND a.active
    `);
    const scores = new Map((await ratings(this.db, this.lang)).map(item => [item.id, item]));
    const volunteers = rows
      .sort((a, b) => (scores.get(a.actor_id)?.rank ?? 1e9) - (scores.get(b.actor_id)?.rank ?? 1e9)
        || a.actor_id.localeCompare(b.actor_id, 'en', { numeric: true }))
      .map(row => {
        const score = scores.get(row.actor_id);
        const certValid = row.cert_expires >= today;
        const state = row.case_id ? 'on_case'
          : row.disabled ? 'disabled'
            : !row.verified ? 'unverified'
              : !certValid ? 'cert_expired'
                : row.available ? 'eligible' : 'unavailable';
        return {
          id: row.actor_id, verified: row.verified, certExpires: row.cert_expires, certValid, available: row.available,
          disabled: row.disabled, position: { lat: row.lat, lng: row.lng }, state, kind: row.kind,
          stateLabel: t(`volunteer.state.${state}`, {}, this.lang),
          ...(row.case_id ? { caseId: row.case_id, assignment: row.role } : {}),
          stats: { accepted: Number(row.accepted), completed: Number(row.completed) },
          name: score?.name ?? row.actor_id,
          ...(score ? { rating: { points: score.points, missions: score.missions, stars: score.stars, level: score.level, rank: score.rank } } : {}),
        };
      });
    const count = (state: string) => volunteers.filter(item => item.state === state).length;
    return {
      today, synthetic: true,
      summary: {
        total: volunteers.length, eligible: count('eligible'), onCase: count('on_case'),
        unverified: count('unverified'), certExpired: count('cert_expired'), unavailable: count('unavailable'),
      },
      volunteers,
    };
  }

  async updateVolunteer(actor: Actor, id: string, patch: VolunteerPatch) {
    if (!isOversight(actor)) forbidden();
    if (!await this.first('SELECT 1 FROM volunteers WHERE actor_id = $1', id)) notFound();
    const now = this.clock().toISOString();
    if (patch.verified !== undefined) await this.db.query('UPDATE volunteers SET verified = $1 WHERE actor_id = $2', [patch.verified, id]);
    if (patch.available !== undefined) await this.db.query('UPDATE volunteers SET available = $1 WHERE actor_id = $2', [patch.available, id]);
    if (patch.certExpires !== undefined) {
      await this.db.query('UPDATE volunteers SET cert_expires = $1 WHERE actor_id = $2', [patch.certExpires, id]);
    }
    await this.audit(actor, 'volunteer_update', { id, ...patch }, now);
    return (await this.volunteers(actor)).volunteers.find(item => item.id === id)!;
  }

  /** Headline numbers for the admin dashboard; detailed intervals come from GET /api/analytics. */
  async overview(actor: Actor, connections: { total: number; byRole: Partial<Record<Role, number>> }) {
    if (!isOversight(actor)) forbidden();
    const statuses = await this.all<{ status: string; count: string }>(
      'SELECT status, count(*) FROM cases GROUP BY status');
    const byStatus = Object.fromEntries(statuses.map(row => [row.status, Number(row.count)]));
    const priorities = await this.all<{ priority: string; count: string }>(
      "SELECT priority, count(*) FROM cases WHERE status <> 'closed' GROUP BY priority");
    const busy = await this.first<{ count: string }>(`
      SELECT count(DISTINCT cb.brigade_id) FROM case_brigades cb JOIN cases c ON c.id = cb.case_id WHERE c.status <> 'closed'
    `);
    const brigadeTotal = await this.first<{ count: string }>("SELECT count(*) FROM facilities WHERE kind = 'brigade'");
    const hospitals = await this.all<{ load: string; count: string }>('SELECT load, count(*) FROM hospital_state GROUP BY load');
    const recent = await this.all<{ seq: string; case_id: string | null; actor_id: string; action: string; created_at: string }>(
      'SELECT seq, case_id, actor_id, action, created_at FROM audit ORDER BY seq DESC LIMIT 12');
    const volunteers = (await this.volunteers(actor)).summary;
    const total = Object.values(byStatus).reduce((sum, value) => sum + value, 0);
    return {
      synthetic: true, generatedAt: this.clock().toISOString(),
      cases: {
        total, active: total - (byStatus.closed ?? 0), byStatus,
        activeByPriority: Object.fromEntries(priorities.map(row => [row.priority, Number(row.count)])),
      },
      brigades: { total: Number(brigadeTotal?.count ?? 0), busy: Number(busy?.count ?? 0) },
      hospitals: Object.fromEntries(hospitals.map(row => [row.load, Number(row.count)])),
      volunteers,
      liveConnections: connections,
      recentActivity: recent.map(row => ({
        seq: Number(row.seq), caseId: row.case_id, actorId: row.actor_id, action: row.action, at: row.created_at,
      })),
    };
  }
}
