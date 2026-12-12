// REST + live WebSocket client. Same origin as the backend that serves this panel: no CORS, works offline on the LAN.

const STORAGE = 'altyn-minut.panel.session';
const LANG_STORAGE = 'altyn-minut.panel.lang';
export const LANGS = ['tk', 'ru', 'en'];

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `HTTP ${status}`);
    this.status = status;
    this.code = body?.error?.code;
    this.key = body?.error?.messageKey;
  }
}

const listeners = new Map();
export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event).delete(fn);
}
function emit(event, value) {
  for (const fn of listeners.get(event) ?? []) fn(value);
}

export const session = {
  token: null, actor: null, displayName: null, expiresAt: null,
  lang: LANGS.includes(localStorage.getItem(LANG_STORAGE)) ? localStorage.getItem(LANG_STORAGE) : 'tk',
};

export function restore() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE) ?? 'null');
    if (saved?.token && Date.parse(saved.expiresAt) > Date.now()) Object.assign(session, saved, { lang: session.lang });
  } catch {
    sessionStorage.removeItem(STORAGE);
  }
  return Boolean(session.token);
}

function persist() {
  const { token, actor, displayName, expiresAt } = session;
  if (token) sessionStorage.setItem(STORAGE, JSON.stringify({ token, actor, displayName, expiresAt }));
  else sessionStorage.removeItem(STORAGE);
}

export function setLang(lang) {
  session.lang = lang;
  localStorage.setItem(LANG_STORAGE, lang);
  document.documentElement.lang = lang;
  emit('lang', lang);
  if (live.socket) live.restart();
}

export async function request(method, path, body, { idempotencyKey, quiet401 = false } = {}) {
  const url = new URL(path, location.origin);
  url.searchParams.set('lang', session.lang);
  const headers = { Accept: 'application/json', 'Accept-Language': session.lang };
  if (session.token) headers.Authorization = `Bearer ${session.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  let response;
  try {
    response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    emit('network', false);
    throw new ApiError(0, { error: { message: networkMessage() } });
  }
  emit('network', true);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && session.token && !quiet401) {
      signOut('expired');
    }
    throw new ApiError(response.status, data);
  }
  return data;
}

function networkMessage() {
  return { tk: 'Serwere birikip bolmady.', ru: 'Не удалось связаться с сервером.', en: 'Cannot reach the server.' }[session.lang];
}

export const get = path => request('GET', path);
export const post = (path, body = {}, options) => request('POST', path, body, options);

export async function signIn(actorId, pin) {
  const result = await request('POST', '/api/demo/session', { actorId, pin, lang: session.lang });
  Object.assign(session, {
    token: result.token, actor: result.actor, displayName: result.displayName, expiresAt: result.expiresAt,
  });
  persist();
  emit('session', session);
  return result;
}

/** Phone sign-in, step 1: the backend prints the code in its terminal (local demo, no SMS). */
export const requestCode = phone => request('POST', '/api/auth/request-code', { phone });

/** Phone sign-in, step 2: the code from the terminal → JWT session. */
export async function signInWithCode(phone, code) {
  const result = await request('POST', '/api/auth/verify', { phone, code, lang: session.lang });
  Object.assign(session, {
    token: result.token, actor: result.actor, displayName: result.displayName, expiresAt: result.expiresAt,
  });
  persist();
  emit('session', session);
  return result;
}

export function signOut(reason) {
  live.stop();
  Object.assign(session, { token: null, actor: null, displayName: null, expiresAt: null });
  persist();
  emit('signout', reason);
}

/** Live case snapshots: authenticate on open, back off 1 s → 10 s, sign out on 1008 (revoked or expired). */
export const live = {
  socket: null,
  state: 'offline',
  cases: [],
  attempt: 0,
  timer: null,
  stopped: true,
  start() {
    this.stopped = false;
    this.connect();
  },
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    const socket = this.socket;
    this.socket = null;
    socket?.close(1000);
    this.cases = [];
  },
  restart() {
    this.stop();
    this.start();
  },
  setState(state) {
    if (this.state === state) return;
    this.state = state;
    emit('live-state', state);
  },
  connect() {
    if (this.stopped || !session.token) return;
    this.setState('connecting');
    const url = new URL('/api/events', location.origin);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(url);
    this.socket = socket;
    socket.addEventListener('open', () => socket.send(JSON.stringify({ type: 'authenticate', token: session.token, lang: session.lang })));
    socket.addEventListener('message', event => {
      if (socket !== this.socket) return;
      let frame;
      try {
        frame = JSON.parse(event.data);
      } catch {
        return;
      }
      if (frame.type === 'cases' && Array.isArray(frame.cases)) {
        this.attempt = 0;
        this.setState('online');
        this.cases = frame.cases;
        emit('cases', frame.cases);
      }
    });
    socket.addEventListener('close', event => {
      if (socket !== this.socket) return;
      this.socket = null;
      if (this.stopped) return;
      if (event.code === 1008) {
        signOut('revoked');
        return;
      }
      this.setState('offline');
      const delay = Math.min(10_000, 1000 * 2 ** this.attempt++);
      this.timer = setTimeout(() => this.connect(), delay);
    });
  },
};

addEventListener('online', () => {
  if (!live.stopped && !live.socket) {
    clearTimeout(live.timer);
    live.connect();
  }
});

/** A UUID for Idempotency-Key headers. */
export const uuid = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
