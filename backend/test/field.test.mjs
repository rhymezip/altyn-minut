import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { Client } from 'pg';
import { DEFAULT_DATABASE_URL } from '../dist/database.js';
import { distanceMeters, isOpenAt, localDate } from '../dist/geo.js';
import { createApp } from '../dist/http.js';
import { aeds, volunteerFixtures } from '../dist/model.js';
import { nextRole, planAed, selectInvitees } from '../dist/responders.js';
import { buildSmsCode } from '../dist/sms.js';
import { triage } from '../dist/triage.js';

const PATIENT_POINT = { lat: 37.938, lng: 58.395 };
const arrest = {
  category: 'heart', conscious: 'no', breathing: 'no', redFlag: 'unknown',
  location: PATIENT_POINT, locationConsent: true,
};
const minor = {
  category: 'other', conscious: 'yes', breathing: 'normal', redFlag: 'no',
  location: PATIENT_POINT, locationConsent: true,
};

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
    const login = async actorId => {
      const result = await request('/api/demo/session', { method: 'POST', data: { actorId, pin: '2026' } });
      assert.equal(result.status, 200);
      return tokens[actorId] = result.data.token;
    };
    const t = async actorId => tokens[actorId] ?? login(actorId);
    const create = async (actorId, key, data) => request('/api/cases', { method: 'POST', token: await t(actorId), key, data });
    const act = async (actorId, id, name, data) => request(`/api/cases/${id}/${name}`, { method: 'POST', token: await t(actorId), data });
    const view = async (actorId, id) => request(`/api/cases/${id}`, { token: await t(actorId) });
    const get = async (actorId, path) => request(path, { token: await t(actorId) });
    const post = async (actorId, path, data) => request(path, { method: 'POST', token: await t(actorId), data });
    await run({ admin, schema, request, create, act, view, get, post });
  } finally {
    await app?.close();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
}

test('triage follows the concept table and unknown never lowers priority', () => {
  const rows = [
    ['other', 'yes', 'normal', 'no', 'P3', false],
    ['other', 'no', 'normal', 'no', 'P1', false],
    ['other', 'yes', 'no', 'no', 'P1', false],
    ['trauma', 'yes', 'normal', 'yes', 'P1', false],
    ['other', 'no', 'difficult', 'no', 'P1', false],
    ['heart', 'yes', 'normal', 'no', 'P2', false],
    ['child', 'yes', 'normal', 'no', 'P2', false],
    ['pregnancy', 'yes', 'normal', 'no', 'P2', false],
    ['other', 'yes', 'difficult', 'no', 'P2', false],
    ['other', 'unknown', 'normal', 'no', 'P2', false],
    ['other', 'yes', 'unknown', 'no', 'P2', false],
    ['other', 'yes', 'normal', 'unknown', 'P2', false],
    ['heart', 'unknown', 'unknown', 'unknown', 'P2', false],
    ['other', 'unknown', 'no', 'no', 'P1', false],
    ['other', 'no', 'no', 'unknown', 'P1', true],
    ['other', 'no', 'unknown', 'no', 'P1', true],
    ['heart', 'no', 'unknown', 'unknown', 'P1', true],
  ];
  for (const [category, conscious, breathing, redFlag, priority, suspectedArrest] of rows) {
    const result = triage({ category, conscious, breathing, redFlag }, 'en');
    assert.equal(result.priority, priority, `${category}/${conscious}/${breathing}/${redFlag}`);
    assert.equal(result.suspectedArrest, suspectedArrest, `${category}/${conscious}/${breathing}/${redFlag}`);
    assert.match(result.reason, new RegExp(`^${priority}: `));
  }
  assert.match(triage({ category: 'heart', conscious: 'no', breathing: 'no', redFlag: 'no' }, 'en').reason,
    /unconscious.*Suspected cardiac arrest/);
});

