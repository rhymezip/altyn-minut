#!/usr/bin/env node
// One command for the whole demo: PostgreSQL (native, no Docker), the backend on the LAN and Expo for the phones.
// Prints every link with a QR code; Ctrl+C stops what it started.
//
//   npm start                 everything
//   npm start -- --no-mobile  backend and web panel only
//   npm start -- --clear      Expo with a clean bundler cache
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync } from 'node:fs';
import { createRequire } from 'node:module';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND = join(ROOT, 'backend');
const MOBILE = join(ROOT, 'mobile');
const args = new Set(process.argv.slice(2));
const withMobile = !args.has('--no-mobile');
const PG_PORT = 54329;
const API_PORT = Number(process.env.PORT ?? 3001);
const EXPO_PORT = 8081;

const color = code => text => (process.stdout.isTTY ? `\x1b[${code}m${text}\x1b[0m` : text);
const bold = color('1');
const dim = color('2');
const green = color('32');
const yellow = color('33');
const cyan = color('36');
const magenta = color('35');
const red = color('31');
const say = text => console.log(`${yellow('▸')} ${text}`);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---- LAN address: the one a phone on the same Wi-Fi can reach -------------------------------------------------------
const VIRTUAL = /^(utun|tun|tap|llw|awdl|bridge|vmnet|vboxnet|docker|veth|zt|wg)/;
function lanAddress() {
  const found = Object.entries(networkInterfaces()).flatMap(([name, list]) => (list ?? [])
    .filter(item => item.family === 'IPv4' && !item.internal && !VIRTUAL.test(name) && !/^198\.1[89]\./.test(item.address))
    .map(item => ({ name, address: item.address })));
  return (found.find(item => item.name === 'en0') ?? found[0])?.address;
}

// ---- QR codes from the mobile app's own dependency (no network install needed) -------------------------------------
async function qr(text) {
  try {
    const QRCode = createRequire(join(MOBILE, 'package.json'))('qrcode');
    return await QRCode.toString(text, { type: 'terminal', small: true });
  } catch {
    return dim('  (QR üçin mobile/node_modules gerek: cd mobile && npm install)\n');
  }
}

// ---- child processes ----------------------------------------------------------------------------------------------
const children = [];
let stopping = false;

function pipe(stream, label, paint, filter) {
  let rest = '';
  stream.on('data', chunk => {
    const lines = (rest + chunk.toString()).split('\n');
    rest = lines.pop();
    for (const line of lines) if (!filter || filter(line)) console.log(`${paint(label)} ${line}`);
  });
}

function start(name, command, commandArgs, options, paint, filter) {
  const child = spawn(command, commandArgs, { ...options, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  pipe(child.stdout, `[${name}]`, paint, filter);
  pipe(child.stderr, `[${name}]`, paint, filter);
  child.on('exit', code => {
    if (!stopping) {
      console.log(red(`\n✖ ${name} durdy (kod ${code}). Hemmesi ýapylýar…`));
      void shutdown(1);
    }
  });
  children.push({ name, child });
  return child;
}

async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  console.log(yellow('\n▸ Ýapylýar…'));
  // Newest first, one at a time: the backend closes its database connections before PostgreSQL stops.
  for (const { name, child } of [...children].reverse()) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve));
      try { process.kill(-child.pid, 'SIGINT'); } catch { /* already gone */ }
      await Promise.race([exited, sleep(6000)]);
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    }
    console.log(dim(`  ${name} duruzyldy`));
  }
  process.exit(code);
}
process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));

async function waitFor(check, seconds, what) {
  for (let i = 0; i < seconds * 2; i++) {
    if (stopping) return false;
    if (await check()) return true;
    await sleep(500);
  }
  console.log(red(`✖ ${what} ${seconds} sekuntda taýýar bolmady.`));
  return false;
}

const httpOk = url => fetch(url).then(response => response.ok, () => false);
const pgReady = () => spawnSync('pg_isready', ['-q', '-h', '127.0.0.1', '-p', String(PG_PORT)]).status === 0;

// ---- 1. PostgreSQL ------------------------------------------------------------------------------------------------
console.log(`\n${bold('  ALTYN MINUT')} ${dim('· hemme zady işe göýberýär')}\n`);
const ip = lanAddress();
if (!ip) console.log(red('✖ Wi-Fi salgysy tapylmady: telefon ýa-da başga enjam birikip bilmez (diňe 127.0.0.1).'));

if (pgReady()) say(`PostgreSQL eýýäm işleýär ${dim(`(:${PG_PORT})`)}`);
else {
  if (!existsSync(join(BACKEND, 'pgdata'))) {
    console.log(red('✖ backend/pgdata ýok. Ilki maglumat bazasyny dörediň (README: «PostgreSQL»).'));
    process.exit(1);
  }
  say('PostgreSQL işe göýberilýär…');
  mkdirSync(join(BACKEND, 'data'), { recursive: true });
  const log = openSync(join(BACKEND, 'data', 'postgres.log'), 'a');
  const pg = spawn('postgres', ['-D', 'pgdata', '-p', String(PG_PORT), '-k', '/tmp', '-c', 'listen_addresses=127.0.0.1'],
    { cwd: BACKEND, env: { ...process.env, LANG: 'C', LC_ALL: 'C' }, stdio: ['ignore', log, log], detached: true });
  pg.on('exit', code => {
    if (!stopping) {
      console.log(red(`\n✖ PostgreSQL durdy (kod ${code}); log: backend/data/postgres.log`));
      void shutdown(1);
    }
  });
  children.push({ name: 'PostgreSQL', child: pg });
  if (!await waitFor(async () => pgReady(), 20, 'PostgreSQL')) await shutdown(1);
  say(`PostgreSQL taýýar ${dim(`(:${PG_PORT}, log: backend/data/postgres.log)`)}`);
}

