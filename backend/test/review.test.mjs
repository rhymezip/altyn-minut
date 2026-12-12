import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { Client } from 'pg';
import { DEFAULT_DATABASE_URL } from '../dist/database.js';
import { haversineKm } from '../dist/geo.js';
import { createApp } from '../dist/http.js';
import { dictionaries, t } from '../dist/i18n/index.js';
import { computeNews2 } from '../dist/news2.js';
import { demoScenario } from '../dist/scenario.js';
import { brigades, STAGE_LOCATION } from '../dist/model.js';
import { suggestPrepositioning } from '../dist/prepositioning.js';
import { etaMinutes } from '../dist/recommend.js';
import { ambulanceEta } from '../dist/responders.js';
import { computeTick } from '../dist/simulation.js';

/** Regression tests for the bugs found in the pre-demo code review; one test per finding. */

const arrest = {
  category: 'heart', conscious: 'no', breathing: 'no', redFlag: 'unknown', location: STAGE_LOCATION, locationConsent: true,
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
    const request = async (path, { method = 'GET', token, data, key } = {}) => {
      const headers = { 'Accept-Language': 'en' };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (key) headers['Idempotency-Key'] = key;
      if (data !== undefined) headers['Content-Type'] = 'application/json';
      const response = await fetch(address + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
      return { status: response.status, data: await response.json() };
    };
    const login = async actorId => (await request('/api/demo/session', { method: 'POST', data: { actorId, pin: '2026' } })).data.token;
    const tokens = {};
    const token = async actorId => (tokens[actorId] ??= await login(actorId));
    const create = async (actorId, key, data = arrest) => request('/api/cases', { method: 'POST', token: await token(actorId), key, data });
    const act = async (actorId, id, name, data) => request(`/api/cases/${id}/${name}`, { method: 'POST', token: await token(actorId), data });
    const view = async (actorId, id) => request(`/api/cases/${id}`, { token: await token(actorId) });
    const get = async (actorId, path) => request(path, { token: await token(actorId) });
    const post = async (actorId, path, data) => request(path, { method: 'POST', token: await token(actorId), data });
    const auditCount = async (id, action) => Number((await admin.query(
      `SELECT count(*) AS n FROM ${schema}.audit WHERE case_id = $1 AND action = $2`, [id, action])).rows[0].n);
    await run({ app, admin, schema, request, login, create, act, view, get, post, auditCount });
  } finally {
    await app?.close();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
}

test('[high] a non-dispatcher calling POST /api/demo/reset gets 403 and running simulations keep running', async () => {
  await withApp(async ({ create, act, post, app }) => {
    const id = (await create('patient-1', 'r1')).data.id;
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });
    assert.equal((await post('dispatcher-1', '/api/demo/simulation', { caseId: id, action: 'start' })).status, 200);
    for (const actorId of ['patient-1', 'volunteer-1', 'driver-1', 'medic-1', 'hospital-1']) {
      assert.equal((await post(actorId, '/api/demo/reset', {})).status, 403, actorId);
    }
    assert.deepEqual(app.simulator.state(), { running: 1, timer: true }, 'simulation survives forbidden resets');
  }, { simulation: { tickMs: 1000, timeScale: 1 } });
});

test('[high] a secondary (dual dispatch) medic gets no vitals, call card or demo history', async () => {
  await withApp(async ({ create, act, view }) => {
    const id = (await create('patient-1', 's1')).data.id;
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-5' });
    await act('medic-1', id, 'vitals', { pulse: 120, notes: 'Synthetic note' });
    await act('medic-1', id, 'history/confirm', { demoId: 'DEMO-001', consent: true });
    const primary = (await view('medic-1', id)).data;
    assert.ok(primary.vitals && primary.callCard && primary.history, 'primary medic reads the clinical slice');
    const secondary = (await view('medic-5', id)).data;
    for (const field of ['vitals', 'callCard', 'history', 'medicalId', 'priorityReviewSuggested']) {
      assert.equal(secondary[field], undefined, `secondary medic must not see ${field}`);
    }
    const raw = JSON.stringify(secondary);
    assert.ok(!raw.includes('Mergen') && !raw.includes('Synthetic note'));
    assert.equal(secondary.status, 'dispatched', 'the operational view stays');
    assert.ok(secondary.responders.length > 0);
  });
});