test('geo, opening hours, invitee selection and AED rule are pure and explainable', () => {
  assert.ok(Math.abs(distanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 0.01 }) - 1112) < 3);
  const at = hhmm => new Date(`2026-12-10T${hhmm}:00+05:00`);
  assert.equal(localDate(new Date('2026-12-10T20:30:00Z')), '2026-12-11');
  assert.equal(isOpenAt({ open: '09:00', close: '18:00' }, at('08:59')), false);
  assert.equal(isOpenAt({ open: '09:00', close: '18:00' }, at('09:00')), true);
  assert.equal(isOpenAt({ open: '09:00', close: '18:00' }, at('18:00')), false);
  assert.equal(isOpenAt({ open: '20:00', close: '06:00' }, at('23:30')), true);
  assert.equal(isOpenAt({ open: '20:00', close: '06:00' }, at('12:00')), false);
  assert.equal(isOpenAt({ open: '00:00', close: '24:00' }, at('03:00')), true);

  const pool = volunteerFixtures.map(item => ({ ...item, available: true }));
  const invited = selectInvitees(pool, PATIENT_POINT, '2026-12-10');
  assert.deepEqual(invited.map(item => item.id), ['volunteer-1', 'volunteer-4', 'volunteer-2', 'volunteer-3']);
  assert.ok(invited.every((item, index) => index === 0 || invited[index - 1].distanceM <= item.distanceM));
  assert.ok(invited.every(item => item.distanceM <= 800));
  const busy = pool.map(item => item.id === 'volunteer-1' ? { ...item, available: false } : item);
  assert.ok(!selectInvitees(busy, PATIENT_POINT, '2026-12-10').some(item => item.id === 'volunteer-1'));
  // The certificate is valid through its expiry date and not after.
  const expiring = pool.map(item => item.id === 'volunteer-1' ? { ...item, certExpires: '2026-12-10' } : item);
  assert.ok(selectInvitees(expiring, PATIENT_POINT, '2026-12-10').some(item => item.id === 'volunteer-1'));
  assert.ok(!selectInvitees(expiring, PATIENT_POINT, '2026-12-11').some(item => item.id === 'volunteer-1'));

  const noon = at('12:00');
  const walker = { lat: 37.937, lng: 58.391 };
  const plan = planAed(walker, PATIENT_POINT, aeds, 7.7, noon);
  assert.equal(plan.aed.id, 'aed-1');
  assert.ok(plan.gainMinutes >= 1);
  assert.equal(planAed(walker, PATIENT_POINT, aeds, 4.0, noon), undefined, 'walk 4.3 min is not 1 min faster');
  assert.equal(planAed(walker, PATIENT_POINT, [aeds[1]], 30, at('23:00')), undefined, 'closed AED is skipped');
  assert.equal(nextRole([], plan), 'cpr');
  assert.equal(nextRole(['cpr'], plan), 'aed');
  assert.equal(nextRole(['cpr'], undefined), 'cpr');
  assert.equal(nextRole(['cpr', 'aed'], plan), 'cpr');
  assert.equal(buildSmsCode({ category: 'heart', conscious: 'no', breathing: 'no', redFlag: 'unknown' }, 'P1', 37.938, 58.395),
    'AM H P1 37.93800,58.39500 C0 B0 R?');
});

