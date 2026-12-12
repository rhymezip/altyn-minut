import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Bridge to an always-on Android phone running "SMS Gateway for Android" (capcom6/android-sms-gateway) in
 * local-server mode. Outbound: POST {SMS_GATEWAY_URL}/message with Basic auth. Inbound: the phone posts an
 * `sms:received` webhook to /api/sms/inbound. Everything is off unless SMS_GATEWAY_URL is set; nothing is ever
 * sent without an explicit request (family notification with consent).
 *
 * Environment:
 *   SMS_GATEWAY_URL        e.g. http://192.168.1.20:8080 (the phone on the stage Wi-Fi)
 *   SMS_GATEWAY_USER / SMS_GATEWAY_PASSWORD   credentials shown in the app
 *   SMS_GATEWAY_FORMAT     textMessage (default, current app) | message (older app versions)
 *   SMS_WEBHOOK_SECRET     shared secret; the webhook URL must carry ?secret=<value>
 *   SMS_WEBHOOK_SIGNING_KEY optional: verify X-Signature = hex HMAC-SHA256(key, body + X-Timestamp)
 */

export interface GatewayConfig {
  url: string; user: string; password: string; format: 'textMessage' | 'message';
}

export function gatewayConfig(env = process.env): GatewayConfig | undefined {
  const url = env.SMS_GATEWAY_URL?.trim().replace(/\/+$/, '');
  if (!url) return;
  return {
    url, user: env.SMS_GATEWAY_USER ?? '', password: env.SMS_GATEWAY_PASSWORD ?? '',
    format: env.SMS_GATEWAY_FORMAT === 'message' ? 'message' : 'textMessage',
  };
}

export type Delivery =
  | { channel: 'gateway'; status: 'queued'; gatewayId?: string }
  | { channel: 'gateway'; status: 'failed'; error: string }
  | { channel: 'none'; status: 'disabled' };

function authHeader(config: GatewayConfig) {
  return `Basic ${Buffer.from(`${config.user}:${config.password}`).toString('base64')}`;
}

/** Sends one SMS through the phone. Never throws: the caller reports the delivery status to the user. */
export async function sendSms(phone: string, text: string, config = gatewayConfig(), timeoutMs = 5000): Promise<Delivery> {
  if (!config) return { channel: 'none', status: 'disabled' };
  const body = config.format === 'message'
    ? { message: text, phoneNumbers: [phone] }
    : { textMessage: { text }, phoneNumbers: [phone] };
  try {
    const response = await fetch(`${config.url}/message`, {
      method: 'POST', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json', Authorization: authHeader(config) },
      body: JSON.stringify(body),
    });
    if (!response.ok) return { channel: 'gateway', status: 'failed', error: `HTTP ${response.status}` };
    const data = await response.json().catch(() => ({})) as { id?: unknown };
    return { channel: 'gateway', status: 'queued', ...(typeof data.id === 'string' ? { gatewayId: data.id } : {}) };
  } catch (error) {
    return { channel: 'gateway', status: 'failed', error: error instanceof Error ? error.name : 'error' };
  }
}

/** Reachability for the super admin panel: GET {url}/health on the phone. */
export async function gatewayStatus(config = gatewayConfig(), timeoutMs = 3000) {
  if (!config) return { configured: false as const };
  const started = Date.now();
  try {
    const response = await fetch(`${config.url}/health`, {
      signal: AbortSignal.timeout(timeoutMs), headers: { Authorization: authHeader(config) },
    });
    return { configured: true as const, reachable: response.ok, httpStatus: response.status, latencyMs: Date.now() - started };
  } catch (error) {
    return { configured: true as const, reachable: false, error: error instanceof Error ? error.name : 'error' };
  }
}

/** Webhook authentication: the shared ?secret= is required; an X-Signature is verified when a signing key is set. */
export function webhookAuthorized(
  secret: string | null, raw: Buffer, signature: string | undefined, timestamp: string | undefined, env = process.env,
): boolean {
  const expected = env.SMS_WEBHOOK_SECRET;
  if (!expected || expected.length < 16 || secret === null) return false;
  const left = createHash('sha256').update(secret).digest();
  const right = createHash('sha256').update(expected).digest();
  if (!timingSafeEqual(left, right)) return false;
  const key = env.SMS_WEBHOOK_SIGNING_KEY;
  if (!key) return true;
  if (!signature || !timestamp || !/^\d{1,12}$/.test(timestamp)) return false;
  // Replay window: the gateway's timestamp (seconds) must be within 5 minutes.
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const mac = createHmac('sha256', key).update(Buffer.concat([raw, Buffer.from(timestamp)])).digest();
  const given = Buffer.from(signature, 'hex');
  return given.length === mac.length && timingSafeEqual(given, mac);
}

export interface InboundSms { messageId: string; text: string; receivedAt?: string }

/**
 * Accepts the payload shapes of the app's versions: {event, payload: {messageId|id, message|text, phoneNumber,
 * receivedAt}}. The sender's number is used only to derive a stable message id and is not stored.
 */
export function parseInbound(data: unknown): InboundSms | 'ignored' | undefined {
  if (data === null || typeof data !== 'object') return;
  const event = (data as { event?: unknown }).event;
  if (event !== undefined && event !== 'sms:received') return 'ignored';
  const payload = (data as { payload?: unknown }).payload;
  if (payload === null || typeof payload !== 'object') return;
  const item = payload as Record<string, unknown>;
  const text = typeof item.message === 'string' ? item.message : typeof item.text === 'string' ? item.text : undefined;
  if (text === undefined || text.length > 1600) return;
  const receivedAt = typeof item.receivedAt === 'string' ? item.receivedAt : undefined;
  const given = typeof item.messageId === 'string' ? item.messageId : typeof item.id === 'string' ? item.id : undefined;
  const sender = typeof item.phoneNumber === 'string' ? item.phoneNumber : '';
  const messageId = (given ?? createHash('sha256').update(`${sender}|${text}|${receivedAt ?? ''}`).digest('hex'))
    .replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 96);
  if (!messageId) return;
  return { messageId, text, ...(receivedAt ? { receivedAt } : {}) };
}
