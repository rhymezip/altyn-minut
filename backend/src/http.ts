import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Cases, type CapabilityInput, type NewCaseInput, type VitalsInput } from './cases.js';
import { decodeQr, encodeQr, QR_PREFIX, validateMedicalId } from './medicalId.js';
import { Simulator, type SimulatorOptions } from './simulator.js';
import { MAX_SPEED, MIN_SPEED } from './simulation.js';
import { consciousnessLevels, type PatientGroup, type Vitals } from './news2.js';
import { WebSocket, WebSocketServer } from 'ws';
import { Database } from './database.js';
import {
  apiError, ApiError, breathingAnswers, capabilityList, categories, crewStatuses, loads, notFound, priorities, sources,
  volunteerStatuses, wellbeingAnswers, yesNoUnknown, type Actor, type Capability, type NewCase, type Point,
} from './model.js';
import { DEFAULT_LANG, isLang, langFromHeader, languages, t, type Lang, type MessageKey, type Params } from './i18n/index.js';
import { presetList } from './presets.js';
import { demoScenario } from './scenario.js';
import { buildSmsCode, buildSmsHumanText, DEFAULT_SMS_NUMBER } from './sms.js';
import { triage } from './triage.js';

const MAX_BODY_BYTES = 8 * 1024;
const TOKEN_LIFETIME = 12 * 60 * 60 * 1000;
const DEMO_PIN = '2026';
const UUID = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const UUID_PATTERN = new RegExp(`^${UUID}$`);
const CASE_PATH = new RegExp(`^/api/cases/(${UUID})(?:/(accept|decline|dispatch|location|pre-alert|ready|close|cancel|worsened|messages|volunteer-status|crew-status|debrief|recommendation|hospital-recommendation|vitals|priority|history/search|history/confirm|history/share|family-notification|medical-id))?$`);
const KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const DEFAULT_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];
const MAX_SESSIONS = 1000;
/** A login loop on one device evicts that actor's oldest sessions instead of locking every other device out. */
const MAX_SESSIONS_PER_ACTOR = 20;

type JsonObject = Record<string, unknown>;
type Session = { actor: Actor; expiresAt: number; lang?: Lang };
type Subscription = { socket: WebSocket; session: Session; lang: Lang; last: string };

function invalid(key: MessageKey, params?: Params): never {
  throw apiError(400, 'INVALID_REQUEST', key, params);
}

function unauthenticated(key: MessageKey = 'error.unauthenticated'): never {
  throw apiError(401, 'UNAUTHENTICATED', key);
}

/**
 * Language of a request: `?lang=` first, then the session language chosen at login, then the Accept-Language
 * header, then Turkmen. An invalid `?lang=` is rejected by the caller (strict) or ignored here (lenient).
 */
function requestLang(request: IncomingMessage, session?: Session): Lang {
  const query = new URL(request.url ?? '/', 'http://localhost').searchParams.get('lang');
  if (isLang(query)) return query;
  const header = request.headers['accept-language'];
  return session?.lang ?? langFromHeader(typeof header === 'string' ? header : undefined) ?? DEFAULT_LANG;
}

function send(response: ServerResponse, status: number, payload: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

function headers(request: IncomingMessage, response: ServerResponse, origins: Set<string>) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Vary', 'Origin');
  const origin = request.headers.origin;
  if (!allowsOrigin(request, origins)) {
    throw apiError(403, 'ORIGIN_NOT_ALLOWED', 'error.origin_not_allowed');
  }
  if (origin) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key, Accept-Language');
  }
}

function allowsOrigin(request: IncomingMessage, origins: Set<string>) {
  const origin = request.headers.origin;
  const host = request.headers.host;
  return !origin || origins.has(origin) || origin === `http://${host}` || origin === `https://${host}`;
}

function object(value: unknown): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid('error.expected_object');
  return value as JsonObject;
}

function fields(data: JsonObject, allowed: readonly string[]) {
  if (Object.keys(data).some(key => !allowed.includes(key))) invalid('error.unexpected_field');
}

function point(data: JsonObject): Point {
  fields(data, ['lat', 'lng']);
  const { lat, lng } = data;
  if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90 ||
      typeof lng !== 'number' || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    invalid('error.bad_coordinates');
  }
  return { lat, lng };
}