test('suspected arrest invites only eligible volunteers, nearest first, max four', async () => {
  await withApp(async ({ create, view, get, admin, schema }) => {
    const made = await create('patient-1', 'a1', arrest);
    assert.equal(made.status, 201);
    assert.equal(made.data.priority, 'P1');
    assert.equal(made.data.suspectedArrest, true);
    assert.equal(made.data.volunteerAlert, true);
    assert.match(made.data.triageReason, /^P1: not breathing, unconscious/);
    const id = made.data.id;
    const flagged = await admin.query(`SELECT suspected_arrest, source, priority FROM ${schema}.cases WHERE id = $1`, [id]);
    assert.deepEqual(flagged.rows[0], { suspected_arrest: true, source: 'app', priority: 'P1' });

    const dispatcherView = (await view('dispatcher-1', id)).data;
    assert.deepEqual(dispatcherView.invitations.map(item => item.actorId),
      ['volunteer-1', 'volunteer-4', 'volunteer-2', 'volunteer-3']);
    assert.deepEqual(dispatcherView.invitations.map(item => item.rank), [1, 2, 3, 4]);
    assert.equal(dispatcherView.source, 'app');
    assert.equal(dispatcherView.triage.conscious, 'no');

    for (const invitee of ['volunteer-1', 'volunteer-2', 'volunteer-3', 'volunteer-4']) {
      const seen = await view(invitee, id);
      assert.equal(seen.status, 200);
      assert.match(seen.data.volunteer.distance, /^\d+ m$/);
      assert.ok(seen.data.volunteer.distanceM <= 800);
      assert.equal(seen.data.triageReason, undefined);
      assert.equal(seen.data.messages, undefined);
      assert.equal(seen.data.triage, undefined);
      assert.equal(seen.data.source, undefined);
    }
    // 5 expired cert, 6 unverified, 7 fifth nearest, 8 and 9 beyond 800 m.
    for (const outsider of ['volunteer-5', 'volunteer-6', 'volunteer-7', 'volunteer-8', 'volunteer-9']) {
      assert.equal((await view(outsider, id)).status, 404, outsider);
    }
    assert.equal((await get('volunteer-5', '/api/cases')).data.cases.length, 0);

    const stable = (await admin.query(`SELECT count(*)::int AS n FROM ${schema}.invitations WHERE case_id = $1`, [id])).rows[0].n;
    assert.equal(stable, 4);
    const calm = await create('patient-2', 'b1', minor);
    assert.equal(calm.data.priority, 'P3');
    assert.equal(calm.data.suspectedArrest, false);
    assert.equal((await view('volunteer-1', calm.data.id)).status, 404);
  });
});

test('accept assigns cpr, aed or second cpr by the ambulance rule; three accepts release the rest', async () => {
  await withApp(async ({ create, act, view, post }) => {
    const first = (await create('patient-1', 'k1', arrest)).data.id;
    // Nearest brigade fixture is ~8 min away, so the second volunteer is routed via the AED.
    assert.equal((await act('volunteer-1', first, 'accept')).data.volunteer.assignment, 'cpr');
    const runner = await act('volunteer-2', first, 'accept');
    assert.equal(runner.data.volunteer.assignment, 'aed');
    assert.equal(runner.data.volunteer.aedId, 'aed-1');
    assert.equal(runner.data.volunteer.aed.label, 'Demo AED');
    assert.equal((await act('volunteer-3', first, 'accept')).data.volunteer.assignment, 'cpr');
    assert.equal((await view('volunteer-4', first)).data.volunteer.state, 'released');
    assert.equal((await view('volunteer-4', first)).data.location, undefined);
    assert.equal((await act('volunteer-4', first, 'accept')).status, 409);
    assert.equal((await act('patient-1', first, 'accept')).status, 403);
    await post('dispatcher-1', `/api/cases/${first}/cancel`, { reason: 'test cleanup' });

    // Ambulance already close: nobody beats it by a minute, so the second volunteer is a second CPR.
    const second = (await create('patient-1', 'k2', arrest)).data.id;
    assert.equal((await act('dispatcher-1', second, 'dispatch', { brigadeId: 'brigade-1' })).status, 200);
    assert.equal((await act('driver-1', second, 'location', { lat: 37.9381, lng: 58.3951 })).status, 200);
    assert.equal((await act('volunteer-2', second, 'accept')).data.volunteer.assignment, 'cpr');
    assert.equal((await act('volunteer-1', second, 'accept')).data.volunteer.assignment, 'cpr');
    const dispatcherView = (await view('dispatcher-1', second)).data;
    assert.deepEqual(dispatcherView.volunteers.map(item => item.role), ['cpr', 'cpr']);
    assert.deepEqual(dispatcherView.responders.map(item => item.responder).sort(), ['ambulance', 'cpr', 'cpr']);
  });
});

