// Simulation engine: stands in for the dispatcher, brigades and hospital so the user app can be
// demonstrated end to end. Pure TypeScript (no React Native imports) so it runs both inside the
// app (MockService, single device) and in Node (mock-server, several devices on one Wi-Fi).
//
// Everything here is synthetic. The backend team replaces this with the real system.

import { distanceM, driveEtaMin, offsetM, ROAD_FACTOR, stepTowards, walkEtaMin, WALK_KMH } from '../core/geo';
import type {
  AedPoint,
  BrigadeProfile,
  CallStatus,
  ChatMessage,
  LatLng,
  NewCall,
  PatientCallView,
  Priority,
  ReleaseReason,
  VolunteerMission,
  VolunteerPhase,
  VolunteerProfile,
  VolunteerRole,
} from '../core/types';
import type { ClientMsg, Outbound } from '../services/protocol';

export const ALERT_RADIUS_M = 800;
export const MAX_ALERTED = 4;
export const MAX_ACCEPTED = 3;
const ALERT_TTL_MS = 60_000;
const DISPATCH_DELAY_MS = 4_000; // simulated dispatcher review + one-click confirm
const VOLUNTEER_ALERT_DELAY_MS = 1_000;
const ON_SCENE_TO_TRANSPORT_MS = 15_000;
const TRANSPORT_TO_CLOSE_MS = 15_000;
const DEMO_START_OFFSET_M = 420; // a real volunteer standing next to the patient starts "420 m away"

interface SimBrigade {
  id: string;
  name: string;
  profile: BrigadeProfile;
  position: LatLng;
  kmh: number;
}

interface SimVolunteer {
  profile: VolunteerProfile;
  position: LatLng;
  available: boolean;
  real: boolean; // a connected phone, vs. a simulated volunteer
  activeCallId?: string;
}

interface Assignment {
  volunteerId: string;
  role: VolunteerRole;
  phase: VolunteerPhase;
  aed?: AedPoint;
  startedAt: number;
}

interface SimCall {
  call: NewCall;
  priority: Priority;
  status: CallStatus;
  statusAt: number;
  hasPatientDevice: boolean;
  fleet: SimBrigade[];
  aeds: AedPoint[];
  brigade?: SimBrigade;
  alerted: Map<string, number>; // volunteerId → alertedAt
  responded: Set<string>;
  assignments: Assignment[];
  messages: ChatMessage[];
  cprStartedAt?: number;
  aedOnScene: boolean;
  hospitalName?: string;
  timers: { at: number; action: 'alert_volunteers' | 'dispatch' | 'transport' | 'close' }[];
  pendingResponses: { at: number; volunteerId: string; accept: boolean }[];
}

const PENALTY: Record<'exact' | 'reanimation' | 'reanimation_p3' | 'general' | 'other', number> = {
  exact: 0,
  reanimation: 1,
  reanimation_p3: 6,
  general: 4,
  other: 8,
};

const HOSPITAL_BY_PROFILE: Record<BrigadeProfile, string> = {
  reanimation: 'Kardiologiýa merkezi',
  cardio: 'Kardiologiýa merkezi',
  trauma: 'Şikes merkezi',
  pediatric: 'Çagalar hassahanasy',
  general: '1-nji Köpugurly hassahana',
};

export interface EngineOptions {
  now?: () => number;
  speed?: number; // simulated seconds per real second
}

export class SimEngine {
  private calls = new Map<string, SimCall>();
  private volunteers = new Map<string, SimVolunteer>();
  private now: () => number;
  private speed: number;
  private lastTick: number;

  constructor(opts: EngineOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.speed = opts.speed ?? 6;
    this.lastTick = this.now();
  }

  setSpeed(speed: number) {
    this.speed = Math.max(1, Math.min(30, speed));
  }

  // ───────────────────────── inbound ─────────────────────────

