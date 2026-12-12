import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from 'pg';
import WebSocket from 'ws';
import { DEFAULT_DATABASE_URL } from '../dist/database.js';
import { createApp } from '../dist/http.js';
import { STAGE_LOCATION } from '../dist/model.js';
import { parseSmsCode, buildSmsCode } from '../dist/sms.js';
import { parseInbound, webhookAuthorized } from '../dist/smsGateway.js';
import { signToken, verifyToken } from '../dist/auth.js';

const arrest = {
  category: 'heart', conscious: 'no', breathing: 'no', redFlag: 'unknown', location: STAGE_LOCATION, locationConsent: true,
};

async function withApp(run, appOptions = {}) {
  const codes = new Map();
  appOptions = { onLoginCode: (phone, code) => codes.set(phone, code), terminalLog: false, ...appOptions };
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
    const start = async () => {
      app = await createApp({ databaseUrl: testDatabase.href, panelDir: false, ...appOptions });
      app.server.listen(0, '127.0.0.1');
      await once(app.server, 'listening');
      return `http://127.0.0.1:${app.server.address().port}`;
    };
    let address = await start();
    const request = async (path, { method = 'GET', token, data, key, headers: extra = {}, raw } = {}) => {
      const headers = { 'Accept-Language': 'en', ...extra };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (key) headers['Idempotency-Key'] = key;
      if (data !== undefined || raw !== undefined) headers['Content-Type'] = 'application/json';
      const response = await fetch(address + path, { method, headers, body: raw ?? (data === undefined ? undefined : JSON.stringify(data)) });
      const text = await response.text();
      let parsed;
      try { parsed = JSON.parse(text); } catch { parsed = text; }
      return { status: response.status, data: parsed, headers: response.headers };
    };
    const login = async (actorId, pin = '2026') => request('/api/demo/session', { method: 'POST', data: { actorId, pin } });
    const token = async (actorId, pin) => (await login(actorId, pin)).data.token;
    const subscribe = tokenValue => {
      const socket = new WebSocket(`${address.replace('http', 'ws')}/api/events`);
      sockets.push(socket);
      socket.on('error', () => {});
      socket.on('open', () => socket.send(JSON.stringify({ type: 'authenticate', token: tokenValue })));
      return socket;
    };
    const restart = async () => {
      await app.close();
      address = await start();
    };
    await run({ request, login, token, subscribe, restart, admin, schema, app: () => app, codes });
  } finally {
    for (const socket of sockets) socket.terminate();
    await app?.close();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
}

test('JWT helpers: signed claims round-trip, tampering and expiry are rejected', () => {
  const secret = Buffer.from('x'.repeat(48));
  const { token, claims } = signToken(secret, { id: 'admin-1', role: 'admin', ver: 3, lang: 'ru' }, 1_000_000);
  assert.deepEqual(verifyToken(secret, token, 1_000_000), claims);
  assert.equal(claims.exp - claims.iat, 12 * 60 * 60);
  assert.equal(verifyToken(Buffer.from('y'.repeat(48)), token, 1_000_000), undefined, 'other secret');
  assert.equal(verifyToken(secret, token, (claims.exp + 1) * 1000), undefined, 'expired');
  assert.equal(verifyToken(secret, `${token}x`, 1_000_000), undefined);
  assert.equal(verifyToken(secret, 'a.b', 1_000_000), undefined);
  assert.equal(verifyToken(secret, 42, 1_000_000), undefined);
});

test('SMS code parser is the inverse of the builder and ignores the priority written in the text', () => {
  const answers = { category: 'heart', conscious: 'no', breathing: 'no', redFlag: 'unknown' };
  const text = buildSmsCode(answers, 'P1', 37.938, 58.395);
  assert.deepEqual(parseSmsCode(text), { answers, lat: 37.938, lng: 58.395 });
  assert.deepEqual(parseSmsCode(text.replace('P1', 'P3'))?.answers, answers, 'triage is re-run on the server');
  assert.deepEqual(parseSmsCode('am t p2 37.90000,58.40000 c1 b2 r0')?.answers,
    { category: 'trauma', conscious: 'yes', breathing: 'difficult', redFlag: 'no' });
  for (const bad of ['hello', 'AM X P1 37.9,58.3 C0 B0 R0', 'AM H P1 99.00000,58.39500 C0 B0 R0', 'AM H P1 37.9,58.3 C0 B9 R0']) {
    assert.equal(parseSmsCode(bad), undefined, bad);
  }
  assert.equal(parseInbound({ event: 'sms:sent', payload: {} }), 'ignored');
  assert.equal(parseInbound({ event: 'sms:received', payload: { phoneNumber: '+99361' } }), undefined, 'no text');
  const inbound = parseInbound({ event: 'sms:received', payload: { message: text, phoneNumber: '+99361000000', receivedAt: '2026-12-12T10:00:00Z' } });
  assert.equal(inbound.text, text);
  assert.match(inbound.messageId, /^[a-f0-9]{64}$/, 'stable id derived without storing the number');
  assert.equal(parseInbound({ payload: { id: 'abc', text: 'x' } }).messageId, 'abc');
  assert.equal(webhookAuthorized('a'.repeat(20), Buffer.from('{}'), undefined, undefined, {}), false, 'no secret configured');
  assert.equal(webhookAuthorized('short', Buffer.from('{}'), undefined, undefined, { SMS_WEBHOOK_SECRET: 'short' }), false, 'secret too short');
  assert.equal(webhookAuthorized('s'.repeat(16), Buffer.from('{}'), undefined, undefined, { SMS_WEBHOOK_SECRET: 's'.repeat(16) }), true);
});