test('decline hides the case, and status updates reach the right roles without identities', async () => {
  await withApp(async ({ create, act, view, get, admin, schema }) => {
    const id = (await create('patient-1', 'd1', arrest)).data.id;
    assert.equal((await act('volunteer-3', id, 'decline')).status, 200);
    assert.equal((await act('volunteer-3', id, 'decline')).status, 200);
    assert.equal((await view('volunteer-3', id)).status, 404);
    assert.equal((await act('volunteer-3', id, 'accept')).status, 404);
    assert.equal((await act('volunteer-1', id, 'accept')).status, 200);
    assert.equal((await act('volunteer-1', id, 'decline')).status, 409);
    assert.equal((await act('patient-1', id, 'decline')).status, 403);

    assert.equal((await act('volunteer-2', id, 'accept')).data.volunteer.assignment, 'aed');
    assert.equal((await act('volunteer-4', id, 'volunteer-status', { status: 'en_route' })).status, 404);
    assert.equal((await act('volunteer-1', id, 'volunteer-status', { status: 'teleported' })).status, 400);
    assert.equal((await act('volunteer-1', id, 'volunteer-status', { status: 'aed_picked' })).status, 409);
    assert.equal((await act('volunteer-2', id, 'volunteer-status', { status: 'cpr_started' })).status, 409);
    assert.equal((await act('volunteer-1', id, 'volunteer-status', { status: 'en_route' })).data.volunteer.status, 'en_route');
    assert.equal((await act('volunteer-2', id, 'volunteer-status', { status: 'aed_picked' })).status, 200);
    assert.equal((await act('volunteer-1', id, 'volunteer-status', { status: 'cpr_started' })).status, 200);
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });

    const patient = (await view('patient-1', id)).data;
    assert.deepEqual(
      { count: patient.volunteerSupport.count, stage: patient.volunteerSupport.stage, code: patient.volunteerSupport.textCode },
      { count: 2, stage: 'cpr_started', code: 'support.stage.cpr_started' });
    assert.equal(JSON.stringify(patient).includes('volunteer-'), false, 'no volunteer identity for the patient');
    const dispatcher = (await view('dispatcher-1', id)).data;
    const cpr = dispatcher.volunteers.find(item => item.role === 'cpr');
    assert.equal(cpr.actorId, 'volunteer-1');
    assert.deepEqual(cpr.events.map(item => item.status), ['en_route', 'cpr_started']);
    const medic = (await view('medic-1', id)).data;
    assert.equal(medic.volunteers.length, 2);
    assert.equal(medic.volunteers.some(item => 'actorId' in item), false);
    const driver = (await view('driver-1', id)).data;
    assert.equal(driver.volunteers, undefined);
    assert.equal(driver.triageReason, undefined);
    assert.equal((await view('hospital-1', id)).status, 404);

    const rows = await admin.query(`SELECT action, detail FROM ${schema}.audit WHERE case_id = $1 AND action = 'volunteer_status'`, [id]);
    assert.deepEqual(rows.rows.map(row => row.detail.status), ['en_route', 'aed_picked', 'cpr_started']);
    assert.equal((await get('volunteer-1', '/api/cases')).data.cases[0].volunteer.state, 'assigned');
  });
});

