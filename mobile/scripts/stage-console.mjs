#!/usr/bin/env node
// Stage console for the live demo: plays the dispatcher, the ambulance medic and the hospital against the
// team backend, so the phones (patient + volunteers) react live while there are no staff screens yet.
//
//   node scripts/stage-console.mjs                 → backend at http://localhost:3001
//   node scripts/stage-console.mjs http://192.168.0.10:3001
//   node scripts/stage-console.mjs <url> dispatch  → run one step and exit (also: message, prealert, ready, close, reset, status)
//
// Type a number and press Enter. Demo accounts only (PIN 2026), synthetic data only.

import readline from 'node:readline';

const BASE = (process.argv[2] && /^https?:\/\//.test(process.argv[2]) ? process.argv[2] : 'http://localhost:3001').replace(/\/+$/, '');
const ONE_SHOT = process.argv.find((a, i) => i >= 2 && !/^https?:\/\//.test(a));
const PIN = process.env.DEMO_PIN || '2026';
const LANG = process.env.DEMO_LANG || 'tk';

const tokens = {};
async function call(actor, method, path, body) {
  if (!tokens[actor]) {
    const s = await raw('POST', '/api/demo/session', { actorId: actor, pin: PIN, lang: LANG });
    tokens[actor] = s.token;
  }
  try {
    return await raw(method, path, body, tokens[actor]);
  } catch (e) {
    if (e.status === 401) {
      delete tokens[actor];
      return call(actor, method, path, body);
    }
    throw e;
  }
}
async function raw(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const err = new Error(data?.error?.message || `${res.status} ${method} ${path}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const c = { red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m', dim: '\x1b[2m', bold: '\x1b[1m', off: '\x1b[0m' };
const say = (color, msg) => console.log(`${color}${msg}${c.off}`);

let scenario;
async function getScenario() {
  scenario ??= await raw('GET', '/api/demo/scenario').catch(() => ({}));
  return scenario;
}

/** The newest call that is still open. */
async function currentCase() {
  const { cases } = await call('dispatcher-1', 'GET', '/api/cases');
  const open = cases.filter((x) => x.status !== 'closed').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  if (!open.length) throw new Error('No open call yet. Press SOS on the patient phone first.');
  return open[0];
}

function describe(k) {
  const vols = (k.volunteers ?? []).map((v) => `${v.actorId}:${v.role}:${v.status}`).join(', ') || '—';
  return `${k.priority} ${k.category} · status ${k.status}${k.crewStatus ? ` · crew ${k.crewStatus}` : ''} · volunteers ${vols}`;
}

const steps = {
  async dispatch() {
    const k = await currentCase();
    const s = await getScenario();
    const brigadeId = s.brigadeId || 'brigade-1'; // the demo crew (driver-1 / medic-1) belongs to this brigade
    await call('dispatcher-1', 'POST', `/api/cases/${k.id}/dispatch`, { brigadeId });
    const speed = s.recommendedSpeed || 10;
    await call('dispatcher-1', 'POST', '/api/demo/simulation', { caseId: k.id, action: 'start', speed });
    say(c.green, `✔ Ambulance ${brigadeId} dispatched; route simulation running at ×${speed}.`);
  },
  async message() {
    const k = await currentCase();
    await call('dispatcher-1', 'POST', `/api/cases/${k.id}/messages`, { presetId: 'help_coming' });
    say(c.green, '✔ Dispatcher → patient: "help is coming" message sent.');
  },
  async prealert() {
    const k = await currentCase();
    let hospitalId = 'hospital-1';
    try {
      const rec = await call('medic-1', 'GET', `/api/cases/${k.id}/hospital-recommendation`);
      hospitalId = rec?.recommended?.hospitalId || hospitalId;
    } catch {
      // keep the default
    }
    await call('medic-1', 'POST', `/api/cases/${k.id}/pre-alert`, { hospitalId });
    say(c.green, `✔ Medic pre-alerted ${hospitalId}: patient on the way, volunteers released.`);
  },
  async ready() {
    const k = await call('dispatcher-1', 'GET', `/api/cases/${(await currentCase()).id}`);
    const target = k.hospitalId || k.hospital?.id;
    for (const actor of ['hospital-1', 'hospital-2', 'hospital-3']) {
      const roster = await call(actor, 'GET', '/api/roster').catch(() => undefined);
      if (!target || roster?.hospitals?.some((h) => h.id === target)) {
        await call(actor, 'POST', `/api/cases/${k.id}/ready`);
        say(c.green, `✔ ${actor}: emergency room is ready.`);
        return;
      }
    }
    throw new Error('Pre-alert a hospital first (step 3).');
  },
  async close() {
    const k = await currentCase();
    await call('dispatcher-1', 'POST', `/api/cases/${k.id}/close`);
    say(c.green, '✔ Call closed. Location sharing stopped on the patient phone.');
  },
  async reset() {
    await call('dispatcher-1', 'POST', '/api/demo/reset');
    say(c.yellow, '✔ Demo reset: all calls deleted. Restart the flow from SOS.');
  },
  async status() {
    say(c.cyan, describe(await currentCase()));
  },
};

const MENU = `
${c.bold}Altyn Minut — stage console${c.off}  ${c.dim}${BASE}${c.off}
  ${c.bold}1${c.off} Dispatch ambulance (+ start route simulation)
  ${c.bold}2${c.off} Dispatcher message to patient
  ${c.bold}3${c.off} Medic: pre-alert hospital (releases volunteers)
  ${c.bold}4${c.off} Hospital: ready
  ${c.bold}5${c.off} Close the call
  ${c.bold}s${c.off} Status    ${c.bold}r${c.off} Reset demo    ${c.bold}q${c.off} Quit
`;
const KEYS = { 1: 'dispatch', 2: 'message', 3: 'prealert', 4: 'ready', 5: 'close', s: 'status', r: 'reset' };

async function run(name) {
  try {
    await steps[name]();
  } catch (e) {
    say(c.red, `✖ ${e.message}`);
  }
}

if (ONE_SHOT) {
  if (!steps[ONE_SHOT]) {
    say(c.red, `Unknown step "${ONE_SHOT}". Use: ${Object.keys(steps).join(', ')}`);
    process.exit(2);
  }
  await run(ONE_SHOT);
  process.exit(0);
}

try {
  await raw('GET', '/health');
} catch {
  say(c.red, `Backend not reachable at ${BASE}. Start it first (cd backend && npm start).`);
  process.exit(1);
}
console.log(MENU);

// live status line: print whenever the open call changes
let last = '';
setInterval(async () => {
  try {
    const line = describe(await currentCase());
    if (line !== last) {
      last = line;
      say(c.dim, `  · ${line}`);
    }
  } catch {
    // no open call
  }
}, 2000);

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.on('line', async (input) => {
  const key = input.trim().toLowerCase();
  if (key === 'q') process.exit(0);
  if (!key) return console.log(MENU);
  if (!KEYS[key]) return say(c.yellow, 'Type 1–5, s, r or q.');
  await run(KEYS[key]);
});