async function body(request: IncomingMessage): Promise<JsonObject> {
  const sizeError = () => apiError(413, 'PAYLOAD_TOO_LARGE', 'error.payload_too_large', { max: MAX_BODY_BYTES });
  if (Number(request.headers['content-length']) > MAX_BODY_BYTES) {
    request.resume();
    throw sizeError();
  }
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) {
      request.resume();
      throw sizeError();
    }
    chunks.push(chunk);
  }
  if (bytes === 0) return {};
  const contentType = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    throw apiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'error.unsupported_media_type');
  }
  let value: unknown;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    invalid('error.malformed_json');
  }
  return object(value);
}

function choice<T extends string>(data: JsonObject, key: string, allowed: readonly T[]): T {
  const value = allowed.find(item => item === data[key]);
  if (!value) invalid('error.choice', { field: key, allowed: allowed.join(', ') });
  return value;
}

function flag(data: JsonObject, key: string): boolean {
  if (data[key] === undefined) return false;
  if (typeof data[key] !== 'boolean') invalid('error.boolean', { field: key });
  return data[key];
}

const TRIAGE_FIELDS = ['category', 'conscious', 'breathing', 'redFlag'] as const;

function triageAnswers(data: JsonObject) {
  return {
    category: choice(data, 'category', categories),
    conscious: choice(data, 'conscious', yesNoUnknown),
    breathing: choice(data, 'breathing', breathingAnswers),
    redFlag: choice(data, 'redFlag', yesNoUnknown),
  };
}

function offlineTimestamp(value: unknown): string {
  const time = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  if (Number.isNaN(time)) invalid('error.offline_timestamp');
  if (time > Date.now() + 5 * 60_000) invalid('error.offline_future');
  return new Date(time).toISOString();
}

/** Server-side triage: the client sends answers, never a priority. */
function input(data: JsonObject, offline = false): NewCaseInput {
  fields(data, [...TRIAGE_FIELDS, 'location', 'locationConsent', 'source', 'cantSpeak', 'medicalIdConsent',
    ...(offline ? ['createdOffline'] : ['medicalId', 'qrPayload'])]);
  if (data.locationConsent !== true) invalid('error.location_consent');
  if (offline && data.source !== undefined && data.source !== 'sms') invalid('error.offline_source');
  const result: NewCaseInput = {
    ...triageAnswers(data),
    location: point(object(data.location)), locationConsent: true,
    source: offline ? 'sms' : data.source === undefined ? 'app' : choice(data, 'source', sources),
    cantSpeak: flag(data, 'cantSpeak'), medicalIdConsent: flag(data, 'medicalIdConsent'),
  };
  if (offline) result.createdOffline = offlineTimestamp(data.createdOffline);
  medicalIdFields(data, result);
  return result;
}

/**
 * QR Medical ID on creation. An explicit `medicalId` needs `medicalIdConsent: true`. A `qrPayload` (source qr)
 * is decoded server side; the owner printing the sticker implies consent, which is still stored explicitly.
 */
function medicalIdFields(data: JsonObject, result: NewCaseInput) {
  if (data.medicalId !== undefined && data.qrPayload !== undefined) invalid('medid.either_or');
  if (data.medicalId !== undefined) {
    if (result.medicalIdConsent !== true) invalid('medid.needs_consent');
    result.medicalId = validateMedicalId(data.medicalId);
    result.medicalIdSource = 'app';
  }
  if (data.qrPayload !== undefined) {
    if (result.source !== 'qr') invalid('medid.qr_needs_source');
    result.medicalId = decodeQr(data.qrPayload);
    result.medicalIdSource = 'qr';
    result.medicalIdConsent = true;
  }
}

function smsCode(data: JsonObject, lang: Lang) {
  fields(data, ['category', 'conscious', 'breathing', 'redFlag', 'location']);
  const answers = triageAnswers(data);
  const { lat, lng } = point(object(data.location));
  const result = triage(answers, lang);
  return {
    text: buildSmsCode(answers, result.priority, lat, lng),
    humanText: buildSmsHumanText(answers, result.priority, lat, lng, lang),
    humanTextCode: 'sms.human' as const,
    number: process.env.EMS_SMS_NUMBER || DEFAULT_SMS_NUMBER,
    numberNeedsVerification: true,
    priority: result.priority, suspectedArrest: result.suspectedArrest, triageReason: result.reason,
    triageReasonCode: result.reasonCode, triageReasonFactors: result.reasonFactors,
  };
}

