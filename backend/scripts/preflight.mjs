#!/usr/bin/env node
// Altyn Minut · stage preflight. Run in backend/ while the backend is running:  npm run preflight
// Checks everything the live demo depends on and prints a clear checklist with the addresses to use.
import { networkInterfaces } from 'node:os';
import pg from 'pg';

const tty = Boolean(process.stdout.isTTY);
const paint = code => text => (tty ? `\u001b[${code}m${text}\u001b[0m` : text);
const green = paint('1;32');
const yellow = paint('1;33');
const red = paint('1;31');
const bold = paint('1');
const dim = paint('2');

const PORT = Number(process.env.PORT ?? 3001);
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://altyn:altyn_demo@127.0.0.1:54329/altyn_minut';
const LOCAL = `http://127.0.0.1:${PORT}`;
const PIN = process.env.DEMO_PIN ?? '2026';
const results = { ok: 0, warn: 0, fail: 0 };

const ok = (text, detail) => { results.ok++; console.log(`  ${green('✔')} ${text}${detail ? dim(`  ${detail}`) : ''}`); };
const warn = (text, fix) => { results.warn++; console.log(`  ${yellow('⚠')} ${text}${fix ? `\n      ${dim('→')} ${fix}` : ''}`); };
const fail = (text, fix) => { results.fail++; console.log(`  ${red('✖')} ${text}${fix ? `\n      ${dim('→')} ${fix}` : ''}`); };
const section = title => console.log(`\n${bold(title)}`);

async function fetchJson(url, options = {}, ms = 3000) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(ms) });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

// VPN tunnels, virtual bridges and the 198.18.0.0/15 benchmark range are never what a phone on the Wi-Fi sees.
const VIRTUAL = /^(utun|tun|tap|llw|awdl|bridge|vmnet|vboxnet|docker|veth|zt|wg)/;
function lanAddresses() {
  return Object.entries(networkInterfaces()).flatMap(([name, list]) => (list ?? [])
    .filter(item => item.family === 'IPv4' && !item.internal && !VIRTUAL.test(name) && !/^198\.1[89]\./.test(item.address))
    .map(item => ({ name, address: item.address })));
}

console.log(`\n${yellow('══════════════════════════════════════════════')}\n${bold('  ALTYN MINUT · SAHNA BARLAGY (stage preflight)')}\n${yellow('══════════════════════════════════════════════')}`);

section('1. Node.js');
const [major, minor] = process.versions.node.split('.').map(Number);
if (major > 22 || (major === 22 && minor >= 13)) ok(`Node ${process.versions.node}`);
else fail(`Node ${process.versions.node} (22.13+ gerek)`, 'Node 22.13 ýa-da täzesini guruň');

section('2. PostgreSQL');
const client = new pg.Client({ connectionString: DATABASE_URL, connectionTimeoutMillis: 3000 });
try {
  await client.connect();
  ok('Maglumat bazasy elýeterli', DATABASE_URL.replace(/:[^:@/]+@/, ':***@'));
  const version = await client.query('SELECT max(version) AS v FROM schema_versions').catch(() => ({ rows: [{ v: null }] }));
  if (version.rows[0].v) ok(`Shema wersiýasy ${version.rows[0].v}`);
  else warn('Shema entek ýok', 'backend-i bir gezek işlediň (npm start), shema özi döreýär');
} catch (error) {
  fail(`Maglumat bazasyna birikip bolmady (${error.code ?? error.message})`,
    'Aýry terminalda: postgres -D pgdata -p 54329 -c listen_addresses=127.0.0.1');
} finally {
  await client.end().catch(() => {});
}

section('3. Backend');
let health;
try {
  health = await fetchJson(`${LOCAL}/health`);
  if (health.status === 200) ok(`Backend işleýär ${LOCAL}`, `database: ${health.data.database}`);
  else fail(`Backend jogap berdi, ýöne ${health.status} (${health.data.database ?? '?'})`, 'PostgreSQL-i barlaň');
} catch {
  fail(`Backend ${LOCAL} salgysynda işlemeýär`, 'backend/ içinde: HOST=0.0.0.0 npm start');
}

const lan = lanAddresses();
section('4. Ýerli tor (telefonlar we proýektor üçin)');
if (lan.length === 0) warn('Wi-Fi / tor salgysy tapylmady', 'noutbugy routere birikdiriň');
let reachable = [];
for (const { name, address } of lan) {
  const url = `http://${address}:${PORT}`;
  try {
    const result = await fetchJson(`${url}/health`, {}, 2000);
    if (result.status === 200) {
      reachable.push(url);
      ok(`${url}  ${dim(`(${name})`)}`);
    } else warn(`${url} jogap: ${result.status}`);
  } catch {
    fail(`${url} elýeterli däl ${dim(`(${name})`)}`, 'backend-i HOST=0.0.0.0 bilen işlediň we firewall-da Node-a rugsat beriň');
  }
}

