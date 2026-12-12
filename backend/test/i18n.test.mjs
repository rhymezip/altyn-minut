import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { Client } from 'pg';
import WebSocket from 'ws';
import { DEFAULT_DATABASE_URL } from '../dist/database.js';
import { distanceMeters } from '../dist/geo.js';
import { createApp } from '../dist/http.js';
import { dictionaries, langFromHeader, languages, t } from '../dist/i18n/index.js';
import { STAGE_LOCATION, volunteerFixtures } from '../dist/model.js';
import { selectInvitees } from '../dist/responders.js';

const arrest = {
  category: 'heart', conscious: 'no', breathing: 'no', redFlag: 'unknown',
  location: STAGE_LOCATION, locationConsent: true,
};
const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

async function withApp(run) {
  const database = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
  const admin = new Client({ connectionString: database });
  await admin.connect();
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const testDatabase = new URL(database);
  testDatabase.searchParams.set('options', `-c search_path=${schema}`);
  let app;
  const sockets = [];
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    app = await createApp({ databaseUrl: testDatabase.href });
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    const port = app.server.address().port;
    const address = `http://127.0.0.1:${port}`;
    // No Accept-Language header unless asked: node's fetch sends `*`, which must fall back to Turkmen.
    async function request(path, { method = 'GET', token, data, key, headers = {} } = {}) {
      const all = { ...headers };
      if (token) all.Authorization = `Bearer ${token}`;
      if (key) all['Idempotency-Key'] = key;
      if (data !== undefined) all['Content-Type'] = 'application/json';
      const response = await fetch(address + path, {
        method, headers: all, body: data === undefined ? undefined : JSON.stringify(data),
      });
      return { status: response.status, data: await response.json() };
    }
    const tokens = {};
    const login = async (actorId, extra = {}) => {
      const result = await request('/api/demo/session', { method: 'POST', data: { actorId, pin: '2026', ...extra } });
      assert.equal(result.status, 200);
      return result.data.token;
    };
    const token = async actorId => tokens[actorId] ??= await login(actorId);
    const get = async (actorId, path, headers) => request(path, { token: await token(actorId), headers });
    const post = async (actorId, path, data, headers) => request(path, { method: 'POST', token: await token(actorId), data, headers });
    const create = async (headers, data = arrest) => request('/api/cases', {
      method: 'POST', token: await token('patient-1'), key: randomUUID(), data, headers,
    });
    function snapshots(sessionToken, lang) {
      const frames = [];
      const socket = new WebSocket(`ws://127.0.0.1:${port}/api/events`);
      sockets.push(socket);
      socket.on('error', () => {});
      socket.on('open', () => socket.send(JSON.stringify({
        type: 'authenticate', token: sessionToken, ...(lang ? { lang } : {}),
      })));
      socket.on('message', data => frames.push(JSON.parse(data.toString())));
      return async predicate => {
        const timeout = AbortSignal.timeout(6000);
        while (!timeout.aborted) {
          const frame = frames.find(item => predicate(item.cases));
          if (frame) return frame.cases;
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        throw new Error('snapshot timeout');
      };
    }
    await run({ request, login, get, post, create, token, snapshots });
  } finally {
    for (const socket of sockets) socket.terminate();
    await app?.close();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
}

test('dictionaries have identical keys and placeholders, and Turkmen is the default', () => {
  const reference = Object.keys(dictionaries.en).sort();
  assert.deepEqual(languages, ['tk', 'ru', 'en']);
  for (const lang of languages) {
    assert.deepEqual(Object.keys(dictionaries[lang]).sort(), reference, `${lang} keys`);
    for (const key of reference) {
      assert.ok(dictionaries[lang][key].trim().length > 0, `${lang}.${key} is empty`);
      assert.deepEqual(placeholders(dictionaries[lang][key]), placeholders(dictionaries.en[key]), `${lang}.${key} placeholders`);
    }
  }
  assert.notEqual(dictionaries.tk['error.forbidden'], dictionaries.en['error.forbidden']);
  assert.notEqual(dictionaries.ru['error.forbidden'], dictionaries.en['error.forbidden']);
  // Turkmen Latin letters are used where the concept's own terms need them.
  assert.equal(dictionaries.tk['preset.cant_speak'], 'Gürläp bilemok.');
  assert.match(dictionaries.tk['priority.P1'], /Gyzyl/);
  assert.match(dictionaries.tk['priority.P3'], /Ýaşyl/);
});

test('t() fills params, defaults to Turkmen and leaves unknown placeholders alone', () => {
  assert.equal(t('preset.floor_n', { n: 3 }), 'Men 3-nji gatda.');
  assert.equal(t('preset.floor_n', { n: 3 }, 'tk'), 'Men 3-nji gatda.');
  assert.equal(t('preset.floor_n', { n: 3 }, 'en'), 'I am on floor 3.');
  assert.equal(t('preset.floor_n', { n: 3 }, 'ru'), 'Я на 3-м этаже.');
  assert.equal(t('preset.floor_n', {}, 'en'), 'I am on floor {n}.');
  assert.equal(t('error.choice', { field: 'category', allowed: 'a, b' }, 'en'), 'category must be one of: a, b.');
  assert.equal(langFromHeader('ru-RU,ru;q=0.9,en;q=0.8'), 'ru');
  assert.equal(langFromHeader('fr;q=0.9, en;q=0.5'), 'en');
  assert.equal(langFromHeader('*'), undefined);
  assert.equal(langFromHeader('en;q=0, de'), undefined);
  assert.equal(langFromHeader(undefined), undefined);
});

test('stage location: volunteer distances, exclusions and the AED rule are fixed by the fixtures', () => {
  const byId = Object.fromEntries(volunteerFixtures.map(item => [item.id, distanceMeters(STAGE_LOCATION, item)]));
  assert.ok(Math.abs(byId['volunteer-1'] - 420) <= 5, `volunteer-1 ${byId['volunteer-1']} m`);
  assert.ok(byId['volunteer-2'] >= 550 && byId['volunteer-2'] <= 650, `volunteer-2 ${byId['volunteer-2']} m`);
  for (const id of ['volunteer-3', 'volunteer-4']) assert.ok(byId[id] <= 750, `${id} ${byId[id]} m`);
  for (const id of ['volunteer-8', 'volunteer-9']) assert.ok(byId[id] > 800, `${id} is far away`);
  const invited = selectInvitees(volunteerFixtures.map(item => ({ ...item, available: true })), STAGE_LOCATION, '2026-12-15');
  assert.equal(invited.length, 4);
  assert.deepEqual(new Set(invited.map(item => item.id)), new Set(['volunteer-1', 'volunteer-2', 'volunteer-3', 'volunteer-4']));
  for (const id of ['volunteer-5', 'volunteer-6', 'volunteer-7', 'volunteer-8', 'volunteer-9']) {
    assert.ok(!invited.some(item => item.id === id), `${id} is not invited`);
  }
});

test('REST: Turkmen by default, ru/en by header, query or session, codes beside texts', async () => {
  await withApp(async ({ request, login, get, post, create, token }) => {
    // Default (no usable Accept-Language): Turkmen.
    const made = await create({});
    assert.equal(made.status, 201);
    const id = made.data.id;
    assert.match(made.data.triageReason, /^P1: dem almaýar, huşsuz\. Ýüregiň durmagyna güman/);
    assert.equal(made.data.triageReasonCode, 'triage.p1.arrest');
    assert.deepEqual(made.data.triageReasonFactors, ['triage.factor.not_breathing', 'triage.factor.unconscious']);

    const en = (await get('patient-1', `/api/cases/${id}?lang=en`)).data;
    assert.match(en.triageReason, /^P1: not breathing, unconscious\. Suspected cardiac arrest/);
    const ru = (await get('patient-1', `/api/cases/${id}`, { 'Accept-Language': 'ru-RU,ru;q=0.9' })).data;
    assert.match(ru.triageReason, /^P1: не дышит, без сознания\./);
    const viaHeader = (await get('patient-1', `/api/cases/${id}`, { 'Accept-Language': 'en-US,en;q=0.9' })).data;
    assert.equal(viaHeader.triageReason, en.triageReason);
    // ?lang= beats the header.
    assert.equal((await get('patient-1', `/api/cases/${id}?lang=tk`, { 'Accept-Language': 'en' })).data.triageReason,
      made.data.triageReason);
    assert.equal((await get('patient-1', `/api/cases/${id}?lang=de`)).status, 400);

    // Messages: stored once, rendered per language, preset code kept.
    await post('patient-1', `/api/cases/${id}/messages`, { presetId: 'floor_n', number: 3 });
    await post('dispatcher-1', `/api/cases/${id}/messages`, { presetId: 'help_coming' });
    const tkMessages = (await get('patient-1', `/api/cases/${id}`)).data.messages;
    assert.deepEqual(tkMessages.map(item => item.text), ['Men 3-nji gatda.', 'Kömek ýolda.']);
    assert.deepEqual(tkMessages.map(item => item.textCode), ['preset.floor_n', 'preset.help_coming']);
    assert.equal((await get('patient-1', `/api/cases/${id}?lang=en`)).data.messages[0].text, 'I am on floor 3.');
    const presets = (await get('patient-1', '/api/message-presets')).data.presets;
    assert.equal(presets.find(item => item.id === 'floor_n').text, 'Men {n}-nji gatda.');
    assert.equal(presets.find(item => item.id === 'floor_n').key, 'preset.floor_n');

    // Roster fixture labels, recommendation reasons with codes.
    const roster = (await get('dispatcher-1', '/api/roster')).data;
    assert.equal(roster.brigades[0].id, 'brigade-1');
    assert.equal(roster.brigades[0].label, 'Demo brigada 1');
    assert.equal((await get('dispatcher-1', '/api/roster?lang=en')).data.brigades[0].label, 'Demo Brigade 1');
    assert.equal(roster.aeds.find(item => item.id === 'aed-1').hoursText, '24/7');
    const rec = (await get('dispatcher-1', `/api/cases/${id}/recommendation`)).data;
    assert.match(rec.options[0].reason, /^Demo brigada 1 · Janlandyryş — \d+ min, profil gabat gelýär$/);
    assert.equal(rec.options[0].reasonCode, 'rec.brigade.reason');
    assert.deepEqual(Object.keys(rec.options[0].reasonParams).sort(), ['id', 'label', 'minutes', 'profile', 'why']);
    assert.match((await get('dispatcher-1', `/api/cases/${id}/recommendation?lang=en`)).data.options[0].reason,
      /^Demo Brigade 1 · Reanimation — \d+ min, profile matches$/);

    // Error bodies: code and status unchanged, message localized, key + params added.
    const denied = await get('driver-1', '/api/audit');
    assert.equal(denied.status, 403);
    assert.deepEqual(denied.data, {
      error: { code: 'FORBIDDEN', message: 'Bu roly üçin bu amal elýeterli däl.', messageKey: 'error.forbidden' },
    });
    const deniedEn = await get('driver-1', '/api/audit?lang=en');
    assert.equal(deniedEn.data.error.message, 'This action is unavailable for this role.');
    const bad = await post('patient-1', '/api/cases/sms-code', { category: 'nope', conscious: 'no', breathing: 'no', redFlag: 'no', location: STAGE_LOCATION });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.error.code, 'INVALID_REQUEST');
    assert.equal(bad.data.error.messageKey, 'error.choice');
    assert.equal(bad.data.error.params.field, 'category');
    assert.match(bad.data.error.message, /^category şulardan biri bolmaly: /);
    const anonymous = await request('/api/roster', { headers: { 'Accept-Language': 'ru' } });
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.data.error.code, 'UNAUTHENTICATED');
    assert.equal(anonymous.data.error.message, 'Требуется действующий демо-токен.');
    const missing = await get('patient-1', '/api/nothing');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.data, { error: { code: 'NOT_FOUND', message: 'Resurs tapylmady.', messageKey: 'error.not_found' } });
    const conflictBody = await post('dispatcher-1', `/api/cases/${id}/close`, {}, { 'Accept-Language': 'en' });
    assert.equal(conflictBody.status, 409);
    assert.equal(conflictBody.data.error.code, 'CONFLICT');
    assert.equal(conflictBody.data.error.message, 'Only a ready case can be closed.');
    assert.equal(conflictBody.data.error.messageKey, 'error.close_state');

    // SMS: coded text is machine readable, the human text follows the language.
    const sms = (await post('patient-1', '/api/cases/sms-code', {
      category: 'heart', conscious: 'no', breathing: 'no', redFlag: 'unknown', location: STAGE_LOCATION,
    })).data;
    assert.equal(sms.text, 'AM H P1 37.93800,58.39500 C0 B0 R?');
    assert.match(sms.humanText, /^Altyn Minut SOS: ýürek, P1 \(Gyzyl\)\./);
    assert.equal(sms.humanTextCode, 'sms.human');

    // Language chosen at login is the session language; header and query still override it.
    const ruToken = await login('patient-1', { lang: 'ru' });
    assert.equal((await request(`/api/cases/${id}`, { token: ruToken })).data.triageReason.slice(0, 18), 'P1: не дышит, без ');
    assert.equal((await request(`/api/cases/${id}?lang=en`, { token: ruToken })).data.triageReason.slice(0, 11), 'P1: not bre');
    assert.equal((await request('/api/demo/session', { method: 'POST', data: { actorId: 'patient-1', pin: '2026', lang: 'xx' } })).status, 400);
    assert.equal((await request('/api/demo/session', { method: 'POST', data: { actorId: 'patient-1', pin: 'bad' } })).status, 401);
    await token('patient-1');
  });
});

