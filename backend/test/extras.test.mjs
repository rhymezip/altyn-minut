import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { Client } from 'pg';
import { DEFAULT_DATABASE_URL } from '../dist/database.js';
import { haversineKm } from '../dist/geo.js';
import { createApp } from '../dist/http.js';
import { decodeQr, encodeQr, normalizePhone, validateMedicalId } from '../dist/medicalId.js';
import { aeds, brigades, STAGE_LOCATION, volunteerFixtures } from '../dist/model.js';
import { demoScenario } from '../dist/scenario.js';
import {
  demandForHour, districts, generateSyntheticCalls, suggestPrepositioning, syntheticCalls,
} from '../dist/prepositioning.js';
import { advance, ambulanceKmh, computeTick } from '../dist/simulation.js';

const PATIENT_POINT = { lat: 37.938, lng: 58.395 };
const arrest = {
  category: 'heart', conscious: 'no', breathing: 'no', redFlag: 'unknown',
  location: PATIENT_POINT, locationConsent: true,
};
const calm = {
  category: 'other', conscious: 'yes', breathing: 'normal', redFlag: 'no',
  location: PATIENT_POINT, locationConsent: true,
};
const medicalId = {
  bloodType: 'O+', allergies: ['Penicillin'], chronicConditions: ['Asthma'], medications: ['Salbutamol'],
  emergencyContact: { name: 'Demo Relative', phone: '+993 12 345678' }, birthYear: 1980, notes: 'Synthetic demo data',
};

async function withApp(run, appOptions = {}) {
  const database = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
  const admin = new Client({ connectionString: database });
  await admin.connect();
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const testDatabase = new URL(database);
  testDatabase.searchParams.set('options', `-c search_path=${schema}`);
  let app;
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    app = await createApp({ databaseUrl: testDatabase.href, ...appOptions });
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    const address = `http://127.0.0.1:${app.server.address().port}`;
    async function request(path, { method = 'GET', token, data, key } = {}) {
      const headers = { 'Accept-Language': 'en' };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (key) headers['Idempotency-Key'] = key;
      if (data !== undefined) headers['Content-Type'] = 'application/json';
      const response = await fetch(address + path, {
        method, headers, body: data === undefined ? undefined : JSON.stringify(data),
      });
      return { status: response.status, data: await response.json() };
    }
    const tokens = {};
    const t = async actorId => {
      if (!tokens[actorId]) {
        const result = await request('/api/demo/session', { method: 'POST', data: { actorId, pin: '2026' } });
        assert.equal(result.status, 200);
        tokens[actorId] = result.data.token;
      }
      return tokens[actorId];
    };
    const create = async (actorId, key, data) => request('/api/cases', { method: 'POST', token: await t(actorId), key, data });
    const act = async (actorId, id, name, data) => request(`/api/cases/${id}/${name}`, { method: 'POST', token: await t(actorId), data });
    const view = async (actorId, id) => request(`/api/cases/${id}`, { token: await t(actorId) });
    const get = async (actorId, path) => request(path, { token: await t(actorId) });
    const post = async (actorId, path, data) => request(path, { method: 'POST', token: await t(actorId), data });
    await run({ admin, schema, app, create, act, view, get, post });
  } finally {
    await app?.close();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, timeout = 8000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    assert.ok(Date.now() < end, 'condition not reached in time');
    await wait(25);
  }
}

// ---- QR Medical ID -------------------------------------------------------------------------------------------

test('medical ID validation is strict and bounded', () => {
  const ok = validateMedicalId(medicalId);
  assert.equal(ok.emergencyContact.phone, '+99312345678');
  assert.deepEqual(validateMedicalId({ bloodType: 'unknown', allergies: [], chronicConditions: [] }).medications, []);
  const bad = [
    { ...medicalId, bloodType: 'C+' },
    { ...medicalId, allergies: 'Penicillin' },
    { ...medicalId, allergies: Array.from({ length: 9 }, (_, index) => `a${index}`) },
    { ...medicalId, chronicConditions: ['x'.repeat(41)] },
    { ...medicalId, medications: [''] },
    { ...medicalId, emergencyContact: { name: 'A', phone: 'call me' } },
    { ...medicalId, emergencyContact: { name: 'A', phone: '+993 12', extra: 1 } },
    { ...medicalId, birthYear: 1850 },
    { ...medicalId, birthYear: 1980.5 },
    { ...medicalId, notes: 'n'.repeat(121) },
    { ...medicalId, extra: true },
    { bloodType: 'A+', allergies: [] },
  ];
  for (const item of bad) assert.throws(() => validateMedicalId(item), { code: 'INVALID_REQUEST' });
  assert.throws(() => validateMedicalId('text'), { code: 'INVALID_REQUEST' });
  assert.equal(normalizePhone('+993 (12) 34-56-78'), '+99312345678');
  assert.throws(() => normalizePhone('12'), { code: 'INVALID_REQUEST' });
});