test('admin and super admin: login, read-only dispatcher picture without messages, no case actions', async () => {
  await withApp(async ({ request, token }) => {
    const patient = await token('patient-1');
    const adminToken = await token('admin-1');
    const superToken = await token('superadmin-1');
    const login = await request('/api/demo/session', { method: 'POST', data: { actorId: 'admin-1', pin: '2026' } });
    assert.equal(login.data.tokenType, 'Bearer');
    assert.equal(login.data.displayName, 'Admin');
    assert.ok(Date.parse(login.data.expiresAt) > Date.now());
    const id = (await request('/api/cases', { method: 'POST', token: patient, key: 'a1', data: arrest })).data.id;
    await request(`/api/cases/${id}/messages`, { method: 'POST', token: patient, data: { presetId: 'door_open' } });
    for (const viewer of [adminToken, superToken]) {
      const view = (await request(`/api/cases/${id}`, { token: viewer })).data;
      assert.equal(view.priority, 'P1');
      assert.ok(Array.isArray(view.invitations), 'dispatcher-level operational picture');
      assert.equal(view.messages, undefined, 'patient-dispatcher messages stay private');
      assert.equal((await request('/api/cases', { token: viewer })).data.cases.length, 1);
      assert.equal((await request('/api/analytics', { token: viewer })).status, 200);
      assert.equal((await request('/api/audit', { token: viewer })).status, 200);
      assert.equal((await request('/api/prepositioning', { token: viewer })).status, 200);
      assert.equal((await request('/api/roster', { token: viewer })).data.brigades.length, 5);
      const layers = (await request('/api/map/layers', { token: viewer })).data;
      assert.equal(layers.brigades.length, 5);
      assert.ok(layers.volunteers.length > 0);
      assert.equal((await request(`/api/cases/${id}/dispatch`, { method: 'POST', token: viewer, data: { brigadeId: 'brigade-1' } })).status, 403);
      assert.equal((await request(`/api/cases/${id}/recommendation`, { token: viewer })).status, 403);
    }
    assert.equal((await request('/api/admin/overview', { token: patient })).status, 403);
    assert.equal((await request('/api/admin/overview', { token: await token('dispatcher-1') })).status, 403);
    const overview = (await request('/api/admin/overview', { token: adminToken })).data;
    assert.equal(overview.cases.active, 1);
    assert.equal(overview.cases.activeByPriority.P1, 1);
    assert.equal(overview.brigades.total, 5);
    assert.equal(overview.volunteers.total, 9);
    assert.ok(overview.recentActivity.some(item => item.action === 'create'));
    // Demo controls: super admin yes, admin no.
    assert.equal((await request('/api/demo/reset', { method: 'POST', token: adminToken, data: {} })).status, 403);
    assert.equal((await request('/api/demo/reset', { method: 'POST', token: superToken, data: {} })).status, 200);
    assert.equal((await request('/api/cases', { token: adminToken })).data.cases.length, 0);
  });
});

