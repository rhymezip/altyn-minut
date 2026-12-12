import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { Client } from 'pg';
import { DEFAULT_DATABASE_URL } from '../dist/database.js';
import { bearingDegrees, haversineKm } from '../dist/geo.js';
import { createApp } from '../dist/http.js';
import { mapConfig, plotResponder } from '../dist/map.js';
import { aeds, brigades, hospitals, STAGE_LOCATION, volunteerFixtures } from '../dist/model.js';
import { ambulanceKmh } from '../dist/simulation.js';

const arrest = {
  category: 'heart', conscious: 'no', breathing: 'no', redFlag: 'unknown', location: STAGE_LOCATION, locationConsent: true,
};
const IDENTITY = /(volunteer|driver|medic|patient)-\d/;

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
    const request = async (path, { method = 'GET', token, data, key, lang = 'en' } = {}) => {
      const headers = { 'Accept-Language': lang };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (key) headers['Idempotency-Key'] = key;
      if (data !== undefined) headers['Content-Type'] = 'application/json';
      const response = await fetch(address + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
      return { status: response.status, data: await response.json() };
    };
    const tokens = {};
    const token = async actorId => {
      tokens[actorId] ??= (await request('/api/demo/session', { method: 'POST', data: { actorId, pin: '2026' } })).data.token;
      return tokens[actorId];
    };
    const create = async (actorId, key, data) => request('/api/cases', { method: 'POST', token: await token(actorId), key, data });
    const act = async (actorId, id, name, data) => request(`/api/cases/${id}/${name}`, { method: 'POST', token: await token(actorId), data });
    const view = async (actorId, id, lang) => request(`/api/cases/${id}`, { token: await token(actorId), lang });
    const get = async (actorId, path, lang) => request(path, { token: await token(actorId), lang });
    const post = async (actorId, path, data) => request(path, { method: 'POST', token: await token(actorId), data });
    await run({ app, request, create, act, view, get, post, admin, schema });
  } finally {
    await app?.close();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('plotResponder: AED runner routes via the AED until aed_picked, then straight to the patient', () => {
  const runner = volunteerFixtures.find(item => item.id === 'volunteer-2');
  const aed = aeds.find(item => item.id === 'aed-1').location;
  const start = { lat: runner.lat, lng: runner.lng };
  const before = plotResponder({ kind: 'aed', position: start, ordinal: 2, aed, aedPicked: false, reportedArrival: false },
    STAGE_LOCATION, 'P1', 'tk');
  assert.equal(before.route.length, 3, 'start -> AED -> patient');
  assert.deepEqual(before.route[1], [aed.lat, aed.lng]);
  assert.deepEqual(before.route.at(-1), [STAGE_LOCATION.lat, STAGE_LOCATION.lng]);
  assert.equal(before.markerId, 'aed-2');
  assert.equal(before.label, 'Meýletinçi 2 · AED');
  assert.equal(before.estimate, true);
  assert.equal(before.bearing, bearingDegrees(start, aed));
  const viaKm = haversineKm(start, aed) + haversineKm(aed, STAGE_LOCATION);
  assert.equal(before.etaSeconds, Math.ceil(viaKm / 7 * 3600), 'walking 7 km/h along the detour');
  assert.equal(before.remainingM % 10, 0, 'metres rounded to 10');
  assert.equal(before.etaMinutes, Math.round(before.etaSeconds / 60), 'whole minutes, rounded like the recommendation');

  const after = plotResponder({ kind: 'aed', position: start, ordinal: 2, aed, aedPicked: true, reportedArrival: false },
    STAGE_LOCATION, 'P1', 'en');
  assert.equal(after.route.length, 2, 'AED leg dropped once collected');
  assert.ok(after.etaSeconds < before.etaSeconds);
  assert.equal(after.label, 'Volunteer 2 · AED');

  // At the patient without the AED the runner has not arrived yet; with it (or reported) it has.
  const atPatientNoAed = plotResponder({ kind: 'aed', position: STAGE_LOCATION, ordinal: 2, aed, aedPicked: false, reportedArrival: false },
    STAGE_LOCATION, 'P1', 'en');
  assert.equal(atPatientNoAed.arrived, false);
  const arrived = plotResponder({ kind: 'aed', position: STAGE_LOCATION, ordinal: 2, aed, aedPicked: true, reportedArrival: false },
    STAGE_LOCATION, 'P1', 'en');
  assert.deepEqual([arrived.arrived, arrived.etaSeconds, arrived.route, arrived.bearing], [true, 0, [], null]);

  // Ambulance: road-factor speed, P1 faster than P2, consistent with the recommendation estimate.
  const base = brigades[0].location;
  const p1 = plotResponder({ kind: 'ambulance', position: base, reportedArrival: false }, STAGE_LOCATION, 'P1', 'tk');
  const p2 = plotResponder({ kind: 'ambulance', position: base, reportedArrival: false }, STAGE_LOCATION, 'P2', 'tk');
  assert.equal(p1.etaSeconds, Math.ceil(haversineKm(base, STAGE_LOCATION) / ambulanceKmh('P1') * 3600));
  assert.ok(p2.etaSeconds > p1.etaSeconds);
  assert.equal(p1.label, 'Tiz kömek');
  assert.equal(p1.markerId, 'ambulance');
  assert.equal(plotResponder({ kind: 'ambulance', position: base, reportedArrival: true }, STAGE_LOCATION, 'P1', 'tk').etaSeconds, 0,
    'crew reported arrival');
});

test('mapConfig and the scenario map cover the stage, brigades, hospitals and AEDs', async () => {
  const config = mapConfig([{ lat: 37.9, lng: 58.3 }, { lat: 38.0, lng: 58.5 }]);
  assert.ok(Number.isInteger(config.zoom) && config.zoom >= 3 && config.zoom <= 18);
  assert.ok(config.bounds[0][0] < 37.9 && config.bounds[1][1] > 58.5, 'margin around the points');
  await withApp(async ({ request }) => {
    const scenario = (await request('/api/demo/scenario', { lang: 'tk' })).data;
    const { bounds, center, zoom } = scenario.map;
    for (const point of [STAGE_LOCATION, ...brigades.map(b => b.location), ...hospitals.map(h => h.location), ...aeds.map(a => a.location)]) {
      assert.ok(point.lat > bounds[0][0] && point.lat < bounds[1][0] && point.lng > bounds[0][1] && point.lng < bounds[1][1],
        `${point.lat},${point.lng} inside bounds`);
    }
    assert.ok(center[0] > bounds[0][0] && center[0] < bounds[1][0]);
    assert.equal(zoom, 12, 'the whole stage fits a 1024x640 projector window');
    assert.equal(scenario.synthetic, true);
    assert.equal(scenario.labels.decisionSupport.textCode, 'label.decision_support');
    assert.match(scenario.labels.decisionSupport.text, /^Diňe karar goldawy/);
    assert.equal(scenario.labels.fictional.text, 'Toslama demo maglumatlary');
    assert.match((await request('/api/demo/scenario?lang=en')).data.labels.simulation.text, /^Simulation/);
  });
});

test('case markers: routes and role scoping (patient, dispatcher, medic, driver, secondary driver, volunteer, hospital)', async () => {
  await withApp(async ({ create, act, view }) => {
    const id = (await create('patient-1', 'r1', arrest)).data.id;
    assert.equal((await view('volunteer-1', id)).data.responders, undefined, 'an invited volunteer sees no markers');
    await act('volunteer-1', id, 'accept');
    await act('volunteer-2', id, 'accept');
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-5' });
    await act('medic-1', id, 'pre-alert', { hospitalId: 'hospital-1' });

    const dispatcher = (await view('dispatcher-1', id)).data;
    assert.deepEqual(dispatcher.responders.map(item => item.markerId), ['ambulance', 'ambulance2', 'cpr-1', 'aed-2']);
    assert.deepEqual(dispatcher.volunteers.map(item => [item.markerId, item.actorId]), [['cpr-1', 'volunteer-1'], ['aed-2', 'volunteer-2']],
      'the dispatcher list and the markers share the numbering');
    for (const marker of dispatcher.responders) {
      assert.equal(marker.estimate, true);
      assert.ok(marker.etaSeconds > 0 && Number.isInteger(marker.etaSeconds));
      assert.equal(marker.arrived, false);
      assert.ok(Number.isInteger(marker.bearing) && marker.bearing >= 0 && marker.bearing < 360);
      assert.deepEqual(marker.route[0], [marker.lat, marker.lng], 'route starts at the marker');
      assert.deepEqual(marker.route.at(-1), [STAGE_LOCATION.lat, STAGE_LOCATION.lng], 'route ends at the patient');
    }
    const runner = dispatcher.responders.find(item => item.markerId === 'aed-2');
    const aed = aeds.find(item => item.id === 'aed-1').location;
    assert.deepEqual(runner.route[1], [aed.lat, aed.lng], 'AED leg present');
    const cpr = dispatcher.responders.find(item => item.markerId === 'cpr-1');
    const ambulance = dispatcher.responders.find(item => item.markerId === 'ambulance');
    assert.ok(cpr.etaSeconds < runner.etaSeconds && runner.etaSeconds < ambulance.etaSeconds, 'volunteers before the ambulance');

    const patient = (await view('patient-1', id)).data;
    assert.deepEqual(patient.responders.map(item => item.markerId), ['ambulance', 'ambulance2', 'cpr-1', 'aed-2']);
    assert.ok(!IDENTITY.test(JSON.stringify(patient)), 'patient: markers without identities');
    assert.equal((await view('medic-1', id)).data.responders.length, 4);

    const driver = (await view('driver-1', id)).data;
    assert.deepEqual(driver.responders.map(item => item.markerId), ['ambulance']);
    assert.ok(!JSON.stringify(driver).includes('aed-1'), 'driver: no AED or volunteer route');
    assert.deepEqual((await view('driver-5', id)).data.responders.map(item => item.markerId), ['ambulance2']);
    assert.equal((await view('hospital-1', id)).data.responders, undefined);
    assert.equal((await view('hospital-1', id)).data.location, undefined);

    const cprPhone = (await view('volunteer-1', id)).data;
    assert.deepEqual(cprPhone.responders.map(item => item.markerId), ['cpr-1']);
    assert.equal(cprPhone.responders[0].route.length, 2);
    const aedPhone = (await view('volunteer-2', id)).data;
    assert.deepEqual(aedPhone.responders.map(item => item.markerId), ['aed-2']);
    assert.equal(aedPhone.responders[0].route.length, 3, 'own route via the own AED');
    assert.deepEqual(aedPhone.responders[0].route[1], [aedPhone.volunteer.aed.location.lat, aedPhone.volunteer.aed.location.lng]);

    // aed_picked drops the AED leg; arrival reports zero the ETA.
    await act('volunteer-2', id, 'volunteer-status', { status: 'aed_picked' });
    const picked = (await view('volunteer-2', id)).data.responders[0];
    assert.equal(picked.route.length, 2, 'AED leg dropped after aed_picked');
    assert.ok(picked.etaSeconds < aedPhone.responders[0].etaSeconds);
    await act('volunteer-1', id, 'volunteer-status', { status: 'arrived' });
    const there = (await view('volunteer-1', id)).data.responders[0];
    assert.deepEqual([there.arrived, there.etaSeconds, there.route, there.bearing], [true, 0, [], null]);
    await act('driver-1', id, 'crew-status', { status: 'arrived' });
    assert.equal((await view('patient-1', id)).data.responders.find(item => item.markerId === 'ambulance').arrived, true);
    // The secondary crew has not reported anything: still en route.
    assert.equal((await view('patient-1', id)).data.responders.find(item => item.markerId === 'ambulance2').arrived, false);

    // Localized labels; closed cases drop every marker.
    assert.equal((await view('patient-1', id, 'tk')).data.responders.find(item => item.markerId === 'cpr-1').label, 'Meýletinçi 1 · YÝR');
    await act('dispatcher-1', id, 'cancel', { reason: 'test' });
    assert.equal((await view('dispatcher-1', id)).data.responders, undefined);
    assert.equal((await view('volunteer-2', id)).data.responders, undefined);
  });
});

test('live ETA decreases monotonically under simulation until every marker arrives', async () => {
  await withApp(async ({ create, act, view, post, app }) => {
    const id = (await create('patient-1', 'eta1', arrest)).data.id;
    await act('volunteer-1', id, 'accept');
    await act('volunteer-2', id, 'accept');
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });
    const samples = [];
    const sample = async () => {
      const markers = (await view('patient-1', id)).data.responders ?? [];
      samples.push(Object.fromEntries(markers.map(item => [item.markerId, item])));
    };
    await sample();
    assert.equal((await post('dispatcher-1', '/api/demo/simulation', { caseId: id, action: 'start', speed: 1 })).status, 200);
    // Time-bounded, not round-bounded: under a loaded test run each sample takes longer, the run itself does not.
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline && app.simulator.state().running > 0) {
      await wait(15);
      await sample();
    }
    await sample();
    assert.equal(app.simulator.state().running, 0, 'simulation finished');
    for (const markerId of ['ambulance', 'cpr-1', 'aed-2']) {
      const series = samples.map(item => item[markerId]).filter(Boolean);
      assert.ok(series.length > 5, `${markerId} sampled`);
      for (let index = 1; index < series.length; index++) {
        assert.ok(series[index].etaSeconds <= series[index - 1].etaSeconds,
          `${markerId} ETA never grows: ${series[index - 1].etaSeconds} -> ${series[index].etaSeconds}`);
        assert.ok(series[index].remainingM <= series[index - 1].remainingM);
      }
      assert.ok(series[0].etaSeconds > 0);
      const last = series.at(-1);
      assert.deepEqual([last.arrived, last.etaSeconds], [true, 0], `${markerId} arrived`);
    }
    // The AED leg disappears exactly when the runner reports aed_picked.
    const runner = samples.map(item => item['aed-2']).filter(Boolean);
    assert.equal(runner[0].route.length, 3);
    assert.ok(runner.some(item => item.route.length === 2), 'AED leg dropped during the run');
  }, { simulation: { tickMs: 10, timeScale: 400 } });
});