test('QR payload round trip, versioning and rejection of tampered input', () => {
  const payload = encodeQr(validateMedicalId(medicalId));
  assert.ok(payload.startsWith('AM1:'));
  assert.ok(payload.length < 2400);
  assert.deepEqual(decodeQr(payload), validateMedicalId(medicalId));
  assert.equal(encodeQr(decodeQr(payload)), payload, 'encoding is deterministic');
  const minimal = { bloodType: 'AB-', allergies: [], chronicConditions: [], medications: [] };
  assert.deepEqual(decodeQr(encodeQr(minimal)), minimal);
  for (const broken of ['', 'AM2:abc', 'AM1:', 'AM1:***', `AM1:${Buffer.from('{"b":"Z"}').toString('base64url')}`,
    `AM1:${Buffer.from('[1]').toString('base64url')}`, `AM1:${Buffer.from('{"q":1}').toString('base64url')}`, 42, null]) {
    assert.throws(() => decodeQr(broken), { code: 'INVALID_REQUEST' }, String(broken));
  }
});

test('case creation accepts a medical ID only with consent and validates it', async () => {
  await withApp(async ({ create, view, get, post, admin, schema }) => {
    assert.equal((await create('patient-1', 'm1', { ...arrest, medicalId })).status, 400, 'no consent flag');
    assert.equal((await create('patient-1', 'm2', { ...arrest, medicalIdConsent: false, medicalId })).status, 400);
    assert.equal((await create('patient-1', 'm3', { ...arrest, medicalIdConsent: true, medicalId: { ...medicalId, bloodType: 'X' } })).status, 400);
    assert.equal((await create('patient-1', 'm4', { ...arrest, qrPayload: 'AM1:xx' })).status, 400, 'qrPayload needs source qr');
    assert.equal((await post('patient-1', '/api/cases/sync', { ...arrest, createdOffline: new Date().toISOString(), medicalId })).status, 400);

    const made = await create('patient-1', 'm5', { ...arrest, medicalIdConsent: true, medicalId });
    assert.equal(made.status, 201);
    assert.equal(made.data.medicalIdConsent, true);
    assert.equal(made.data.medicalIdAttached, true);
    assert.equal(made.data.medicalId.bloodType, 'O+');
    assert.equal(made.data.medicalId.emergencyContact.phone, '+99312345678');
    // Idempotent replay returns the same case.
    assert.equal((await create('patient-1', 'm5', { ...arrest, medicalIdConsent: true, medicalId })).status, 200);
    const stored = await admin.query(`SELECT source FROM ${schema}.medical_ids`);
    assert.deepEqual(stored.rows.map(row => row.source), ['app']);
    const audit = await get('dispatcher-1', `/api/audit?caseId=${made.data.id}`);
    assert.ok(audit.data.entries.some(entry => entry.action === 'medical_id_set'));
    assert.ok(!JSON.stringify(audit.data).includes('Penicillin'), 'audit never carries medical data');
    assert.equal((await view('patient-2', made.data.id)).status, 404);
  });
});

test('attach later, owner-only, and revoke deletes the stored data', async () => {
  await withApp(async ({ create, act, view, get, admin, schema }) => {
    const id = (await create('patient-1', 'a1', calm)).data.id;
    assert.equal((await view('patient-1', id)).data.medicalIdAttached, false);
    assert.equal((await act('patient-1', id, 'medical-id', { medicalId })).status, 400, 'consent required');
    assert.equal((await act('patient-1', id, 'medical-id', { consent: true })).status, 400, 'consent needs data');
    assert.equal((await act('patient-1', id, 'medical-id', { consent: 'yes', medicalId })).status, 400);
    assert.equal((await act('patient-1', id, 'medical-id', { consent: false, medicalId })).status, 400);
    assert.equal((await act('patient-2', id, 'medical-id', { consent: true, medicalId })).status, 404);
    assert.equal((await act('dispatcher-1', id, 'medical-id', { consent: true, medicalId })).status, 403);
    assert.equal((await act('volunteer-1', id, 'medical-id', { consent: true, medicalId })).status, 403);

    const attached = await act('patient-1', id, 'medical-id', { consent: true, medicalId });
    assert.equal(attached.status, 200);
    assert.equal(attached.data.medicalIdAttached, true);
    assert.equal(attached.data.medicalIdConsent, true);
    assert.deepEqual(attached.data.medicalId.allergies, ['Penicillin']);

    const revoked = await act('patient-1', id, 'medical-id', { consent: false });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.data.medicalIdAttached, false);
    assert.equal(revoked.data.medicalIdConsent, false);
    assert.equal(revoked.data.medicalId, undefined);
    assert.equal((await admin.query(`SELECT 1 FROM ${schema}.medical_ids`)).rowCount, 0);
    const actions = (await get('dispatcher-1', `/api/audit?caseId=${id}`)).data.entries.map(entry => entry.action);
    assert.ok(actions.includes('medical_id_set') && actions.includes('medical_id_revoked'));

    await act('dispatcher-1', id, 'cancel', { reason: 'test' });
    assert.equal((await act('patient-1', id, 'medical-id', { consent: true, medicalId })).status, 409, 'closed case');
  });
});

