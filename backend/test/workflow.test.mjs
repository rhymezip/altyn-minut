import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { Client } from 'pg';
import WebSocket from 'ws';
import { DEFAULT_DATABASE_URL } from '../dist/database.js';
import { createApp } from '../dist/http.js';

const payload = {
  category: 'heart',
  conscious: 'no',
  breathing: 'no',
  redFlag: 'unknown',
  location: { lat: 37.938, lng: 58.395 },
  locationConsent: true,
};

function openSnapshots(url, token) {
  const socket = new WebSocket(url);
  const frames = [];
  let waiter;
  socket.on('error', () => {});
  socket.on('open', () => socket.send(JSON.stringify({ type: 'authenticate', token })));
  socket.on('message', data => {
    frames.push(JSON.parse(data.toString()));
    waiter?.();
  });
  async function next(predicate = () => true) {
    const timeout = AbortSignal.timeout(6000);
    while (!timeout.aborted) {
      const current = frames.shift();
      if (current) {
        assert.equal(current.type, 'cases');
        if (predicate(current.cases)) return current.cases;
      } else {
        await new Promise(resolve => {
          waiter = resolve;
          timeout.addEventListener('abort', resolve, { once: true });
        });
        waiter = undefined;
      }
    }
    assert.fail('Timed out waiting for a matching case snapshot.');
  }
  return { socket, next };
}