  handle(msg: ClientMsg): Outbound[] {
    const out: Outbound[] = [];
    switch (msg.type) {
      case 'call.create':
        this.createCall(msg.call, true);
        break;
      case 'call.watch':
        break;
      case 'call.message': {
        const c = this.calls.get(msg.callId);
        if (!c) break;
        c.messages.push({ at: this.now(), from: 'patient', key: msg.key });
        if (msg.key === 'cannot_speak') c.messages.push({ at: this.now() + 1, from: 'dispatcher', key: 'disp_help_coming' });
        if (msg.key === 'cpr_started') c.cprStartedAt ??= this.now();
        break;
      }
      case 'call.worsened': {
        const c = this.calls.get(msg.callId);
        if (!c) break;
        c.priority = 'P1';
        c.messages.push({ at: this.now(), from: 'patient', key: 'getting_worse' });
        c.messages.push({ at: this.now() + 1, from: 'dispatcher', key: 'disp_stay_with_patient' });
        break;
      }
      case 'call.cpr_started': {
        const c = this.calls.get(msg.callId);
        if (c) c.cprStartedAt ??= this.now();
        break;
      }
      case 'call.cancel': {
        const c = this.calls.get(msg.callId);
        if (!c) break;
        this.setStatus(c, 'cancelled');
        out.push(...this.releaseAll(c, 'cancelled'));
        break;
      }
      case 'volunteer.register': {
        const existing = this.volunteers.get(msg.profile.id);
        this.volunteers.set(msg.profile.id, {
          profile: msg.profile,
          position: existing?.activeCallId ? existing.position : msg.position,
          available: msg.available,
          real: true,
          activeCallId: existing?.activeCallId,
        });
        break;
      }
      case 'volunteer.respond':
        out.push(...this.respond(msg.callId, msg.volunteerId, msg.accept));
        break;
      case 'volunteer.aed_picked': {
        const a = this.findAssignment(msg.callId, msg.volunteerId);
        const v = this.volunteers.get(msg.volunteerId);
        if (a && v && a.phase === 'to_aed' && a.aed) {
          v.position = { ...a.aed.position };
          a.phase = 'to_patient';
        }
        break;
      }
      case 'volunteer.arrived': {
        const c = this.calls.get(msg.callId);
        const a = this.findAssignment(msg.callId, msg.volunteerId);
        const v = this.volunteers.get(msg.volunteerId);
        if (c && a && v && a.phase !== 'released') {
          v.position = { ...c.call.location };
          this.arrive(c, a);
        }
        break;
      }
      case 'demo.trigger_alert': {
        const v = this.volunteers.get(msg.volunteerId);
        if (!v) break;
        const t = this.now();
        const location = offsetM(v.position, -300, -297); // ≈ 420 m south-west
        const call: NewCall = {
          id: `C-DEMO${t.toString(36).toUpperCase().slice(-4)}`,
          createdAt: t,
          location,
          answers: { category: 'heart', conscious: 'no', breathing: 'none', redFlag: 'unknown' },
          triage: { priority: 'P1', suspectedArrest: true, profile: 'reanimation', reasons: ['not_breathing', 'unconscious'] },
          cannotSpeak: false,
          familyConsent: false,
          channel: 'app',
        };
        const c = this.createCall(call, false);
        c.timers = c.timers.map((tm) => (tm.action === 'alert_volunteers' ? { ...tm, at: t } : tm));
        break;
      }
      case 'demo.set_speed':
        this.setSpeed(msg.speed);
        break;
    }
    return out;
  }

  /** Current patient view of a call (for call.watch / initial render). */
  viewFor(callId: string): PatientCallView | undefined {
    const c = this.calls.get(callId);
    return c ? this.patientView(c) : undefined;
  }

  // ───────────────────────── clock ─────────────────────────