test('QR sticker endpoint and case creation from a scanned QR', async () => {
  await withApp(async ({ create, post, get, view, act }) => {
    assert.equal((await post('dispatcher-1', '/api/medical-id/qr', { medicalId })).status, 403);
    assert.equal((await post('patient-1', '/api/medical-id/qr', { medicalId: { ...medicalId, bloodType: 'Q' } })).status, 400);
    assert.equal((await post('patient-1', '/api/medical-id/qr', { medicalId, extra: 1 })).status, 400);
    const sticker = await post('patient-1', '/api/medical-id/qr', { medicalId });
    assert.equal(sticker.status, 200);
    assert.equal(sticker.data.synthetic, true);
    assert.match(sticker.data.note, /opaque ID/);
    assert.deepEqual(decodeQr(sticker.data.payload), validateMedicalId(medicalId));

    const qrCase = { ...arrest, source: 'qr', qrPayload: sticker.data.payload };
    assert.equal((await create('patient-1', 'q0', { ...qrCase, qrPayload: 'AM1:@@@' })).status, 400);
    assert.equal((await create('patient-1', 'q1', { ...qrCase, medicalId })).status, 400, 'medicalId and qrPayload together');
    const made = await create('patient-1', 'q2', qrCase);
    assert.equal(made.status, 201);
    assert.equal(made.data.source, 'qr');
    assert.equal(made.data.medicalIdConsent, true, 'consent stored explicitly');
    assert.deepEqual(made.data.medicalId, validateMedicalId(medicalId));
    const audit = (await get('dispatcher-1', `/api/audit?caseId=${made.data.id}`)).data.entries;
    assert.ok(audit.some(entry => entry.action === 'medical_id_from_qr'));
    assert.ok(!audit.some(entry => entry.action === 'medical_id_set'));
    // A scan without data still creates a normal qr case.
    const bare = await create('patient-1', 'q3', { ...calm, source: 'qr' });
    assert.equal(bare.status, 201);
    assert.equal(bare.data.medicalIdAttached, false);
    await act('dispatcher-1', bare.data.id, 'cancel', { reason: 'test' });
    assert.equal((await view('dispatcher-1', made.data.id)).data.medicalIdAttached, true);
  });
});