test('accounts: super admin creates an account with its own PIN; PIN change and disable revoke tokens and sockets', async () => {
  await withApp(async ({ request, token, login, subscribe }) => {
    const superToken = await token('superadmin-1');
    const adminToken = await token('admin-1');
    assert.equal((await request('/api/admin/accounts', { token: adminToken })).status, 403, 'admin cannot manage accounts');
    const list = (await request('/api/admin/accounts', { token: superToken })).data;
    assert.ok(list.accounts.some(item => item.id === 'superadmin-1' && item.role === 'superadmin' && !item.ownPin));
    assert.deepEqual(list.creatableRoles, ['admin', 'superadmin', 'dispatcher']);
    assert.equal(list.accounts.find(item => item.id === 'sms-inbox').disabled, true);

    const bad = [
      { id: 'X', role: 'admin', pin: '1234' }, { id: 'ops-2', role: 'medic', pin: '1234' }, { id: 'ops-2', role: 'admin', pin: '12' },
      { id: 'ops-2', role: 'admin', pin: '1234', extra: 1 }, { id: 'ops-2', role: 'admin', pin: '1234', displayName: '' },
    ];
    for (const data of bad) {
      assert.equal((await request('/api/admin/accounts', { method: 'POST', token: superToken, data })).status, 400, JSON.stringify(data));
    }
    const created = await request('/api/admin/accounts', {
      method: 'POST', token: superToken, data: { id: 'dispatcher-2', role: 'dispatcher', pin: '482913', displayName: 'Gijeki dispetçer' },
    });
    assert.equal(created.status, 201);
    assert.deepEqual([created.data.ownPin, created.data.fixture, created.data.disabled], [true, false, false]);
    assert.equal((await request('/api/admin/accounts', { method: 'POST', token: superToken, data: { id: 'dispatcher-2', role: 'admin', pin: '1111' } })).status, 409);
    assert.equal((await login('dispatcher-2', '2026')).status, 401, 'own PIN replaces the shared demo PIN');
    const dispatcher2 = (await login('dispatcher-2', '482913')).data.token;
    assert.equal((await request('/api/cases', { token: dispatcher2 })).status, 200);

    // PIN change: old tokens die, the open socket is closed with 1008.
    const socket = subscribe(dispatcher2);
    await once(socket, 'message');
    const closed = once(socket, 'close');
    const changed = await request('/api/admin/accounts/dispatcher-2', { method: 'POST', token: superToken, data: { pin: '555666' } });
    assert.equal(changed.status, 200);
    assert.equal((await closed)[0], 1008);
    assert.equal((await request('/api/cases', { token: dispatcher2 })).status, 401);
    assert.equal((await login('dispatcher-2', '482913')).status, 401);
    const fresh = (await login('dispatcher-2', '555666')).data.token;
    assert.equal((await request('/api/cases', { token: fresh })).status, 200);

    // Disable: token revoked; login with the right PIN names the reason, a wrong PIN does not.
    assert.equal((await request('/api/admin/accounts/dispatcher-2', { method: 'POST', token: superToken, data: { disabled: true } })).status, 200);
    assert.equal((await request('/api/cases', { token: fresh })).status, 401);
    const refused = await login('dispatcher-2', '555666');
    assert.equal(refused.status, 403);
    assert.equal(refused.data.error.messageKey, 'error.account_disabled');
    assert.equal((await login('dispatcher-2', '000000')).status, 401);
    assert.equal((await request('/api/admin/accounts/dispatcher-2', { method: 'POST', token: superToken, data: { disabled: false } })).status, 200);
    assert.equal((await login('dispatcher-2', '555666')).status, 200);

    // Guards: no self-disable, at least one super admin, unknown account, empty patch.
    assert.equal((await request('/api/admin/accounts/superadmin-1', { method: 'POST', token: superToken, data: { disabled: true } })).data.error.messageKey, 'error.self_disable');
    await request('/api/admin/accounts', { method: 'POST', token: superToken, data: { id: 'root-2', role: 'superadmin', pin: '9999' } });
    const root2 = (await login('root-2', '9999')).data.token;
    assert.equal((await request('/api/admin/accounts/superadmin-1', { method: 'POST', token: root2, data: { disabled: true } })).status, 200);
    assert.equal((await request('/api/cases', { token: superToken })).status, 401, 'disabled super admin is out');
    const last = await request('/api/admin/accounts/root-2', { method: 'POST', token: root2, data: { disabled: true } });
    assert.equal(last.data.error.messageKey, 'error.self_disable');
    assert.equal((await request('/api/admin/accounts/nobody-1', { method: 'POST', token: root2, data: { disabled: true } })).status, 404);
    assert.equal((await request('/api/admin/accounts/root-2', { method: 'POST', token: root2, data: {} })).status, 400);
  });
});

test('the last enabled super admin cannot be disabled by anyone', async () => {
  await withApp(async ({ request, token, login }) => {
    const superToken = await token('superadmin-1');
    await request('/api/admin/accounts', { method: 'POST', token: superToken, data: { id: 'root-2', role: 'superadmin', pin: '9999' } });
    const root2 = (await login('root-2', '9999')).data.token;
    await request('/api/admin/accounts/root-2', { method: 'POST', token: superToken, data: { disabled: true } });
    // superadmin-1 is now the only enabled super admin; root-2 is disabled and cannot act.
    assert.equal((await request('/api/admin/accounts', { token: root2 })).status, 401);
    const view = (await request('/api/admin/accounts', { token: superToken })).data.accounts;
    assert.equal(view.filter(item => item.role === 'superadmin' && !item.disabled).length, 1);
  });
});