test('demo lifecycle persists and scopes case snapshots by actor', { timeout: 45_000 }, async () => {
  const database = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
  const admin = new Client({ connectionString: database });
  await admin.connect();
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const testDatabase = new URL(database);
  testDatabase.searchParams.set('options', `-c search_path=${schema}`);
  let app;
  const sockets = [];

  async function start() {
    app = await createApp({ databaseUrl: testDatabase.href });
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    return `http://127.0.0.1:${app.server.address().port}`;
  }

  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    let address = await start();
    function wsAddress() { return address.replace(/^http/, 'ws') + '/api/events'; }

    async function request(path, { method = 'GET', token, data, key, origin } = {}) {
      const headers = { 'Accept-Language': 'en' };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (key) headers['Idempotency-Key'] = key;
      if (data !== undefined) headers['Content-Type'] = 'application/json';
      if (origin) headers.Origin = origin;
      const response = await fetch(address + path, {
        method, headers, body: data === undefined ? undefined : JSON.stringify(data),
      });
      return { status: response.status, data: await response.json() };
    }

    async function login(actorId) {
      const result = await request('/api/demo/session', { method: 'POST', data: { actorId, pin: '2026' } });
      assert.equal(result.status, 200);
      assert.equal(result.data.actor.id, actorId);
      return result.data.token;
    }

    function subscribe(token) {
      const subscription = openSnapshots(wsAddress(), token);
      sockets.push(subscription.socket);
      return subscription;
    }

    const health = await request('/health');
    assert.deepEqual(health, { status: 200, data: { status: 'ok', mode: 'demo', database: 'up' } });
    assert.equal((await request('/api/cases')).status, 401);
    assert.equal((await request('/health', { origin: 'https://other.invalid' })).status, 403);
    const invalidSocket = new WebSocket(wsAddress());
    sockets.push(invalidSocket);
    invalidSocket.on('open', () => invalidSocket.send('{"type":"authenticate","token":"invalid"}'));
    const [closeCode] = await once(invalidSocket, 'close');
    assert.equal(closeCode, 1008);

    const [patient, secondPatient, dispatcher, volunteer1, volunteer2, volunteer3, volunteer4, driver, medic, hospital, otherHospital] =
      await Promise.all(['patient-1', 'patient-2', 'dispatcher-1', 'volunteer-1', 'volunteer-2', 'volunteer-3', 'volunteer-4', 'driver-1',
        'medic-1', 'hospital-1', 'hospital-2'].map(login));

    const queue = subscribe(dispatcher);
    const invited = subscribe(volunteer3);
    const care = subscribe(hospital);
    const wrongCare = subscribe(otherHospital);
    assert.deepEqual(await queue.next(), []);
    assert.deepEqual(await invited.next(), []);
    assert.deepEqual(await care.next(), []);
    assert.deepEqual(await wrongCare.next(), []);

    const create = (token, key, data = payload) => request('/api/cases', { method: 'POST', token, key, data });
    assert.equal((await create(patient, 'main', { ...payload, locationConsent: false })).status, 400);
    const retries = await Promise.all([create(patient, 'main'), create(patient, 'main')]);
    assert.deepEqual(retries.map(result => result.status).sort(), [200, 201]);
    const id = retries[0].data.id;
    assert.equal(retries[1].data.id, id);
    assert.equal((await create(patient, 'main', { ...payload, category: 'trauma' })).status, 409);
    assert.equal((await create(patient, 'legacy', { ...payload, priority: 'P3', volunteerAlert: false })).status, 400);
    assert.equal(retries[0].data.priority, 'P1');
    assert.equal((await queue.next(cases => cases.length === 1))[0].id, id);
    const invitedView = (await invited.next(cases => cases.length === 1))[0];
    assert.equal(invitedView.volunteer.state, 'invited');
    assert.match(invitedView.volunteer.distance, /^\d+ m$/);
    assert.equal(invitedView.triageReason, undefined);

    const detail = `/api/cases/${id}`;
    const getCase = token => request(detail, { token });
    const action = (name, token, data) => request(`${detail}/${name}`, { method: 'POST', token, data });
    assert.equal((await getCase(secondPatient)).status, 404);
    assert.equal((await getCase(driver)).status, 404);
    assert.equal((await getCase(hospital)).status, 404);
    assert.equal((await action('dispatch', patient, { brigadeId: 'brigade-1' })).status, 403);
    assert.equal((await action('location', volunteer3, payload.location)).status, 404);
    assert.equal((await action('close', dispatcher)).status, 409);

    const volunteers = await Promise.all([action('accept', volunteer1), action('accept', volunteer2)]);
    assert.deepEqual(volunteers.map(result => result.status), [200, 200]);
    assert.deepEqual(volunteers.map(result => result.data.volunteer.assignment).sort(), ['aed', 'cpr']);
    const runner = volunteers.find(result => result.data.volunteer.assignment === 'aed');
    assert.equal(runner.data.volunteer.aedId, 'aed-1');
    assert.deepEqual((await action('accept', volunteer1)).data.volunteer, volunteers[0].data.volunteer);
    const third = await action('accept', volunteer3);
    assert.equal(third.status, 200);
    assert.equal(third.data.volunteer.assignment, 'cpr');
    assert.equal((await getCase(volunteer4)).data.volunteer.state, 'released');
    assert.equal((await action('accept', volunteer4)).status, 409);
    // Both accepts ran concurrently, so volunteer-1 may be first or second: check it sees exactly its own marker.
    const ownView = (await getCase(volunteer1)).data;
    assert.deepEqual(ownView.responders.map(item => item.responder), [ownView.volunteer.assignment], 'only the own marker');

    const another = await create(secondPatient, 'main', {
      ...payload, category: 'other', conscious: 'yes', breathing: 'normal', redFlag: 'no',
    });
    assert.equal(another.data.priority, 'P3');
    assert.equal(another.data.volunteerAlert, false);
    assert.equal(another.status, 201);
    assert.notEqual(another.data.id, id);
    assert.equal((await request(`/api/cases/${another.data.id}`, { token: volunteer1 })).status, 404);

    const roster = await request('/api/roster', { token: dispatcher });
    assert.ok(roster.data.hospitals.find(item => item.id === 'hospital-1').capabilities.includes('icu'));
    assert.equal((await action('dispatch', dispatcher, { brigadeId: 'brigade-1' })).status, 200);
    assert.equal((await request(`/api/cases/${another.data.id}/dispatch`, {
      method: 'POST', token: dispatcher, data: { brigadeId: 'brigade-1' },
    })).status, 409);
    let patientView = (await getCase(patient)).data;
    assert.equal(new Set(patientView.responders.map(item => `${item.lat},${item.lng}`)).size, 4);

    const newPoint = { lat: 37.94, lng: 58.399 };
    assert.equal((await action('location', driver, newPoint)).status, 200);
    const driverView = (await getCase(driver)).data;
    assert.equal(driverView.category, undefined);
    assert.deepEqual(driverView.responders.map(({ responder, lat, lng }) => ({ responder, lat, lng })),
      [{ responder: 'ambulance', ...newPoint }]);
    assert.deepEqual(driverView.responders[0].route.at(-1), [payload.location.lat, payload.location.lng], 'driver route ends at the patient');
    patientView = (await getCase(patient)).data;
    assert.ok(patientView.responders.some(item => item.responder === 'ambulance' && item.lat === newPoint.lat));

    assert.equal((await action('pre-alert', medic, { hospitalId: 'hospital-1' })).status, 200);
    const hospitalViews = await care.next(cases => cases.some(item => item.status === 'pre_alerted'));
    assert.equal(hospitalViews[0].id, id);
    assert.equal(hospitalViews[0].location, undefined);
    assert.equal(hospitalViews[0].responders, undefined);
    assert.equal((await getCase(otherHospital)).status, 404);
    assert.equal((await action('ready', otherHospital)).status, 404);
    assert.equal((await action('ready', hospital)).status, 200);
    assert.equal((await action('close', dispatcher)).status, 200);
    const closed = (await queue.next(cases => cases.some(item => item.status === 'closed')))
      .find(item => item.id === id);
    assert.equal(closed.location, undefined);
    assert.equal(closed.responders, undefined);
    assert.equal((await action('location', driver, newPoint)).status, 409);
    assert.equal((await getCase(patient)).data.location, undefined);
    assert.equal((await getCase(volunteer1)).data.location, undefined);
    assert.equal((await getCase(hospital)).data.location, undefined);
    assert.deepEqual(await subscribe(otherHospital).next(), []);

    const coordinates = await admin.query(`SELECT lat, lng FROM ${schema}.cases WHERE id = $1`, [id]);
    assert.deepEqual(coordinates.rows[0], { lat: null, lng: null });
    assert.equal((await admin.query(`SELECT 1 FROM ${schema}.positions WHERE case_id = $1`, [id])).rowCount, 0);
    const audit = await admin.query(`SELECT action FROM ${schema}.audit WHERE case_id = $1 ORDER BY seq`, [id]);
    assert.deepEqual(audit.rows.map(row => row.action),
      ['create', 'accept', 'accept', 'accept', 'dispatch', 'location', 'pre_alert', 'ready', 'close']);

    await app.close();
    address = await start();
    // JWT sessions are signed with a persisted secret: a backend restart on stage does not log devices out.
    assert.equal((await getCase(patient)).status, 200);
    const newPatientToken = await login('patient-1');
    assert.equal((await getCase(newPatientToken)).data.status, 'closed');
    const replay = await create(newPatientToken, 'main');
    assert.equal(replay.status, 200);
    assert.equal(replay.data.id, id);
    const snapshot = await subscribe(newPatientToken).next();
    assert.deepEqual(snapshot.map(item => item.id), [id]);
    assert.equal(snapshot[0].location, undefined);

    const newDispatcherToken = await login('dispatcher-1');
    assert.equal((await request(`/api/cases/${another.data.id}/dispatch`, {
      method: 'POST', token: newDispatcherToken, data: { brigadeId: 'brigade-1' },
    })).status, 200);
  } finally {
    for (const socket of sockets) socket.terminate();
    await app?.close();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
});