test('worsened, preset messages and consent respect who may see them', async () => {
  await withApp(async ({ create, act, view, get, post }) => {
    const made = await create('patient-1', 'w1', { ...arrest, cantSpeak: true });
    const id = made.data.id;
    assert.equal(made.data.cantSpeak, true);
    assert.equal(made.data.medicalIdConsent, false);
    assert.equal((await create('patient-2', 'w2', { ...minor, medicalIdConsent: true })).data.medicalIdConsent, true);
    assert.equal((await create('patient-2', 'w3', { ...minor, cantSpeak: 'yes' })).status, 400);
    assert.equal((await create('patient-2', 'w4', { ...minor, source: 'fax' })).status, 400);
    const qr = await create('patient-2', 'w5', { ...minor, source: 'qr' });
    assert.equal((await view('dispatcher-1', qr.data.id)).data.source, 'qr');

    const presets = (await get('patient-1', '/api/message-presets')).data.presets;
    assert.ok(presets.some(item => item.id === 'floor_n'));
    assert.equal((await act('patient-1', id, 'messages', { presetId: 'door_open' })).status, 200);
    assert.equal((await act('patient-1', id, 'messages', { presetId: 'floor_n', number: 7 })).status, 200);
    assert.equal((await act('patient-1', id, 'messages', { presetId: 'floor_n', number: 31 })).status, 400);
    assert.equal((await act('patient-1', id, 'messages', { presetId: 'floor_n' })).status, 400);
    assert.equal((await act('patient-1', id, 'messages', { presetId: 'door_open', number: 2 })).status, 400);
    assert.equal((await act('patient-1', id, 'messages', { presetId: 'help_coming' })).status, 400);
    assert.equal((await act('patient-1', id, 'messages', { presetId: 'free text' })).status, 400);
    assert.equal((await act('patient-2', id, 'messages', { presetId: 'alone' })).status, 404);
    assert.equal((await act('volunteer-1', id, 'messages', { presetId: 'alone' })).status, 403);
    assert.equal((await act('dispatcher-1', id, 'messages', { presetId: 'help_coming' })).status, 200);
    assert.equal((await act('dispatcher-1', id, 'messages', { presetId: 'door_open' })).status, 400);

    const patient = (await view('patient-1', id)).data;
    assert.deepEqual(patient.messages.map(item => `${item.from}:${item.presetId}`),
      ['patient:door_open', 'patient:floor_n', 'dispatcher:help_coming']);
    assert.equal(patient.messages[1].text, 'I am on floor 7.');
    assert.equal(patient.messages[1].number, 7);
    assert.equal((await view('dispatcher-1', id)).data.messages.length, 3);

    assert.equal((await act('patient-2', id, 'worsened')).status, 404);
    assert.equal((await act('dispatcher-1', id, 'worsened')).status, 403);
    const flagged = await act('patient-1', id, 'worsened');
    assert.equal(flagged.status, 200);
    assert.equal(flagged.data.worsened, true);
    assert.ok(Date.parse((await view('dispatcher-1', id)).data.worsenedAt) > 0);
    assert.equal((await view('volunteer-1', id)).data.worsened, undefined);

    await act('volunteer-1', id, 'accept');
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });
    const volunteer = (await view('volunteer-1', id)).data;
    assert.equal(volunteer.messages, undefined);
    assert.equal(volunteer.worsened, undefined);
    assert.equal(volunteer.cantSpeak, undefined);
    assert.equal(volunteer.medicalIdConsent, undefined);
    const driver = (await view('driver-1', id)).data;
    assert.equal(driver.messages, undefined);
    assert.equal(driver.cantSpeak, undefined);
    assert.equal((await view('medic-1', id)).data.messages.length, 3);
    assert.equal((await view('medic-1', id)).data.worsened, true);
    assert.equal((await act('medic-1', id, 'messages', { presetId: 'alone' })).status, 403);
    await act('medic-1', id, 'pre-alert', { hospitalId: 'hospital-1' });
    const hospital = (await view('hospital-1', id)).data;
    assert.equal(hospital.messages, undefined);
    assert.equal(hospital.cantSpeak, undefined);

    await post('dispatcher-1', `/api/cases/${id}/cancel`, { reason: 'duplicate call' });
    assert.equal((await act('patient-1', id, 'messages', { presetId: 'alone' })).status, 409);
    assert.equal((await act('patient-1', id, 'worsened')).status, 409);
  });
});