  tick(): Outbound[] {
    const t = this.now();
    const dtSimS = ((t - this.lastTick) / 1000) * this.speed;
    this.lastTick = t;
    const out: Outbound[] = [];

    for (const c of this.calls.values()) {
      if (c.status === 'closed' || c.status === 'cancelled') continue;

      // timers
      for (const tm of c.timers.filter((x) => x.at <= t)) {
        c.timers = c.timers.filter((x) => x !== tm);
        if (tm.action === 'alert_volunteers') out.push(...this.alertVolunteers(c));
        if (tm.action === 'dispatch') this.dispatch(c);
        if (tm.action === 'transport') {
          c.hospitalName = HOSPITAL_BY_PROFILE[c.call.triage.profile];
          if (c.call.answers.category === 'obstetric') c.hospitalName = 'Perinatal merkezi';
          if (c.call.stroke) c.hospitalName = 'Newrologiýa merkezi (KT bar)';
          this.setStatus(c, 'transporting');
          c.timers.push({ at: t + TRANSPORT_TO_CLOSE_MS, action: 'close' });
        }
        if (tm.action === 'close') {
          this.setStatus(c, 'closed');
          out.push(...this.releaseAll(c, 'closed'));
        }
      }

      // simulated volunteers answering
      for (const r of c.pendingResponses.filter((x) => x.at <= t)) {
        c.pendingResponses = c.pendingResponses.filter((x) => x !== r);
        out.push(...this.respond(c.call.id, r.volunteerId, r.accept));
      }

      // alert expiry
      for (const [vid, at] of c.alerted) {
        if (!c.responded.has(vid) && t - at > ALERT_TTL_MS) {
          c.responded.add(vid);
          if (this.volunteers.get(vid)?.real) out.push({ to: { volunteer: vid }, msg: { type: 'volunteer.released', callId: c.call.id, reason: 'expired' } });
        }
      }

      // movement
      if (c.brigade && c.status === 'dispatched') {
        const stepM = (c.brigade.kmh / 3.6 / ROAD_FACTOR) * dtSimS;
        const r = stepTowards(c.brigade.position, c.call.location, stepM);
        c.brigade.position = r.point;
        if (r.arrived) {
          this.setStatus(c, 'on_scene');
          out.push(...this.releaseAll(c, 'brigade_arrived'));
          c.timers.push({ at: t + ON_SCENE_TO_TRANSPORT_MS, action: 'transport' });
        }
      }
      for (const a of c.assignments) {
        if (a.phase !== 'to_aed' && a.phase !== 'to_patient') continue;
        const v = this.volunteers.get(a.volunteerId);
        if (!v) continue;
        const stepM = (WALK_KMH / 3.6) * dtSimS;
        const target = a.phase === 'to_aed' && a.aed ? a.aed.position : c.call.location;
        const r = stepTowards(v.position, target, stepM);
        v.position = r.point;
        if (r.arrived) {
          if (a.phase === 'to_aed') a.phase = 'to_patient';
          else this.arrive(c, a);
        }
      }

      // push state
      if (c.hasPatientDevice) out.push({ to: { call: c.call.id }, msg: { type: 'call.updated', view: this.patientView(c) } });
      for (const a of c.assignments) {
        const v = this.volunteers.get(a.volunteerId);
        if (v?.real && a.phase !== 'released') {
          out.push({ to: { volunteer: a.volunteerId }, msg: { type: 'volunteer.mission', mission: this.missionView(c, a, v) } });
        }
      }
    }
    return out;
  }

  // ───────────────────────── internals ─────────────────────────

  private createCall(call: NewCall, hasPatientDevice: boolean): SimCall {
    const t = this.now();
    const c: SimCall = {
      call,
      priority: call.triage.priority,
      status: 'received',
      statusAt: t,
      hasPatientDevice,
      fleet: makeFleet(call.location),
      aeds: makeAeds(call.location),
      alerted: new Map(),
      responded: new Set(),
      assignments: [],
      messages: [],
      aedOnScene: false,
      timers: [{ at: t + DISPATCH_DELAY_MS, action: 'dispatch' }],
      pendingResponses: [],
    };
    if (call.triage.suspectedArrest) {
      c.timers.push({ at: t + VOLUNTEER_ALERT_DELAY_MS, action: 'alert_volunteers' });
      this.spawnSimulatedVolunteers(call);
    }
    if (call.cannotSpeak) c.messages.push({ at: t, from: 'dispatcher', key: 'disp_help_coming' });
    this.calls.set(call.id, c);
    return c;
  }

