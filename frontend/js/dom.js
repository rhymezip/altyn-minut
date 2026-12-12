// Small DOM helpers: no framework, no innerHTML with data (every text goes through textContent).

/**
 * h('div.card#id', { onclick, attrs... }, child, [children]) → Element.
 * Strings and numbers become text nodes; null/false children are skipped.
 */
export function h(tag, props, ...children) {
  const [name, ...rest] = tag.split(/(?=[.#])/);
  const el = document.createElement(name || 'div');
  for (const part of rest) {
    if (part.startsWith('.')) el.classList.add(part.slice(1));
    else if (part.startsWith('#')) el.id = part.slice(1);
  }
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) {
    children.unshift(props);
    props = undefined;
  }
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'class') el.className = [el.className, value].filter(Boolean).join(' ');
    else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key in el && typeof value !== 'string' && key !== 'list') el[key] = value;
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function clear(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

/** Preserves scroll position of scrollable children while re-rendering a container. */
export function keepScroll(container, render) {
  const positions = [...container.querySelectorAll('[data-scroll]')].map(item => [item.dataset.scroll, item.scrollTop]);
  const top = container.scrollTop;
  render();
  container.scrollTop = top;
  for (const [key, value] of positions) {
    const item = container.querySelector(`[data-scroll="${key}"]`);
    if (item) item.scrollTop = value;
  }
}

/** An SVG element (namespaced). */
export function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  for (const child of children.flat()) if (child) el.append(child);
  return el;
}

export function toast(message, kind = 'info', ms = 3600) {
  const box = document.getElementById('toasts');
  const item = h(`div.toast${kind === 'info' ? '' : `.${kind}`}`, message);
  box.append(item);
  setTimeout(() => item.remove(), ms);
}

/** Runs an async action from a button: disables it, shows a spinner, reports errors as a toast. */
export async function busy(button, action) {
  if (button?.getAttribute('aria-busy') === 'true') return undefined;
  button?.setAttribute('aria-busy', 'true');
  if (button) button.disabled = true;
  try {
    return await action();
  } catch (error) {
    toast(error.message || String(error), 'error', 5200);
    return undefined;
  } finally {
    if (button) {
      button.removeAttribute('aria-busy');
      button.disabled = false;
    }
  }
}

/** Modal dialog with an optional form body. Resolves with the form values, or null when cancelled. */
export function dialog({ title, body, confirm, cancel, danger = false, read = () => true }) {
  return new Promise(resolve => {
    const confirmButton = h(`button.btn.${danger ? 'danger' : 'primary'}`, { type: 'submit' }, confirm);
    const dlg = h('dialog', h('form.dlg', { method: 'dialog' },
      h('h3', title),
      body,
      h('div.actions', h('button.btn', { type: 'button', onclick: () => { dlg.close(); resolve(null); } }, cancel), confirmButton),
    ));
    dlg.addEventListener('submit', event => {
      event.preventDefault();
      const value = read(dlg);
      if (value === undefined) return;
      dlg.close();
      resolve(value);
    });
    dlg.addEventListener('cancel', () => resolve(null));
    dlg.addEventListener('close', () => setTimeout(() => dlg.remove(), 0));
    document.body.append(dlg);
    dlg.showModal();
    dlg.querySelector('input, select, textarea, button[type="submit"]')?.focus();
  });
}

const pad = value => String(value).padStart(2, '0');

export function clock(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function dateTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 0:42, 12:05, 1:02:10 */
export function duration(seconds) {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return '—';
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`;
}

export function since(iso) {
  return duration((Date.now() - new Date(iso).getTime()) / 1000);
}

/** Re-renders elements with [data-since] every second (call timers). */
export function startTickers() {
  setInterval(() => {
    for (const el of document.querySelectorAll('[data-since]')) el.textContent = since(el.dataset.since);
    for (const el of document.querySelectorAll('[data-countdown]')) {
      const left = (Number(el.dataset.countdown) - Date.now()) / 1000;
      el.textContent = left > 0 ? duration(left) : '0:00';
    }
  }, 1000);
}

export function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

/**
 * Keyed sections for live screens. Each call gets [key, data, render] entries (falsy entries are skipped); a
 * section's DOM is kept when its data did not change, so a snapshot every second only touches what moved and
 * inputs keep their value and focus.
 */
export function sections(container) {
  const cache = new Map();
  return list => {
    const keep = [];
    const keys = new Set();
    for (const entry of list) {
      if (!entry) continue;
      const [key, data, render] = entry;
      keys.add(key);
      const signature = JSON.stringify(data ?? null);
      let cached = cache.get(key);
      if (!cached || cached.signature !== signature) {
        const el = render();
        if (!el) {
          cache.delete(key);
          continue;
        }
        if (cached?.el.isConnected) cached.el.replaceWith(el);
        cached = { signature, el };
        cache.set(key, cached);
      }
      keep.push(cached.el);
    }
    keep.forEach((el, index) => {
      if (container.children[index] !== el) container.insertBefore(el, container.children[index] ?? null);
    });
    while (container.children.length > keep.length) container.lastElementChild.remove();
    for (const key of [...cache.keys()]) if (!keys.has(key)) cache.delete(key);
  };
}