test('volunteer register: un-verifying or expiring a certificate removes the volunteer from the next alert', async () => {
  await withApp(async ({ request, token }) => {
    const adminToken = await token('admin-1');
    const patient = await token('patient-1');
    const register = (await request('/api/admin/volunteers', { token: adminToken })).data;
    assert.equal(register.summary.total, 9);
    assert.equal(register.volunteers.find(item => item.id === 'volunteer-5').state, 'cert_expired');
    assert.equal(register.volunteers.find(item => item.id === 'volunteer-6').state, 'unverified');
    assert.equal(register.volunteers.find(item => item.id === 'volunteer-1').state, 'eligible');
    assert.equal((await request('/api/admin/volunteers/volunteer-1', { method: 'POST', token: adminToken, data: { certExpires: '2026-02-30' } })).status, 400);
    assert.equal((await request('/api/admin/volunteers/volunteer-1', { method: 'POST', token: adminToken, data: { verified: 'yes' } })).status, 400);
    assert.equal((await request('/api/admin/volunteers/nobody-1', { method: 'POST', token: adminToken, data: { verified: true } })).status, 404);
    assert.equal((await request('/api/admin/volunteers/volunteer-1', { method: 'POST', token: await token('dispatcher-1'), data: { verified: false } })).status, 403);
    const updated = await request('/api/admin/volunteers/volunteer-1', { method: 'POST', token: adminToken, data: { verified: false } });
    assert.equal(updated.data.state, 'unverified');
    await request('/api/admin/volunteers/volunteer-4', { method: 'POST', token: adminToken, data: { certExpires: '2020-01-01' } });
    await request('/api/admin/volunteers/volunteer-2', { method: 'POST', token: adminToken, data: { available: false } });
    const id = (await request('/api/cases', { method: 'POST', token: patient, key: 'v1', data: arrest })).data.id;
    const invited = (await request(`/api/cases/${id}`, { token: await token('dispatcher-1') })).data.invitations.map(item => item.actorId);
    assert.deepEqual(invited, ['volunteer-3', 'volunteer-7'], 'only verified, valid and available volunteers within 800 m');
    const audit = (await request('/api/audit', { token: adminToken })).data.entries.filter(item => item.action === 'volunteer_update');
    assert.equal(audit.length, 3);
    // Re-enable volunteer-5 (expired fixture): a valid date makes it eligible again.
    assert.equal((await request('/api/admin/volunteers/volunteer-5', { method: 'POST', token: adminToken, data: { certExpires: '2031-01-01' } })).data.state, 'eligible');
  });
});

test('settings: super admin switches reset, simulation and the SMS number; admin can only read', async () => {
  await withApp(async ({ request, token }) => {
    const superToken = await token('superadmin-1');
    const adminToken = await token('admin-1');
    const dispatcher = await token('dispatcher-1');
    const patient = await token('patient-1');
    const current = (await request('/api/admin/settings', { token: adminToken })).data;
    assert.deepEqual([current.simulationEnabled, current.demoResetEnabled, current.smsNumber], [true, true, '03']);
    assert.equal(current.smsGateway.configured, false);
    assert.equal((await request('/api/admin/settings', { method: 'POST', token: adminToken, data: { demoResetEnabled: false } })).status, 403);
    for (const data of [{}, { smsNumber: 'abc' }, { demoResetEnabled: 'no' }, { other: true }]) {
      assert.equal((await request('/api/admin/settings', { method: 'POST', token: superToken, data })).status, 400, JSON.stringify(data));
    }
    const saved = (await request('/api/admin/settings', {
      method: 'POST', token: superToken, data: { demoResetEnabled: false, simulationEnabled: false, smsNumber: '+99312000003' },
    })).data;
    assert.deepEqual([saved.demoResetEnabled, saved.simulationEnabled, saved.smsNumber], [false, false, '+99312000003']);
    const reset = await request('/api/demo/reset', { method: 'POST', token: dispatcher, data: {} });
    assert.equal(reset.data.error.messageKey, 'error.reset_disabled');
    const id = (await request('/api/cases', { method: 'POST', token: patient, key: 's1', data: arrest })).data.id;
    const sim = await request('/api/demo/simulation', { method: 'POST', token: dispatcher, data: { caseId: id, action: 'start' } });
    assert.equal(sim.data.error.messageKey, 'error.simulation_disabled');
    const code = await request('/api/cases/sms-code', { method: 'POST', token: patient, data: { ...arrest, locationConsent: undefined } });
    assert.equal(code.data.number, '+99312000003');
    await request('/api/admin/settings', { method: 'POST', token: superToken, data: { demoResetEnabled: true } });
    assert.equal((await request('/api/demo/reset', { method: 'POST', token: dispatcher, data: {} })).status, 200);
    assert.equal((await request('/api/admin/settings', { token: adminToken })).data.smsNumber, '+99312000003', 'settings survive a reset');
  });
});