/** Trimmed free-text reason (priority override, cancel): 1 to 280 characters after trimming. */
function reasonText(data: JsonObject, key: MessageKey): string {
  const reason = typeof data.reason === 'string' ? data.reason.trim() : '';
  if (reason.length === 0 || reason.length > 280) invalid(key);
  return reason;
}

function requiredString(data: JsonObject, key: string): string {
  const value = data[key];
  if (typeof value !== 'string' || value.length === 0 || value.length > 128) invalid('error.expected_field', { field: key });
  return value;
}

function ranged(data: JsonObject, key: string, min: number, max: number): number | undefined {
  const value = data[key];
  if (value === undefined) return;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    invalid('error.range', { field: key, min, max });
  }
  return value;
}

function vitalsInput(data: JsonObject): VitalsInput {
  fields(data, ['respiratoryRate', 'spo2', 'oxygen', 'systolicBp', 'pulse', 'consciousness', 'temperature',
    'patientGroup', 'checklist', 'notes']);
  const vitals: Vitals = {};
  const set = <K extends keyof Vitals>(key: K, value: Vitals[K] | undefined) => {
    if (value !== undefined) vitals[key] = value;
  };
  set('respiratoryRate', ranged(data, 'respiratoryRate', 0, 80));
  set('spo2', ranged(data, 'spo2', 50, 100));
  set('systolicBp', ranged(data, 'systolicBp', 30, 300));
  set('pulse', ranged(data, 'pulse', 20, 300));
  set('temperature', ranged(data, 'temperature', 25, 45));
  if (data.oxygen !== undefined) {
    if (typeof data.oxygen !== 'boolean') invalid('error.boolean', { field: 'oxygen' });
    vitals.oxygen = data.oxygen;
  }
  if (data.consciousness !== undefined) {
    const level = consciousnessLevels.find(item => item === data.consciousness);
    if (!level) invalid('error.consciousness');
    vitals.consciousness = level;
  }
  const result: VitalsInput = { vitals };
  if (data.patientGroup !== undefined) {
    const group = (['adult', 'child', 'pregnant'] as const).find(item => item === data.patientGroup);
    if (!group) invalid('error.patient_group');
    result.patientGroup = group satisfies PatientGroup;
  }
  if (data.checklist !== undefined) {
    const list = object(data.checklist);
    const entries = Object.entries(list);
    if (entries.length > 20 || entries.some(([key, value]) => key.length === 0 || key.length > 60 || typeof value !== 'boolean')) {
      invalid('error.checklist');
    }
    result.checklist = list as Record<string, boolean>;
  }
  if (data.notes !== undefined) {
    if (typeof data.notes !== 'string' || data.notes.length > 1000) invalid('error.notes');
    result.notes = data.notes;
  }
  if (Object.keys(vitals).length === 0 && !result.patientGroup && !result.checklist && result.notes === undefined) {
    invalid('error.vitals_empty');
  }
  return result;
}

function capabilityInput(data: JsonObject): CapabilityInput {
  fields(data, ['capabilities', 'load']);
  const result: CapabilityInput = {};
  if (data.capabilities !== undefined) {
    const map = object(data.capabilities);
    const entries = Object.entries(map);
    if (entries.some(([key, value]) => !capabilityList.includes(key as Capability) || typeof value !== 'boolean')) {
      invalid('error.capabilities', { allowed: capabilityList.join(', ') });
    }
    result.capabilities = map as Partial<Record<Capability, boolean>>;
  }
  if (data.load !== undefined) {
    const load = loads.find(item => item === data.load);
    if (!load) invalid('error.load');
    result.load = load;
  }
  if (result.capabilities === undefined && result.load === undefined) invalid('error.capabilities_empty');
  return result;
}

function consent(data: JsonObject) {
  if (data.consent !== true) invalid('error.consent');
}

function personName(data: JsonObject, key: string): string {
  const value = requiredString(data, key);
  if (value.length > 64) invalid('error.expected_field', { field: key });
  return value;
}