test('sms code and offline sync', async () => {
  await withApp(async ({ create, view, get, post, request, admin, schema }) => {
    const body = { category: 'heart', conscious: 'no', breathing: 'no', redFlag: 'unknown', location: PATIENT_POINT };
    const code = await post('patient-1', '/api/cases/sms-code', body);
    assert.equal(code.status, 200);
    assert.equal(code.data.text, 'AM H P1 37.93800,58.39500 C0 B0 R?');
    assert.equal(code.data.number, '03');
    assert.equal(code.data.number, '03');
    assert.equal(code.data.numberNeedsVerification, false);
    assert.equal(code.data.priority, 'P1');
    assert.equal((await post('dispatcher-1', '/api/cases/sms-code', body)).status, 403);
    assert.equal((await post('patient-1', '/api/cases/sms-code', { ...body, priority: 'P3' })).status, 400);
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM ${schema}.cases`)).rows[0].n, 0);

    const offline = new Date(Date.now() - 20 * 60_000).toISOString();
    const token = (await request('/api/demo/session', { method: 'POST', data: { actorId: 'patient-1', pin: '2026' } })).data.token;
    const send = (key, data) => request('/api/cases/sync', { method: 'POST', token, key, data });
    const synced = await send('sync-1', { ...arrest, createdOffline: offline });
    assert.equal(synced.status, 201);
    assert.equal(synced.data.source, 'sms');
    assert.equal(synced.data.priority, 'P1');
    assert.equal((await send('sync-1', { ...arrest, createdOffline: offline })).status, 200);
    assert.equal((await send('sync-1', { ...arrest, createdOffline: offline, category: 'trauma' })).status, 409);
    assert.equal((await send('sync-2', arrest)).status, 400);
    assert.equal((await send('sync-3', { ...arrest, createdOffline: new Date(Date.now() + 3_600_000).toISOString() })).status, 400);
    assert.equal((await send('sync-4', { ...arrest, createdOffline: 'yesterday' })).status, 400);
    assert.equal((await send('sync-5', { ...arrest, source: 'app', createdOffline: offline })).status, 400);
    const dispatcher = (await view('dispatcher-1', synced.data.id)).data;
    assert.equal(dispatcher.source, 'sms');
    assert.equal(dispatcher.createdOffline, offline);
    assert.equal(dispatcher.invitations.length, 4);
    assert.equal((await create('patient-1', 'plain', { ...arrest, createdOffline: offline })).status, 400);
    assert.equal((await post('dispatcher-1', '/api/cases/sync', arrest)).status, 400);
  });
});

test('cancel releases brigade, volunteers and locations; reset wipes and reseeds', async () => {
  await withApp(async ({ create, act, view, get, post, admin, schema }) => {
    const id = (await create('patient-1', 'c1', arrest)).data.id;
    await act('volunteer-1', id, 'accept');
    await act('volunteer-2', id, 'accept');
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });
    assert.equal((await act('dispatcher-1', id, 'cancel', {})).status, 400);
    assert.equal((await act('patient-1', id, 'cancel', { reason: 'x' })).status, 403);
    const cancelled = await act('dispatcher-1', id, 'cancel', { reason: 'caller recovered' });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.data.status, 'closed');
    assert.equal(cancelled.data.cancelled, true);
    assert.equal(cancelled.data.cancelReason, 'caller recovered');
    assert.equal(cancelled.data.location, undefined);
    assert.equal((await act('dispatcher-1', id, 'cancel', { reason: 'again' })).status, 409);
    const row = (await admin.query(`SELECT lat, lng FROM ${schema}.cases WHERE id = $1`, [id])).rows[0];
    assert.deepEqual(row, { lat: null, lng: null });
    assert.equal((await admin.query(`SELECT 1 FROM ${schema}.positions WHERE case_id = $1`, [id])).rowCount, 0);
    assert.equal((await admin.query(`SELECT 1 FROM ${schema}.assignments WHERE active`)).rowCount, 0);
    // Volunteers keep a debrief for a cancelled case.
    assert.equal((await view('volunteer-1', id)).data.debrief.wellbeing, null);

    const next = (await create('patient-2', 'c2', arrest)).data.id;
    assert.equal((await act('dispatcher-1', next, 'dispatch', { brigadeId: 'brigade-1' })).status, 200);
    assert.equal((await act('volunteer-1', next, 'accept')).status, 200);

    assert.equal((await post('patient-1', '/api/demo/reset')).status, 403);
    process.env.DEMO_RESET = '0';
    try {
      assert.equal((await post('dispatcher-1', '/api/demo/reset')).status, 403);
    } finally {
      delete process.env.DEMO_RESET;
    }
    assert.equal((await post('dispatcher-1', '/api/demo/reset')).status, 200);
    assert.deepEqual((await get('dispatcher-1', '/api/cases')).data.cases, []);
    assert.deepEqual((await get('patient-1', '/api/cases')).data.cases, []);
    for (const table of ['audit', 'assignments', 'positions', 'invitations', 'messages']) {
      assert.equal((await admin.query(`SELECT 1 FROM ${schema}.${table}`)).rowCount, 0, table);
    }
    const again = await create('patient-1', 'c1', arrest);
    assert.equal(again.status, 201, 'idempotency keys are wiped too');
    assert.equal((await get('dispatcher-1', '/api/roster')).data.aeds.length, 3);
  });
});

test('analytics derive counts and intervals from audit timestamps', async () => {
  await withApp(async ({ create, act, view, get, post, admin, schema }) => {
    assert.equal((await get('patient-1', '/api/analytics')).status, 403);
    assert.equal((await get('volunteer-1', '/api/audit')).status, 403);

    const id = (await create('patient-1', 'z1', arrest)).data.id;
    await act('volunteer-1', id, 'accept');
    await act('volunteer-2', id, 'accept');
    await act('dispatcher-1', id, 'dispatch', { brigadeId: 'brigade-1' });
    await act('volunteer-1', id, 'volunteer-status', { status: 'cpr_started' });
    await act('volunteer-2', id, 'volunteer-status', { status: 'aed_picked' });
    await act('volunteer-2', id, 'volunteer-status', { status: 'aed_arrived' });
    assert.equal((await act('volunteer-1', id, 'crew-status', { status: 'arrived' })).status, 403);
    assert.equal((await act('driver-1', id, 'crew-status', { status: 'flying' })).status, 400);
    assert.equal((await act('driver-1', id, 'crew-status', { status: 'en_route' })).data.crewStatus, 'en_route');
    assert.equal((await act('driver-1', id, 'crew-status', { status: 'arrived' })).status, 200);
    assert.equal((await view('patient-1', id)).data.phase, 'on_scene');
    await act('medic-1', id, 'pre-alert', { hospitalId: 'hospital-1' });
    await act('hospital-1', id, 'ready');
    assert.equal((await act('driver-1', id, 'crew-status', { status: 'transporting' })).status, 200);
    assert.equal((await view('patient-1', id)).data.phase, 'transporting');
    // Handing over at the hospital closes the call by itself.
    const handed = await act('medic-1', id, 'crew-status', { status: 'handover' });
    assert.equal(handed.status, 200);
    assert.equal(handed.data.status, 'closed');
    assert.equal((await view('patient-1', id)).data.phase, 'closed');
    assert.equal((await act('dispatcher-1', id, 'close')).status, 409, 'already closed');
    // Rating: volunteer-1 reached the patient and started CPR (10 + 5), volunteer-2 brought the AED (10 + 10).
    const board = (await get('volunteer-1', '/api/volunteers/leaderboard')).data;
    assert.equal(board.me.points, 215 + 15);
    assert.equal(board.me.rank, 1);
    assert.equal(board.entries[0].name, 'Aýna Muradowa');
    assert.equal(board.entries.filter(entry => entry.id).length, 1, 'only the own line carries an id');
    assert.equal((await get('volunteer-2', '/api/volunteers/leaderboard')).data.me.points, 180 + 20);
    assert.equal((await get('patient-1', '/api/volunteers/leaderboard')).status, 403);
    assert.equal((await act('volunteer-1', id, 'debrief', { wellbeing: 'meh' })).status, 400);
    assert.equal((await act('volunteer-3', id, 'debrief', { wellbeing: 'ok' })).status, 404);
    const debrief = (await act('volunteer-1', id, 'debrief', { wellbeing: 'need_support' })).data;
    assert.equal(debrief.debrief.wellbeing, 'need_support');
    assert.match(debrief.debrief.thanks, /Thank you/);
    assert.match(debrief.debrief.supportContact, /placeholder/);
    assert.equal((await view('volunteer-2', id)).data.debrief.wellbeing, null);

    // Script the timeline: seconds after the call.
    const rows = (await admin.query(`SELECT seq, action, detail FROM ${schema}.audit WHERE case_id = $1 ORDER BY seq`, [id])).rows;
    const base = Date.parse('2026-12-10T09:00:00.000Z');
    const script = { create: 0, accept: [20, 30], dispatch: 45, cpr_started: 100, aed_arrived: 150, arrived: 300, transporting: 350, handover: 400, close: 500 };
    let accepts = 0;
    for (const row of rows) {
      const key = row.action === 'accept' ? 'accept' : row.detail?.status ?? row.action;
      const offset = key === 'accept' ? script.accept[accepts++] : script[key] ?? 510;
      await admin.query(`UPDATE ${schema}.audit SET created_at = $1 WHERE seq = $2`, [new Date(base + offset * 1000).toISOString(), row.seq]);
    }

    // Second suspected arrest where CPR never started; a third non-arrest call.
    const lone = (await create('patient-2', 'z2', arrest)).data.id;
    assert.equal((await act('dispatcher-1', lone, 'cancel', { reason: 'test' })).status, 200);
    const calm = (await create('patient-2', 'z3', { ...minor, category: 'trauma' })).data.id;
    void calm;

    const report = (await get('dispatcher-1', '/api/analytics')).data;
    assert.equal(report.totals.cases, 3);
    assert.equal(report.totals.closed, 1);
    assert.equal(report.totals.cancelled, 1);
    assert.equal(report.totals.suspectedArrests, 1, 'cancelled calls do not count');
    assert.deepEqual(report.byCategory, { heart: 2, trauma: 1 });
    assert.deepEqual(report.byPriority, { P1: 2, P3: 1 });
    assert.equal(Object.values(report.byHour).reduce((a, b) => a + b, 0), 3);
    assert.deepEqual(report.intervals.callToDispatch, { count: 1, medianSeconds: 45 });
    assert.deepEqual(report.intervals.dispatchToArrival, { count: 1, medianSeconds: 255 });
    assert.deepEqual(report.intervals.arrivalToHandover, { count: 1, medianSeconds: 100 });
    assert.deepEqual(report.intervals.callToClose, { count: 1, medianSeconds: 500 });
    assert.deepEqual(report.volunteers.timeToFirstVolunteer, { count: 1, medianSeconds: 20 });
    assert.deepEqual(report.volunteers.timeToAed, { count: 1, medianSeconds: 150 });
    assert.deepEqual(report.cprBeforeAmbulance, { suspectedArrests: 1, withCprBeforeAmbulance: 1, percent: 100 });
    const scripted = report.cases.find(item => item.caseId === id);
    assert.equal(scripted.cprBeforeAmbulance, true);
    assert.equal(scripted.callToDispatchSeconds, 45);

    // If CPR started after the ambulance arrived the case no longer counts as "before".
    await admin.query(
      `UPDATE ${schema}.audit SET created_at = $1 WHERE case_id = $2 AND action = 'volunteer_status' AND detail->>'status' = 'cpr_started'`,
      [new Date(base + 350_000).toISOString(), id]);
    assert.equal((await get('dispatcher-1', '/api/analytics')).data.cprBeforeAmbulance.percent, 0);

    const trail = (await get('dispatcher-1', `/api/audit?caseId=${id}`)).data.entries;
    assert.equal(trail[0].action, 'create');
    assert.equal(trail[0].detail.source, 'app');
    assert.ok(trail.every(item => item.caseId === id));
    assert.ok((await get('dispatcher-1', '/api/audit')).data.entries.length > trail.length);
    assert.equal((await get('dispatcher-1', '/api/audit?caseId=nope')).status, 400);
    void post;
  });
});
