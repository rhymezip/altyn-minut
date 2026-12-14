// Connection to the Altyn Minut backend (backend/ in the team repo, docs/API.md).
// Translates the app's ClientMsg into REST commands and the backend's WebSocket snapshots into ServerMsg,
// so screens work the same in local simulation and against the real server.

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AedPoint, LatLng, NewCall } from '../core/types';
import {
  arrivalStatus,
  patientView,
  presetFor,
  toAed,
  toCaseBody,
  volunteerUpdate,
  type BackendCase,
  type CallLink,
  type PatientMemo,
} from './backendMap';
import type { ConnectionStatus, EmergencyService } from './index';
import type { ClientMsg, ServerMsg } from './protocol';

export interface ApiConfig {
  baseUrl: string; // http(s)://host:3001
  patientActor: string; // backend account ids, PIN-protected
  patientPin: string;
  volunteerActor: string; // '' = no volunteer account signed in on this device
  volunteerPin: string;
  lang: 'tk' | 'ru';
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type LinkStatus = 'idle' | 'connecting' | 'connected' | 'disconnected';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RETRYABLE = (e: unknown) => !(e instanceof ApiError) || e.status >= 500 || e.status === 0;

/** One demo actor: session token, REST helper and the live snapshot socket. */
class ActorLink {
  private token?: string;
  private loggingIn?: Promise<string>;
  private ws?: WebSocket;
  private retry = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private closed = false;
  private live = false;
  status: LinkStatus = 'idle';

  constructor(
    private cfg: ApiConfig,
    readonly actorId: string,
    private pin: string,
    private onCases: (cases: BackendCase[]) => void,
    private onStatus: () => void,
  ) {}

  private async login(): Promise<string> {
    this.loggingIn ??= (async () => {
      try {
        const res = await rawFetch(this.cfg.baseUrl, 'POST', '/api/demo/session', { actorId: this.actorId, pin: this.pin, lang: this.cfg.lang });
        const token = (res as { token: string }).token;
        this.token = token;
        return token;
      } finally {
        this.loggingIn = undefined;
      }
    })();
    return this.loggingIn;
  }

  /** Authenticated REST call. A 401 (expired session, backend restart) logs in again once. */
  async request<T>(method: 'GET' | 'POST', path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    const token = this.token ?? (await this.login());
    try {
      return (await rawFetch(this.cfg.baseUrl, method, path, body, { Authorization: `Bearer ${token}`, ...headers })) as T;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        this.token = undefined;
        const fresh = await this.login();
        return (await rawFetch(this.cfg.baseUrl, method, path, body, { Authorization: `Bearer ${fresh}`, ...headers })) as T;
      }
      throw e;
    }
  }

  /** Open the live feed (idempotent). */
  startLive() {
    if (this.live || this.closed) return;
    this.live = true;
    void this.connect();
  }

  private setStatus(s: LinkStatus) {
    if (this.status === s) return;
    this.status = s;
    this.onStatus();
  }