test('[medium] GET /api/audit with a malformed caseId is a 400, never a 500', async () => {
  await withApp(async ({ get }) => {
    for (const caseId of ['-'.repeat(36), 'a'.repeat(36), '00000000-0000-0000-0000-00000000000g', randomUUID().toUpperCase()]) {
      assert.equal((await get('dispatcher-1', `/api/audit?caseId=${caseId}`)).status, 400, caseId);
    }
    assert.equal((await get('dispatcher-1', `/api/audit?caseId=${randomUUID()}`)).status, 200);
  });
});

test('[medium] GET /api/audit keeps the newest 1000 entries (oldest first) and says when it truncated', async () => {
  await withApp(async ({ get, admin, schema }) => {
    await admin.query(`
      INSERT INTO ${schema}.audit (case_id, actor_id, action, created_at)
      SELECT NULL, 'hospital-1', 'capabilities', to_char(timestamp '2026-12-14' + n * interval '1 second', 'YYYY-MM-DD"T"HH24:MI:SS.000"Z"')
      FROM generate_series(1, 1005) AS n`);
    const log = (await get('dispatcher-1', '/api/audit')).data;
    assert.equal(log.truncated, true);
    assert.equal(log.entries.length, 1000);
    assert.equal(log.entries.at(-1).at, '2026-12-14T00:16:45.000Z', 'the newest entry is kept');
    assert.ok(log.entries[0].seq < log.entries.at(-1).seq, 'chronological order');
    await admin.query(`DELETE FROM ${schema}.audit WHERE seq > 10`);
    assert.equal((await get('dispatcher-1', '/api/audit')).data.truncated, false);
  });
});

test('[medium] crew status only moves forward; repeating it is a no-op without audit noise', async () => {
  await withApp(async ({ create, act, auditCount }) => {
    const id = (await create('patient-1', 'c1')).data.id;
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });
    assert.equal((await act('driver-1', id, 'crew-status', { status: 'arrived' })).status, 200);
    assert.equal((await act('driver-1', id, 'crew-status', { status: 'arrived' })).status, 200, 'double tap');
    assert.equal(await auditCount(id, 'crew_status'), 1);
    const back = await act('medic-1', id, 'crew-status', { status: 'en_route' });
    assert.equal(back.status, 409);
    assert.equal(back.data.error.messageKey, 'error.crew_status_order');
    assert.deepEqual(back.data.error.params, { current: 'arrived', next: 'en_route' });
    assert.equal((await act('medic-1', id, 'crew-status', { status: 'handover' })).data.crewStatus, 'handover');
    assert.equal((await act('driver-1', id, 'crew-status', { status: 'arrived' })).status, 409);
  });
});

test('[medium] volunteer status: repeats are no-ops and aed_arrived needs aed_picked first', async () => {
  await withApp(async ({ create, act, auditCount }) => {
    const id = (await create('patient-1', 'v1')).data.id;
    await act('volunteer-1', id, 'accept');
    assert.equal((await act('volunteer-2', id, 'accept')).data.volunteer.assignment, 'aed');
    await act('volunteer-1', id, 'volunteer-status', { status: 'arrived' });
    await act('volunteer-1', id, 'volunteer-status', { status: 'arrived' });
    assert.equal(await auditCount(id, 'volunteer_status'), 1, 'a retry writes no second audit entry');
    const early = await act('volunteer-2', id, 'volunteer-status', { status: 'aed_arrived' });
    assert.equal(early.status, 409);
    assert.equal(early.data.error.messageKey, 'error.aed_not_picked');
    assert.equal((await act('volunteer-2', id, 'volunteer-status', { status: 'aed_picked' })).status, 200);
    assert.equal((await act('volunteer-2', id, 'volunteer-status', { status: 'aed_arrived' })).data.volunteer.status, 'aed_arrived');
  });
});