  /** Simulated volunteers placed around each arrest call so the demo works anywhere. */
  private spawnSimulatedVolunteers(call: NewCall) {
    const base = call.id;
    const mk = (n: number, kind: VolunteerProfile['kind'], dx: number, dy: number, validUntil = '2027-06-30') => {
      const id = `SIM-${base}-${n}`;
      this.volunteers.set(id, {
        profile: {
          id,
          displayName: `Meýletinçi #${20 + n}`,
          kind,
          verified: true,
          certificateValidUntil: validUntil,
          stats: { responses: 3 + n, trainingMinutes: 120 },
        },
        position: offsetM(call.location, dx, dy),
        available: true,
        real: false,
      });
    };
    mk(1, 'student', 230, 180); // ≈ 290 m
    mk(2, 'nurse', -380, 300); // ≈ 480 m
    mk(3, 'doctor', 520, -460); // ≈ 690 m
    mk(4, 'student', 120, 90, '2025-01-31'); // expired certificate → never alerted
  }

  private alertVolunteers(c: SimCall): Outbound[] {
    const out: Outbound[] = [];
    const today = new Date(this.now()).toISOString().slice(0, 10);
    const eligible = [...this.volunteers.values()]
      .filter(
        (v) =>
          v.available &&
          v.profile.verified &&
          v.profile.certificateValidUntil >= today &&
          !v.activeCallId &&
          distanceM(v.position, c.call.location) <= ALERT_RADIUS_M,
      )
      .sort((a, b) => distanceM(a.position, c.call.location) - distanceM(b.position, c.call.location))
      .slice(0, MAX_ALERTED);

    const t = this.now();
    let simIndex = 0;
    for (const v of eligible) {
      c.alerted.set(v.profile.id, t);
      if (v.real) {
        out.push({
          to: { volunteer: v.profile.id },
          msg: {
            type: 'volunteer.alert',
            alert: {
              callId: c.call.id,
              category: c.call.answers.category,
              priority: c.priority,
              location: c.call.location,
              distanceM: Math.max(distanceM(v.position, c.call.location), nearSameSpot(v.position, c.call.location) ? DEMO_START_OFFSET_M : 0),
              createdAt: t,
              expiresAt: t + ALERT_TTL_MS,
            },
          },
        });
      } else {
        // simulated volunteers: first accepts after 3 s, second after 5 s, third declines
        const delays = [3_000, 5_000, 6_000];
        const accept = simIndex < 2;
        c.pendingResponses.push({ at: t + (delays[simIndex] ?? 7_000), volunteerId: v.profile.id, accept });
        simIndex++;
      }
    }
    return out;
  }

  private respond(callId: string, volunteerId: string, accept: boolean): Outbound[] {
    const c = this.calls.get(callId);
    const v = this.volunteers.get(volunteerId);
    if (!c || !v || c.responded.has(volunteerId) || !c.alerted.has(volunteerId)) return [];
    c.responded.add(volunteerId);
    if (!accept) return [];
    if (c.status === 'closed' || c.status === 'cancelled' || c.status === 'on_scene' || c.status === 'transporting') {
      return [{ to: { volunteer: volunteerId }, msg: { type: 'volunteer.released', callId, reason: 'brigade_arrived' } }];
    }
    if (c.assignments.length >= MAX_ACCEPTED) {
      return [{ to: { volunteer: volunteerId }, msg: { type: 'volunteer.released', callId, reason: 'covered' } }];
    }

    if (v.real && nearSameSpot(v.position, c.call.location)) {
      v.position = offsetM(c.call.location, -300, -297); // demo: start 420 m away so the walk is visible
    }

    const hasCpr = c.assignments.some((a) => a.role === 'cpr');
    const hasRunner = c.assignments.some((a) => a.role === 'aed_runner');
    let role: VolunteerRole = 'cpr';
    let aed: AedPoint | undefined;
    if (hasCpr && !hasRunner) {
      aed = this.bestAed(c, v.position);
      if (aed) role = 'aed_runner';
    }
    c.assignments.push({ volunteerId, role, phase: role === 'aed_runner' ? 'to_aed' : 'to_patient', aed, startedAt: this.now() });
    v.activeCallId = callId;

    const out: Outbound[] = [];
    if (c.assignments.length >= MAX_ACCEPTED) {
      for (const vid of c.alerted.keys()) {
        if (!c.responded.has(vid)) {
          c.responded.add(vid);
          if (this.volunteers.get(vid)?.real) {
            out.push({ to: { volunteer: vid }, msg: { type: 'volunteer.released', callId, reason: 'covered' } });
          }
        }
      }
    }
    if (v.real) {
      const a = c.assignments[c.assignments.length - 1];
      out.push({ to: { volunteer: volunteerId }, msg: { type: 'volunteer.mission', mission: this.missionView(c, a, v) } });
    }
    return out;
  }