test('GET /api/map/layers is authenticated and role scoped, with ordinal volunteer labels only', async () => {
  await withApp(async ({ request, create, act, get }) => {
    assert.equal((await request('/api/map/layers')).status, 401);

    const dispatcher = (await get('dispatcher-1', '/api/map/layers', 'tk')).data;
    assert.equal(dispatcher.synthetic, true);
    assert.equal(dispatcher.label, 'Toslama demo maglumatlary');
    assert.equal(dispatcher.brigades.length, 5);
    assert.ok(dispatcher.brigades.every(item => item.availability === 'free' && item.availabilityLabel === 'Boş'));
    assert.deepEqual(dispatcher.brigades[0].base, dispatcher.brigades[0].position, 'a free brigade waits at its base');
    assert.equal(dispatcher.brigades[0].label, 'Demo brigada 1');
    assert.equal(dispatcher.hospitals.length, 3);
    assert.ok(dispatcher.hospitals.every(item => item.capabilityLabels.length === item.capabilities.length && item.loadLabel));
    assert.equal(dispatcher.aeds.length, 3);
    assert.ok(dispatcher.aeds.every(item => typeof item.openNow === 'boolean' && item.openLabel));
    assert.equal(dispatcher.aeds.find(item => item.id === 'aed-1').openNow, true, '24/7');
    // volunteer-5 (expired certificate) and volunteer-6 (unverified) are not active.
    assert.equal(dispatcher.volunteers.length, 7);
    assert.deepEqual(dispatcher.volunteers.map(item => item.label).slice(0, 2), ['Meýletinçi 1', 'Meýletinçi 2']);
    assert.ok(dispatcher.volunteers.every(item => item.status === 'available' && item.statusLabel === 'Kömege taýýar'));
    assert.ok(!IDENTITY.test(JSON.stringify(dispatcher.volunteers)), 'no identities in the volunteer layer');
    assert.equal(dispatcher.districts.length, 6);
    assert.ok(dispatcher.districts.every(item => item.synthetic && item.estimate && item.name.startsWith('Demo ')));
    assert.ok(Number.isInteger(dispatcher.hour));

    // On a case: the brigade turns busy at its live marker, the volunteer turns on_case.
    const id = (await create('patient-1', 'l1', arrest)).data.id;
    await act('volunteer-1', id, 'accept');
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });
    await act('driver-1', id, 'location', { lat: 37.93, lng: 58.37 });
    const busy = (await get('dispatcher-1', '/api/map/layers')).data;
    const b1 = busy.brigades.find(item => item.id === 'brigade-1');
    assert.deepEqual([b1.availability, b1.caseId, b1.position], ['busy', id, [37.93, 58.37]]);
    assert.notDeepEqual(b1.position, b1.base);
    assert.equal(busy.volunteers.filter(item => item.status === 'on_case').length, 1);
    assert.equal(busy.volunteers.find(item => item.status === 'on_case').caseId, id);

    const empty = { brigades: [], hospitals: [], aeds: [], volunteers: [], districts: [] };
    const pick = data => ({ brigades: data.brigades, hospitals: data.hospitals, aeds: data.aeds, volunteers: data.volunteers, districts: data.districts });
    const volunteer = (await get('volunteer-3', '/api/map/layers')).data;
    assert.deepEqual(pick(volunteer), { ...empty, aeds: volunteer.aeds });
    assert.equal(volunteer.aeds.length, 3, 'volunteer: AEDs only');
    const medic = (await get('medic-1', '/api/map/layers')).data;
    assert.deepEqual(pick(medic), { ...empty, hospitals: medic.hospitals });
    assert.equal(medic.hospitals.length, 3, 'medic: hospitals only');
    const hospital = (await get('hospital-2', '/api/map/layers')).data;
    assert.deepEqual(hospital.hospitals.map(item => item.id), ['hospital-2'], 'hospital: its own facility only');
    for (const actorId of ['patient-1', 'driver-1']) {
      assert.deepEqual(pick((await get(actorId, '/api/map/layers')).data), empty, `${actorId}: minimal`);
    }
  });
});