test('WebSocket snapshots default to Turkmen, follow the frame or session language, and are cached per language', async () => {
  await withApp(async ({ login, get, create, snapshots, token }) => {
    const sessionToken = await token('patient-1');
    const tkSocket = snapshots(sessionToken);
    const enSocket = snapshots(sessionToken, 'en');
    const ruSession = await login('patient-1', { lang: 'ru' });
    const ruSocket = snapshots(ruSession);
    assert.equal((await create({})).status, 201);
    const [tkCases, enCases, ruCases] = await Promise.all([
      tkSocket(cases => cases.length === 1), enSocket(cases => cases.length === 1), ruSocket(cases => cases.length === 1),
    ]);
    assert.match(tkCases[0].triageReason, /^P1: dem almaýar, huşsuz\./);
    assert.match(enCases[0].triageReason, /^P1: not breathing, unconscious\./);
    assert.match(ruCases[0].triageReason, /^P1: не дышит, без сознания\./);
    assert.equal(enCases[0].id, tkCases[0].id);
    assert.equal((await get('patient-1', '/api/cases')).data.cases[0].triageReason, tkCases[0].triageReason);
  });
});

test('stage call: the nearest volunteer is 420 m away and the second accepter becomes the AED runner', async () => {
  await withApp(async ({ request, get, post, create }) => {
    // The scenario endpoint is public and names every device of the demo script.
    const scenario = (await request('/api/demo/scenario')).data;
    assert.deepEqual(scenario.stageLocation, STAGE_LOCATION);
    assert.deepEqual(scenario.actors, {
      patient: 'patient-1', volunteerCpr: 'volunteer-1', volunteerAed: 'volunteer-2', dispatcher: 'dispatcher-1',
      driver: 'driver-1', medic: 'medic-1', hospital: 'hospital-1',
    });
    assert.deepEqual(scenario.history, {
      firstName: 'Mergen', lastName: 'Demoýew', demoId: 'DEMO-001', entryIds: ['DEMO-001/1', 'DEMO-001/2', 'DEMO-001/3'],
    });
    assert.equal(scenario.expected.invitees[0].actorId, 'volunteer-1');
    assert.ok(Math.abs(scenario.expected.invitees[0].distanceM - 420) <= 5);

    const made = await create({}, { ...scenario.triageAnswers, location: scenario.stageLocation, locationConsent: true });
    assert.equal(made.status, 201);
    assert.equal(made.data.priority, 'P1');
    const id = made.data.id;
    const dispatcher = (await get('dispatcher-1', `/api/cases/${id}`)).data;
    assert.equal(dispatcher.suspectedArrest, true);
    assert.equal(dispatcher.invitations.length, 4);
    const [first] = dispatcher.invitations;
    assert.equal(first.actorId, scenario.actors.volunteerCpr);
    assert.ok(Math.abs(first.distanceM - 420) <= 5, `${first.distanceM} m`);
    const invited = new Set(dispatcher.invitations.map(item => item.actorId));
    for (const id of ['volunteer-5', 'volunteer-6', 'volunteer-7', 'volunteer-8', 'volunteer-9']) {
      assert.equal(invited.has(id), false, `${id} must not be invited`);
    }
    for (const item of dispatcher.invitations) assert.ok(item.distanceM <= 800);

    const phone = (await get(scenario.actors.volunteerCpr, `/api/cases/${id}`)).data.volunteer;
    assert.equal(phone.state, 'invited');
    assert.match(phone.distance, /^4(1\d|2\d) m$/);
    assert.match(phone.instruction, /^Ýüregiň durmagyna güman, 4\d\d m uzaklykda\./);
    assert.equal(phone.instructionCode, 'volunteer.invite');

    const cpr = (await post(scenario.actors.volunteerCpr, `/api/cases/${id}/accept`, {})).data.volunteer;
    assert.equal(cpr.assignment, 'cpr');
    assert.match(cpr.instruction, /^Göni hassanyň ýanyna baryň/);
    const aed = (await post(scenario.actors.volunteerAed, `/api/cases/${id}/accept`, {})).data.volunteer;
    assert.equal(aed.assignment, 'aed');
    assert.equal(aed.aedId, scenario.expected.aedId);
    assert.equal(aed.aed.label, 'Demo AED');
    assert.equal(aed.aed.locationText, 'Demo bazar, esasy giriş (toslama)');
    assert.equal(aed.instructionCode, 'volunteer.role.aed');
    assert.equal(aed.instructionParams.aed, 'Demo AED');
    assert.equal((await get(scenario.actors.volunteerAed, `/api/cases/${id}?lang=en`)).data.volunteer.aed.locationText,
      'Demo Bazaar, main entrance (synthetic)');

    // History label and entries are localized with codes alongside.
    await post('dispatcher-1', `/api/cases/${id}/dispatch`, { brigadeId: scenario.brigadeId });
    const search = (await post(scenario.actors.medic, `/api/cases/${id}/history/search`, {
      firstName: scenario.history.firstName, lastName: scenario.history.lastName,
    })).data;
    assert.equal(search.label, 'Toslama demo maglumatlary');
    assert.equal(search.labelCode, 'history.label');
    assert.equal(search.messageCode, 'history.single');
    const confirmed = (await post(scenario.actors.medic, `/api/cases/${id}/history/confirm`, {
      demoId: scenario.history.demoId, consent: true,
    })).data;
    assert.equal(confirmed.entries[0].department, 'Kardiologiýa');
    assert.equal(confirmed.entries[0].codes.department, 'demo.dept.cardiology');
    assert.equal(confirmed.entries[0].date, '2026-10-12');
    const family = await post(scenario.actors.medic, `/api/cases/${id}/pre-alert`, { hospitalId: scenario.actors.hospital });
    assert.equal(family.status, 200);
    const sms = (await post(scenario.actors.medic, `/api/cases/${id}/family-notification`, { consent: true })).data;
    assert.equal(sms.hospitalName, 'Demo janlandyryş hassahanasy');
    assert.match(sms.smsText, /Demo janlandyryş hassahanasy/);
    assert.equal(sms.smsTextCode, 'family.sms');
    const vitals = (await post(scenario.actors.medic, `/api/cases/${id}/vitals`, {
      respiratoryRate: 26, spo2: 90, oxygen: true, patientGroup: 'child',
    })).data.vitals.news2;
    assert.equal(vitals.applicable, false);
    assert.equal(vitals.reasonCode, 'news2.na.child');
    assert.equal(vitals.reason, 'NEWS2 çagalar üçin ulanylmaýar.');
  });
});