test('[medium] no volunteer joins after the hospital is ready or the crew handed over; waiting invitees are released', async () => {
  await withApp(async ({ create, act, view }) => {
    const id = (await create('patient-1', 'a1')).data.id;
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });
    await act('medic-1', id, 'pre-alert', { hospitalId: 'hospital-1' });
    await act('hospital-1', id, 'ready');
    const late = await act('volunteer-1', id, 'accept');
    assert.equal(late.status, 409);
    assert.equal(late.data.error.messageKey, 'error.volunteers_released');
    assert.equal((await view('volunteer-4', id)).data.volunteer.state, 'released');
    assert.equal((await view('volunteer-4', id)).data.location, undefined, 'a released volunteer loses the location');

    const second = (await create('patient-2', 'a2')).data.id;
    await act('dispatcher-1', second, 'dispatch', { brigadeId: 'brigade-2' });
    await act('driver-2', second, 'crew-status', { status: 'handover' });
    assert.equal((await act('volunteer-1', second, 'accept')).data.error.messageKey, 'error.volunteers_released');
  });
});

test('[low] declining after the case closed changes nothing and writes no audit entry', async () => {
  await withApp(async ({ create, act, auditCount }) => {
    const id = (await create('patient-1', 'd1')).data.id;
    await act('dispatcher-1', id, 'cancel', { reason: 'test' });
    assert.deepEqual((await act('volunteer-3', id, 'decline')).data, { id, declined: true });
    assert.equal(await auditCount(id, 'decline'), 0);
  });
});

test('[low] cancel needs a real reason: blank is rejected, surrounding spaces are trimmed', async () => {
  await withApp(async ({ create, act }) => {
    const id = (await create('patient-1', 'x1')).data.id;
    for (const reason of ['   ', '', 'x'.repeat(281)]) {
      const refused = await act('dispatcher-1', id, 'cancel', { reason });
      assert.equal(refused.status, 400, JSON.stringify(reason));
      assert.equal(refused.data.error.messageKey, 'error.cancel_reason');
    }
    assert.equal((await act('dispatcher-1', id, 'cancel', { reason: '  false alarm  ' })).data.cancelReason, 'false alarm');
  });
});

test('[medium] tokens are JWTs: an edited payload or bad signature is rejected, a login loop locks nobody out', async () => {
  await withApp(async ({ request, login }) => {
    const other = await login('dispatcher-1');
    const loop = [];
    for (let index = 0; index < 25; index++) loop.push(await login('patient-1'));
    const status = async token => (await request('/api/cases', { token })).status;
    assert.equal(loop[0].split('.').length, 3, 'header.payload.signature');
    assert.equal(await status(loop[0]), 200, 'stateless: older tokens of the same account stay valid');
    assert.equal(await status(other), 200);
    const [header, payload, signature] = loop[0].split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    const raised = Buffer.from(JSON.stringify({ ...claims, role: 'dispatcher', sub: 'dispatcher-1' })).toString('base64url');
    assert.equal(await status(`${header}.${raised}.${signature}`), 401, 'payload edited, signature no longer matches');
    assert.equal(await status(`${header}.${payload}.AAAA`), 401);
  });
});

test('[low] volunteer order is acceptance order and stays stable after a debrief (no ctid ordering)', async () => {
  await withApp(async ({ create, act, view }) => {
    const id = (await create('patient-1', 'o1')).data.id;
    await act('volunteer-1', id, 'accept');
    await act('volunteer-2', id, 'accept');
    await act('volunteer-3', id, 'accept');
    await act('dispatcher-1', id, 'cancel', { reason: 'test' });
    await act('volunteer-1', id, 'debrief', { wellbeing: 'ok' });
    const listed = (await view('dispatcher-1', id)).data.volunteers;
    assert.deepEqual(listed.map(item => [item.actorId, item.markerId]),
      [['volunteer-1', 'cpr-1'], ['volunteer-2', 'aed-2'], ['volunteer-3', 'cpr-3']]);
  });
});