  /** An AED is worth fetching only if volunteer → AED → patient beats the ambulance by ≥ 1 min. */
  private bestAed(c: SimCall, from: LatLng): AedPoint | undefined {
    const brigadeEta = this.brigadeEtaMin(c) ?? this.bestBrigade(c).eta;
    const hour = new Date(this.now()).getHours();
    const open = c.aeds.filter((a) => {
      if (a.access === '24h') return true;
      const fromH = Number(a.openFrom?.slice(0, 2) ?? 0);
      const toH = Number(a.openTo?.slice(0, 2) ?? 24);
      return hour >= fromH && hour < toH;
    });
    let best: { aed: AedPoint; eta: number } | undefined;
    for (const aed of open) {
      const eta = walkEtaMin(from, aed.position) + walkEtaMin(aed.position, c.call.location);
      if (eta < brigadeEta - 1 && (!best || eta < best.eta)) best = { aed, eta };
    }
    return best?.aed;
  }

  private bestBrigade(c: SimCall): { brigade: SimBrigade; eta: number } {
    const need = c.call.triage.profile;
    let best: { brigade: SimBrigade; eta: number; score: number } | undefined;
    for (const b of c.fleet) {
      const eta = driveEtaMin(b.position, c.call.location, c.priority === 'P1' ? 45 : 35);
      let penalty = PENALTY.other;
      if (b.profile === need) penalty = PENALTY.exact;
      else if (b.profile === 'reanimation') penalty = c.priority === 'P3' ? PENALTY.reanimation_p3 : PENALTY.reanimation;
      else if (b.profile === 'general') penalty = PENALTY.general;
      const score = eta + penalty;
      if (!best || score < best.score) best = { brigade: b, eta, score };
    }
    // fleet is never empty
    return { brigade: best!.brigade, eta: best!.eta };
  }

  private dispatch(c: SimCall) {
    if (c.status !== 'received') return;
    const { brigade } = this.bestBrigade(c);
    c.brigade = { ...brigade, kmh: c.priority === 'P1' ? 45 : 35 };
    this.setStatus(c, 'dispatched');
    c.messages.push({ at: this.now(), from: 'dispatcher', key: 'disp_help_coming' });
    if (c.call.triage.suspectedArrest) c.messages.push({ at: this.now() + 1, from: 'dispatcher', key: 'disp_start_cpr' });
  }

  private arrive(c: SimCall, a: Assignment) {
    a.phase = 'on_scene';
    if (a.role === 'cpr' || !c.cprStartedAt) c.cprStartedAt ??= this.now();
    if (a.role === 'aed_runner') c.aedOnScene = true;
  }

  private releaseAll(c: SimCall, reason: ReleaseReason): Outbound[] {
    const out: Outbound[] = [];
    for (const a of c.assignments) {
      if (a.phase === 'released') continue;
      a.phase = 'released';
      const v = this.volunteers.get(a.volunteerId);
      if (v) v.activeCallId = undefined;
      if (v?.real) out.push({ to: { volunteer: a.volunteerId }, msg: { type: 'volunteer.released', callId: c.call.id, reason } });
    }
    for (const vid of c.alerted.keys()) {
      if (!c.responded.has(vid)) {
        c.responded.add(vid);
        if (this.volunteers.get(vid)?.real) {
          out.push({ to: { volunteer: vid }, msg: { type: 'volunteer.released', callId: c.call.id, reason } });
        }
      }
    }
    return out;
  }

  private setStatus(c: SimCall, s: CallStatus) {
    c.status = s;
    c.statusAt = this.now();
  }