// ---- 2. Backend ---------------------------------------------------------------------------------------------------
const apiUrl = `http://127.0.0.1:${API_PORT}`;
if (await httpOk(`${apiUrl}/api/demo/scenario`)) {
  say(`Backend eýýäm işleýär ${dim(`(:${API_PORT}) — täzesi açylmady`)}`);
} else {
  say('Backend gurulýar (TypeScript)…');
  const build = spawnSync('npm', ['--prefix', BACKEND, 'run', 'build', '--silent'], { stdio: 'inherit' });
  if (build.status !== 0) {
    console.log(red('✖ Backend gurlup bilmedi.'));
    await shutdown(1);
  }
  say('Backend işe göýberilýär…');
  start('backend', process.execPath, ['dist/main.js'], {
    cwd: BACKEND, env: { ...process.env, HOST: '0.0.0.0', PORT: String(API_PORT), AUTH_TERMINAL_LOG: process.env.AUTH_TERMINAL_LOG ?? '1' },
  }, cyan);
  if (!await waitFor(() => httpOk(`${apiUrl}/api/demo/scenario`), 30, 'Backend')) await shutdown(1);
}

// ---- 3. Expo ------------------------------------------------------------------------------------------------------
const lanApi = ip ? `http://${ip}:${API_PORT}` : apiUrl;
const expoUrl = ip ? `exp://${ip}:${EXPO_PORT}` : `exp://127.0.0.1:${EXPO_PORT}`;
if (withMobile) {
  if (await httpOk(`http://127.0.0.1:${EXPO_PORT}/status`)) {
    say(`Expo eýýäm işleýär ${dim(`(:${EXPO_PORT}) — EXPO_PUBLIC_API_URL şol ýerde näme bolsa şol`)}`);
  } else if (!existsSync(join(MOBILE, 'node_modules'))) {
    console.log(red('✖ mobile/node_modules ýok: cd mobile && npm install. Mobil bölegi geçildi.'));
  } else {
    say('Expo işe göýberilýär (ilkinji gezek 1–2 minut)…');
    // Expo's own QR and key menu need a terminal; ours is printed below. Noisy lines are hidden.
    const quiet = line => line.trim() && !/^[▄█▀ ]+$/.test(line) && !/Press |› Using|› Web is|Logs for your project|simctl/.test(line);
    start('expo', 'npx', ['expo', 'start', '--port', String(EXPO_PORT), ...(args.has('--clear') ? ['-c'] : [])], {
      cwd: MOBILE, env: { ...process.env, EXPO_PUBLIC_API_URL: lanApi, EXPO_NO_TELEMETRY: '1', BROWSER: 'none' },
    }, magenta, quiet);
    if (!await waitFor(() => httpOk(`http://127.0.0.1:${EXPO_PORT}/status`), 120, 'Expo')) await shutdown(1);
  }
}

// ---- 4. Links -----------------------------------------------------------------------------------------------------
const line = yellow('═'.repeat(64));
console.log(`\n${line}\n${bold('  ALTYN MINUT TAÝÝAR')}\n${line}\n`);
console.log(`${bold('  Web panel')} ${dim('(bu kompýuter, proýektor)')}`);
console.log(`    ${green(`http://localhost:${API_PORT}`)}\n`);
if (ip) {
  console.log(`${bold('  Web panel telefonda')} ${dim('(şol Wi-Fi; kamera bilen skan ediň → «Tiz kömek topary»)')}`);
  console.log(`    ${green(lanApi)}`);
  console.log(await qr(lanApi));
}
if (withMobile && existsSync(join(MOBILE, 'node_modules'))) {
  console.log(`${bold('  Mobil programma (Expo Go)')} ${dim('(iPhone: kamera · Android: Expo Go → Scan QR)')}`);
  console.log(`    ${green(expoUrl)}   ${dim(`backend: ${lanApi}`)}`);
  console.log(await qr(expoUrl));
}
console.log(`${bold('  Hasaplar')} ${dim('(PIN hemmesinde 2026)')}`);
console.log(`    Dispetçer       dispatcher-1     ${dim('→ sag ýokarda «Sahna ekrany», F = doly ekran')}`);
console.log(`    Tiz kömek       driver-1 / medic-1  ${dim('→ telefonda; ilki «Nobata başla»')}`);
console.log(`    Hassahana       hospital-1`);
console.log(`    Dolandyryş      superadmin-1`);
console.log(`    Mobil           patient-1 (hassa) · volunteer-1, volunteer-2 (meýletinçi)`);
console.log(`\n  ${dim('Barlag: npm run preflight · Ýapmak: Ctrl+C')}\n${line}\n`);