  private async connect() {
    if (this.closed) return;
    if (this.status !== 'disconnected') this.setStatus('connecting');
    let token: string;
    try {
      token = this.token ?? (await this.login());
    } catch {
      this.setStatus('disconnected');
      return this.scheduleReconnect();
    }
    if (this.closed) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${this.cfg.baseUrl.replace(/^http/i, 'ws')}/api/events`);
    } catch {
      this.setStatus('disconnected');
      return this.scheduleReconnect();
    }
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ type: 'authenticate', token, lang: this.cfg.lang }));
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(String(e.data)) as { type?: string; cases?: BackendCase[] };
        if (msg.type === 'cases' && Array.isArray(msg.cases)) {
          this.retry = 0;
          this.setStatus('connected');
          this.onCases(msg.cases);
        }
      } catch {
        // ignore malformed frames
      }
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.ws = undefined;
      if (e.code === 1008) this.token = undefined; // invalid or expired session: log in again
      if (this.closed) return;
      this.setStatus('disconnected');
      this.scheduleReconnect();
    };
    ws.onerror = () => ws.close();
  }

  private scheduleReconnect() {
    if (this.closed) return;
    const delay = Math.min(10_000, 1000 * 2 ** this.retry++);
    this.retryTimer = setTimeout(() => void this.connect(), delay);
  }

  close() {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const ws = this.ws;
    this.ws = undefined;
    ws?.close();
  }
}

async function rawFetch(base: string, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method,
      headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch (e) {
    throw new ApiError(0, 'NETWORK', e instanceof Error ? e.message : 'network error');
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let data: unknown = undefined;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    // non-JSON body
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } } | undefined)?.error;
    throw new ApiError(res.status, err?.code ?? 'HTTP_' + res.status, err?.message ?? text.slice(0, 200));
  }
  return data;
}

/** Check an account and PIN; resolves with the account's role. */
export async function signIn(baseUrl: string, actorId: string, pin: string): Promise<{ ok: true; role: string } | { ok: false; error: string; status: number }> {
  try {
    const res = (await rawFetch(normalizeBaseUrl(baseUrl), 'POST', '/api/demo/session', { actorId: actorId.trim(), pin: pin.trim() })) as {
      actor?: { role?: string };
    };
    return { ok: true, role: res?.actor?.role ?? '' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), status: e instanceof ApiError ? e.status : 0 };
  }
}

/** AED registry from the backend (open to volunteer accounts). Empty when the account cannot see it. */
export async function fetchRosterAeds(baseUrl: string, actorId: string, pin: string, lang: 'tk' | 'ru'): Promise<AedPoint[]> {
  const base = normalizeBaseUrl(baseUrl);
  const session = (await rawFetch(base, 'POST', '/api/demo/session', { actorId, pin, lang })) as { token: string };
  const roster = (await rawFetch(base, 'GET', '/api/roster', undefined, { Authorization: `Bearer ${session.token}` })) as {
    aeds?: Parameters<typeof toAed>[0][];
  };
  return (roster.aeds ?? []).filter((a) => a?.location).map(toAed);
}

/** Quick reachability test for the settings screen. */
export async function checkBackend(baseUrl: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = (await rawFetch(normalizeBaseUrl(baseUrl), 'GET', '/health')) as { status?: string };
    return res?.status === 'ok' ? { ok: true } : { ok: false, error: 'unexpected /health reply' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').replace(/\/api$/, '');
}

const STORAGE_PREFIX = 'altyn-api-calls:';

export class ApiService implements EmergencyService {
  readonly kind = 'api' as const;
  private listeners = new Set<(m: ServerMsg) => void>();
  private statusListeners = new Set<(s: ConnectionStatus) => void>();
  private errorListeners = new Set<(e: string | undefined) => void>();
  private patient?: ActorLink;
  private volunteer?: ActorLink;
  private trigger?: ActorLink;
  private calls: Record<string, CallLink> = {}; // client call id → backend case
  private memos: Record<string, PatientMemo> = {};
  private lastPatientJson: Record<string, string> = {};
  private seenServer = new Set<string>();
  private loaded: Promise<void>;
  private health: ConnectionStatus = 'connecting';
  private healthTimer?: ReturnType<typeof setInterval>;
  private closed = false;
  // volunteer state
  private device?: LatLng;
  private alertSeen: Record<string, number> = {};
  private alerted = new Set<string>();
  private missionJson: Record<string, string> = {};
  private released = new Set<string>();
  private stage?: LatLng;
  private current: ConnectionStatus = 'connecting';
  private lastPositionSent: Record<string, number> = {};

  constructor(
    private cfg: ApiConfig,
    private onStage?: (p: LatLng) => void,
  ) {
    this.loaded = this.loadCalls();
    void this.checkHealth();
    this.healthTimer = setInterval(() => void this.checkHealth(), 10_000);
    void this.loadStage();
  }

  private get storageKey() {
    return `${STORAGE_PREFIX}${this.cfg.baseUrl}|${this.cfg.patientActor}`;
  }

  private async loadCalls() {
    try {
      const raw = await AsyncStorage.getItem(this.storageKey);
      if (raw) this.calls = { ...(JSON.parse(raw) as Record<string, CallLink>), ...this.calls };
    } catch {
      // storage unavailable: tracking works until the app restarts
    }
  }

  private saveCalls() {
    AsyncStorage.setItem(this.storageKey, JSON.stringify(this.calls)).catch(() => {});
  }

  private async loadStage() {
    try {
      const s = (await rawFetch(this.cfg.baseUrl, 'GET', '/api/demo/scenario')) as { stageLocation?: LatLng };
      if (s?.stageLocation && !this.closed) {
        this.stage = s.stageLocation;
        this.onStage?.(s.stageLocation);
      }
    } catch {
      // older backend or offline: keep the app's own demo point
    }
  }

  private async checkHealth() {
    try {
      await rawFetch(this.cfg.baseUrl, 'GET', '/health');
      this.health = 'connected';
    } catch {
      this.health = 'disconnected';
    }
    this.recompute();
  }

  private recompute() {
    const links = [this.patient, this.volunteer].filter((l): l is ActorLink => !!l && l.status !== 'idle');
    let next: ConnectionStatus;
    if (this.health === 'disconnected' || links.some((l) => l.status === 'disconnected')) next = 'disconnected';
    else if (links.length && links.every((l) => l.status === 'connected')) next = 'connected';
    else if (links.length) next = 'connecting';
    else next = this.health;
    if (next !== this.current) {
      this.current = next;
      this.statusListeners.forEach((l) => l(next));
    }
  }

  private emit(msg: ServerMsg) {
    this.listeners.forEach((l) => l(msg));
  }

  private reportError(e: unknown) {
    const text = e instanceof Error ? e.message : String(e);
    this.errorListeners.forEach((l) => l(text));
  }

  // ---- patient --------------------------------------------------------------------------------------

  private patientLink() {
    this.patient ??= new ActorLink(this.cfg, this.cfg.patientActor, this.cfg.patientPin, (cases) => this.onPatientCases(cases), () => this.recompute());
    this.patient.startLive();
    return this.patient;
  }

  private onPatientCases(cases: BackendCase[]) {
    const byId = new Map(cases.map((c) => [c.id, c]));
    for (const [clientId, link] of Object.entries(this.calls)) {
      const b = byId.get(link.serverId);
      if (b) {
        this.seenServer.add(link.serverId);
        this.pushPatient(clientId, link, b);
      } else if (this.seenServer.has(link.serverId)) {
        // the case vanished (demo reset): end tracking on the phone instead of freezing
        this.emitPatientEnd(clientId, link);
      }
    }
  }

  private pushPatient(clientId: string, link: CallLink, b: BackendCase) {
    const memo = (this.memos[clientId] ??= {});
    const view = patientView(link, clientId, b, memo);
    const json = JSON.stringify({ ...view, updatedAt: 0 });
    if (json === this.lastPatientJson[clientId]) return;
    this.lastPatientJson[clientId] = json;
    this.emit({ type: 'call.updated', view });
    if (b.status === 'closed') this.forgetCall(clientId);
  }

  private emitPatientEnd(clientId: string, link: CallLink) {
    this.emit({
      type: 'call.updated',
      view: {
        callId: clientId,
        status: 'cancelled',
        priority: 'P3',
        suspectedArrest: false,
        patientLocation: link.location,
        volunteers: [],
        aedOnScene: false,
        messages: [],
        locationSharingEnded: true,
        updatedAt: Date.now(),
      },
    });
    this.forgetCall(clientId);
  }

  private forgetCall(clientId: string) {
    delete this.calls[clientId];
    delete this.memos[clientId];
    delete this.lastPatientJson[clientId];
    this.saveCalls();
  }

  private async createCall(call: NewCall) {
    await this.loaded;
    const offline = call.channel === 'sms_fallback';
    const body = toCaseBody(call, offline);
    const link = this.patientLink();
    // Same Idempotency-Key + same body on every retry, so a flaky network never creates two cases.
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await link.request<BackendCase>('POST', offline ? '/api/cases/sync' : '/api/cases', body, { 'Idempotency-Key': call.id });
        this.calls[call.id] = { serverId: res.id, location: call.location, profile: call.triage.profile };
        this.saveCalls();
        this.seenServer.add(res.id);
        this.errorListeners.forEach((l) => l(undefined));
        this.pushPatient(call.id, this.calls[call.id], res);
        return;
      } catch (e) {
        if (this.closed) return;
        if (!RETRYABLE(e) || attempt >= 5) {
          this.reportError(e);
          return;
        }
        await sleep(Math.min(10_000, 1000 * 2 ** attempt));
      }
    }
  }

  private async caseCommand(clientId: string, path: string, body?: unknown) {
    await this.loaded;
    const link = this.calls[clientId];
    if (!link) return;
    try {
      const res = await this.patientLink().request<BackendCase>('POST', `/api/cases/${link.serverId}/${path}`, body ?? {});
      this.pushPatient(clientId, link, res);
    } catch (e) {
      this.reportError(e);
    }
  }

  // ---- volunteer ------------------------------------------------------------------------------------

  /** Rating board with the signed-in volunteer's own line. */
  leaderboard() {
    return this.volunteerLink().request<import('./index').Leaderboard>('GET', '/api/volunteers/leaderboard');
  }

  private volunteerLink() {
    this.volunteer ??= new ActorLink(this.cfg, this.cfg.volunteerActor, this.cfg.volunteerPin, (cases) => this.onVolunteerCases(cases), () => this.recompute());
    this.volunteer.startLive();
    return this.volunteer;
  }

  private onVolunteerCases(cases: BackendCase[]) {
    const now = Date.now();
    const present = new Set<string>();
    for (const b of cases) {
      present.add(b.id);
      this.handleVolunteerCase(b, now);
    }
    // invitations or missions that disappeared (declined, closed, demo reset)
    for (const id of [...this.alerted, ...Object.keys(this.missionJson)]) {
      if (present.has(id) || this.released.has(id)) continue;
      this.released.add(id);
      this.emit({ type: 'volunteer.released', callId: id, reason: this.missionJson[id] ? 'closed' : 'expired' });
    }
  }

  private handleVolunteerCase(b: BackendCase, now: number) {
    if (this.released.has(b.id)) return;
    const firstSeenAt = (this.alertSeen[b.id] ??= now);
    const u = volunteerUpdate(b, { firstSeenAt, device: this.device, stage: this.stage }, now);
    if (u.kind === 'alert') {
      if (this.alerted.has(b.id)) return; // ring once per invitation
      this.alerted.add(b.id);
      this.emit({ type: 'volunteer.alert', alert: u.alert });
    } else if (u.kind === 'mission') {
      const json = JSON.stringify(u.mission);
      if (json === this.missionJson[b.id]) return;
      this.missionJson[b.id] = json;
      this.emit({ type: 'volunteer.mission', mission: u.mission });
    } else if (u.kind === 'released') {
      if (!this.alerted.has(b.id) && !this.missionJson[b.id]) return; // nothing on screen to release
      this.released.add(b.id);
      this.emit({ type: 'volunteer.released', callId: b.id, reason: u.reason });
    }
  }

  private async volunteerCommand(caseId: string, path: string, body?: unknown) {
    try {
      const res = await this.volunteerLink().request<BackendCase>('POST', `/api/cases/${caseId}/${path}`, body ?? {});
      if (res?.id) this.handleVolunteerCase(res, Date.now());
    } catch (e) {
      // 409 = already done or the position was taken: the next snapshot shows the real state
      if (!(e instanceof ApiError && e.status === 409)) this.reportError(e);
    }
  }

  private async respond(caseId: string, accept: boolean) {
    if (!accept) {
      this.released.add(caseId); // the user dismissed it: don't ring again
      return this.volunteerCommand(caseId, 'decline');
    }
    await this.volunteerCommand(caseId, 'accept');
    await this.volunteerCommand(caseId, 'volunteer-status', { status: 'en_route' });
  }

  /** Demo button: create a synthetic cardiac-arrest call at the stage point as a second patient actor. */
  private async triggerDemoCall() {
    try {
      const actor = this.cfg.patientActor === 'patient-2' ? 'patient-1' : 'patient-2';
      this.trigger ??= new ActorLink(this.cfg, actor, this.cfg.patientPin, () => {}, () => {});
      const scenario = (await rawFetch(this.cfg.baseUrl, 'GET', '/api/demo/scenario')) as {
        stageLocation: LatLng;
        triageAnswers: Record<string, string>;
      };
      await this.trigger.request('POST', '/api/cases', { ...scenario.triageAnswers, location: scenario.stageLocation, locationConsent: true }, {
        'Idempotency-Key': `demo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      });
    } catch (e) {
      this.reportError(e);
    }
  }

  // ---- EmergencyService -----------------------------------------------------------------------------

  send(msg: ClientMsg) {
    switch (msg.type) {
      case 'call.create':
        void this.createCall(msg.call);
        break;
      case 'call.watch':
        void this.loaded.then(() => {
          if (this.calls[msg.callId]) this.patientLink();
        });
        break;
      case 'call.message': {
        const preset = presetFor(msg.key);
        if (preset) void this.caseCommand(msg.callId, 'messages', preset);
        break;
      }
      case 'call.worsened':
        void this.caseCommand(msg.callId, 'worsened');
        break;
      case 'call.cancel':
        // Only the dispatcher can cancel on the backend; the phone stops tracking.
        this.forgetCall(msg.callId);
        break;
      case 'call.cpr_started':
        break; // reported by the CPR volunteer, not the caller
      case 'volunteer.register':
        this.device = msg.position;
        if (this.cfg.volunteerActor) this.volunteerLink(); // only a signed-in volunteer account gets alerts
        break;
      case 'volunteer.respond':
        void this.respond(msg.callId, msg.accept);
        break;
      case 'volunteer.aed_picked':
        void this.volunteerCommand(msg.callId, 'volunteer-status', { status: 'aed_picked' });
        break;
      case 'volunteer.arrived': {
        let role: 'cpr' | 'aed_runner' = 'cpr';
        try {
          role = (JSON.parse(this.missionJson[msg.callId] ?? '{}') as { role?: 'cpr' | 'aed_runner' }).role ?? 'cpr';
        } catch {
          // default cpr
        }
        void this.volunteerCommand(msg.callId, 'volunteer-status', { status: arrivalStatus(role) }).then(() => {
          if (role === 'cpr') return this.volunteerCommand(msg.callId, 'volunteer-status', { status: 'cpr_started' });
        });
        break;
      }
      case 'volunteer.debrief':
        void this.volunteerCommand(msg.callId, 'debrief', { wellbeing: msg.wellbeing });
        break;
      case 'volunteer.position': {
        this.device = msg.position;
        // the backend shows the responder to the dispatcher and the caller; at most every 5 s per mission
        const now = Date.now();
        if (!this.missionJson[msg.callId] || now - (this.lastPositionSent[msg.callId] ?? 0) < 5000) break;
        this.lastPositionSent[msg.callId] = now;
        void this.volunteerCommand(msg.callId, 'location', { lat: msg.position.lat, lng: msg.position.lng });
        break;
      }
      case 'demo.trigger_alert':
        void this.triggerDemoCall();
        break;
      case 'demo.set_speed':
        break; // the backend simulator speed is set by the dispatcher
    }
  }

  setHello(msgs: ClientMsg[]) {
    for (const m of msgs) if (m.type === 'call.watch' || m.type === 'volunteer.register') this.send(m);
  }

  subscribe(l: (m: ServerMsg) => void) {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }
  status() {
    return this.current;
  }
  onStatus(l: (s: ConnectionStatus) => void) {
    this.statusListeners.add(l);
    return () => void this.statusListeners.delete(l);
  }
  onError(l: (e: string | undefined) => void) {
    this.errorListeners.add(l);
    return () => void this.errorListeners.delete(l);
  }
  close() {
    this.closed = true;
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.patient?.close();
    this.volunteer?.close();
    this.trigger?.close();
    this.listeners.clear();
    this.statusListeners.clear();
    this.errorListeners.clear();
  }
}
