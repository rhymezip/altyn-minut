import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { Client } from 'pg';
import { DEFAULT_DATABASE_URL } from '../dist/database.js';
import { createApp } from '../dist/http.js';

const PATIENT_POINT = { lat: 37.938, lng: 58.395 };
const arrest = {
  category: 'heart', conscious: 'no', breathing: 'no', redFlag: 'unknown',
  location: PATIENT_POINT, locationConsent: true,
};
const CASE_TABLES = ['cases', 'assignments', 'positions', 'audit', 'invitations', 'volunteer_events', 'messages',
  'vitals', 'case_history', 'case_brigades'];

async function withApp(run) {
  const database = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
  const admin = new Client({ connectionString: database });
  await admin.connect();
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const testDatabase = new URL(database);
  testDatabase.searchParams.set('options', `-c search_path=${schema}`);
  let app;
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    app = await createApp({ databaseUrl: testDatabase.href });
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    const address = `http://127.0.0.1:${app.server.address().port}`;
    const request = async (path, { method = 'GET', token, data, key } = {}) => {
      const headers = { 'Accept-Language': 'en' };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (key) headers['Idempotency-Key'] = key;
      if (data !== undefined) headers['Content-Type'] = 'application/json';
      const response = await fetch(address + path, {
        method, headers, body: data === undefined ? undefined : JSON.stringify(data),
      });
      return { status: response.status, data: await response.json() };
    };
    const tokens = {};
    const t = async actorId => {
      if (!tokens[actorId]) {
        const result = await request('/api/demo/session', { method: 'POST', data: { actorId, pin: '2026' } });
        assert.equal(result.status, 200);
        tokens[actorId] = result.data.token;
      }
      return tokens[actorId];
    };
    const api = {
      admin, schema,
      get: async (actorId, path) => request(path, { token: await t(actorId) }),
      post: async (actorId, path, data = {}) => request(path, { method: 'POST', token: await t(actorId), data }),
      create: async (actorId, key, data) => request('/api/cases', { method: 'POST', token: await t(actorId), key, data }),
    };
    await run(api);
  } finally {
    await app?.close();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
}

const keysWithin = (view, allowed, who) => {
  const extra = Object.keys(view).filter(key => !allowed.includes(key));
  assert.deepEqual(extra, [], `${who} sees unexpected fields`);
};

