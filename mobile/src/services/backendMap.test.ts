import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distanceM, offsetM } from '../core/geo';
import type { NewCall } from '../core/types';
import { ALERT_RING_MS, patientView, presetFor, toBackendMedicalId, toCaseBody, volunteerUpdate, type BackendCase, type CallLink } from './backendMap';

const STAGE = { lat: 37.938, lng: 58.395 };
const call: NewCall = {
  id: 'C-TEST1',
  createdAt: Date.parse('2026-12-15T10:00:00Z'),
  location: STAGE,
  answers: { category: 'heart', conscious: 'no', breathing: 'none', redFlag: 'unknown' },
  triage: { priority: 'P1', suspectedArrest: true, profile: 'reanimation', reasons: ['not_breathing'] },
  cannotSpeak: false,
  familyConsent: false,
  channel: 'app',
};
const base: BackendCase = { id: 'srv-1', status: 'open', priority: 'P1', createdAt: '2026-12-15T10:00:01Z', updatedAt: '2026-12-15T10:00:01Z' };
const link: CallLink = { serverId: 'srv-1', location: STAGE, profile: 'reanimation' };

test('case body sends only answers, never a client-side priority', () => {
  const body = toCaseBody(call, false);
  assert.deepEqual(body, {
    category: 'heart',
    conscious: 'no',
    breathing: 'no',
    redFlag: 'unknown',
    location: STAGE,
    locationConsent: true,
    cantSpeak: false,
  });
  assert.equal('priority' in body, false);
});

test('categories the backend lacks are mapped', () => {
  assert.equal(toCaseBody({ ...call, answers: { ...call.answers, category: 'obstetric' } }, false).category, 'pregnancy');
  assert.equal(toCaseBody({ ...call, answers: { ...call.answers, category: 'breathing' } }, false).category, 'other');
});

test('offline sync body carries createdOffline and no medical data', () => {
  const body = toCaseBody({ ...call, channel: 'sms_fallback', medicalId: { bloodType: 'A+' } }, true, call.createdAt + 60_000);
  assert.equal(body.createdOffline, '2026-12-15T10:00:00.000Z');
  assert.equal('medicalId' in body, false);
  assert.equal('source' in body, false);
});

test('medical ID matches the strict backend schema and drops the name', () => {
  const m = toBackendMedicalId({
    fullName: 'Demo Adam',
    bloodType: 'o +',
    allergies: 'Penicillin, aspirin',
    chronic: '',
    medications: 'Salbutamol',
    emergencyContactLabel: 'Ejesi',
    emergencyContactPhone: '+993 12 345678',
  });
  assert.deepEqual(m, {
    bloodType: 'O+',
    allergies: ['Penicillin', 'aspirin'],
    chronicConditions: [],
    medications: ['Salbutamol'],
    emergencyContact: { name: 'Ejesi', phone: '+993 12 345678' },
  });
  assert.equal(toBackendMedicalId({ bloodType: 'zz', emergencyContactPhone: '12' }).bloodType, 'unknown');
  assert.equal(toBackendMedicalId({ emergencyContactPhone: '12' }).emergencyContact, undefined);
  const long = toBackendMedicalId({ allergies: Array.from({ length: 12 }, (_, i) => `a${i}`.padEnd(60, 'x')).join(',') });
  assert.equal(long.allergies.length, 8);
  assert.ok(long.allergies.every((a) => a.length <= 40));
});

test('patient status follows the backend stages', () => {
  const s = (b: Partial<BackendCase>) => patientView(link, call.id, { ...base, ...b }, {}).status;
  assert.equal(s({ status: 'open' }), 'received');
  assert.equal(s({ status: 'dispatched' }), 'dispatched');
  assert.equal(s({ status: 'dispatched', crewStatus: 'arrived' }), 'on_scene');
  // A pre-alert while the crew is still driving does not mean the patient left.
  assert.equal(s({ status: 'pre_alerted', crewStatus: 'en_route' }), 'dispatched');
  assert.equal(s({ status: 'pre_alerted', crewStatus: 'arrived' }), 'on_scene');
  assert.equal(s({ status: 'ready', crewStatus: 'transporting' }), 'transporting');
  assert.equal(s({ status: 'dispatched', phase: 'transporting' }), 'transporting');
  assert.equal(s({ status: 'closed' }), 'closed');
  assert.equal(s({ status: 'closed', cancelled: true }), 'cancelled');
});

test('patient view keeps the client call id and reads responder markers', () => {
  const amb = offsetM(STAGE, 3000, 0);
  const cpr = offsetM(STAGE, 0, 300);
  const v = patientView(link, call.id, {
    ...base,
    status: 'dispatched',
    location: STAGE,
    responders: [
      { responder: 'ambulance', ...amb },
      { responder: 'cpr', ...cpr },
      { responder: 'aed', ...STAGE },
    ],
  }, {});
  assert.equal(v.callId, 'C-TEST1');
  assert.ok(v.brigade && v.brigade.etaMin > 4 && v.brigade.etaMin < 7); // 3 km × 1.35 at 45 km/h ≈ 5.4 min
  assert.equal(v.volunteers.length, 2);
  assert.equal(v.volunteers.find((x) => x.role === 'cpr')?.phase, 'to_patient');
  assert.equal(v.aedOnScene, true);
});