test('[low] simulator forgets a case once it is closed (no stale run entries)', async () => {
  await withApp(async ({ create, act, post, app }) => {
    const id = (await create('patient-1', 'g1')).data.id;
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });
    await post('dispatcher-1', '/api/demo/simulation', { caseId: id, action: 'start' });
    assert.ok(app.simulator.info(id));
    await act('dispatcher-1', id, 'cancel', { reason: 'test' });
    const end = Date.now() + 5000;
    while (app.simulator.info(id) && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(app.simulator.info(id), undefined);
    assert.deepEqual(app.simulator.state(), { running: 0, timer: false });
  }, { simulation: { tickMs: 20, timeScale: 1 } });
});

test('[low] ETAs use the concept speeds everywhere: 45 km/h for P1, 35 km/h otherwise, one haversine', () => {
  const base = brigades[0].location;
  const km = haversineKm(base, STAGE_LOCATION);
  assert.ok(Math.abs(ambulanceEta([base], STAGE_LOCATION, 'P1') - km * 1.35 / 45 * 60) < 1e-9);
  assert.ok(Math.abs(ambulanceEta([base], STAGE_LOCATION, 'P2') - km * 1.35 / 35 * 60) < 1e-9, 'AED rule follows the priority');
  assert.equal(etaMinutes(base, STAGE_LOCATION, 'P1'), ambulanceEta([base], STAGE_LOCATION, 'P1'), 'recommendation and AED rule agree');
  const move = suggestPrepositioning(15, brigades).suggestions[0];
  assert.ok(move.estimatedMinutes > move.distanceKm * 1.35 / 45 * 60, 'a repositioning drive is not a P1 run');
});

test('[low] simulator never posts aed_arrived without aed_picked, even for a runner without an AED point', () => {
  const tick = computeTick({
    patient: STAGE_LOCATION, priority: 'P1', dispatched: true, crewStatus: 'arrived', ambulances: [],
    volunteers: [{ actorId: 'volunteer-2', role: 'aed', position: { lat: 37.939, lng: 58.396 }, events: [] }], seconds: 3600,
  });
  assert.deepEqual(tick.volunteerStatuses.map(item => item.status), ['en_route', 'aed_picked', 'aed_arrived']);
});

test('[i18n] Turkmen dictionary: one term per concept and no English words leaking into texts', () => {
  const tk = dictionaries.tk;
  const all = Object.values(tk).join('\n');
  assert.ok(!/kömekçi|meýletin(?!çi)/.test(all), 'volunteer = "meýletinçi" everywhere');
  assert.ok(!/tevek/i.test(all), 'maternity = "dogluş bölümi"');
  assert.ok(!/defibril/i.test(all), 'defibrillator = "AED" everywhere');
  assert.ok(!/reanim|ambulans brigada/i.test(all), 'reanimation = "janlandyryş", brigade = "brigada"');
  // Field names, codes and units are allowed; plain English words are not.
  const english = /\b(the|and|volunteer|hospital|brigade|ambulance|patient|required|must|only|demo data)\b/i;
  const strip = text => text.replace(/\{\w+\}/g, '').replace(/\b[a-z]+[A-Z]\w*\b|\b[a-z]+_[a-z_]+\b/g, '');
  const leaks = Object.entries(tk).filter(([, text]) => english.test(strip(text)));
  assert.deepEqual(leaks, []);
});

// ---- Jury-eyes pass: what the stage audience would read --------------------------------------------------

test('[jury] closed case: the volunteer gets no CPR instruction, the patient is told location sharing ended', async () => {
  await withApp(async ({ create, act, view }) => {
    const id = (await create('patient-1', 'j1')).data.id;
    await act('volunteer-1', id, 'accept');
    await act('dispatcher-1', id, 'cancel', { reason: 'test' });
    const volunteer = (await view('volunteer-1', id)).data.volunteer;
    assert.equal(volunteer.instruction, undefined);
    assert.equal(volunteer.instructionCode, undefined);
    assert.ok((await view('volunteer-1', id)).data.debrief);
    const patient = (await view('patient-1', id)).data;
    assert.equal(patient.locationSharingEnded.textCode, 'patient.location_stopped');
    assert.equal(patient.location, undefined);
    assert.equal((await view('patient-2', (await create('patient-2', 'j2')).data.id)).data.locationSharingEnded, undefined);
  });
});