/** The concept's live demo script. `round` makes idempotency keys unique across repeated runs. */
async function demoScript({ get, post, create }, round) {
  const sleep = () => new Promise(resolve => setTimeout(resolve, 15));

  // 1. Patient calls: heart, unconscious, not breathing.
  const created = await create('patient-1', `demo-${round}`, arrest);
  assert.equal(created.status, 201);
  const id = created.data.id;
  const path = `/api/cases/${id}`;
  assert.equal(created.data.priority, 'P1');

  // 2. Nearby volunteers are invited (nearest first, never more than four).
  const dispatcherOpen = (await get('dispatcher-1', path)).data;
  assert.equal(dispatcherOpen.suspectedArrest, true);
  assert.ok(dispatcherOpen.invitations.length >= 2 && dispatcherOpen.invitations.length <= 4);
  const invited = dispatcherOpen.invitations.map(item => item.actorId);
  assert.ok(!invited.includes('volunteer-5') && !invited.includes('volunteer-6'), 'expired and unverified are skipped');
  const [first, second] = invited;
  assert.equal((await get(first, path)).data.volunteer.state, 'invited');

  // 3. Accept: first volunteer does CPR, second fetches the AED (nearest brigade is slower than the walk).
  const accepted = await post(first, `${path}/accept`);
  assert.equal(accepted.data.volunteer.assignment, 'cpr');
  const secondAccepted = await post(second, `${path}/accept`);
  assert.equal(secondAccepted.data.volunteer.assignment, 'aed', 'AED rule works with the five brigade fixtures');
  assert.ok(secondAccepted.data.volunteer.aedId);

  // 4. Dispatcher: reanimation brigade is the top recommendation and gets dispatched.
  const rec = (await get('dispatcher-1', `${path}/recommendation`)).data;
  assert.equal(rec.neededProfile, 'reanimation');
  assert.equal(rec.options[0].brigadeId, 'brigade-1');
  const dispatched = await post('dispatcher-1', `${path}/dispatch`, { brigadeId: 'brigade-1' });
  assert.equal(dispatched.data.status, 'dispatched');
  assert.equal((await get('dispatcher-1', '/api/roster')).data.brigades
    .find(item => item.id === 'brigade-1').availability, 'busy');

  // Messages: patient and dispatcher presets; the volunteer must never see them.
  assert.equal((await post('patient-1', `${path}/messages`, { presetId: 'floor_n', number: 3 })).status, 200);
  assert.equal((await post('dispatcher-1', `${path}/messages`, { presetId: 'help_coming' })).status, 200);

  // 5. Volunteer statuses.
  await post('driver-1', `${path}/crew-status`, { status: 'en_route' });
  await post(first, `${path}/volunteer-status`, { status: 'arrived' });
  await post(first, `${path}/volunteer-status`, { status: 'cpr_started' });
  await post(second, `${path}/volunteer-status`, { status: 'aed_picked' });
  await post(second, `${path}/volunteer-status`, { status: 'aed_arrived' });
  await sleep();
  assert.equal((await post('medic-1', `${path}/crew-status`, { status: 'arrived' })).status, 200);

  // 6. Medic vitals give NEWS2 = 8 (high).
  assert.equal((await post('medic-1', `${path}/vitals`, { respiratoryRate: 26 })).status, 200);
  const vitals = await post('medic-1', `${path}/vitals`, {
    spo2: 90, oxygen: true, checklist: { oxygen_given: true }, notes: 'Collapse at home',
  });
  assert.equal(vitals.data.vitals.news2.total, 8);
  assert.equal(vitals.data.vitals.news2.risk, 'high');

  // 7. Hospital recommendation, pre-alert, capability toggles move the recommendation and back.
  const hospitalRec = async () => (await get('dispatcher-1', `${path}/hospital-recommendation`)).data;
  assert.equal((await hospitalRec()).neededCapability, 'icu');
  assert.equal((await hospitalRec()).recommended.hospitalId, 'hospital-1');
  assert.equal((await post('medic-1', `${path}/pre-alert`, { hospitalId: 'hospital-1' })).data.status, 'pre_alerted');
  assert.equal((await post('hospital-1', '/api/hospitals/me/capabilities',
    { capabilities: { cardiology: false, icu: false } })).status, 200);
  assert.equal((await hospitalRec()).recommended.hospitalId, 'hospital-3');
  assert.equal((await post('hospital-1', '/api/hospitals/me/capabilities',
    { capabilities: { cardiology: true, icu: true } })).status, 200);
  assert.equal((await hospitalRec()).recommended.hospitalId, 'hospital-1');

  // 8. Demo history: search, confirm, share one entry.
  const search = await post('medic-1', `${path}/history/search`, { firstName: 'Mergen', lastName: 'Demoýew' });
  assert.equal(search.data.result, 'single');
  assert.equal((await post('medic-1', `${path}/history/confirm`, { demoId: 'DEMO-001', consent: true })).status, 200);
  assert.equal((await post('medic-1', `${path}/history/share`, { entryIds: ['DEMO-001/1'] })).status, 200);
  const hospitalView = (await get('hospital-1', path)).data;
  assert.deepEqual(hospitalView.history.entries.map(item => item.id), ['DEMO-001/1']);

  // Who sees what, with every feature present on the same case.
  const volunteerView = (await get(first, path)).data;
  const volunteerKeys = ['id', 'status', 'priority', 'createdAt', 'updatedAt', 'phase', 'category', 'location', 'volunteer', 'responders'];
  keysWithin(volunteerView, volunteerKeys, 'volunteer');
  assert.equal(volunteerView.volunteer.assignment, 'cpr');
  assert.deepEqual(volunteerView.responders.map(item => item.markerId), ['cpr-1'], 'a volunteer sees only its own marker');
  const aedView = (await get(second, path)).data;
  keysWithin(aedView, volunteerKeys, 'aed volunteer');
  assert.deepEqual(aedView.responders.map(item => item.markerId), ['aed-2']);
  assert.ok(aedView.volunteer.aed && aedView.volunteer.aedId);
  assert.ok(!JSON.stringify(volunteerView).includes('Mergen'));

  const driverView = (await get('driver-1', path)).data;
  keysWithin(driverView, ['id', 'status', 'priority', 'createdAt', 'updatedAt', 'brigadeId', 'crewStatus', 'phase', 'location', 'responders', 'destination'], 'driver');
  assert.deepEqual(driverView.responders.map(item => item.responder), ['ambulance']);

  assert.equal(hospitalView.location, undefined);
  assert.equal(hospitalView.responders, undefined);
  for (const field of ['messages', 'triage', 'volunteers', 'invitations', 'callCard', 'triageReason', 'cantSpeak']) {
    assert.equal(hospitalView[field], undefined, `hospital must not see ${field}`);
  }
  assert.ok(!JSON.stringify(hospitalView).includes('Collapse at home'), 'call card notes stay with the medic');
  assert.ok(hospitalView.vitals.news2.total === 8);

  const patientView = (await get('patient-1', path)).data;
  for (const field of ['vitals', 'callCard', 'history', 'volunteers', 'invitations', 'triage', 'brigadeId', 'brigadeIds', 'hospitalId']) {
    assert.equal(patientView[field], undefined, `patient must not see ${field}`);
  }
  assert.deepEqual(patientView.volunteerSupport.count, 2);
  assert.ok(patientView.responders.length >= 3);
  const markerKeys = ['arrived', 'bearing', 'estimate', 'etaMinutes', 'etaSeconds', 'heading', 'label', 'labelCode', 'labelParams', 'lat', 'lng',
    'markerId', 'remainingM', 'responder', 'route'];
  for (const item of patientView.responders) assert.deepEqual(Object.keys(item).sort(), markerKeys);
  const patientRaw = JSON.stringify(patientView);
  assert.ok(!/volunteer-\d|medic-\d|driver-\d/.test(patientRaw), 'no responder identities for the patient');
  assert.equal(patientView.messages.length, 2);

  const medicView = (await get('medic-1', path)).data;
  assert.equal(medicView.history.entries.length, 3);
  assert.ok(!/volunteer-\d/.test(JSON.stringify(medicView)), 'medic sees no volunteer identities');
  const dispatcherView = (await get('dispatcher-1', path)).data;
  assert.equal(dispatcherView.history, undefined);
  assert.equal(dispatcherView.vitals.news2.total, 8);

  // 9. Hospital ready, dispatcher closes.
  assert.equal((await post('hospital-1', `${path}/ready`)).data.status, 'ready');
  assert.equal((await post('dispatcher-1', `${path}/close`)).data.status, 'closed');
  assert.equal((await get('patient-1', path)).data.location, undefined);
  assert.equal((await get('dispatcher-1', '/api/roster')).data.brigades
    .find(item => item.id === 'brigade-1').availability, 'free');

  // 10. Analytics show CPR before the ambulance, volunteers get a debrief.
  const report = (await get('dispatcher-1', '/api/analytics')).data;
  assert.equal(report.totals.closed, 1);
  assert.deepEqual(report.cprBeforeAmbulance, { suspectedArrests: 1, withCprBeforeAmbulance: 1, percent: 100 });
  assert.equal(report.volunteers.timeToAed.count, 1);
  const debrief = await post(first, `${path}/debrief`, { wellbeing: 'ok' });
  assert.equal(debrief.data.debrief.wellbeing, 'ok');
  assert.ok((await get(second, path)).data.debrief);
  assert.equal((await get('hospital-1', path)).data.status, 'closed');
  return id;
}

