import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEMO_LOCATION, distanceM } from '../core/geo';
import { triage } from '../core/triage';
import type { NewCall, PatientCallView, TriageAnswers, VolunteerProfile } from '../core/types';
import type { Outbound } from '../services/protocol';
import { SimEngine } from './engine';

function clock(start = Date.parse('2026-12-15T14:00:00Z')) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

function makeCall(answers: TriageAnswers, at: number): NewCall {
  return {
    id: 'C-TEST01',
    createdAt: at,
    location: DEMO_LOCATION,
    answers,
    triage: triage(answers),
    cannotSpeak: false,
    familyConsent: false,
    channel: 'app',
  };
}

function lastView(out: Outbound[]): PatientCallView | undefined {
  const m = [...out].reverse().find((o) => o.msg.type === 'call.updated');
  return m?.msg.type === 'call.updated' ? m.msg.view : undefined;
}

function run(engine: SimEngine, c: ReturnType<typeof clock>, seconds: number) {
  const out: Outbound[] = [];
  for (let i = 0; i < seconds; i++) {
    c.advance(1000);
    out.push(...engine.tick());
  }
  return out;
}

const arrest: TriageAnswers = { category: 'heart', conscious: 'no', breathing: 'none', redFlag: 'unknown' };

test('arrest call: volunteers (CPR + AED runner) arrive before the ambulance, then it closes', () => {
  const c = clock();
  const e = new SimEngine({ now: c.now, speed: 6 });
  e.handle({ type: 'call.create', call: makeCall(arrest, c.now()) });

  let out = run(e, c, 8);
  let v = lastView(out)!;
  assert.equal(v.status, 'dispatched');
  assert.equal(v.brigade?.profile, 'reanimation');
  assert.equal(v.volunteers.length, 2, 'two simulated volunteers accepted');
  assert.deepEqual(v.volunteers.map((x) => x.role).sort(), ['aed_runner', 'cpr']);

  // run until the brigade arrives
  let cprBeforeBrigade = false;
  for (let i = 0; i < 200 && v.status === 'dispatched'; i++) {
    out = run(e, c, 1);
    v = lastView(out) ?? v;
    if (v.status === 'dispatched' && v.cprStartedAt && v.aedOnScene) cprBeforeBrigade = true;
  }
  assert.equal(v.status, 'on_scene');
  assert.ok(cprBeforeBrigade, 'CPR started and AED arrived before the ambulance');

  out = run(e, c, 16);
  v = lastView(out) ?? v;
  assert.equal(v.status, 'transporting');
  assert.equal(v.hospitalName, 'Kardiologiýa merkezi');

  out = run(e, c, 16);
  v = lastView(out) ?? v;
  assert.equal(v.status, 'closed');
  assert.equal(v.locationSharingEnded, true);
});

test('non-arrest call does not alert volunteers; trauma → trauma brigade', () => {
  const c = clock();
  const e = new SimEngine({ now: c.now });
  e.handle({ type: 'call.create', call: makeCall({ category: 'trauma', conscious: 'yes', breathing: 'normal', redFlag: 'yes' }, c.now()) });
  const v = lastView(run(e, c, 6))!;
  assert.equal(v.volunteers.length, 0);
  assert.equal(v.brigade?.profile, 'trauma');
});

test('a real volunteer phone gets an alert, accepts, and receives a mission', () => {
  const c = clock();
  const e = new SimEngine({ now: c.now });
  const profile: VolunteerProfile = {
    id: 'V-REAL',
    displayName: 'Meýletinçi #12',
    kind: 'student',
    verified: true,
    certificateValidUntil: '2027-06-30',
    stats: { responses: 0, trainingMinutes: 0 },
  };
  e.handle({ type: 'volunteer.register', profile, position: DEMO_LOCATION, available: true });
  e.handle({ type: 'call.create', call: makeCall(arrest, c.now()) });

  const out = run(e, c, 2);
  const alert = out.find((o) => 'volunteer' in o.to && o.to.volunteer === 'V-REAL' && o.msg.type === 'volunteer.alert');
  assert.ok(alert, 'real volunteer alerted');
  if (alert?.msg.type === 'volunteer.alert') assert.ok(alert.msg.alert.distanceM >= 400, 'demo start offset applied');

  const res = e.handle({ type: 'volunteer.respond', callId: 'C-TEST01', volunteerId: 'V-REAL', accept: true });
  const mission = res.find((o) => o.msg.type === 'volunteer.mission');
  assert.ok(mission && mission.msg.type === 'volunteer.mission');
  if (mission?.msg.type === 'volunteer.mission') {
    assert.equal(mission.msg.mission.role, 'cpr', 'first acceptor does CPR');
    assert.ok(distanceM(mission.msg.mission.position, DEMO_LOCATION) > 380);
  }
});

test('expired certificate volunteer is never alerted', () => {
  const c = clock();
  const e = new SimEngine({ now: c.now });
  const profile: VolunteerProfile = {
    id: 'V-OLD',
    displayName: 'Meýletinçi #5',
    kind: 'nurse',
    verified: true,
    certificateValidUntil: '2025-01-01',
    stats: { responses: 0, trainingMinutes: 0 },
  };
  e.handle({ type: 'volunteer.register', profile, position: DEMO_LOCATION, available: true });
  e.handle({ type: 'call.create', call: makeCall(arrest, c.now()) });
  const out = run(e, c, 3);
  assert.equal(out.some((o) => 'volunteer' in o.to && o.to.volunteer === 'V-OLD'), false);
});

test('demo.trigger_alert creates an arrest call ~420 m from the volunteer', () => {
  const c = clock();
  const e = new SimEngine({ now: c.now });
  const profile: VolunteerProfile = {
    id: 'V-DEMO',
    displayName: 'Meýletinçi #12',
    kind: 'student',
    verified: true,
    certificateValidUntil: '2027-06-30',
    stats: { responses: 0, trainingMinutes: 0 },
  };
  e.handle({ type: 'volunteer.register', profile, position: DEMO_LOCATION, available: true });
  e.handle({ type: 'demo.trigger_alert', volunteerId: 'V-DEMO' });
  const out = run(e, c, 1);
  const alert = out.find((o) => o.msg.type === 'volunteer.alert');
  assert.ok(alert && alert.msg.type === 'volunteer.alert');
  if (alert?.msg.type === 'volunteer.alert') {
    assert.ok(Math.abs(alert.msg.alert.distanceM - 420) < 20);
  }
});

test('simulated volunteers are never addressed (only real phones get messages)', () => {
  const c = clock();
  const e = new SimEngine({ now: c.now });
  e.handle({ type: 'call.create', call: makeCall(arrest, c.now()) });
  const out = run(e, c, 90);
  assert.equal(out.some((o) => 'volunteer' in o.to && o.to.volunteer.startsWith('SIM-')), false);
});
