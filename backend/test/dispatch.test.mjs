import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { Client } from 'pg';
import WebSocket from 'ws';
import { DEFAULT_DATABASE_URL } from '../dist/database.js';
import { searchDemoRecords } from '../dist/demoHistory.js';
import { createApp } from '../dist/http.js';
import { computeNews2 } from '../dist/news2.js';
import { etaMinutes, recommendBrigades, recommendHospitals } from '../dist/recommend.js';

const heart = {
  category: 'heart', conscious: 'no', breathing: 'no', redFlag: 'unknown',
  source: 'app', cantSpeak: false, medicalIdConsent: false,
  location: { lat: 37.96, lng: 58.38 }, locationConsent: true,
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

test('NEWS2 follows the RCP scoring bands', () => {
  assert.equal(computeNews2({}).risk, null);
  const healthy = computeNews2({
    respiratoryRate: 16, spo2: 98, oxygen: false, systolicBp: 120, pulse: 70, consciousness: 'A', temperature: 37,
  });
  assert.equal(healthy.total, 0);
  assert.equal(healthy.risk, 'low');
  assert.equal(healthy.complete, true);
  const eight = computeNews2({ respiratoryRate: 26, spo2: 90, oxygen: true });
  assert.equal(eight.total, 8);
  assert.equal(eight.risk, 'high');
  assert.equal(eight.complete, false);
  assert.ok(eight.missing.includes('pulse'));
  assert.equal(computeNews2({ respiratoryRate: 7 }).risk, 'low-medium');
  assert.equal(computeNews2({ respiratoryRate: 22, pulse: 120, oxygen: true }).risk, 'medium');
  assert.equal(computeNews2({ respiratoryRate: 22, pulse: 120, oxygen: true }).total, 6);
  assert.equal(computeNews2({ spo2: 93, temperature: 39.5, pulse: 95 }).total, 5);
  assert.equal(computeNews2({ consciousness: 'V' }).scores.consciousness, 3);
  const child = computeNews2({ respiratoryRate: 30 }, 'child');
  assert.equal(child.applicable, false);
  assert.equal(child.notApplicable, true);
  assert.equal(computeNews2({ pulse: 100 }, 'pregnant').notApplicable, true);
});

test('brigade and hospital scoring follows the concept rules', () => {
  const origin = { lat: 37.9, lng: 58.4 };
  // 0.1 degree of latitude is about 11.12 km: 11.12 * 1.35 / 45 * 60 = 20.0 min at P1, 25.7 min otherwise.
  const away = { lat: 38.0, lng: 58.4 };
  assert.ok(Math.abs(etaMinutes(origin, away, 'P1') - 20.0) < 0.1);
  assert.ok(Math.abs(etaMinutes(origin, away, 'P2') - 25.7) < 0.1);
  const brigades = [
    { id: 'near-general', label: 'G', profile: 'general', location: origin },
    { id: 'far-cardio', label: 'C', profile: 'cardiology', location: away },
    { id: 'near-trauma', label: 'T', profile: 'trauma', location: origin },
  ];
  const result = recommendBrigades({
    category: 'heart', priority: 'P1', suspectedArrest: false, location: origin, freeBrigades: brigades,
  }, 'en');
  assert.equal(result.neededProfile, 'cardiology');
  // general: 0 + 4 = 4, trauma: 0 + 8 = 8, cardiology: 20 + 0 = 20
  assert.deepEqual(result.options.map(item => item.brigadeId), ['near-general', 'near-trauma', 'far-cardio']);
  assert.equal(result.options[2].reason, 'C · Cardiology — 20 min, profile matches');
  assert.equal(result.dualDispatch.reason, 'C (right profile) is 20 min slower than the nearest G: consider sending both.');
  assert.equal(result.dualDispatch.suggested, true);
  assert.deepEqual(result.dualDispatch.brigadeIds, ['far-cardio', 'near-general']);
  const calm = recommendBrigades({
    category: 'heart', priority: 'P2', suspectedArrest: false, location: origin, freeBrigades: brigades,
  }, 'en');
  assert.equal(calm.dualDispatch.suggested, false);
  const arrest = recommendBrigades({
    category: 'other', priority: 'P1', suspectedArrest: true, location: origin, freeBrigades: brigades,
  }, 'en');
  assert.equal(arrest.neededProfile, 'reanimation');

  const hospitals = [
    { id: 'a', label: 'A', capabilities: ['cardiology'], load: 'busy', location: origin },
    { id: 'b', label: 'B', capabilities: ['cardiology'], load: 'normal', location: { lat: 37.91, lng: 58.4 } },
    { id: 'c', label: 'C', capabilities: ['cardiology'], load: 'full', location: origin },
    { id: 'd', label: 'D', capabilities: ['general'], load: 'normal', location: origin },
  ];
  const picked = recommendHospitals({
    category: 'heart', priority: 'P2', suspectedArrest: false, location: origin, hospitals,
  }, 'en');
  assert.equal(picked.neededCapability, 'cardiology');
  assert.equal(picked.recommended.hospitalId, 'b');
  assert.equal(picked.runnerUp.hospitalId, 'a');
  assert.match(picked.runnerUp.reason, /busy \(\+5 min\)/);
});

test('demo registry matches names without diacritics sensitivity', () => {
  assert.equal(searchDemoRecords('mergen', 'DEMOYEW').length, 1);
  assert.equal(searchDemoRecords('Selbi', 'Meredowa').length, 2);
  assert.equal(searchDemoRecords('No', 'Body').length, 0);
});

test('dispatcher, crew, hospital and clinical workflows', { timeout: 45_000 }, async () => {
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
    const address = await start();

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
    async function login(actorId) {
      const result = await request('/api/demo/session', { method: 'POST', data: { actorId, pin: '2026' } });
      assert.equal(result.status, 200);
      return result.data.token;
    }
    const names = ['patient-1', 'patient-2', 'dispatcher-1', 'volunteer-1', 'driver-1', 'driver-3', 'driver-5',
      'medic-1', 'medic-2', 'medic-3', 'medic-5', 'hospital-1', 'hospital-2', 'hospital-3'];
    const tokens = Object.fromEntries(await Promise.all(names.map(async name => [name, await login(name)])));
    const t = tokens;
    const hospital3Feed = openSnapshots(address.replace(/^http/, 'ws') + '/api/events', t['hospital-3']);
    sockets.push(hospital3Feed.socket);

    // Case 1: suspected arrest at the pediatric brigade's base.
    const first = (await request('/api/cases', { method: 'POST', token: t['patient-1'], key: 'a', data: heart })).data.id;
    const path1 = `/api/cases/${first}`;
    const get = (path, token) => request(path, { token });
    const post = (path, token, data = {}) => request(path, { method: 'POST', token, data });

    // Brigade recommendation.
    assert.equal((await get(`${path1}/recommendation`, t['patient-1'])).status, 403);
    assert.equal((await get(`${path1}/recommendation`, t['medic-1'])).status, 403);
    const rec = (await get(`${path1}/recommendation`, t['dispatcher-1'])).data;
    assert.equal(rec.estimate, true);
    assert.equal(rec.neededProfile, 'reanimation');
    assert.equal(rec.options.length, 3);
    assert.equal(rec.options[0].brigadeId, 'brigade-1');
    assert.match(rec.options[0].reason, /^Demo Brigade 1 · Reanimation — \d+ min, profile matches$/);
    assert.ok(rec.options[0].score <= rec.options[1].score);
    assert.equal(rec.dualDispatch.suggested, true);
    assert.deepEqual(rec.dualDispatch.brigadeIds, ['brigade-1', 'brigade-5']);

    // Dual dispatch: primary then second brigade, a third is refused.
    assert.equal((await post(`${path1}/dispatch`, t['dispatcher-1'], { brigadeId: 'brigade-1' })).status, 200);
    const dual = await post(`${path1}/dispatch`, t['dispatcher-1'], { brigadeId: 'brigade-5' });
    assert.equal(dual.status, 200);
    assert.equal(dual.data.brigadeId, 'brigade-1');
    assert.deepEqual(dual.data.brigadeIds, ['brigade-1', 'brigade-5']);
    assert.equal((await post(`${path1}/dispatch`, t['dispatcher-1'], { brigadeId: 'brigade-2' })).status, 409);
    assert.equal((await post(`${path1}/dispatch`, t['dispatcher-1'], { brigadeId: 'brigade-5' })).status, 409);
    assert.equal((await get(path1, t['driver-3'])).status, 404);
    assert.equal((await get(path1, t['medic-3'])).status, 404);
    assert.equal((await get(path1, t['driver-5'])).status, 200);
    assert.equal((await get(path1, t['driver-5'])).data.category, undefined);
    assert.deepEqual((await get(path1, t['driver-5'])).data.responders.map(item => item.responder), ['ambulance2']);
    assert.deepEqual((await get(path1, t['driver-1'])).data.responders.map(item => item.responder), ['ambulance']);
    assert.equal((await post(`${path1}/vitals`, t['medic-5'], { pulse: 80 })).status, 404);

    // Case 2: non-arrest heart call for hospital capability routing.
    const second = (await request('/api/cases', {
      method: 'POST', token: t['patient-2'], key: 'b',
      data: { ...heart, conscious: 'yes', breathing: 'difficult', redFlag: 'no', location: { lat: 37.938, lng: 58.395 } },
    })).data.id;
    const path2 = `/api/cases/${second}`;
    const rec2 = (await get(`${path2}/recommendation`, t['dispatcher-1'])).data;
    assert.ok(!rec2.options.some(item => ['brigade-1', 'brigade-5'].includes(item.brigadeId)), 'busy brigades are skipped');
    assert.equal(rec2.dualDispatch.suggested, false);
    assert.equal((await post(`${path2}/dispatch`, t['dispatcher-1'], { brigadeId: 'brigade-2' })).status, 200);

    assert.equal((await get(`${path2}/hospital-recommendation`, t['driver-1'])).status, 403);
    assert.equal((await get(`${path2}/hospital-recommendation`, t['patient-2'])).status, 403);
    assert.equal((await get(`${path2}/hospital-recommendation`, t['medic-3'])).status, 404);
    let hospitalRec = (await get(`${path2}/hospital-recommendation`, t['medic-2'])).data;
    assert.equal(hospitalRec.neededCapability, 'cardiology');
    assert.equal(hospitalRec.recommended.hospitalId, 'hospital-1');
    assert.equal(hospitalRec.runnerUp.hospitalId, 'hospital-3');
    assert.match(hospitalRec.recommended.reason, /Demo ICU Hospital — \d+ min, cardiology available/);

    // Capability toggles change the recommendation and persist.
    assert.equal((await post('/api/hospitals/me/capabilities', t['patient-1'], { load: 'busy' })).status, 403);
    assert.equal((await post('/api/hospitals/me/capabilities', t['hospital-1'], { capabilities: { magic: true } })).status, 400);
    assert.equal((await post('/api/hospitals/me/capabilities', t['hospital-1'], {})).status, 400);
    const toggled = await post('/api/hospitals/me/capabilities', t['hospital-1'], { capabilities: { cardiology: false } });
    assert.equal(toggled.status, 200);
    assert.ok(!toggled.data.capabilities.includes('cardiology'));
    hospitalRec = (await get(`${path2}/hospital-recommendation`, t['dispatcher-1'])).data;
    assert.equal(hospitalRec.recommended.hospitalId, 'hospital-3');
    assert.equal(hospitalRec.runnerUp, null);
    await post('/api/hospitals/me/capabilities', t['hospital-1'], { capabilities: { cardiology: true }, load: 'full' });
    assert.equal((await get(`${path2}/hospital-recommendation`, t['dispatcher-1'])).data.recommended.hospitalId, 'hospital-3');
    await post('/api/hospitals/me/capabilities', t['hospital-1'], { load: 'busy' });
    hospitalRec = (await get(`${path2}/hospital-recommendation`, t['dispatcher-1'])).data;
    assert.equal(hospitalRec.recommended.hospitalId, 'hospital-1');
    assert.match(hospitalRec.recommended.reason, /busy \(\+5 min\)/);
    assert.equal(hospitalRec.runnerUp.hospitalId, 'hospital-3');
    await post('/api/hospitals/me/capabilities', t['hospital-1'], { load: 'normal' });
    assert.equal((await get('/api/roster', t['dispatcher-1'])).data.hospitals
      .find(item => item.id === 'hospital-1').load, 'normal');
    assert.equal((await get(`${path2}/hospital-recommendation`, t['dispatcher-1'])).data.recommended.hospitalId, 'hospital-1');

    // Pre-alert and re-target.
    assert.equal((await post(`${path2}/pre-alert`, t['medic-2'], { hospitalId: 'hospital-1' })).status, 200);
    assert.equal((await get(path2, t['hospital-1'])).status, 200);
    assert.equal((await post(`${path2}/pre-alert`, t['medic-2'], { hospitalId: 'hospital-1' })).status, 409);
    assert.equal((await post(`${path2}/ready`, t['hospital-1'])).data.status, 'ready');
    const retarget = await post(`${path2}/pre-alert`, t['medic-2'], { hospitalId: 'hospital-3' });
    assert.equal(retarget.status, 200);
    assert.equal(retarget.data.status, 'pre_alerted');
    assert.equal(retarget.data.hospitalId, 'hospital-3');
    assert.equal((await get(path2, t['hospital-1'])).status, 404);
    assert.equal((await get(path2, t['hospital-3'])).status, 200);
    assert.equal((await post(`${path2}/ready`, t['hospital-1'])).status, 404);
    assert.equal((await hospital3Feed.next(cases => cases.some(item => item.id === second))).length, 1);

    // Vitals and NEWS2 with per-role visibility.
    assert.equal((await post(`${path2}/vitals`, t['medic-2'], { spo2: 120 })).status, 400);
    assert.equal((await post(`${path2}/vitals`, t['medic-2'], { consciousness: 'X' })).status, 400);
    assert.equal((await post(`${path2}/vitals`, t['medic-2'], {})).status, 400);
    assert.equal((await post(`${path2}/vitals`, t['dispatcher-1'], { pulse: 80 })).status, 403);
    assert.equal((await post(`${path2}/vitals`, t['patient-2'], { pulse: 80 })).status, 403);
    assert.equal((await post(`${path2}/vitals`, t['driver-3'], { pulse: 80 })).status, 403);
    assert.equal((await post(`${path2}/vitals`, t['hospital-3'], { pulse: 80 })).status, 403);
    assert.equal((await post(`${path2}/vitals`, t['medic-2'], { respiratoryRate: 26 })).status, 200);
    const high = await post(`${path2}/vitals`, t['medic-2'], {
      spo2: 90, oxygen: true, checklist: { oxygen_given: true }, notes: 'Chest pain, sweating',
    });
    assert.equal(high.status, 200);
    assert.equal(high.data.vitals.news2.total, 8);
    assert.equal(high.data.vitals.news2.risk, 'high');
    assert.equal(high.data.vitals.history.length, 2);
    assert.deepEqual(high.data.callCard, { checklist: { oxygen_given: true }, notes: 'Chest pain, sweating' });
    const dispatcherView = (await get(path2, t['dispatcher-1'])).data;
    assert.equal(dispatcherView.vitals.news2.total, 8);
    assert.equal(dispatcherView.priorityReviewSuggested, true);
    assert.equal(dispatcherView.callCard, undefined);
    const hospitalView = (await get(path2, t['hospital-3'])).data;
    assert.equal(hospitalView.vitals.news2.risk, 'high');
    assert.equal(hospitalView.callCard, undefined);
    assert.equal(hospitalView.location, undefined);
    assert.equal(hospitalView.responders, undefined);
    assert.equal(hospitalView.category, 'heart');
    assert.equal(hospitalView.priority, 'P2');
    assert.deepEqual(hospitalView.readiness, ['ecg']);
    assert.equal(hospitalView.hospitalEtaMinutes.estimate, true);
    for (const reader of ['patient-2', 'driver-1']) {
      const raw = JSON.stringify((await get(path2, t[reader])).data);
      assert.ok(!raw.includes('news2') && !raw.includes('vitals') && !raw.includes('notes'), reader);
    }
    assert.equal((await get(path2, t['driver-3'])).status, 404);
    const child = await post(`${path2}/vitals`, t['medic-2'], { patientGroup: 'child' });
    assert.equal(child.data.vitals.news2.notApplicable, true);
    assert.equal((await get(path2, t['dispatcher-1'])).data.priorityReviewSuggested, false);
    await post(`${path2}/vitals`, t['medic-2'], { patientGroup: 'adult' });

    // Priority override requires a reason and is audited with it.
    assert.equal((await post(`${path2}/priority`, t['dispatcher-1'], { priority: 'P1' })).status, 400);
    assert.equal((await post(`${path2}/priority`, t['dispatcher-1'], { priority: 'P1', reason: '  ' })).status, 400);
    assert.equal((await post(`${path2}/priority`, t['dispatcher-1'], { priority: 'P1', reason: 'x'.repeat(281) })).status, 400);
    assert.equal((await post(`${path2}/priority`, t['medic-2'], { priority: 'P1', reason: 'NEWS2 high' })).status, 403);
    const override = await post(`${path2}/priority`, t['dispatcher-1'], { priority: 'P1', reason: 'NEWS2 high on arrival' });
    assert.equal(override.status, 200);
    assert.equal(override.data.priority, 'P1');
    assert.equal((await get(path2, t['dispatcher-1'])).data.priorityReviewSuggested, false);
    const overrideAudit = await admin.query(
      `SELECT detail FROM ${schema}.audit WHERE case_id = $1 AND action = 'priority_override'`, [second]);
    assert.deepEqual(overrideAudit.rows[0].detail, { from: 'P2', to: 'P1', reason: 'NEWS2 high on arrival' });

    // Demo hospital history on case 1 (primary medic-1 only).
    assert.equal((await post(`${path1}/pre-alert`, t['medic-1'], { hospitalId: 'hospital-1' })).status, 200);
    const search = (token, firstName, lastName) => post(`${path1}/history/search`, token, { firstName, lastName });
    assert.equal((await search(t['medic-5'], 'Mergen', 'Demoýew')).status, 404);
    assert.equal((await search(t['dispatcher-1'], 'Mergen', 'Demoýew')).status, 403);
    assert.equal((await search(t['hospital-1'], 'Mergen', 'Demoýew')).status, 403);
    const single = (await search(t['medic-1'], 'Mergen', 'Demoýew')).data;
    assert.equal(single.result, 'single');
    assert.deepEqual(single.candidates, [{ demoId: 'DEMO-001', firstName: 'Mergen', lastName: 'Demoýew' }]);
    assert.equal(single.entries, undefined);
    assert.equal(single.label, 'Fictional demo data');
    const several = (await search(t['medic-1'], 'Selbi', 'Meredowa')).data;
    assert.equal(several.result, 'several');
    assert.equal(several.matchCount, 2);
    assert.deepEqual(several.candidates, []);
    assert.equal((await search(t['medic-1'], 'Nobody', 'Here')).data.result, 'none');
    assert.equal((await post(`${path1}/history/confirm`, t['medic-1'], { demoId: 'DEMO-001' })).status, 400);
    assert.equal((await post(`${path1}/history/confirm`, t['medic-1'], { demoId: 'DEMO-999', consent: true })).status, 404);
    assert.equal((await post(`${path1}/history/share`, t['medic-1'], { entryIds: ['DEMO-001/1'] })).status, 409);
    const confirmed = await post(`${path1}/history/confirm`, t['medic-1'], { demoId: 'DEMO-001', consent: true });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.data.label, 'Fictional demo data');
    const visit = confirmed.data.entries.find(item => item.kind === 'visit');
    assert.deepEqual([visit.date, visit.source, visit.department, visit.reason],
      ['2026-10-12', 'Demo Hospital A', 'Cardiology', 'Scheduled follow-up']);
    assert.ok(confirmed.data.entries.some(item => item.kind === 'allergy'));
    assert.equal((await get(path1, t['hospital-1'])).data.history, undefined);
    assert.equal((await post(`${path1}/history/share`, t['medic-1'], { entryIds: ['DEMO-002/1'] })).status, 404);
    const shared = await post(`${path1}/history/share`, t['medic-1'], { entryIds: ['DEMO-001/1'] });
    assert.equal(shared.status, 200);
    assert.deepEqual(shared.data.history.sharedEntryIds, ['DEMO-001/1']);
    const hospitalHistory = (await get(path1, t['hospital-1'])).data;
    assert.deepEqual(hospitalHistory.history.entries.map(item => item.id), ['DEMO-001/1']);
    assert.equal(hospitalHistory.history.firstName, undefined);
    assert.ok(!JSON.stringify(hospitalHistory).includes('Mergen'));
    assert.equal((await get(path1, t['dispatcher-1'])).data.history, undefined);
    const historyAudit = await admin.query(
      `SELECT detail FROM ${schema}.audit WHERE case_id = $1 AND action = 'history_confirm'`, [first]);
    assert.deepEqual(historyAudit.rows[0].detail, { demoId: 'DEMO-001', consent: true });

    // Family notification: consent, hospital name only.
    assert.equal((await post(`${path1}/family-notification`, t['medic-1'], {})).status, 400);
    assert.equal((await post(`${path1}/family-notification`, t['dispatcher-1'], { consent: true })).status, 403);
    const sms = await post(`${path1}/family-notification`, t['medic-1'], { consent: true });
    assert.equal(sms.status, 200);
    assert.equal(sms.data.hospitalName, 'Demo ICU Hospital');
    assert.match(sms.data.smsText, /Demo ICU Hospital/);
    assert.ok(!/Mergen|heart|cardi|arrest|P1/i.test(sms.data.smsText));

    // Arrest readiness on the hospital card and audit coverage.
    assert.deepEqual((await get(path1, t['hospital-1'])).data.readiness, ['ecg', 'shock_room']);
    const audited = await admin.query(`SELECT action FROM ${schema}.audit ORDER BY seq`);
    for (const action of ['dispatch', 'vitals', 'priority_override', 'history_search', 'history_confirm',
      'history_share', 'family_notification', 'capabilities', 'pre_alert_retarget']) {
      assert.ok(audited.rows.some(row => row.action === action), `audit has ${action}`);
    }
  } finally {
    for (const socket of sockets) socket.terminate();
    await app?.close();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
});
