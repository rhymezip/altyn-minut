import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Client } from 'pg';
import WebSocket from 'ws';
import { DEFAULT_DATABASE_URL } from '../dist/database.js';
import { createApp } from '../dist/http.js';
import { STAGE_LOCATION } from '../dist/model.js';
import { demoScenario } from '../dist/scenario.js';

/**
 * docs/openapi.json is the frontend's contract. This test plays the demo script, then checks every response body
 * against the documented schema of its operation and status. Undocumented fields fail (most schemas set
 * additionalProperties: false), so the spec cannot drift silently from the code.
 */
const spec = JSON.parse(readFileSync(new URL('../../docs/openapi.json', import.meta.url), 'utf8'));

function resolve(schema) {
  let current = schema;
  while (current?.$ref) current = current.$ref.split('/').slice(1).reduce((node, key) => node[key], spec);
  return current;
}

const typeOf = value => (value === null ? 'null' : Array.isArray(value) ? 'array'
  : Number.isInteger(value) ? 'integer' : typeof value);

/** Minimal JSON Schema subset used by the spec: $ref, type, enum, const, properties, required, additionalProperties, items, oneOf/anyOf/allOf. */
function validate(rawSchema, value, where, problems) {
  const schema = resolve(rawSchema);
  if (!schema || Object.keys(schema).length === 0) return;
  if (schema.allOf) for (const part of schema.allOf) validate(part, value, where, problems);
  for (const key of ['oneOf', 'anyOf']) {
    if (!schema[key]) continue;
    const ok = schema[key].some(option => {
      const local = [];
      validate(option, value, where, local);
      return local.length === 0;
    });
    if (!ok) problems.push(`${where}: matches none of ${key}`);
  }
  if (schema.const !== undefined && value !== schema.const) problems.push(`${where}: expected const ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some(item => item === value)) problems.push(`${where}: ${JSON.stringify(value)} not in enum`);
  if (schema.type) {
    const allowed = [schema.type].flat();
    const actual = typeOf(value);
    if (!allowed.includes(actual) && !(actual === 'integer' && allowed.includes('number'))) {
      problems.push(`${where}: type ${actual}, documented ${allowed.join('|')}`);
      return;
    }
  }
  if (typeOf(value) === 'object') {
    const properties = schema.properties ?? {};
    for (const key of schema.required ?? []) if (!(key in value)) problems.push(`${where}.${key}: required but missing`);
    for (const [key, item] of Object.entries(value)) {
      if (properties[key]) validate(properties[key], item, `${where}.${key}`, problems);
      else if (schema.additionalProperties === false) problems.push(`${where}.${key}: not documented`);
      else if (typeof schema.additionalProperties === 'object') validate(schema.additionalProperties, item, `${where}.${key}`, problems);
    }
  }
  if (typeOf(value) === 'array' && schema.items) value.forEach((item, index) => validate(schema.items, item, `${where}[${index}]`, problems));
}

function operation(method, path) {
  const bare = path.split('?')[0];
  const template = Object.keys(spec.paths).find(candidate => {
    const pattern = new RegExp(`^${candidate.replace(/\{[^}]+\}/g, '[^/]+')}$`);
    return pattern.test(bare) && spec.paths[candidate][method.toLowerCase()];
  });
  assert.ok(template, `${method} ${bare} is documented`);
  return { template, op: spec.paths[template][method.toLowerCase()] };
}

const checked = new Set();
function conforms(method, path, status, body) {
  const { template, op } = operation(method, path);
  const response = resolve(op.responses[String(status)]);
  assert.ok(response, `${method} ${template} documents HTTP ${status}`);
  const schema = response.content?.['application/json']?.schema;
  assert.ok(schema, `${method} ${template} ${status} has a JSON schema`);
  const problems = [];
  validate(schema, body, `${method} ${template} ${status}`, problems);
  assert.deepEqual(problems, [], problems.join('\n'));
  checked.add(`${method} ${template}`);
}

test('docs/openapi.json is valid JSON, OpenAPI 3.1, and every route the server answers is documented', () => {
  assert.equal(spec.openapi, '3.1.1');
  const routes = readFileSync(new URL('../src/http.ts', import.meta.url), 'utf8');
  for (const [, path] of routes.matchAll(/pathname === '(\/[^']+)'/g)) {
    if (path === '/api/events') continue; // WebSocket upgrade: documented under x-websocket
    assert.ok(spec.paths[path], `${path} is documented`);
  }
  const actions = routes.match(/\(\?:\/\(([^)]+)\)\)\?\$/)[1].split('|');
  for (const action of actions) assert.ok(spec.paths[`/api/cases/{id}/${action}`], `/api/cases/{id}/${action} is documented`);
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (method === 'parameters') continue;
      assert.ok(op.operationId && op.responses?.['200'] || op.responses?.['201'], `${method} ${path} has an id and a success response`);
    }
  }
});

test('every response of the demo script matches the documented schema', { timeout: 60_000 }, async () => {
  const database = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
  const admin = new Client({ connectionString: database });
  await admin.connect();
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const url = new URL(database);
  url.searchParams.set('options', `-c search_path=${schema}`);
  let app;
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    app = await createApp({ databaseUrl: url.href, simulation: { tickMs: 10, timeScale: 2000 } });
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    const address = `http://127.0.0.1:${app.server.address().port}`;
    const tokens = {};
    const call = async (actor, method, path, data, headers = {}) => {
      const response = await fetch(address + path, {
        method,
        headers: {
          'Accept-Language': 'tk', ...headers,
          ...(actor ? { Authorization: `Bearer ${tokens[actor]}` } : {}),
          ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      const body = await response.json();
      conforms(method, path, response.status, body);
      return { status: response.status, body };
    };
    const actors = ['patient-1', 'patient-2', 'volunteer-1', 'volunteer-2', 'volunteer-3', 'volunteer-4', 'dispatcher-1',
      'driver-1', 'driver-5', 'medic-1', 'medic-5', 'hospital-1', 'hospital-2'];
    for (const actor of actors) {
      tokens[actor] = (await call(null, 'POST', '/api/demo/session', { actorId: actor, pin: '2026', lang: 'tk' })).body.token;
    }
    const scenario = (await call(null, 'GET', '/api/demo/scenario')).body;
    await call(null, 'GET', '/health');
    const views = async id => { for (const actor of actors) await call(actor, 'GET', `/api/cases/${id}`); };
    const lists = async () => { for (const actor of actors) await call(actor, 'GET', '/api/cases'); };

    const qr = (await call('patient-1', 'POST', '/api/medical-id/qr', { medicalId: scenario.medicalId.data })).body;
    const created = await call('patient-1', 'POST', '/api/cases',
      { ...scenario.triageAnswers, location: STAGE_LOCATION, locationConsent: true, source: 'qr', qrPayload: qr.payload },
      { 'Idempotency-Key': 'oas-1' });
    const id = created.body.id;
    const c = `/api/cases/${id}`;
    await views(id);
    await call('volunteer-1', 'POST', `${c}/accept`, {});
    await call('volunteer-2', 'POST', `${c}/accept`, {});
    await call('volunteer-3', 'POST', `${c}/accept`, {});
    await call('volunteer-4', 'GET', c);
    await call('volunteer-4', 'POST', `${c}/decline`, {});
    await call('dispatcher-1', 'GET', `${c}/recommendation`);
    await call('dispatcher-1', 'POST', `${c}/dispatch`, { brigadeId: 'brigade-1' });
    await call('dispatcher-1', 'POST', `${c}/dispatch`, { brigadeId: 'brigade-5' });
    await call('patient-1', 'GET', '/api/message-presets');
    await call('dispatcher-1', 'GET', '/api/message-presets');
    await call('patient-1', 'POST', `${c}/messages`, { presetId: 'floor_n', number: 3 });
    await call('dispatcher-1', 'POST', `${c}/messages`, { presetId: 'help_coming' });
    await call('patient-1', 'POST', `${c}/worsened`, {});
    await call('dispatcher-1', 'POST', `${c}/priority`, { priority: 'P2', reason: 'Synagda' });
    await call('dispatcher-1', 'POST', `${c}/priority`, { priority: 'P1', reason: 'Yzyna' });
    await call('dispatcher-1', 'POST', '/api/demo/simulation', { caseId: id, action: 'start', speed: 20 });
    await views(id);
    const end = Date.now() + 20_000;
    while (app.simulator.state().running > 0 && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 50));
    await views(id);
    await call('driver-5', 'POST', `${c}/location`, { lat: 37.95, lng: 58.39 });
    await call('volunteer-1', 'POST', `${c}/location`, { lat: 37.938, lng: 58.395 });
    await call('medic-1', 'POST', `${c}/crew-status`, { status: 'handover' });
    await call('medic-1', 'POST', `${c}/vitals`, { ...scenario.vitals, checklist: { oxygen_given: true }, notes: 'Toslama' });
    await call('medic-1', 'POST', `${c}/vitals`, { patientGroup: 'child' });
    await call('medic-1', 'POST', `${c}/vitals`, { patientGroup: 'adult' });
    await call('medic-1', 'POST', `${c}/history/search`, { firstName: 'Mergen', lastName: 'Demoýew' });
    await call('medic-1', 'POST', `${c}/history/search`, { firstName: 'Selbi', lastName: 'Meredowa' });
    await call('medic-1', 'POST', `${c}/history/search`, { firstName: 'Ýok', lastName: 'Adam' });
    await call('medic-1', 'POST', `${c}/history/confirm`, { demoId: 'DEMO-001', consent: true });
    await call('medic-1', 'GET', `${c}/hospital-recommendation`);
    await call('dispatcher-1', 'GET', `${c}/hospital-recommendation`);
    await call('medic-1', 'POST', `${c}/pre-alert`, { hospitalId: 'hospital-2' });
    await call('medic-1', 'POST', `${c}/pre-alert`, { hospitalId: 'hospital-1' });
    await call('medic-1', 'POST', `${c}/history/share`, { entryIds: ['DEMO-001/1'] });
    await call('hospital-1', 'POST', '/api/hospitals/me/capabilities', { capabilities: { cardiology: false }, load: 'busy' });
    await call('hospital-1', 'POST', '/api/hospitals/me/capabilities', { capabilities: { cardiology: true }, load: 'normal' });
    await call('medic-1', 'POST', `${c}/family-notification`, { consent: true });
    await call('patient-1', 'POST', `${c}/medical-id`, { consent: false });
    await call('patient-1', 'POST', `${c}/medical-id`, { consent: true, medicalId: scenario.medicalId.data });
    await views(id);
    await call('hospital-1', 'POST', `${c}/ready`, {});
    for (const actor of actors) {
      await call(actor, 'GET', '/api/roster');
      await call(actor, 'GET', '/api/map/layers');
    }
    await lists();
    await call('patient-2', 'POST', '/api/cases/sms-code', { category: 'trauma', conscious: 'yes', breathing: 'difficult', redFlag: 'no', location: STAGE_LOCATION });
    const offline = await call('patient-2', 'POST', '/api/cases/sync', {
      category: 'trauma', conscious: 'yes', breathing: 'difficult', redFlag: 'no', location: STAGE_LOCATION, locationConsent: true,
      cantSpeak: true, createdOffline: new Date(Date.now() - 60_000).toISOString(),
    }, { 'Idempotency-Key': 'oas-2' });
    await call('dispatcher-1', 'POST', `/api/cases/${offline.body.id}/cancel`, { reason: 'Synag' });
    await call('dispatcher-1', 'POST', `${c}/close`, {});
    await views(id);
    await call('volunteer-1', 'POST', `${c}/debrief`, { wellbeing: 'ok' });
    await call('volunteer-1', 'POST', `${c}/volunteer-status`, { status: 'arrived' }); // 409 on a closed case
    await call('dispatcher-1', 'GET', '/api/analytics');
    await call('dispatcher-1', 'GET', '/api/audit');
    await call('dispatcher-1', 'GET', `/api/audit?caseId=${id}`);
    await call('dispatcher-1', 'GET', `/api/prepositioning?hour=${scenario.prepositioning.suggestedHour}`);
    await call('dispatcher-1', 'POST', '/api/demo/simulation', { caseId: id, action: 'stop' });

    // Documented error bodies.
    await call(null, 'GET', '/api/cases');
    await call('patient-1', 'GET', '/api/audit');
    await call('dispatcher-1', 'GET', `/api/cases/${randomUUID()}`);
    await call('dispatcher-1', 'POST', `${c}/close`, {});
    await call('dispatcher-1', 'GET', '/api/audit?caseId=nope');
    await call('dispatcher-1', 'POST', '/api/demo/reset', {});

    // WebSocket frames follow x-websocket.serverMessage.
    const socket = new WebSocket(address.replace('http', 'ws') + '/api/events');
    socket.on('open', () => socket.send(JSON.stringify({ type: 'authenticate', token: tokens['dispatcher-1'], lang: 'tk' })));
    const [frame] = await once(socket, 'message');
    socket.terminate();
    const problems = [];
    validate(spec['x-websocket'].serverMessage, JSON.parse(frame.toString()), 'ws', problems);
    assert.deepEqual(problems, []);

    assert.ok(checked.size >= 40, `${checked.size} operations checked`);
    assert.deepEqual(scenario.history.firstName, demoScenario().history.firstName);
  } finally {
    await app?.close();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
});