  private findAssignment(callId: string, volunteerId: string): Assignment | undefined {
    return this.calls.get(callId)?.assignments.find((a) => a.volunteerId === volunteerId);
  }

  private brigadeEtaMin(c: SimCall): number | undefined {
    if (!c.brigade || c.status !== 'dispatched') return undefined;
    return driveEtaMin(c.brigade.position, c.call.location, c.brigade.kmh);
  }

  private patientView(c: SimCall): PatientCallView {
    return {
      callId: c.call.id,
      status: c.status,
      priority: c.priority,
      suspectedArrest: c.call.triage.suspectedArrest,
      patientLocation: c.call.location,
      brigade: c.brigade
        ? {
            profile: c.brigade.profile,
            position: c.brigade.position,
            etaMin: c.status === 'dispatched' ? driveEtaMin(c.brigade.position, c.call.location, c.brigade.kmh) : 0,
          }
        : undefined,
      volunteers: c.assignments
        .filter((a) => a.phase !== 'released' || c.status === 'on_scene')
        .map((a) => {
          const v = this.volunteers.get(a.volunteerId);
          const pos = v?.position ?? c.call.location;
          return { role: a.role, phase: a.phase, position: pos, etaMin: this.volunteerEta(c, a, pos) };
        }),
      aedOnScene: c.aedOnScene,
      cprStartedAt: c.cprStartedAt,
      hospitalName: c.hospitalName,
      messages: [...c.messages].sort((x, y) => x.at - y.at),
      locationSharingEnded: c.status === 'closed' || c.status === 'cancelled',
      updatedAt: this.now(),
    };
  }

  private volunteerEta(c: SimCall, a: Assignment, pos: LatLng): number {
    if (a.phase === 'to_aed' && a.aed) return walkEtaMin(pos, a.aed.position) + walkEtaMin(a.aed.position, c.call.location);
    if (a.phase === 'to_patient') return walkEtaMin(pos, c.call.location);
    return 0;
  }

  private missionView(c: SimCall, a: Assignment, v: SimVolunteer): VolunteerMission {
    return {
      callId: c.call.id,
      role: a.role,
      phase: a.phase,
      category: c.call.answers.category,
      patientLocation: c.call.location,
      position: v.position,
      etaMin: this.volunteerEta(c, a, v.position),
      aed: a.aed,
      brigadeEtaMin: this.brigadeEtaMin(c),
      otherVolunteers: c.assignments.filter((x) => x !== a && x.phase !== 'released').length,
      startedAt: a.startedAt,
    };
  }
}

function nearSameSpot(a: LatLng, b: LatLng) {
  return distanceM(a, b) < 50;
}

/** Fictional ambulance fleet, placed relative to the call so the demo works anywhere. */
function makeFleet(at: LatLng): SimBrigade[] {
  return [
    { id: 'B-1', name: 'B-1 Umumy', profile: 'general', position: offsetM(at, 1400, 1100), kmh: 35 },
    { id: 'B-2', name: 'B-2 Umumy', profile: 'general', position: offsetM(at, -2600, 1500), kmh: 35 },
    { id: 'B-3', name: 'B-3 Kardiologiýa', profile: 'cardio', position: offsetM(at, 2500, -2400), kmh: 35 },
    { id: 'B-4', name: 'B-4 Reanimasiýa', profile: 'reanimation', position: offsetM(at, -2900, -2600), kmh: 35 },
    { id: 'B-5', name: 'B-5 Çagalar', profile: 'pediatric', position: offsetM(at, 4000, 3000), kmh: 35 },
    { id: 'B-6', name: 'B-6 Şikes', profile: 'trauma', position: offsetM(at, -3000, 2200), kmh: 35 },
  ];
}

/** Fictional AED points near the call. */
function makeAeds(at: LatLng): AedPoint[] {
  return [
    { id: 'AED-1', name: 'Söwda merkezi — 1-nji gat, girelgäniň ýanynda', position: offsetM(at, -180, 170), access: '24h' },
    { id: 'AED-2', name: 'Sport toplumy — kabulhana', position: offsetM(at, 420, 380), access: 'business_hours', openFrom: '09:00', openTo: '21:00' },
  ];
}