test('accepted volunteers without positions are listed but not pinned', () => {
  const memo = {};
  const v = patientView(link, call.id, { ...base, volunteerSupport: { count: 2, stage: 'cpr_started' } }, memo, 1000);
  assert.equal(v.volunteers.length, 2);
  assert.ok(v.volunteers.every((x) => x.positionKnown === false && x.phase === 'on_scene'));
  assert.equal(v.cprStartedAt, 1000);
  // remembered, not reset by later snapshots
  assert.equal(patientView(link, call.id, { ...base, volunteerSupport: { count: 2, stage: 'cpr_started' } }, memo, 5000).cprStartedAt, 1000);
});

test('server messages keep their translated text', () => {
  const v = patientView(link, call.id, {
    ...base,
    messages: [{ id: '1', from: 'dispatcher', presetId: 'help_coming', text: 'Kömek gelýär', at: '2026-12-15T10:01:00Z' }],
  }, {});
  assert.equal(v.messages[0].from, 'dispatcher');
  assert.equal(v.messages[0].key, 'disp_help_coming');
  assert.equal(v.messages[0].text, 'Kömek gelýär');
});

test('quick messages map to backend presets', () => {
  assert.deepEqual(presetFor('floor_3'), { presetId: 'floor_n', number: 3 });
  assert.deepEqual(presetFor('cannot_speak'), { presetId: 'cant_speak' });
  assert.equal(presetFor('dog'), undefined);
});

test('volunteer invitation becomes an alert that rings for a fixed time', () => {
  const u = volunteerUpdate({ ...base, category: 'heart', location: STAGE, volunteer: { state: 'invited', distanceM: 420 } }, { firstSeenAt: 5000 });
  assert.equal(u.kind, 'alert');
  if (u.kind !== 'alert') return;
  assert.equal(u.alert.distanceM, 420);
  assert.equal(u.alert.expiresAt, 5000 + ALERT_RING_MS);
});

test('AED runner mission walks to the AED, then the patient', () => {
  const aedLoc = offsetM(STAGE, 200, 200);
  const b: BackendCase = {
    ...base,
    status: 'dispatched',
    category: 'heart',
    location: STAGE,
    volunteer: {
      state: 'assigned',
      assignment: 'aed',
      distanceM: 600,
      status: 'en_route',
      events: [{ status: 'en_route', at: '2026-12-15T10:01:00Z' }],
      aedId: 'aed-1',
      aed: { id: 'aed-1', label: 'AED 1', location: aedLoc, hours: { open: '00:00', close: '24:00' } },
    },
  };
  const u = volunteerUpdate(b, { firstSeenAt: 0 });
  assert.equal(u.kind, 'mission');
  if (u.kind !== 'mission') return;
  assert.equal(u.mission.role, 'aed_runner');
  assert.equal(u.mission.phase, 'to_aed');
  assert.equal(u.mission.aed?.access, '24h');
  assert.ok(Math.abs(distanceM(u.mission.position, STAGE) - 600) < 5);
  const picked = volunteerUpdate({ ...b, volunteer: { ...b.volunteer!, events: [...b.volunteer!.events!, { status: 'aed_picked', at: 'x' }] } }, { firstSeenAt: 0 });
  assert.equal(picked.kind === 'mission' && picked.mission.phase, 'to_patient');
  const arrived = volunteerUpdate({ ...b, volunteer: { ...b.volunteer!, events: [{ status: 'aed_arrived', at: 'x' }] } }, { firstSeenAt: 0 });
  assert.equal(arrived.kind === 'mission' && arrived.mission.phase, 'on_scene');
});

test('volunteer is released when covered, when the crew takes over and when the call closes', () => {
  const assigned = { state: 'assigned' as const, assignment: 'cpr' as const, events: [] };
  assert.deepEqual(volunteerUpdate({ ...base, volunteer: { state: 'released' } }, { firstSeenAt: 0 }), { kind: 'released', reason: 'covered' });
  assert.deepEqual(volunteerUpdate({ ...base, status: 'pre_alerted', crewStatus: 'arrived', location: STAGE, volunteer: assigned }, { firstSeenAt: 0 }), { kind: 'released', reason: 'brigade_arrived' });
  assert.deepEqual(volunteerUpdate({ ...base, status: 'dispatched', phase: 'on_scene', location: STAGE, volunteer: assigned }, { firstSeenAt: 0 }), { kind: 'released', reason: 'brigade_arrived' });
  assert.deepEqual(volunteerUpdate({ ...base, status: 'closed', volunteer: assigned }, { firstSeenAt: 0 }), { kind: 'released', reason: 'closed' });
});

test('a phone near the scene shows its own position', () => {
  const near = offsetM(STAGE, 100, 100);
  const u = volunteerUpdate({ ...base, location: STAGE, volunteer: { state: 'assigned', assignment: 'cpr', distanceM: 420, events: [] } }, { firstSeenAt: 0, device: near });
  assert.equal(u.kind === 'mission' && distanceM(u.mission.position, near) < 1, true);
});
