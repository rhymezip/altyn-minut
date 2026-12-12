import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { apiError } from './model.js';

/**
 * One-time sign-in codes for a phone number. The demo runs locally, so the code is printed in the backend's
 * terminal instead of being sent by SMS. Codes are stored only as an HMAC, live 5 minutes, allow 5 attempts,
 * and a number can request at most 5 codes per 10 minutes.
 */
export const CODE_TTL_SECONDS = 5 * 60;
export const MAX_ATTEMPTS = 5;
export const MAX_CODES_PER_WINDOW = 5;
const WINDOW_SECONDS = 10 * 60;

type CodeRow = {
  phone: string; code_hash: string; expires_at: string; attempts: number; sent_in_window: number; window_start: string;
};

export class LoginCodes {
  constructor(private readonly db: PoolClient, private readonly secret: Buffer, private readonly clock: () => Date = () => new Date()) {}

  private hash(phone: string, code: string) {
    return createHmac('sha256', this.secret).update(`login-code|${phone}|${code}`).digest('hex');
  }

  private async row(phone: string) {
    return (await this.db.query<CodeRow>('SELECT * FROM login_codes WHERE phone = $1', [phone])).rows[0];
  }

  /** A fresh 6-digit code for `phone` (replaces any earlier one). */
  async issue(phone: string): Promise<{ code: string; expiresAt: string }> {
    const now = this.clock();
    const previous = await this.row(phone);
    const windowOpen = previous && now.getTime() - Date.parse(previous.window_start) < WINDOW_SECONDS * 1000;
    if (windowOpen && previous.sent_in_window >= MAX_CODES_PER_WINDOW) {
      throw apiError(429, 'TOO_MANY_REQUESTS', 'error.code_rate');
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(now.getTime() + CODE_TTL_SECONDS * 1000).toISOString();
    await this.db.query(`
      INSERT INTO login_codes (phone, code_hash, expires_at, attempts, sent_in_window, window_start)
      VALUES ($1, $2, $3, 0, $4, $5)
      ON CONFLICT (phone) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0,
        sent_in_window = excluded.sent_in_window, window_start = excluded.window_start
    `, [phone, this.hash(phone, code), expiresAt, windowOpen ? previous.sent_in_window + 1 : 1,
      windowOpen ? previous.window_start : now.toISOString()]);
    return { code, expiresAt };
  }

  /**
   * Consumes the code. Returns the outcome instead of throwing, so the attempt counter is committed even when the
   * code is wrong (a throw would roll the transaction back). Wrong, expired and missing codes are all 'invalid'.
   */
  async verify(phone: string, code: string): Promise<'ok' | 'invalid' | 'locked'> {
    const row = await this.row(phone);
    if (!row || Date.parse(row.expires_at) <= this.clock().getTime()) return 'invalid';
    if (row.attempts >= MAX_ATTEMPTS) {
      await this.db.query("UPDATE login_codes SET expires_at = '1970-01-01T00:00:00.000Z' WHERE phone = $1", [phone]);
      return 'locked';
    }
    const expected = Buffer.from(row.code_hash, 'hex');
    const given = Buffer.from(this.hash(phone, code), 'hex');
    if (!timingSafeEqual(expected, given)) {
      await this.db.query('UPDATE login_codes SET attempts = attempts + 1 WHERE phone = $1', [phone]);
      return 'invalid';
    }
    // Single use: the code cannot be replayed, the rate window is kept.
    await this.db.query("UPDATE login_codes SET expires_at = '1970-01-01T00:00:00.000Z', attempts = 0 WHERE phone = $1", [phone]);
    return 'ok';
  }

  static fail(outcome: 'invalid' | 'locked'): never {
    if (outcome === 'locked') throw apiError(429, 'TOO_MANY_REQUESTS', 'error.code_attempts');
    throw apiError(401, 'UNAUTHENTICATED', 'error.code_invalid');
  }
}