function validPin(value: string) {
  const left = Buffer.from(value);
  const right = Buffer.from(DEMO_PIN);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function createApp(options: { databaseUrl: string; origins?: string[]; simulation?: SimulatorOptions }) {
  const db = new Database(options.databaseUrl);
  try {
    await db.migrate();
  } catch (error) {
    await db.close();
    throw error;
  }
  // One pair of request-scoped wrappers: every Cases gets the request language and the simulator's in-memory info.
  const readIn = <T>(lang: Lang, run: (cases: Cases) => Promise<T>) => (
    db.read(client => run(new Cases(client, { lang, simulation: sim.info }))));
  const writeIn = <T>(lang: Lang, run: (cases: Cases) => Promise<T>) => (
    db.write(client => run(new Cases(client, { lang, simulation: sim.info }))));
  // Simulator ticks render no text, so they run in the default language.
  const sim: Simulator = new Simulator(run => writeIn(DEFAULT_LANG, run), () => void publishAll(), options.simulation);
  const origins = new Set(options.origins ?? DEFAULT_ORIGINS);
  const sessions = new Map<string, Session>();
  const subscriptions = new Set<Subscription>();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const missedPongs = new Set<WebSocket>();
  let snapshotPending = false;
  let publishing = false;

  function sendSnapshot(subscription: Subscription, data: string) {
    const { socket, session } = subscription;
    if (socket.readyState !== WebSocket.OPEN) return;
    if (session.expiresAt <= Date.now()) {
      socket.close(1008, 'Session expired');
      return;
    }
    if (data === subscription.last) return;
    if (socket.bufferedAmount > 1024 * 1024) {
      socket.terminate();
      return;
    }
    subscription.last = data;
    socket.send(data);
  }

  async function publishAll() {
    // One publisher prevents a slower query from overwriting a newer snapshot.
    snapshotPending = true;
    if (publishing) return;
    publishing = true;
    try {
      while (snapshotPending) {
        snapshotPending = false;
        const batch = [...subscriptions];
        if (batch.length === 0) continue;
        // One snapshot per actor and language; subscribers with the same pair share it.
        const snapshotKey = ({ session, lang }: Subscription) => `${session.actor.id}:${lang}`;
        const snapshots = await db.read(async client => {
          const perKey = new Map<string, string>();
          for (const subscription of batch) {
            const key = snapshotKey(subscription);
            if (perKey.has(key)) continue;
            const cases = new Cases(client, { lang: subscription.lang, simulation: sim.info });
            perKey.set(key, JSON.stringify({ type: 'cases', cases: await cases.list(subscription.session.actor) }));
          }
          return perKey;
        });
        for (const subscription of batch) {
          const data = snapshots.get(snapshotKey(subscription));
          if (data) sendSnapshot(subscription, data);
        }
      }
    } catch (error) {
      console.error('Unable to publish case snapshots:', error);
      for (const { socket } of subscriptions) socket.close(1011, 'Snapshot unavailable');
    } finally {
      publishing = false;
    }
  }

  function lookupSession(token: unknown): Session | undefined {
    if (typeof token !== 'string') return;
    const session = sessions.get(token);
    if (session && session.expiresAt > Date.now()) return session;
  }

  function sessionFor(request: IncomingMessage): Session {
    const token = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/i)?.[1];
    return lookupSession(token) ?? unauthenticated();
  }

  sockets.on('connection', socket => {
    let subscription: Subscription | undefined;
    const timeout = setTimeout(() => socket.close(1008, 'Authentication required'), 5000).unref();
    socket.on('error', () => socket.terminate());
    socket.on('pong', () => missedPongs.delete(socket));
    socket.once('close', () => {
      clearTimeout(timeout);
      missedPongs.delete(socket);
      if (subscription) subscriptions.delete(subscription);
    });
    socket.on('message', (message, isBinary) => {
      if (subscription || socket.readyState !== WebSocket.OPEN || isBinary) {
        socket.close(1008, 'Expected authentication frame');
        return;
      }
      let frame: JsonObject;
      try {
        frame = object(JSON.parse(message.toString()));
      } catch {
        socket.close(1008, 'Invalid authentication frame');
        return;
      }
      const session = frame.type === 'authenticate' ? lookupSession(frame.token) : undefined;
      if (!session) {
        socket.close(1008, 'Invalid demo session');
        return;
      }
      if (frame.lang !== undefined && !isLang(frame.lang)) {
        socket.close(1008, 'Invalid language');
        return;
      }
      clearTimeout(timeout);
      subscription = { socket, session, lang: frame.lang ?? session.lang ?? DEFAULT_LANG, last: '' };
      subscriptions.add(subscription);
      void publishAll();
    });
  });

  async function handle(request: IncomingMessage, response: ServerResponse) {
    headers(request, response, origins);
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }
    const url = new URL(request.url ?? '/', 'http://localhost');
    const { pathname } = url;
    const method = request.method;
    const queryLang = url.searchParams.get('lang');
    if (queryLang !== null && !isLang(queryLang)) invalid('error.lang', { allowed: languages.join(', ') });
    if (method === 'GET' && pathname === '/health') {
      send(response, 200, { status: 'ok', mode: 'demo' });
      return;
    }
    // Language for anything before login: ?lang=, then Accept-Language, then Turkmen.
    const readAny = <T>(run: (cases: Cases) => Promise<T>) => readIn(requestLang(request), run);
    if (method === 'GET' && pathname === '/api/demo/scenario') {
      // Public on purpose: the demo panel needs the actor ids before anyone logs in. Fixture data only, no PIN.
      send(response, 200, demoScenario(requestLang(request)));
      return;
    }

    if (method === 'POST' && pathname === '/api/demo/session') {
      const data = await body(request);
      fields(data, ['actorId', 'pin', 'lang']);
      const actorId = requiredString(data, 'actorId');
      const pin = requiredString(data, 'pin');
      if (data.lang !== undefined && !isLang(data.lang)) invalid('error.lang', { allowed: languages.join(', ') });
      const actor = await readAny(cases => cases.actor(actorId));
      if (!validPin(pin) || !actor) unauthenticated('error.invalid_credentials');
      const own = [...sessions].filter(([, item]) => item.actor.id === actor.id);
      // Map iteration order is insertion order, so the first entries are the oldest sessions.
      for (const [stale, item] of own.slice(0, Math.max(0, own.length - MAX_SESSIONS_PER_ACTOR + 1))) {
        item.expiresAt = 0; // its open WebSocket must not keep streaming
        sessions.delete(stale);
      }
      for (const { socket, session: open } of subscriptions) if (open.expiresAt <= Date.now()) socket.close(1008, 'Session expired');
      if (sessions.size >= MAX_SESSIONS) throw apiError(503, 'SESSION_LIMIT', 'error.session_limit');
      const token = randomBytes(32).toString('base64url');
      const lang = data.lang as Lang | undefined;
      sessions.set(token, { actor, expiresAt: Date.now() + TOKEN_LIFETIME, ...(lang ? { lang } : {}) });
      send(response, 200, { token, actor, lang: lang ?? DEFAULT_LANG });
      return;
    }

    if (!pathname.startsWith('/api/')) notFound();
    const session = sessionFor(request);
    const { actor } = session;
    const lang = requestLang(request, session);
    const read = <T>(run: (cases: Cases) => Promise<T>) => readIn(lang, run);
    const write = <T>(run: (cases: Cases) => Promise<T>) => writeIn(lang, run);
    if (method === 'GET' && pathname === '/api/roster') {
      send(response, 200, await read(cases => cases.roster(actor)));
      return;
    }
    if (method === 'GET' && pathname === '/api/map/layers') {
      send(response, 200, await read(cases => cases.mapLayers(actor)));
      return;
    }
    if (method === 'GET' && pathname === '/api/message-presets') {
      send(response, 200, { presets: presetList(actor.role, lang) });
      return;
    }
    if (method === 'GET' && pathname === '/api/analytics') {
      send(response, 200, await read(cases => cases.analytics(actor)));
      return;
    }
    if (method === 'GET' && pathname === '/api/audit') {
      const caseId = url.searchParams.get('caseId') ?? undefined;
      if (caseId !== undefined && !UUID_PATTERN.test(caseId)) invalid('error.case_id');
      send(response, 200, await read(cases => cases.auditLog(actor, caseId)));
      return;
    }
    if (method === 'POST' && pathname === '/api/demo/reset') {
      fields(await body(request), []);
      if (process.env.DEMO_RESET === '0') throw apiError(403, 'FORBIDDEN', 'error.reset_disabled');
      // Role check first: a non-dispatcher must not be able to stop running simulations.
      if (actor.role !== 'dispatcher') throw apiError(403, 'FORBIDDEN', 'error.forbidden');
      sim.stopAll();
      send(response, 200, await write(cases => cases.reset(actor)));
      void publishAll();
      return;
    }
    if (method === 'POST' && pathname === '/api/demo/simulation') {
      const data = await body(request);
      fields(data, ['caseId', 'action', 'speed']);
      if (process.env.DEMO_SIMULATION === '0') throw apiError(403, 'FORBIDDEN', 'error.simulation_disabled');
      const caseId = requiredString(data, 'caseId');
      if (!UUID_PATTERN.test(caseId)) invalid('error.case_id');
      const action = choice(data, 'action', ['start', 'stop'] as const);
      const speed = ranged(data, 'speed', MIN_SPEED, MAX_SPEED) ?? 1;
      await write(cases => cases.simulationControl(actor, caseId, action, speed));
      if (action === 'start') sim.start(caseId, speed);
      else sim.stop(caseId);
      send(response, 200, { caseId, running: action === 'start', speed });
      void publishAll();
      return;
    }
    if (method === 'GET' && pathname === '/api/prepositioning') {
      const raw = url.searchParams.get('hour');
      if (raw !== null && !/^(?:[0-9]|1[0-9]|2[0-3])$/.test(raw)) invalid('error.hour');
      send(response, 200, await read(cases => cases.prepositioning(actor, raw === null ? undefined : Number(raw))));
      return;
    }
    if (method === 'POST' && pathname === '/api/medical-id/qr') {
      if (actor.role !== 'patient') throw apiError(403, 'FORBIDDEN', 'error.forbidden');
      const data = await body(request);
      fields(data, ['medicalId']);
      const medicalId = validateMedicalId(data.medicalId);
      send(response, 200, {
        payload: encodeQr(medicalId), format: QR_PREFIX, synthetic: true,
        note: t('medid.qr_note', {}, lang), noteCode: 'medid.qr_note',
      });
      return;
    }
    if (method === 'POST' && pathname === '/api/cases/sms-code') {
      if (actor.role !== 'patient') throw apiError(403, 'FORBIDDEN', 'error.forbidden');
      send(response, 200, smsCode(await body(request), lang));
      return;
    }
    if (pathname === '/api/cases' || (method === 'POST' && pathname === '/api/cases/sync')) {
      if (method === 'GET') {
        send(response, 200, { cases: await read(cases => cases.list(actor)) });
        return;
      }
      if (method === 'POST') {
        const key = request.headers['idempotency-key'];
        if (typeof key !== 'string' || !KEY_PATTERN.test(key)) invalid('error.idempotency_key');
        const item = await body(request);
        sessionFor(request);
        const offline = pathname === '/api/cases/sync';
        const result = await write(cases => cases.create(actor, key, input(item, offline)));
        send(response, result.created ? 201 : 200, result.item);
        if (result.created) void publishAll();
        return;
      }
      notFound();
    }
    if (method === 'POST' && pathname === '/api/hospitals/me/capabilities') {
      const data = capabilityInput(await body(request));
      sessionFor(request);
      send(response, 200, await write(cases => cases.setCapabilities(actor, data)));
      void publishAll();
      return;
    }
    const match = pathname.match(CASE_PATH);
    if (!match) notFound();
    const [, id, action] = match;
    if (method === 'GET' && !action) {
      send(response, 200, await read(cases => cases.get(actor, id)));
      return;
    }
    if (method === 'GET' && action === 'recommendation') {
      send(response, 200, await read(cases => cases.recommendation(actor, id)));
      return;
    }
    if (method === 'GET' && action === 'hospital-recommendation') {
      send(response, 200, await read(cases => cases.hospitalRecommendation(actor, id)));
      return;
    }
    if (method !== 'POST' || !action || action.endsWith('recommendation')) notFound();
    const data = await body(request);
    sessionFor(request);
    const result = await write((cases): Promise<unknown> => {
      switch (action) {
        case 'accept':
          fields(data, []);
          return cases.accept(actor, id);
        case 'decline':
          fields(data, []);
          return cases.decline(actor, id);
        case 'cancel':
          fields(data, ['reason']);
          return cases.cancel(actor, id, reasonText(data, 'error.cancel_reason'));
        case 'worsened':
          fields(data, []);
          return cases.worsened(actor, id);
        case 'messages':
          fields(data, ['presetId', 'number']);
          if (data.number !== undefined && typeof data.number !== 'number') invalid('error.number_type');
          return cases.message(actor, id, requiredString(data, 'presetId'), data.number);
        case 'volunteer-status':
          fields(data, ['status']);
          return cases.volunteerStatus(actor, id, choice(data, 'status', volunteerStatuses));
        case 'crew-status':
          fields(data, ['status']);
          return cases.crewStatus(actor, id, choice(data, 'status', crewStatuses));
        case 'debrief':
          fields(data, ['wellbeing']);
          return cases.debrief(actor, id, choice(data, 'wellbeing', wellbeingAnswers));
        case 'dispatch':
          fields(data, ['brigadeId']);
          return cases.dispatch(actor, id, requiredString(data, 'brigadeId'));
        case 'location':
          return cases.location(actor, id, point(data));
        case 'pre-alert':
          fields(data, ['hospitalId']);
          return cases.preAlert(actor, id, requiredString(data, 'hospitalId'));
        case 'ready':
          fields(data, []);
          return cases.ready(actor, id);
        case 'close':
          fields(data, []);
          return cases.close(actor, id);
        case 'vitals':
          return cases.addVitals(actor, id, vitalsInput(data));
        case 'priority': {
          fields(data, ['priority', 'reason']);
          const priority = priorities.find(item => item === data.priority);
          if (!priority) invalid('error.priority_choice');
          return cases.setPriority(actor, id, priority, reasonText(data, 'error.priority_reason'));
        }
        case 'history/search':
          fields(data, ['firstName', 'lastName']);
          return cases.searchHistory(actor, id, personName(data, 'firstName'), personName(data, 'lastName'));
        case 'history/confirm':
          fields(data, ['demoId', 'consent']);
          consent(data);
          return cases.confirmHistory(actor, id, personName(data, 'demoId'));
        case 'history/share': {
          fields(data, ['entryIds']);
          const ids = data.entryIds;
          if (!Array.isArray(ids) || ids.length > 20 || ids.some(item => typeof item !== 'string' || item.length > 64)) {
            invalid('error.entry_ids');
          }
          return cases.shareHistory(actor, id, ids as string[]);
        }
        case 'medical-id':
          fields(data, ['medicalId', 'consent']);
          if (data.consent === true) {
            if (data.medicalId === undefined) invalid('medid.consent_needs_data');
            return cases.setMedicalId(actor, id, validateMedicalId(data.medicalId));
          }
          if (data.consent !== false) invalid('medid.consent_bool');
          if (data.medicalId !== undefined) invalid('medid.revoke_no_data');
          return cases.setMedicalId(actor, id, null);
        case 'family-notification':
          fields(data, ['consent']);
          consent(data);
          return cases.familyNotification(actor, id);
        default:
          return notFound();
      }
    });
    send(response, 200, result);
    void publishAll();
  }

  const server = createServer({ requestTimeout: 15_000 }, (request, response) => {
    void handle(request, response).catch((error: unknown) => {
      if (response.headersSent || response.destroyed) {
        response.destroy();
        return;
      }
      const lang = requestLang(request, lookupSession(request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/i)?.[1]));
      if (error instanceof ApiError) {
        if (error.status === 401) response.setHeader('WWW-Authenticate', 'Bearer');
        send(response, error.status, { error: {
          code: error.code,
          message: error.messageKey ? t(error.messageKey, error.params, lang) : error.message,
          ...(error.messageKey ? { messageKey: error.messageKey } : {}),
          ...(error.params ? { params: error.params } : {}),
        } });
        return;
      }
      console.error('Unexpected backend request error:', error);
      send(response, 500, { error: { code: 'INTERNAL_ERROR', message: t('error.internal', {}, lang), messageKey: 'error.internal' } });
    });
  });
  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/api/events' || !allowsOrigin(request, origins)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    if (sockets.clients.size >= 100) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(request, socket, head, upgraded => sockets.emit('connection', upgraded));
  });
  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const [token, session] of sessions) {
      if (session.expiresAt <= now) sessions.delete(token);
    }
    for (const { socket, session } of subscriptions) {
      if (session.expiresAt <= now) socket.close(1008, 'Session expired');
    }
    for (const socket of sockets.clients) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      if (missedPongs.has(socket)) {
        socket.terminate();
      } else {
        missedPongs.add(socket);
        socket.ping();
      }
    }
  }, 15_000).unref();

  let stopping: Promise<void> | undefined;
  function close() {
    stopping ??= (async () => {
      clearInterval(heartbeat);
      await sim.dispose();
      for (const socket of sockets.clients) socket.terminate();
      await new Promise<void>(resolve => sockets.close(() => resolve()));
      await new Promise<void>((resolve, reject) => {
        server.close(error => {
          if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
          else resolve();
        });
        server.closeAllConnections();
      });
      await db.close();
    })();
    return stopping;
  }
  return { server, close, simulator: sim };
}
