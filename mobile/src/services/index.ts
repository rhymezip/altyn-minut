import { SimEngine } from '../sim/engine';
import type { ClientMsg, Outbound, ServerMsg } from './protocol';

export type ConnectionStatus = 'local' | 'connecting' | 'connected' | 'disconnected';

/**
 * The app talks to "the emergency system" only through this interface.
 * - LocalService: runs the simulation engine on the phone (single-device demo, no network needed).
 * - WsService: WebSocket to the backend or to `npm run mock-server` (multi-device demo).
 */
export interface EmergencyService {
  readonly kind: 'local' | 'ws';
  send(msg: ClientMsg): void;
  subscribe(listener: (msg: ServerMsg) => void): () => void;
  status(): ConnectionStatus;
  onStatus(listener: (s: ConnectionStatus) => void): () => void;
  /** Re-sent automatically after a reconnect so the server knows who this socket is. */
  setHello(msgs: ClientMsg[]): void;
  close(): void;
}

class LocalService implements EmergencyService {
  readonly kind = 'local' as const;
  private engine: SimEngine;
  private listeners = new Set<(m: ServerMsg) => void>();
  private timer: ReturnType<typeof setInterval>;
  // identities on this device: only messages addressed to them are delivered (like the server does)
  private myCalls = new Set<string>();
  private myVolunteers = new Set<string>();

  constructor(speed: number) {
    this.engine = new SimEngine({ speed });
    this.timer = setInterval(() => this.deliver(this.engine.tick()), 1000);
  }
  send(msg: ClientMsg) {
    if (msg.type === 'call.create') this.myCalls.add(msg.call.id);
    if (msg.type === 'call.watch') this.myCalls.add(msg.callId);
    if (msg.type === 'volunteer.register') this.myVolunteers.add(msg.profile.id);
    // simulate a network hop so UI code never depends on synchronous replies
    setTimeout(() => {
      this.deliver(this.engine.handle(msg));
      if (msg.type === 'call.create' || msg.type === 'call.watch') {
        const id = msg.type === 'call.create' ? msg.call.id : msg.callId;
        const view = this.engine.viewFor(id);
        if (view) this.listeners.forEach((l) => l({ type: 'call.updated', view }));
      }
    }, 150);
  }
  private deliver(out: Outbound[]) {
    for (const o of out) {
      const mine = 'call' in o.to ? this.myCalls.has(o.to.call) : this.myVolunteers.has(o.to.volunteer);
      if (mine) this.listeners.forEach((l) => l(o.msg));
    }
  }
  subscribe(l: (m: ServerMsg) => void) {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }
  status(): ConnectionStatus {
    return 'local';
  }
  onStatus() {
    return () => {};
  }
  setHello() {}
  close() {
    clearInterval(this.timer);
    this.listeners.clear();
  }
}

class WsService implements EmergencyService {
  readonly kind = 'ws' as const;
  private ws?: WebSocket;
  private listeners = new Set<(m: ServerMsg) => void>();
  private statusListeners = new Set<(s: ConnectionStatus) => void>();
  private current: ConnectionStatus = 'connecting';
  private hello: ClientMsg[] = [];
  private queue: ClientMsg[] = [];
  private retry = 0;
  private closed = false;
  private retryTimer?: ReturnType<typeof setTimeout>;

  constructor(private url: string) {
    this.connect();
  }

  private setStatus(s: ConnectionStatus) {
    this.current = s;
    this.statusListeners.forEach((l) => l(s));
  }

  private connect() {
    if (this.closed) return;
    this.setStatus('connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.setStatus('connected');
      for (const m of [...this.hello, ...this.queue]) ws.send(JSON.stringify(m));
      this.queue = [];
    };
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(String(e.data)) as ServerMsg;
        this.listeners.forEach((l) => l(msg));
      } catch {
        // ignore malformed frames
      }
    };
    ws.onclose = () => {
      this.setStatus('disconnected');
      this.scheduleReconnect();
    };
    ws.onerror = () => ws.close();
  }

  private scheduleReconnect() {
    if (this.closed) return;
    const delay = Math.min(10_000, 500 * 2 ** this.retry++);
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  send(msg: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    else this.queue.push(msg);
  }
  subscribe(l: (m: ServerMsg) => void) {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }
  status() {
    return this.current;
  }
  onStatus(l: (s: ConnectionStatus) => void) {
    this.statusListeners.add(l);
    return () => void this.statusListeners.delete(l);
  }
  setHello(msgs: ClientMsg[]) {
    this.hello = msgs;
    if (this.ws?.readyState === WebSocket.OPEN) for (const m of msgs) this.ws.send(JSON.stringify(m));
  }
  close() {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.ws?.close();
    this.listeners.clear();
    this.statusListeners.clear();
  }
}

let instance: EmergencyService | undefined;
let instanceKey = '';

/** One shared service; recreated when the server URL changes. Empty URL = local simulation. */
export function getService(serverUrl: string, speed: number): EmergencyService {
  const key = serverUrl.trim() || `local:${speed}`;
  if (!instance || key !== instanceKey) {
    instance?.close();
    instance = serverUrl.trim() ? new WsService(serverUrl.trim()) : new LocalService(speed);
    instanceKey = key;
  }
  return instance;
}
