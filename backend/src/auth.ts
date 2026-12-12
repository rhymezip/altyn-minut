import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { isLang, type Lang } from './i18n/index.js';
import { roles, type Role } from './model.js';

/**
 * Stateless sessions: HS256 JSON Web Tokens (RFC 7519) signed with node:crypto, no dependency.
 * A token survives a backend restart; it is revoked by bumping the account's `token_version`
 * (PIN change, disable, "sign out everywhere"), which the server checks on every request.
 */

export const TOKEN_LIFETIME_SECONDS = 12 * 60 * 60;
const HEADER = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
const ISSUER = 'altyn-minut-demo';

export interface Claims {
  /** Account id (actor). */
  sub: string;
  role: Role;
  /** Account token version at login; a newer version revokes the token. */
  ver: number;
  lang?: Lang;
  iat: number;
  exp: number;
  jti: string;
  iss: typeof ISSUER;
}

/** A secret from the environment (JWT_SECRET, at least 32 characters) or a generated one the caller persists. */
export function secretFromEnv(): Buffer | undefined {
  const value = process.env.JWT_SECRET;
  if (!value) return;
  if (value.length < 32) throw new Error('JWT_SECRET must be at least 32 characters.');
  return Buffer.from(value, 'utf8');
}

export const newSecret = () => randomBytes(48).toString('base64url');

function signature(secret: Buffer, input: string) {
  return createHmac('sha256', secret).update(input).digest();
}

export function signToken(
  secret: Buffer, subject: { id: string; role: Role; ver: number; lang?: Lang }, now = Date.now(),
): { token: string; claims: Claims } {
  const iat = Math.floor(now / 1000);
  const claims: Claims = {
    sub: subject.id, role: subject.role, ver: subject.ver, ...(subject.lang ? { lang: subject.lang } : {}),
    iat, exp: iat + TOKEN_LIFETIME_SECONDS, jti: randomUUID(), iss: ISSUER,
  };
  const body = `${HEADER}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`;
  return { token: `${body}.${signature(secret, body).toString('base64url')}`, claims };
}

/** Verified, unexpired claims, or undefined for anything malformed, forged or expired. */
export function verifyToken(secret: Buffer, token: unknown, now = Date.now()): Claims | undefined {
  if (typeof token !== 'string' || token.length > 2048) return;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== HEADER) return;
  const expected = signature(secret, `${parts[0]}.${parts[1]}`);
  const given = Buffer.from(parts[2], 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return;
  let claims: Partial<Claims>;
  try {
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Partial<Claims>;
  } catch {
    return;
  }
  if (claims.iss !== ISSUER || typeof claims.sub !== 'string' || !roles.includes(claims.role as Role)
    || !Number.isInteger(claims.ver) || !Number.isInteger(claims.exp) || !Number.isInteger(claims.iat)
    || typeof claims.jti !== 'string' || (claims.lang !== undefined && !isLang(claims.lang))) return;
  if ((claims.exp as number) * 1000 <= now) return;
  return claims as Claims;
}