test('[jury] closing or readying a closed case says it is closed, not "only a ready case can be closed"', async () => {
  await withApp(async ({ create, act }) => {
    const id = (await create('patient-1', 'j3')).data.id;
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });
    await act('medic-1', id, 'pre-alert', { hospitalId: 'hospital-1' });
    await act('dispatcher-1', id, 'cancel', { reason: 'test' });
    assert.equal((await act('dispatcher-1', id, 'close')).data.error.messageKey, 'error.already_closed');
    assert.equal((await act('hospital-1', id, 'ready')).data.error.messageKey, 'error.case_closed');
    assert.equal((await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-2' })).data.error.messageKey, 'error.case_closed');
  });
});

test('[jury] reasons name the brigade by its label, decimals use a comma in tk/ru, minutes are whole', async () => {
  const params = { district: 'D', calls: 0.67, hour: '13', coverage: 3, brigade: 'B', km: 8.2, minutes: 19 };
  assert.equal(t('prepos.reason', params, 'tk'),
    'D etrabynda sagat 13:00 töweregi her sagatda takmynan 0,67 çagyryş garaşylýar we 3 km içinde boş brigada ýok. B iň ýakyn boş brigada (8,2 km, takmynan 19 min, bahalandyryş).');
  assert.match(t('prepos.reason', params, 'ru'), /0,67/);
  assert.match(t('prepos.reason', params, 'en'), /0\.67 calls/);
  for (const item of suggestPrepositioning(13, brigades).suggestions) assert.ok(Number.isInteger(item.estimatedMinutes));
  await withApp(async ({ create, get }) => {
    const id = (await create('patient-1', 'j4')).data.id;
    const rec = (await get('dispatcher-1', `/api/cases/${id}/recommendation`)).data;
    assert.match(rec.options[0].reason, /^Demo Brigade 1 · Reanimation — 8 min/);
    assert.equal(rec.decisionSupportCode, 'label.decision_support');
    assert.ok(!/brigade-\d/.test(rec.dualDispatch.reason), rec.dualDispatch.reason);
  });
});

test('[jury] capability board and roster hospitals carry localized capability and load labels', async () => {
  await withApp(async ({ get, post }) => {
    const board = (await post('hospital-1', '/api/hospitals/me/capabilities?lang=tk', { load: 'busy' })).data;
    assert.equal(board.loadLabel, 'Ýüklenen (+5 min)');
    assert.equal(board.capabilityLabels.length, board.capabilities.length);
    const roster = (await get('dispatcher-1', '/api/roster')).data.hospitals;
    assert.ok(roster.every(item => item.loadLabel && item.capabilityLabels.length === item.capabilities.length));
  });
});

test('[jury] the stage scenario carries a Turkmen medical ID and a vitals sample that gives NEWS2 = 8', () => {
  const scenario = demoScenario('tk');
  assert.deepEqual(scenario.medicalId.data.allergies, ['Penisillin']);
  assert.equal(scenario.medicalId.data.notes, 'Toslama demo maglumatlary');
  assert.deepEqual(scenario.expected.news2, { total: 8, risk: 'high' });
  assert.equal(computeNews2(scenario.vitals).total, 8);
  assert.equal(computeNews2(scenario.vitals).risk, 'high');
});

test('[medium] logout-all revokes every token of the account and closes its WebSocket with 1008', async () => {
  const { default: WebSocket } = await import('ws');
  await withApp(async ({ app, login, request }) => {
    const first = await login('patient-1');
    const second = await login('patient-1');
    const socket = new WebSocket(`ws://127.0.0.1:${app.server.address().port}/api/events`);
    socket.on('open', () => socket.send(JSON.stringify({ type: 'authenticate', token: first })));
    await once(socket, 'message');
    const closed = once(socket, 'close');
    assert.equal((await request('/api/session/logout-all', { method: 'POST', token: second, data: {} })).status, 200);
    const [code] = await closed;
    assert.equal(code, 1008);
    assert.equal((await request('/api/cases', { token: first })).status, 401);
    assert.equal((await request('/api/cases', { token: second })).status, 401);
    assert.equal((await request('/api/cases', { token: await login('patient-1') })).status, 200, 'a new login works');
  });
});
