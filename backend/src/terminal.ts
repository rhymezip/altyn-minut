/**
 * Loud, readable terminal output for the local demo: sign-in codes and issued JWTs appear in the backend's own
 * terminal (no SMS needed). On by default when stdout is a terminal; AUTH_TERMINAL_LOG=1 forces it, 0 silences it.
 */
import type { Claims } from './auth.js';

const tty = Boolean(process.stdout.isTTY);
const color = (code: string) => (text: string) => (tty || process.env.FORCE_COLOR ? `\u001b[${code}m${text}\u001b[0m` : text);
const gold = color('1;33');
const green = color('1;32');
const cyan = color('1;36');
const dim = color('2');
const inverse = color('1;7;33');

export function terminalAuthLog(): boolean {
  if (process.env.AUTH_TERMINAL_LOG === '0') return false;
  return process.env.AUTH_TERMINAL_LOG === '1' || tty;
}

function box(title: string, lines: string[], paint: (text: string) => string) {
  // Width from the visible text (ANSI codes stripped).
  const visible = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '').length;
  const width = Math.max(visible(title), ...lines.map(visible)) + 4;
  const bar = '═'.repeat(width);
  const row = (text: string) => `${paint('║')}  ${text}${' '.repeat(width - visible(text) - 2)}${paint('║')}`;
  return ['', paint(`╔${bar}╗`), row(paint(title)), paint(`╠${bar}╣`), ...lines.map(row), paint(`╚${bar}╝`), ''].join('\n');
}

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB');

export function printLoginCode(phone: string, code: string, expiresAt: string) {
  const spaced = code.split('').join(' ');
  process.stdout.write(`${box('📱  ALTYN MINUT · TASSYKLAMA KODY (sign-in code)', [
    `${dim('Telefon:')}  ${cyan(phone)}`,
    '',
    `${dim('Kod:')}      ${inverse(`  ${spaced}  `)}`,
    '',
    `${dim('Möhleti:')}  ${time(expiresAt)} ${dim('(5 min, bir gezek ulanylýar)')}`,
    dim('SMS iberilmedi: demo lokal işleýär, kod diňe şu terminalda.'),
  ], gold)}\n`);
}

export function printToken(
  account: { id: string; role: string; displayName: string | null }, token: string, claims: Claims, via: 'pin' | 'code',
) {
  process.stdout.write(`${box('🔑  JWT BERILDI (token issued)', [
    `${dim('Hasap:')}    ${green(account.id)} ${dim(`· ${account.role}${account.displayName ? ` · ${account.displayName}` : ''}`)}`,
    `${dim('Usul:')}     ${via === 'code' ? 'telefon + kod' : 'PIN'}`,
    `${dim('Möhleti:')}  ${time(new Date(claims.exp * 1000).toISOString())} ${dim('(12 sagat)')}`,
  ], green)}\n${dim('Bearer')} ${token}\n\n`);
}