test('SMS gateway: inbound webhook opens a real case once; family SMS goes out through the phone', async () => {
  const sent = [];
  const phone = createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"status":"pass"}');
        return;
      }
      sent.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(raw) });
      res.writeHead(202, { 'Content-Type': 'application/json' }).end('{"id":"msg-1","state":"Pending"}');
    });
  });
  phone.listen(0, '127.0.0.1');
  await once(phone, 'listening');
  const saved = { ...process.env };
  Object.assign(process.env, {
    SMS_WEBHOOK_SECRET: 'stage-secret-1234567890', SMS_GATEWAY_URL: `http://127.0.0.1:${phone.address().port}/`,
    SMS_GATEWAY_USER: 'sms', SMS_GATEWAY_PASSWORD: 'pass',
  });
  try {
    await withApp(async ({ request, token }) => {
      const dispatcher = await token('dispatcher-1');
      const text = 'AM H P3 37.93800,58.39500 C0 B0 R?';
      const hook = (secret, payload) => request(`/api/sms/inbound${secret === null ? '' : `?secret=${secret}`}`, { method: 'POST', data: payload });
      const payload = { event: 'sms:received', payload: { messageId: 'gw-1', message: text, phoneNumber: '+99361234567', receivedAt: new Date().toISOString() } };
      assert.equal((await hook(null, payload)).status, 401);
      assert.equal((await hook('wrong', payload)).status, 401);
      const first = await hook('stage-secret-1234567890', payload);
      assert.equal(first.status, 201);
      assert.equal(first.data.priority, 'P1', 'server triage, not the P3 typed in the SMS');
      const again = await hook('stage-secret-1234567890', payload);
      assert.deepEqual([again.status, again.data.caseId, again.data.created], [200, first.data.caseId, false], 'gateway retry is idempotent');
      assert.deepEqual((await hook('stage-secret-1234567890', { event: 'sms:received', payload: { messageId: 'gw-2', message: 'Salam' } })).data,
        { accepted: false, reasonCode: 'error.sms_unparsed', reason: 'Bu SMS Altyn Minut çagyryş kody däl.' });
      assert.equal((await hook('stage-secret-1234567890', { event: 'sms:delivered', payload: {} })).data.ignored, true);
      const view = (await request(`/api/cases/${first.data.caseId}`, { token: dispatcher })).data;
      assert.equal(view.source, 'sms');
      assert.equal(view.suspectedArrest, true);
      assert.ok(view.createdOffline);
      assert.ok(view.invitations.length > 0, 'volunteers are alerted for an SMS call too');
      assert.equal((await request('/api/demo/session', { method: 'POST', data: { actorId: 'sms-inbox', pin: '2026' } })).status, 403);

      // Outbound: a family SMS through the phone, after consent; audit keeps only the status.
      const patient = await token('patient-1');
      const medicalId = { bloodType: 'O+', allergies: [], chronicConditions: [], emergencyContact: { name: 'Aýna', phone: '+99365000000' } };
      const id = (await request('/api/cases', { method: 'POST', token: patient, key: 'f1', data: { ...arrest, medicalIdConsent: true, medicalId } })).data.id;
      await request(`/api/cases/${id}/dispatch`, { method: 'POST', token: dispatcher, data: { brigadeId: 'brigade-1' } });
      const medic = await token('medic-1');
      await request(`/api/cases/${id}/pre-alert`, { method: 'POST', token: medic, data: { hospitalId: 'hospital-1' } });
      const plain = await request(`/api/cases/${id}/family-notification`, { method: 'POST', token: medic, data: { consent: true } });
      assert.equal(plain.data.delivery, undefined, 'without send the medic only gets the sms: link');
      assert.equal(sent.length, 0);
      const delivered = await request(`/api/cases/${id}/family-notification`, { method: 'POST', token: medic, data: { consent: true, send: true } });
      assert.deepEqual(delivered.data.delivery, { channel: 'gateway', status: 'queued', gatewayId: 'msg-1' });
      assert.equal(sent.length, 1);
      assert.equal(sent[0].url, '/message');
      assert.equal(sent[0].auth, `Basic ${Buffer.from('sms:pass').toString('base64')}`);
      assert.deepEqual(sent[0].body.phoneNumbers, ['+99365000000']);
      assert.ok(sent[0].body.textMessage.text.includes(plain.data.hospitalName));
      const audit = (await request(`/api/audit?caseId=${id}`, { token: dispatcher })).data.entries.find(item => item.action === 'family_sms');
      assert.deepEqual(audit.detail, { channel: 'gateway', status: 'queued' });
      const status = (await request('/api/admin/sms-gateway', { token: await token('superadmin-1') })).data;
      assert.deepEqual([status.configured, status.reachable, status.webhookSecretSet], [true, true, true]);
      assert.equal((await request('/api/admin/sms-gateway', { token: await token('admin-1') })).status, 403);

      // Phone offline: the request still succeeds and reports the failed delivery.
      process.env.SMS_GATEWAY_URL = 'http://127.0.0.1:9';
      const offline = await request(`/api/cases/${id}/family-notification`, { method: 'POST', token: medic, data: { consent: true, send: true } });
      assert.equal(offline.status, 200);
      assert.equal(offline.data.delivery.status, 'failed');
    });
  } finally {
    process.env = saved;
    phone.close();
  }
});