test('concept live demo script runs end to end, and again after demo reset', async () => {
  await withApp(async api => {
    const { get, post, admin, schema } = api;
    const firstRun = await demoScript(api, 1);
    assert.ok(firstRun);

    // Reset: dispatcher only, everything case related is gone, fixtures are free and defaults restored.
    assert.equal((await post('patient-1', '/api/demo/reset')).status, 403);
    assert.equal((await post('dispatcher-1', '/api/demo/reset')).status, 200);
    for (const table of CASE_TABLES) {
      const { rows } = await admin.query(`SELECT count(*)::int AS n FROM ${schema}.${table}`);
      assert.equal(rows[0].n, 0, `${table} is empty after reset`);
    }
    for (const actor of ['patient-1', 'dispatcher-1', 'medic-1', 'driver-1', 'hospital-1', 'volunteer-1', 'volunteer-2']) {
      assert.deepEqual((await get(actor, '/api/cases')).data.cases, [], `${actor} sees no cases`);
    }
    const analytics = (await get('dispatcher-1', '/api/analytics')).data;
    assert.equal(analytics.totals.cases, 0);
    assert.equal(analytics.cprBeforeAmbulance.percent, null);
    assert.deepEqual((await get('dispatcher-1', '/api/audit')).data.entries, []);
    const roster = (await get('dispatcher-1', '/api/roster')).data;
    assert.ok(roster.brigades.every(item => item.availability === 'free'));
    assert.equal(roster.hospitals.find(item => item.id === 'hospital-1').load, 'normal');
    assert.ok(roster.hospitals.find(item => item.id === 'hospital-1').capabilities.includes('icu'));
    const { rows: volunteers } = await admin.query(
      `SELECT count(*)::int AS n FROM ${schema}.volunteers WHERE available`);
    assert.equal(volunteers[0].n, 9);

    // A second run of the same script works on the reset database.
    await demoScript(api, 2);
  });
});