section('5. Demo hasaplary (PIN)');
const tokens = {};
if (health) {
  for (const id of ['dispatcher-1', 'medic-1', 'hospital-1', 'admin-1', 'superadmin-1', 'patient-1', 'volunteer-1', 'volunteer-2']) {
    try {
      const result = await fetchJson(`${LOCAL}/api/demo/session`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actorId: id, pin: PIN }),
      });
      if (result.status === 200) { tokens[id] = result.data.token; ok(`${id}`); }
      else warn(`${id}: ${result.data.error?.message ?? result.status}`, 'super admin bu hasabyň PIN-ini üýtgeden bolmagy mümkin');
    } catch { fail(`${id}: soragyň wagty geçdi`); }
  }
}

const auth = id => ({ headers: { Authorization: `Bearer ${tokens[id]}` } });
if (tokens['superadmin-1']) {
  section('6. Sazlamalar we demo ýagdaýy');
  const settings = await fetchJson(`${LOCAL}/api/admin/settings`, auth('superadmin-1'));
  const s = settings.data;
  if (s.simulationEnabled) ok('Hereket simulýasiýasy açyk'); else fail('Simulýasiýa ýapyk', 'Panel → Sazlamalar');
  if (s.demoResetEnabled) ok('Demo arassalamak açyk'); else warn('Demo arassalamak ýapyk', 'Panel → Sazlamalar');
  ok(`Tiz kömek belgisi: ${s.smsNumber}`);
  const cases = await fetchJson(`${LOCAL}/api/cases`, auth('superadmin-1'));
  const active = (cases.data.cases ?? []).filter(item => item.status !== 'closed').length;
  if (active === 0) ok('Işjeň çagyryş ýok (arassa başlangyç)');
  else warn(`${active} işjeň çagyryş bar`, 'Panel → Sazlamalar → «Demony arassala» ýa-da stage console-da r');
  const register = await fetchJson(`${LOCAL}/api/admin/volunteers`, auth('superadmin-1'));
  for (const id of ['volunteer-1', 'volunteer-2']) {
    const volunteer = register.data.volunteers?.find(item => item.id === id);
    if (volunteer?.state === 'eligible') ok(`${id} duýduryş almaga taýýar`);
    else warn(`${id}: ${volunteer?.stateLabel ?? 'tapylmady'}`, 'Panel → Meýletinçiler (tassykla, şahadatnama, elýeterli)');
  }
  const gateway = await fetchJson(`${LOCAL}/api/admin/sms-gateway`, auth('superadmin-1'), 5000).catch(() => undefined);
  if (!gateway?.data.configured) ok('Android SMS derwezesi sazlanmadyk (hökmany däl)');
  else if (gateway.data.reachable) ok(`Android SMS derwezesi elýeterli (${gateway.data.latencyMs} ms)`);
  else warn('Android SMS derwezesi jogap bermeýär', 'telefonyň Wi-Fi-yny, «Local server»-i we zarýadyny barlaň');
}

section('7. Karta');
try {
  const cached = await fetch(`${LOCAL}/tiles/15/21699/12645.png`, { signal: AbortSignal.timeout(10000) });
  if (cached.ok) ok('Karta keşi işleýär (sahna meýdançasy taýýar)', '/tiles/15/21699/12645.png');
  else warn('Karta keşinde sahna meýdançasy ýok', 'internet bar wagty paneli açyp kartany bir gezek aýlaň');
} catch {
  warn('Karta keşi barlanyp bilinmedi');
}
try {
  const tile = await fetch('https://tile.openstreetmap.org/15/21699/12645.png', { method: 'HEAD', headers: { Referer: 'http://localhost/' }, signal: AbortSignal.timeout(4000) });
  if (tile.ok) ok('Karta plitalary (OpenStreetMap) ýüklenýär');
  else warn(`Karta plitalary: HTTP ${tile.status}`, 'telefonyň hotspot-yny ulanyň; kartasyz hem işleýär (tor fonda)');
} catch {
  warn('Internet ýok: karta fony ýüklenmez', 'hotspot açyň; markerler we ugurlar internetsiz hem görünýär');
}

const main = reachable[0] ?? (lan[0] ? `http://${lan[0].address}:${PORT}` : LOCAL);
console.log(`\n${yellow('──────────────────────────────────────────────')}`);
console.log(bold('  SALGYLAR'));
console.log(`  Panel (proýektor):   ${green(`${main}/`)}   ${dim('→ dispatcher-1 → «Sahna ekrany», F = doly ekran')}`);
console.log(`  Mobil (gerek bolsa): ${green(`EXPO_PUBLIC_API_URL=${main}`)}   ${dim('npx expo start bilen özi tapýar')}`);
if (!reachable.length && lan.length) console.log(`  ${red('Telefonlar şu wagt birikip bilmeýär:')} backend-i ${bold('HOST=0.0.0.0 npm start')} bilen işlediň.`);
console.log(`  Lokal:               ${LOCAL}/`);
console.log(`${yellow('──────────────────────────────────────────────')}`);
const summary = `${green(`${results.ok} ✔`)}  ${yellow(`${results.warn} ⚠`)}  ${red(`${results.fail} ✖`)}`;
console.log(`  ${summary}   ${results.fail ? red('Sahna taýýar däl: ✖ setirlerini düzediň.') : results.warn ? yellow('Taýýar, ⚠ setirlerine serediň.') : green('Sahna taýýar!')}\n`);
process.exitCode = results.fail ? 1 : 0;