test('medical ID visibility per role, including pre-alert retargeting and close', async () => {
  await withApp(async ({ create, act, view, get }) => {
    const id = (await create('patient-1', 'v1', { ...arrest, medicalIdConsent: true, medicalId })).data.id;
    const hasNoMedicalKeys = body => !('medicalId' in body) && !('medicalIdAttached' in body);

    // Invited volunteers see the case but never the medical ID, nor even the attached flag.
    const invited = await view('volunteer-1', id);
    assert.equal(invited.status, 200);
    assert.ok(hasNoMedicalKeys(invited.data));
    assert.equal((await act('volunteer-1', id, 'accept')).status, 200);
    assert.ok(hasNoMedicalKeys((await view('volunteer-1', id)).data));

    // Dispatcher sees only the flag.
    const dispatcher = (await view('dispatcher-1', id)).data;
    assert.equal(dispatcher.medicalIdAttached, true);
    assert.equal(dispatcher.medicalId, undefined);
    assert.ok(!JSON.stringify(dispatcher).includes('Penicillin'));
    const listed = (await get('dispatcher-1', '/api/cases')).data.cases[0];
    assert.equal(listed.medicalId, undefined);

    // Patient owner sees it.
    assert.equal((await view('patient-1', id)).data.medicalId.bloodType, 'O+');

    // Before dispatch the crews and hospitals cannot read the case at all.
    assert.equal((await view('medic-1', id)).status, 404);
    assert.equal((await view('hospital-1', id)).status, 404);
    assert.equal((await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' })).status, 200);
    assert.equal((await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-5' })).status, 200);

    const medic = (await view('medic-1', id)).data;
    assert.equal(medic.medicalId.emergencyContact.name, 'Demo Relative');
    assert.equal(medic.medicalIdAttached, true);
    assert.ok(hasNoMedicalKeys((await view('driver-1', id)).data), 'driver never');
    assert.ok(hasNoMedicalKeys((await view('medic-5', id)).data), 'secondary medic never');
    assert.ok(hasNoMedicalKeys((await view('driver-5', id)).data));

    // Hospital: only while it is the pre-alert target.
    assert.equal((await view('hospital-1', id)).status, 404);
    assert.equal((await act('medic-1', id, 'pre-alert', { hospitalId: 'hospital-1' })).status, 200);
    assert.equal((await view('hospital-1', id)).data.medicalId.bloodType, 'O+');
    assert.equal((await view('hospital-3', id)).status, 404);
    assert.equal((await act('medic-1', id, 'pre-alert', { hospitalId: 'hospital-3' })).status, 200);
    assert.equal((await view('hospital-1', id)).status, 404, 'previous hospital loses access');
    assert.equal((await view('hospital-3', id)).data.medicalId.bloodType, 'O+');

    // After close only the owner keeps it.
    assert.equal((await act('hospital-3', id, 'ready')).status, 200);
    assert.equal((await act('dispatcher-1', id, 'close')).status, 200);
    assert.equal((await view('medic-1', id)).data.medicalId, undefined);
    assert.equal((await view('hospital-3', id)).data.medicalId, undefined);
    assert.equal((await view('patient-1', id)).data.medicalId.bloodType, 'O+');
  });
});

test('family notification returns the emergency contact and an sms: URI without medical details', async () => {
  await withApp(async ({ create, act }) => {
    const withContact = (await create('patient-1', 'f1', { ...arrest, medicalIdConsent: true, medicalId })).data.id;
    await act('dispatcher-1', withContact, 'dispatch', { brigadeId: 'brigade-1' });
    assert.equal((await act('medic-1', withContact, 'family-notification', { consent: true })).status, 409, 'hospital first');
    await act('medic-1', withContact, 'pre-alert', { hospitalId: 'hospital-1' });
    const sms = await act('medic-1', withContact, 'family-notification', { consent: true });
    assert.equal(sms.status, 200);
    assert.equal(sms.data.hospitalName, 'Demo ICU Hospital');
    assert.deepEqual(sms.data.recipient, { name: 'Demo Relative', phone: '+99312345678' });
    assert.ok(sms.data.smsUri.startsWith('sms:+99312345678?body='));
    const body = decodeURIComponent(sms.data.smsUri.split('?body=')[1]);
    assert.equal(body, sms.data.smsText);
    assert.match(body, /Demo ICU Hospital/);
    assert.doesNotMatch(body, /Penicillin|Asthma|O\+/);

    const without = (await create('patient-1', 'f2', { ...arrest, medicalIdConsent: true,
      medicalId: { ...medicalId, emergencyContact: undefined } })).data.id;
    await act('dispatcher-1', without, 'dispatch', { brigadeId: 'brigade-2' });
    await act('medic-2', without, 'pre-alert', { hospitalId: 'hospital-1' });
    const plain = await act('medic-2', without, 'family-notification', { consent: true });
    assert.equal(plain.status, 200);
    assert.equal(plain.data.recipient, undefined);
    assert.equal(plain.data.smsUri, undefined);
  });
});

// ---- Simulation --------------------------------------------------------------------------------------------

test('advance never overshoots, snaps on arrival and passes waypoints in order', () => {
  const from = { lat: 37.0, lng: 58.0 };
  const near = { lat: 37.0, lng: 58.01 };
  const far = { lat: 37.0, lng: 58.02 };
  const total = haversineKm(from, near);
  const half = advance(from, [near], total / 2);
  assert.equal(half.reached, 0);
  assert.ok(Math.abs(haversineKm(half.point, near) - total / 2) < 0.001);
  assert.ok(haversineKm(half.point, near) < total, 'moved closer');
  const exact = advance(from, [near], total);
  assert.deepEqual(exact.point, near);
  assert.equal(exact.reached, 1);
  const over = advance(from, [near], 1000);
  assert.deepEqual(over.point, near, 'never overshoots the last waypoint');
  assert.deepEqual(over.remaining, []);
  const viaWaypoint = advance(from, [near, far], total * 1.5);
  assert.equal(viaWaypoint.reached, 1);
  assert.deepEqual(viaWaypoint.remaining, [far]);
  assert.ok(viaWaypoint.point.lng > near.lng && viaWaypoint.point.lng < far.lng);
  assert.equal(advance(from, [near], 0).reached, 0);
  assert.equal(advance(near, [near, far], 0).reached, 1, 'zero-length waypoint counts');
  assert.deepEqual(advance(from, [], 5), { point: from, remaining: [], reached: 0 });
  assert.ok(Math.abs(ambulanceKmh('P1') - 45 / 1.35) < 1e-9);
  assert.ok(Math.abs(ambulanceKmh('P2') - 35 / 1.35) < 1e-9);
});

test('computeTick routes the AED runner volunteer to AED to patient and reports statuses', () => {
  const aed = aeds[0].location;
  const start = { lat: 37.937, lng: 58.391 };
  const base = {
    patient: PATIENT_POINT, priority: 'P1', dispatched: true, crewStatus: 'en_route',
    ambulances: [{ responder: 'ambulance', position: brigades[0].location }],
    volunteers: [{ actorId: 'volunteer-2', role: 'aed', position: start, aed, events: [] }],
  };
  // 60 simulated seconds: walks 117 m, short of the AED (about 280 m away).
  const early = computeTick({ ...base, seconds: 60 });
  assert.deepEqual(early.volunteerStatuses, [{ actorId: 'volunteer-2', status: 'en_route' }]);
  assert.equal(early.finished, false);
  // Enough time to pass the AED but not reach the patient.
  const detour = haversineKm(start, aed) + 0.05;
  const picked = computeTick({ ...base, seconds: detour / 7 * 3600 });
  assert.deepEqual(picked.volunteerStatuses.map(item => item.status), ['en_route', 'aed_picked']);
  const move = picked.moves.find(item => item.responder === 'aed:volunteer-2');
  assert.ok(haversineKm(move.point, PATIENT_POINT) > 0.01);
  // Second stage: events recorded, next step snaps onto the patient.
  const arrived = computeTick({
    ...base, volunteers: [{ ...base.volunteers[0], position: move.point, events: ['en_route', 'aed_picked'] }], seconds: 3600,
  });
  assert.deepEqual(arrived.volunteerStatuses.map(item => item.status), ['aed_arrived']);
  assert.deepEqual(arrived.moves.find(item => item.responder === 'aed:volunteer-2').point, PATIENT_POINT);
  // One huge step does everything in order.
  const all = computeTick({ ...base, seconds: 7200 });
  assert.deepEqual(all.volunteerStatuses.map(item => item.status), ['en_route', 'aed_picked', 'aed_arrived']);
  assert.equal(all.crewStatus, 'arrived');
  assert.equal(all.finished, true);
  // CPR volunteer: arrived then cpr_started, nothing before dispatch counts as finished.
  const cpr = computeTick({
    patient: PATIENT_POINT, priority: 'P2', dispatched: false, crewStatus: null, ambulances: [],
    volunteers: [{ actorId: 'volunteer-1', role: 'cpr', position: start, events: [] }], seconds: 7200,
  });
  assert.deepEqual(cpr.volunteerStatuses.map(item => item.status), ['en_route', 'arrived', 'cpr_started']);
  assert.equal(cpr.finished, false, 'not finished before a brigade is dispatched');
  assert.equal(computeTick({ ...base, volunteers: [], ambulances: [], dispatched: false, seconds: 10 }).finished, false);
});

test('simulator end to end: everyone converges on the patient, then it stops by itself', async () => {
  await withApp(async ({ create, act, view, post, get, app }) => {
    const id = (await create('patient-1', 's1', arrest)).data.id;
    assert.equal((await act('volunteer-1', id, 'accept')).data.volunteer.assignment, 'cpr');
    assert.equal((await act('volunteer-2', id, 'accept')).data.volunteer.assignment, 'aed');
    assert.equal((await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' })).status, 200);
    assert.equal((await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-2' })).status, 200);

    assert.equal((await post('patient-1', '/api/demo/simulation', { caseId: id, action: 'start' })).status, 403);
    assert.equal((await post('dispatcher-1', '/api/demo/simulation', { caseId: id, action: 'start', speed: 21 })).status, 400);
    assert.equal((await post('dispatcher-1', '/api/demo/simulation', { caseId: id, action: 'start', speed: 0 })).status, 400);
    assert.equal((await post('dispatcher-1', '/api/demo/simulation', { caseId: id, action: 'jump' })).status, 400);
    assert.equal((await post('dispatcher-1', '/api/demo/simulation', { caseId: randomUUID(), action: 'start' })).status, 404);
    const started = await post('dispatcher-1', '/api/demo/simulation', { caseId: id, action: 'start', speed: 2 });
    assert.deepEqual(started.data, { caseId: id, running: true, speed: 2 });
    const early = (await view('dispatcher-1', id)).data;
    assert.ok(early.simulation === undefined || early.simulation.speed === 2);

    const done = await until(async () => {
      const current = (await view('dispatcher-1', id)).data;
      return current.crewStatus === 'arrived' && current.simulation?.running === false
        && current.volunteers.every(item => ['arrived', 'cpr_started', 'aed_arrived'].includes(item.status)) && current;
    });
    assert.equal(done.simulation.speed, 2);
    const near = point => haversineKm(point, PATIENT_POINT) < 0.0005;
    assert.equal(done.responders.length, 4);
    assert.ok(done.responders.every(item => near(item)), JSON.stringify(done.responders));
    const events = Object.fromEntries(done.volunteers.map(item => [item.role, item.events.map(event => event.status)]));
    assert.deepEqual(events.cpr, ['en_route', 'arrived', 'cpr_started']);
    assert.deepEqual(events.aed, ['en_route', 'aed_picked', 'aed_arrived']);
    // The patient sees the label too; volunteers and drivers do not.
    assert.equal((await view('patient-1', id)).data.simulation.running, false);
    assert.equal((await view('medic-1', id)).data.simulation.running, false);
    assert.equal((await view('volunteer-1', id)).data.simulation, undefined);
    assert.equal((await view('driver-1', id)).data.simulation, undefined);
    assert.equal((await view('volunteer-2', id)).data.volunteer.status, 'aed_arrived');
    assert.deepEqual(app.simulator.state(), { running: 0, timer: false }, 'finished simulation clears its timer');
    const actions = (await get('dispatcher-1', `/api/audit?caseId=${id}`)).data.entries.map(entry => entry.action);
    assert.ok(actions.includes('simulation_start'));
    assert.ok(!actions.includes('location'), 'ticks write no audit noise');
  }, { simulation: { tickMs: 20, timeScale: 3000 } });
});

// Demo key moment: on the stage fixtures the volunteers must be at the patient before the ambulance.
test('stage fixtures at speed 1: every responding volunteer arrives before the ambulance (pure stepping)', () => {
  const brigade = brigades.find(item => item.id === 'brigade-1');
  const aed = aeds.find(item => item.id === 'aed-1').location;
  const runner = volunteerFixtures.find(item => item.id === 'volunteer-2');
  const cpr = volunteerFixtures.find(item => item.id === 'volunteer-1');
  const arrivals = {};
  const state = {
    ambulances: [{ responder: 'ambulance', position: brigade.location }],
    volunteers: [
      { actorId: 'volunteer-1', role: 'cpr', position: { lat: cpr.lat, lng: cpr.lng }, events: [] },
      { actorId: 'volunteer-2', role: 'aed', position: { lat: runner.lat, lng: runner.lng }, aed, events: [] },
    ],
    crewStatus: null,
  };
  for (let second = 1; second <= 900 && Object.keys(arrivals).length < 3; second++) {
    const result = computeTick({ ...state, patient: STAGE_LOCATION, priority: 'P1', dispatched: true, seconds: 1 });
    for (const move of result.moves) {
      if (move.responder === 'ambulance') state.ambulances[0].position = move.point;
      else state.volunteers.find(item => `${item.role}:${item.actorId}` === move.responder).position = move.point;
    }
    for (const item of result.volunteerStatuses) {
      state.volunteers.find(entry => entry.actorId === item.actorId).events.push(item.status);
      if (item.status === 'arrived' || item.status === 'aed_arrived') arrivals[item.actorId] = second;
    }
    if (result.crewStatus) {
      state.crewStatus = result.crewStatus;
      if (result.crewStatus === 'arrived') arrivals.ambulance = second;
    }
  }
  assert.deepEqual(Object.keys(arrivals).sort(), ['ambulance', 'volunteer-1', 'volunteer-2']);
  assert.ok(state.volunteers[1].events.includes('aed_picked'), 'the AED runner passed the AED first');
  assert.ok(arrivals['volunteer-1'] < arrivals['volunteer-2'], 'CPR volunteer first, AED runner (detour) second');
  assert.ok(arrivals['volunteer-2'] < arrivals.ambulance, `AED runner ${arrivals['volunteer-2']} s before ambulance ${arrivals.ambulance} s`);
  assert.ok(Math.abs(arrivals['volunteer-1'] - 216) <= 2 && Math.abs(arrivals.ambulance - 499) <= 2, JSON.stringify(arrivals));
});

test('simulator at speed 1 on the stage location: volunteers arrive before the ambulance (audit order)', async () => {
  await withApp(async ({ create, act, post, get, app }) => {
    const id = (await create('patient-1', 'order1', arrest)).data.id;
    await act('volunteer-1', id, 'accept');
    await act('volunteer-2', id, 'accept');
    assert.equal((await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' })).status, 200);
    assert.equal((await post('dispatcher-1', '/api/demo/simulation', { caseId: id, action: 'start', speed: 1 })).status, 200);
    await until(() => app.simulator.state().running === 0, 20000);
    const trail = (await get('dispatcher-1', `/api/audit?caseId=${id}`)).data.entries
      .filter(entry => ['volunteer_status', 'crew_status'].includes(entry.action))
      .map(entry => `${entry.actorId}:${entry.detail.status}`);
    const index = name => trail.indexOf(name);
    assert.ok(index('volunteer-1:arrived') >= 0 && index('driver-1:arrived') >= 0 && index('volunteer-2:aed_arrived') >= 0, trail.join(' '));
    assert.ok(index('volunteer-1:arrived') < index('volunteer-2:aed_arrived'));
    assert.ok(index('volunteer-2:aed_arrived') < index('driver-1:arrived'), `volunteers before ambulance: ${trail.join(' ')}`);
  }, { simulation: { tickMs: 20, timeScale: 600 } });
});

test('GET /api/demo/scenario carries the simulation plan, the QR demo medical ID and a pre-positioning hour', async () => {
  await withApp(async ({ app }) => {
    const raw = await fetch(`http://127.0.0.1:${app.server.address().port}/api/demo/scenario`);
    assert.equal(raw.status, 200, 'public: no token');
    const scenario = await raw.json();
    const plan = scenario.simulation;
    assert.equal(plan.recommendedSpeed, 3);
    assert.equal(plan.volunteersArriveBeforeAmbulance, true);
    assert.ok(plan.secondsAtRecommendedSpeed.ambulance >= 150 && plan.secondsAtRecommendedSpeed.ambulance <= 180);
    assert.ok(plan.secondsAtRecommendedSpeed.volunteers.every(item => item.seconds < plan.secondsAtRecommendedSpeed.ambulance));
    assert.deepEqual(decodeQr(scenario.medicalId.qrPayload), validateMedicalId(scenario.medicalId.data));
    assert.equal(scenario.medicalId.synthetic, true);
    assert.ok(Number.isInteger(scenario.prepositioning.suggestedHour) && scenario.prepositioning.suggestedMoves > 0);
    assert.deepEqual(scenario.simulation, JSON.parse(JSON.stringify(demoScenario().simulation)));
  });
});

test('feature texts are localized: medical ID errors, QR note, pre-positioning, family notification carry codes', async () => {
  await withApp(async ({ create, act, get, post }) => {
    // Default language (no ?lang) would be Turkmen; the helper sends en, so ask for tk/ru by query.
    const bad = await post('patient-1', '/api/medical-id/qr?lang=tk', { medicalId: { ...medicalId, bloodType: 'C+' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.error.messageKey, 'medid.blood_type');
    assert.match(bad.data.error.message, /^bloodType şulardan biri bolmaly: /);
    const ru = await post('patient-1', '/api/medical-id/qr?lang=ru', { medicalId: { ...medicalId, allergies: 'x' } });
    assert.equal(ru.data.error.messageKey, 'medid.list');
    assert.deepEqual(ru.data.error.params, { label: 'allergies', max: 8 });
    assert.match(ru.data.error.message, /^allergies должно быть списком/);
    const qr = await post('patient-1', '/api/medical-id/qr?lang=tk', { medicalId });
    assert.equal(qr.data.noteCode, 'medid.qr_note');
    assert.match(qr.data.note, /^Diňe demo/);
    assert.equal((await post('patient-1', '/api/medical-id/qr', { medicalId })).data.note.startsWith('Demo only'), true);

    const plan = (await get('dispatcher-1', '/api/prepositioning?hour=15&lang=tk')).data;
    assert.equal(plan.labelCode, 'prepos.label');
    assert.equal(plan.label, 'Toslama demo taryhy, hakyky çagyryş maglumatlary däl');
    assert.equal(plan.noteCode, 'prepos.note');
    assert.ok(plan.suggestions.length > 0);
    for (const item of plan.suggestions) {
      assert.equal(item.reasonCode, 'prepos.reason');
      assert.match(item.reason, /etrabynda/);
      assert.match(item.districtName, /^Demo /);
    }
    assert.ok(plan.demand.some(item => item.name === 'Demo Bazar'));

    const id = (await create('patient-1', 'loc1', { ...arrest, medicalId, medicalIdConsent: true })).data.id;
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });
    await act('medic-1', id, 'pre-alert', { hospitalId: 'hospital-1' });
    const sent = await post('medic-1', `/api/cases/${id}/family-notification?lang=ru`, { consent: true });
    assert.equal(sent.status, 200, JSON.stringify(sent.data));
    assert.equal(sent.data.smsTextCode, 'family.sms');
    assert.equal(sent.data.noteCode, 'family.note');
    assert.match(sent.data.smsText, /Алтын Минут|Altyn Minut/);
    assert.ok(sent.data.smsUri.startsWith('sms:+99312345678?body='));
    const closed = await post('dispatcher-1', `/api/cases/${id}/medical-id?lang=tk`, { consent: false });
    assert.equal(closed.status, 403);
  });
});

test('migrations 4 to 8 upgrade a version 3 database and re-seed changed fixtures; a fresh schema reaches version 8', async () => {
  const database = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
  const admin = new Client({ connectionString: database });
  await admin.connect();
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const url = new URL(database);
  url.searchParams.set('options', `-c search_path=${schema}`);
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    const first = await createApp({ databaseUrl: url.href });
    await first.close();
    const versions = async () => (await admin.query(`SELECT version FROM ${schema}.schema_versions ORDER BY version`)).rows.map(row => row.version);
    assert.deepEqual(await versions(), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'fresh database');
    // Rewind to the state of the version 3 dev database: no medical_ids table, no assignment order column,
    // old volunteer coordinates.
    await admin.query(`DROP TABLE ${schema}.medical_ids`);
    await admin.query(`ALTER TABLE ${schema}.assignments DROP COLUMN seq`);
    await admin.query(`DELETE FROM ${schema}.schema_versions WHERE version >= 4`);
    await admin.query(`UPDATE ${schema}.volunteers SET lat = 37.0, lng = 58.0 WHERE actor_id = 'volunteer-1'`);
    const second = await createApp({ databaseUrl: url.href });
    await second.close();
    assert.deepEqual(await versions(), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'upgraded database');
    const column = await admin.query(
      `SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'assignments' AND column_name = 'seq'`, [schema]);
    assert.equal(column.rowCount, 1, 'assignment order column added');
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM ${schema}.medical_ids`)).rows[0].n, 0);
    const volunteer = (await admin.query(`SELECT lat FROM ${schema}.volunteers WHERE actor_id = 'volunteer-1'`)).rows[0];
    assert.equal(volunteer.lat, volunteerFixtures[0].lat);
  } finally {
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
});

test('simulator stops on cancel, on reset and when disabled; no timers survive app.close()', async () => {
  const slow = { simulation: { tickMs: 20, timeScale: 1 } };
  await withApp(async ({ create, act, view, post, app }) => {
    const first = (await create('patient-1', 'x1', arrest)).data.id;
    await act('volunteer-1', first, 'accept');
    await act('dispatcher-1', first, 'dispatch', { brigadeId: 'brigade-1' });
    await post('dispatcher-1', '/api/demo/simulation', { caseId: first, action: 'start', speed: 1 });
    assert.deepEqual(app.simulator.state(), { running: 1, timer: true });
    const before = (await view('dispatcher-1', first)).data.responders.find(item => item.responder === 'ambulance');
    await until(async () => {
      const now = (await view('dispatcher-1', first)).data.responders.find(item => item.responder === 'ambulance');
      return now.lat !== before.lat || now.lng !== before.lng;
    });
    // Explicit stop keeps the case and reports running false.
    assert.equal((await post('dispatcher-1', '/api/demo/simulation', { caseId: first, action: 'stop' })).data.running, false);
    assert.equal((await view('dispatcher-1', first)).data.simulation.running, false);
    assert.equal(app.simulator.state().timer, false);

    // Cancel (closed) ends a running simulation on the next tick.
    await post('dispatcher-1', '/api/demo/simulation', { caseId: first, action: 'start' });
    assert.equal(app.simulator.state().running, 1);
    assert.equal((await act('dispatcher-1', first, 'cancel', { reason: 'test' })).status, 200);
    await until(() => app.simulator.state().running === 0);
    assert.equal(app.simulator.state().timer, false);
    assert.equal((await post('dispatcher-1', '/api/demo/simulation', { caseId: first, action: 'start' })).status, 409, 'closed case');

    // Reset stops everything at once.
    const second = (await create('patient-1', 'x2', arrest)).data.id;
    await act('dispatcher-1', second, 'dispatch', { brigadeId: 'brigade-3' });
    await post('dispatcher-1', '/api/demo/simulation', { caseId: second, action: 'start' });
    assert.equal(app.simulator.state().running, 1);
    assert.equal((await post('dispatcher-1', '/api/demo/reset', {})).status, 200);
    assert.deepEqual(app.simulator.state(), { running: 0, timer: false });

    // app.close() clears timers even mid-run.
    const third = (await create('patient-1', 'x3', arrest)).data.id;
    await act('dispatcher-1', third, 'dispatch', { brigadeId: 'brigade-4' });
    await post('dispatcher-1', '/api/demo/simulation', { caseId: third, action: 'start', speed: 20 });
    assert.equal(app.simulator.state().timer, true);
    await app.close();
    assert.deepEqual(app.simulator.state(), { running: 0, timer: false });
  }, slow);

  const previous = process.env.DEMO_SIMULATION;
  process.env.DEMO_SIMULATION = '0';
  try {
    await withApp(async ({ create, post, app }) => {
      const id = (await create('patient-1', 'd1', arrest)).data.id;
      assert.equal((await post('dispatcher-1', '/api/demo/simulation', { caseId: id, action: 'start' })).status, 403);
      assert.equal(app.simulator.state().timer, false);
    }, slow);
  } finally {
    if (previous === undefined) delete process.env.DEMO_SIMULATION;
    else process.env.DEMO_SIMULATION = previous;
  }
});

// ---- Pre-positioning ----------------------------------------------------------------------------------------

test('synthetic history is deterministic and demand follows the hour', () => {
  assert.equal(syntheticCalls.length, 300);
  assert.deepEqual(generateSyntheticCalls(), syntheticCalls);
  assert.notDeepEqual(generateSyntheticCalls(300, 1), syntheticCalls);
  assert.ok(syntheticCalls.every(call => call.hour >= 0 && call.hour <= 23 && districts.some(item => item.id === call.districtId)));
  assert.ok(districts.length >= 5 && districts.length <= 6);
  const demand = demandForHour(12);
  assert.equal(demand.length, districts.length);
  const total = demand.reduce((sum, item) => sum + item.windowCalls, 0);
  assert.ok(total > 0);
  for (const item of demand) assert.equal(item.expectedCallsPerHour, Math.round(item.windowCalls / 3 * 100) / 100);
  // Midnight window wraps to 23 and 1.
  const wrapped = demandForHour(0).reduce((sum, item) => sum + item.windowCalls, 0);
  const manual = syntheticCalls.filter(call => [23, 0, 1].includes(call.hour)).length;
  assert.equal(wrapped, manual);
});

test('pre-positioning is a deterministic greedy assignment of free brigades to uncovered districts', () => {
  const free = brigades.map(item => ({ id: item.id, label: item.label, location: item.location }));
  const one = suggestPrepositioning(15, free);
  assert.deepEqual(suggestPrepositioning(15, free), one);
  assert.deepEqual(suggestPrepositioning(15, [...free].reverse()), one, 'input order does not matter');
  assert.ok(one.suggestions.length > 0);
  assert.equal(new Set(one.suggestions.map(item => item.brigadeId)).size, one.suggestions.length, 'one move per brigade');
  assert.equal(new Set(one.suggestions.map(item => item.districtId)).size, one.suggestions.length);
  for (const item of one.suggestions) {
    assert.equal(item.reasonCode, 'prepos.reason');
    assert.equal(item.reasonParams.brigade, item.brigadeLabel);
    assert.match(suggestPrepositioning(15, free, undefined, undefined, 'en').suggestions[0].reason, /expects about/);
    assert.ok(item.estimatedMinutes > 0 && item.distanceKm > 3);
  }
  // Highest-demand uncovered district is served first.
  const order = one.demand.map(item => item.expectedCallsPerHour);
  assert.deepEqual(order, [...order].sort((a, b) => b - a));

  // No free brigades: nothing to suggest, demanding districts are reported uncovered.
  const none = suggestPrepositioning(15, []);
  assert.deepEqual(none.suggestions, []);
  assert.ok(none.uncoveredDistricts.length > 0);
  // A brigade parked at a district centroid covers it and stays put.
  const center = districts[0];
  const parked = suggestPrepositioning(12, [{ id: 'b', label: 'B', location: center.centroid }]);
  assert.ok(parked.suggestions.every(item => item.brigadeId !== 'b'));
  assert.equal(parked.demand.find(item => item.districtId === center.id).coveredBy, 'b');
});

test('GET /api/prepositioning: dispatcher only, hour validation, free brigades only, estimate flag', async () => {
  await withApp(async ({ get, create, act }) => {
    assert.equal((await get('patient-1', '/api/prepositioning')).status, 403);
    assert.equal((await get('medic-1', '/api/prepositioning')).status, 403);
    for (const hour of ['24', '-1', 'x', '1.5', '']) {
      assert.equal((await get('dispatcher-1', `/api/prepositioning?hour=${hour}`)).status, 400, hour);
    }
    const first = await get('dispatcher-1', '/api/prepositioning?hour=14');
    assert.equal(first.status, 200);
    assert.equal(first.data.hour, 14);
    assert.deepEqual(first.data.window, [13, 14, 15]);
    assert.equal(first.data.estimate, true);
    assert.equal(first.data.synthetic, true);
    assert.match(first.data.label, /Synthetic/);
    assert.deepEqual(first.data.freeBrigades, brigades.map(item => item.id));
    assert.deepEqual((await get('dispatcher-1', '/api/prepositioning?hour=14')).data, first.data, 'deterministic');
    const current = await get('dispatcher-1', '/api/prepositioning');
    assert.ok(Number.isInteger(current.data.hour) && current.data.hour >= 0 && current.data.hour <= 23);

    // Brigades on an open case are not free and never suggested.
    const id = (await create('patient-1', 'p1', arrest)).data.id;
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-2' });
    const busy = (await get('dispatcher-1', '/api/prepositioning?hour=14')).data;
    assert.deepEqual(busy.freeBrigades, ['brigade-3', 'brigade-4', 'brigade-5']);
    assert.ok(busy.suggestions.every(item => !['brigade-1', 'brigade-2'].includes(item.brigadeId)));
    // No automatic move: the busy case still has its two brigades.
    assert.deepEqual((await get('dispatcher-1', `/api/cases/${id}`)).data.brigadeIds, ['brigade-1', 'brigade-2']);

    await act('dispatcher-1', id, 'cancel', { reason: 'test' });
    assert.equal((await get('dispatcher-1', '/api/prepositioning?hour=14')).data.freeBrigades.length, 5);
  });
});