test('hospital runtime toggles are audited without a case and restored by reset', async () => {
  await withApp(async ({ get, post, admin, schema }) => {
    await post('hospital-2', '/api/hospitals/me/capabilities', { capabilities: { trauma: false }, load: 'full' });
    let hospital = (await get('dispatcher-1', '/api/roster')).data.hospitals.find(item => item.id === 'hospital-2');
    assert.equal(hospital.load, 'full');
    assert.ok(!hospital.capabilities.includes('trauma'));
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM ${schema}.audit WHERE case_id IS NULL`)).rows[0].n, 1);
    await post('dispatcher-1', '/api/demo/reset');
    hospital = (await get('dispatcher-1', '/api/roster')).data.hospitals.find(item => item.id === 'hospital-2');
    assert.equal(hospital.load, 'normal');
    assert.ok(hospital.capabilities.includes('trauma'));
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM ${schema}.audit`)).rows[0].n, 0);
  });
});

test('cancel releases secondary brigades and ambulance2 positions; secondary crew cannot drive the case', async () => {
  await withApp(async ({ get, post, create, admin, schema }) => {
    const id = (await create('patient-1', 'dual', arrest)).data.id;
    const path = `/api/cases/${id}`;
    assert.equal((await post('dispatcher-1', `${path}/dispatch`, { brigadeId: 'brigade-1' })).status, 200);
    assert.equal((await post('dispatcher-1', `${path}/dispatch`, { brigadeId: 'brigade-5' })).status, 200);
    assert.equal((await post('driver-5', `${path}/location`, { lat: 37.95, lng: 58.39 })).status, 200);
    assert.equal((await post('medic-5', `${path}/crew-status`, { status: 'arrived' })).status, 404);
    assert.equal((await post('medic-5', `${path}/vitals`, { pulse: 70 })).status, 404);
    assert.equal((await post('medic-1', `${path}/vitals`, { pulse: 70 })).status, 200);
    assert.equal((await post('driver-1', `${path}/crew-status`, { status: 'arrived' })).status, 200);
    const positions = await admin.query(`SELECT responder FROM ${schema}.positions WHERE case_id = $1 ORDER BY 1`, [id]);
    assert.deepEqual(positions.rows.map(item => item.responder), ['ambulance', 'ambulance2']);

    assert.equal((await post('dispatcher-1', `${path}/cancel`, { reason: 'false alarm' })).status, 200);
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM ${schema}.positions`)).rows[0].n, 0);
    const brigades = (await get('dispatcher-1', '/api/roster')).data.brigades;
    assert.ok(brigades.every(item => item.availability === 'free'));
    // Vitals stay for the record but a closed case hides location and responders.
    const closed = (await get('dispatcher-1', path)).data;
    assert.equal(closed.location, undefined);
    assert.equal(closed.responders, undefined);
    assert.equal(closed.vitals.current.pulse, 70);
    assert.deepEqual(closed.brigadeIds, ['brigade-1', 'brigade-5']);
    assert.equal((await get('patient-1', path)).data.vitals, undefined);

    // Both brigades can serve a new case immediately.
    const next = (await create('patient-2', 'dual2', arrest)).data.id;
    assert.equal((await post('dispatcher-1', `/api/cases/${next}/dispatch`, { brigadeId: 'brigade-5' })).status, 200);
    assert.equal((await post('dispatcher-1', `/api/cases/${next}/dispatch`, { brigadeId: 'brigade-1' })).status, 200);
  });
});