test('health reports the database; sessions survive a backend restart', async () => {
  await withApp(async ({ request, token, restart }) => {
    assert.deepEqual((await request('/health')).data, { status: 'ok', mode: 'demo', database: 'up' });
    const dispatcher = await token('dispatcher-1');
    await restart();
    assert.equal((await request('/api/cases', { token: dispatcher })).status, 200, 'JWT secret is persisted');
    const info = (await request('/api/session', { token: dispatcher })).data;
    assert.deepEqual(info.actor, { id: 'dispatcher-1', role: 'dispatcher' });
    assert.equal(info.displayName, 'Dispetçer 1');
  });
});

test('web panel is served by the backend with a strict CSP; traversal and unknown files are refused', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'panel-'));
  await mkdir(join(dir, 'js'));
  await writeFile(join(dir, 'index.html'), '<!doctype html><title>Panel</title>');
  await writeFile(join(dir, 'js', 'app.js'), 'export {};');
  await writeFile(join(tmpdir(), 'secret-outside.txt'), 'nope');
  try {
    await withApp(async ({ request }) => {
      const index = await request('/');
      assert.equal(index.status, 200);
      assert.match(index.headers.get('content-type'), /text\/html/);
      assert.match(index.headers.get('content-security-policy'), /script-src 'self'/);
      assert.equal((await request('/dispatcher')).data, '<!doctype html><title>Panel</title>', 'SPA fallback');
      assert.match((await request('/js/app.js')).headers.get('content-type'), /javascript/);
      assert.equal((await request('/js/missing.js')).status, 404);
      assert.equal((await request('/../secret-outside.txt')).status, 404);
      assert.equal((await request('/%2e%2e/secret-outside.txt')).status, 404);
      assert.equal((await request('/api/unknown')).status, 401, 'API paths never fall back to the panel');
    }, { panelDir: dir });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('phone sign-in: the code goes to the terminal (not SMS), signs in once, and binds or opens an account', async () => {
  await withApp(async ({ request, codes, token }) => {
    const ask = phone => request('/api/auth/request-code', { method: 'POST', data: { phone } });
    const verify = (phone, code, extra = {}) => request('/api/auth/verify', { method: 'POST', data: { phone, code, ...extra } });
    for (const phone of ['12', 'abc', '+99361234567890123', 42]) assert.equal((await ask(phone)).status, 400, String(phone));
    const sent = await ask('+993 61 23-45-67');
    assert.equal(sent.status, 200);
    assert.deepEqual([sent.data.sent, sent.data.channel, sent.data.phone, sent.data.expiresInSeconds], [true, 'terminal', '+99361234567', 300]);
    assert.equal(sent.data.code, undefined, 'the code is never in the HTTP response');
    const code = codes.get('+99361234567');
    assert.match(code, /^[0-9]{6}$/);
    const wrong = code === '000000' ? '111111' : '000000';
    assert.equal((await verify('+99361234567', wrong)).data.error.messageKey, 'error.code_invalid');
    assert.equal((await verify('+99361234567', '12ab56')).status, 400);
    assert.equal((await verify('+99300000000', code)).status, 401, 'a code only works for its own number');

    const first = await verify('+99361234567', code, { lang: 'ru' });
    assert.equal(first.status, 200);
    assert.equal(first.data.created, true);
    assert.equal(first.data.actor.role, 'patient');
    assert.match(first.data.actor.id, /^p-[0-9a-f]{8}$/);
    assert.equal(first.data.lang, 'ru');
    assert.equal(first.data.token.split('.').length, 3);
    assert.equal((await request('/api/cases', { token: first.data.token })).status, 200);
    assert.equal((await verify('+99361234567', code)).status, 401, 'single use');

    // The same number signs in to the same account again.
    await ask('+99361234567');
    const again = await verify('+99361234567', codes.get('+99361234567'));
    assert.deepEqual([again.data.created, again.data.actor.id], [false, first.data.actor.id]);

    // A super admin binds a number to a staff account; the code then signs in as that account.
    const superToken = await token('superadmin-1');
    assert.equal((await request('/api/admin/accounts/dispatcher-1', { method: 'POST', token: superToken, data: { phone: '+99361234567' } })).data.error.messageKey, 'error.phone_taken');
    const bound = await request('/api/admin/accounts/dispatcher-1', { method: 'POST', token: superToken, data: { phone: '+993 65 000 001' } });
    assert.equal(bound.data.phone, '+99365000001');
    await ask('+99365000001');
    const staff = await verify('+99365000001', codes.get('+99365000001'));
    assert.deepEqual([staff.data.created, staff.data.actor], [false, { id: 'dispatcher-1', role: 'dispatcher' }]);
    const created = await request('/api/admin/accounts', { method: 'POST', token: superToken, data: { id: 'ops-9', role: 'admin', pin: '4321', phone: '+99365000002' } });
    assert.equal(created.data.phone, '+99365000002');

    // A disabled account cannot sign in by code either.
    await request('/api/admin/accounts/dispatcher-1', { method: 'POST', token: superToken, data: { disabled: true } });
    await ask('+99365000001');
    assert.equal((await verify('+99365000001', codes.get('+99365000001'))).data.error.messageKey, 'error.account_disabled');
  });
});

test('phone sign-in limits: five wrong codes burn the code, five requests per ten minutes', async () => {
  await withApp(async ({ request, codes }) => {
    const ask = phone => request('/api/auth/request-code', { method: 'POST', data: { phone } });
    const verify = (phone, code) => request('/api/auth/verify', { method: 'POST', data: { phone, code } });
    await ask('+99362000000');
    const code = codes.get('+99362000000');
    const wrong = code === '999999' ? '888888' : '999999';
    for (let index = 0; index < 5; index++) assert.equal((await verify('+99362000000', wrong)).status, 401);
    const locked = await verify('+99362000000', code);
    assert.deepEqual([locked.status, locked.data.error.messageKey], [429, 'error.code_attempts'], 'even the right code is refused now');
    for (let index = 0; index < 4; index++) assert.equal((await ask('+99362000000')).status, 200);
    const limited = await ask('+99362000000');
    assert.deepEqual([limited.status, limited.data.error.messageKey], [429, 'error.code_rate']);
    assert.equal((await ask('+99362000001')).status, 200, 'other numbers are not affected');
  });
});

test('map tile cache: fetched once from OpenStreetMap, then served from disk; stale copy when offline', async () => {
  const { utimes } = await import('node:fs/promises');
  const dir = await mkdtemp(join(tmpdir(), 'tiles-'));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake-tile')]);
  let upstream = 'up';
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, ua: init.headers['User-Agent'] });
    if (upstream === 'down') throw new Error('offline');
    if (upstream === 'html') return new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } });
    return new Response(png, { status: 200, headers: { 'content-type': 'image/png' } });
  };
  try {
    // A dedicated app: image responses are read raw.
    const database = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
    const admin = new Client({ connectionString: database });
    await admin.connect();
    const schema = `test_${randomUUID().replaceAll('-', '')}`;
    const url = new URL(database);
    url.searchParams.set('options', `-c search_path=${schema}`);
    await admin.query(`CREATE SCHEMA ${schema}`);
    const app = await createApp({ databaseUrl: url.href, panelDir: false, terminalLog: false, tiles: { dir, fetch: fakeFetch } });
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const get = async path => {
      const response = await fetch(base + path);
      return { status: response.status, type: response.headers.get('content-type'), body: Buffer.from(await response.arrayBuffer()) };
    };
    try {
      const first = await get('/tiles/15/21699/12645.png');
      assert.deepEqual([first.status, first.type], [200, 'image/png']);
      assert.deepEqual(first.body, png);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'https://tile.openstreetmap.org/15/21699/12645.png');
      assert.match(calls[0].ua, /^AltynMinut-demo\//, 'identifying User-Agent (OSM tile policy)');
      assert.equal((await get('/tiles/15/21699/12645.png')).status, 200);
      assert.equal(calls.length, 1, 'second request is served from disk');
      for (const bad of ['/tiles/20/1/1.png', '/tiles/15/40000/1.png', '/tiles/a/b/c.png', '/tiles/15/1/1.jpg']) {
        assert.equal((await get(bad)).status, 404, bad);
      }
      upstream = 'html';
      assert.equal((await get('/tiles/15/21700/12645.png')).status, 404, 'a non-PNG answer is never cached');
      upstream = 'down';
      const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      await utimes(join(dir, '15', '21699', '12645.png'), old, old);
      const stale = await get('/tiles/15/21699/12645.png');
      assert.deepEqual([stale.status, stale.body.equals(png)], [200, true], 'stale copy when the internet is gone');
      assert.equal((await get('/tiles/15/1/1.png')).status, 404, 'nothing cached and offline');
    } finally {
      await app.close();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('volunteer registration by phone: code in the terminal, new volunteer is alerted, availability is respected', async () => {
  await withApp(async ({ request, codes, token }) => {
    const verify = async (phone, extra = {}) => {
      await request('/api/auth/request-code', { method: 'POST', data: { phone } });
      return request('/api/auth/verify', { method: 'POST', data: { phone, code: codes.get(phone), ...extra } });
    };
    const register = { role: 'volunteer', displayName: 'Aýgül', kind: 'nurse', certExpires: '2031-05-01', location: STAGE_LOCATION };
    for (const bad of [{ ...register, role: 'patient' }, { ...register, kind: 'pilot' }, { ...register, certExpires: '2031-02-30' },
      { ...register, location: { lat: 200, lng: 0 } }, { ...register, extra: 1 }]) {
      await request('/api/auth/request-code', { method: 'POST', data: { phone: '+99363000000' } });
      assert.equal((await request('/api/auth/verify', { method: 'POST', data: { phone: '+99363000000', code: codes.get('+99363000000'), register: bad } })).status, 400, JSON.stringify(bad));
    }
    const created = await verify('+99363000001', { register });
    assert.equal(created.status, 200);
    assert.equal(created.data.created, true);
    assert.equal(created.data.actor.role, 'volunteer');
    assert.match(created.data.actor.id, /^v-[0-9a-f]{8}$/);
    assert.equal(created.data.displayName, 'Aýgül');
    const volunteer = created.data.token;

    // Standing at the stage point, the new volunteer is the nearest one and is invited first.
    const patient = await token('patient-1');
    const first = (await request('/api/cases', { method: 'POST', token: patient, key: 'pv1', data: arrest })).data.id;
    const dispatcher = await token('dispatcher-1');
    const invited = (await request(`/api/cases/${first}`, { token: dispatcher })).data.invitations;
    assert.equal(invited[0].actorId, created.data.actor.id);
    assert.equal((await request(`/api/cases/${first}`, { token: volunteer })).data.volunteer.state, 'invited');
    await request(`/api/cases/${first}/cancel`, { method: 'POST', token: dispatcher, data: { reason: 'test' } });

    // "Available now" off: no more alerts; the admin register shows the kind.
    for (const bad of [{}, { available: 'no' }, { location: { lat: 1 } }, { other: 1 }]) {
      assert.equal((await request('/api/volunteers/me', { method: 'POST', token: volunteer, data: bad })).status, 400, JSON.stringify(bad));
    }
    assert.equal((await request('/api/volunteers/me', { method: 'POST', token: patient, data: { available: false } })).status, 403);
    const off = await request('/api/volunteers/me', { method: 'POST', token: volunteer, data: { available: false, location: { lat: 37.9385, lng: 58.3952 } } });
    assert.deepEqual([off.data.available, off.data.alertable, off.data.kind], [false, false, 'nurse']);
    const second = (await request('/api/cases', { method: 'POST', token: patient, key: 'pv2', data: arrest })).data.id;
    assert.ok(!(await request(`/api/cases/${second}`, { token: dispatcher })).data.invitations.some(item => item.actorId === created.data.actor.id));
    const listed = (await request('/api/admin/volunteers', { token: await token('admin-1') })).data.volunteers.find(item => item.id === created.data.actor.id);
    assert.deepEqual([listed.kind, listed.state], ['nurse', 'unavailable']);

    // Signing in again with the same number reaches the same volunteer; the form data is not applied twice.
    const again = await verify('+99363000001', { register: { ...register, displayName: 'Başga' } });
    assert.deepEqual([again.data.created, again.data.actor.id, again.data.displayName], [false, created.data.actor.id, 'Aýgül']);

    // A caller or staff number cannot become a volunteer through the form.
    await verify('+99363000002');
    assert.equal((await verify('+99363000002', { register })).data.error.messageKey, 'error.phone_not_volunteer');
  });
});

test('driver sees the destination hospital after the pre-alert, never clinical data', async () => {
  await withApp(async ({ request, token }) => {
    const patient = await token('patient-1');
    const id = (await request('/api/cases', { method: 'POST', token: patient, key: 'd1', data: arrest })).data.id;
    await request(`/api/cases/${id}/dispatch`, { method: 'POST', token: await token('dispatcher-1'), data: { brigadeId: 'brigade-1' } });
    const driver = await token('driver-1');
    assert.equal((await request(`/api/cases/${id}`, { token: driver })).data.destination, undefined, 'no destination before the pre-alert');
    const medic = await token('medic-1');
    await request(`/api/cases/${id}/vitals`, { method: 'POST', token: medic, data: { pulse: 90 } });
    await request(`/api/cases/${id}/pre-alert`, { method: 'POST', token: medic, data: { hospitalId: 'hospital-1' } });
    const view = (await request(`/api/cases/${id}`, { token: driver })).data;
    assert.equal(view.destination.hospitalId, 'hospital-1');
    assert.equal(view.destination.estimate, true);
    assert.ok(view.destination.etaMinutes >= 0);
    for (const field of ['category', 'vitals', 'medicalId', 'history', 'messages', 'triage', 'triageReason', 'hospitalId', 'readiness']) {
      assert.equal(view[field], undefined, `driver never sees ${field}`);
    }
  });
});
