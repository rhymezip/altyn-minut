import { get, live, on, post, requestCode, restore, session, setLang, signIn, signInWithCode, signOut } from './api.js';
import { clear, h, startTickers, toast } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';

/**
 * Web side of Altyn Minut: dispatcher, ambulance crew (phone), hospital and administration. Callers and volunteers
 * use the mobile app.
 */
const PANEL_ROLES = ['dispatcher', 'driver', 'medic', 'hospital', 'admin', 'superadmin'];
const CREW_ROLES = ['driver', 'medic'];

const NAV = {
  dispatcher: ['calls'],
  hospital: ['hospital'],
  admin: ['overview', 'calls', 'volunteers', 'analytics', 'prepositioning', 'audit'],
  superadmin: ['overview', 'calls', 'volunteers', 'analytics', 'prepositioning', 'audit', 'accounts', 'settings'],
};
const EXTRA_ROUTES = { dispatcher: ['stage'], admin: ['stage'], superadmin: ['stage'] };
const ICONS = {
  calls: 'radio', stage: 'monitor-play', hospital: 'hospital', overview: 'layout-dashboard', analytics: 'chart-column',
  volunteers: 'heart', prepositioning: 'crosshair', audit: 'clipboard-list', accounts: 'users', settings: 'settings',
};
const VIEWS = {
  calls: () => import('./views/dispatcher.js'),
  stage: () => import('./views/stage.js'),
  hospital: () => import('./views/hospital.js'),
  overview: () => import('./views/overview.js'),
  analytics: () => import('./views/analytics.js'),
  volunteers: () => import('./views/volunteers.js'),
  prepositioning: () => import('./views/prepositioning.js'),
  audit: () => import('./views/audit.js'),
  accounts: () => import('./views/accounts.js'),
  settings: () => import('./views/settings.js'),
  crew: () => import('./views/crew.js'),
};

const root = document.getElementById('app');
let unmount = null;
let scenario = null;

export const logo = () => h('div.logo', h('div.mark', icon('heart-pulse', { size: 17, stroke: 2.6 })));

export function langSwitch(onChange) {
  return h('div.pill-switch', { role: 'group', 'aria-label': t('common.language') },
    ['tk', 'ru'].map(lang => h('button', {
      type: 'button', 'aria-pressed': String(session.lang === lang),
      onclick: () => { setLang(lang); onChange?.(); },
    }, lang.toUpperCase())));
}

export function connPill() {
  const pill = h('span.conn');
  const update = state => {
    pill.className = `conn ${state === 'online' ? '' : state}`;
    pill.textContent = t(`conn.${state}`);
  };
  update(live.state);
  const off = on('live-state', update);
  return { pill, off };
}

/** Account menu: who is signed in, sign out, sign out on every device. */
export function userMenu(anchorParent) {
  const button = h('button.user-btn', { type: 'button', 'aria-haspopup': 'menu' },
    h('span.avatar', icon(CREW_ROLES.includes(session.actor.role) ? 'ambulance' : 'user', { size: 17 })),
    h('span', session.displayName || session.actor.id));
  let menu = null;
  const close = () => { menu?.remove(); menu = null; removeEventListener('click', outside, true); };
  const outside = event => { if (menu && !menu.contains(event.target) && !button.contains(event.target)) close(); };
  button.addEventListener('click', () => {
    if (menu) return close();
    menu = h('div.menu', { role: 'menu' },
      h('div.who', h('strong', session.displayName || session.actor.id), h('span.small.muted', `${session.actor.id} · ${t(`role.${session.actor.role}`)}`)),
      h('button', { type: 'button', onclick: () => { close(); signOut('manual'); } }, icon('log-out', { size: 18 }), t('shell.signout')),
      h('button', {
        type: 'button',
        onclick: async () => {
          close();
          try {
            await post('/api/session/logout-all');
          } catch { /* signed out below anyway */ }
          signOut('manual');
        },
      }, icon('lock', { size: 18 }), t('shell.signout_all')));
    anchorParent.append(menu);
    addEventListener('click', outside, true);
  });
  return button;
}

// ---- Sign-in -------------------------------------------------------------------------------------------------

const LOGIN_ROLES = [
  { key: 'dispatcher', icon: 'radio', tone: '', accounts: ['dispatcher-1'] },
  { key: 'crew', icon: 'ambulance', tone: 'danger', accounts: ['driver-1', 'medic-1', 'driver-2', 'medic-2', 'driver-3', 'medic-3', 'driver-4', 'medic-4', 'driver-5', 'medic-5'] },
  { key: 'hospital', icon: 'hospital', tone: 'blue', accounts: ['hospital-1', 'hospital-2', 'hospital-3'] },
  { key: 'admin', icon: 'shield-check', tone: 'violet', accounts: ['admin-1', 'superadmin-1'] },
];

function renderLogin(notice) {
  unmount?.();
  unmount = null;
  let role = LOGIN_ROLES[0];
  let mode = 'pin';
  const error = h('div.notice.danger.hidden');
  const account = h('select', { 'aria-label': t('login.account') });
  const fillAccounts = () => clear(account, role.accounts.map(id => h('option', { value: id }, accountLabel(id))));
  const pin = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'current-password', placeholder: '••••', 'aria-label': t('login.pin') });
  const submit = h('button.btn.primary.big.block', { type: 'submit' }, t('login.submit'), icon('arrow-right', { size: 20 }));
  const tiles = LOGIN_ROLES.map(item => h('button.role-tile', {
    type: 'button', 'aria-pressed': String(item === role),
    onclick: () => {
      role = item;
      for (const tile of tiles) tile.setAttribute('aria-pressed', String(tile.dataset.role === role.key));
      fillAccounts();
      pin.focus();
    },
    dataset: { role: item.key },
  }, h(`div.icon-circle${item.tone ? `.${item.tone}` : ''}`, icon(item.icon, { size: 22 })), h('strong', t(`login.role.${item.key}`)), h('span', t(`login.role.${item.key}.hint`))));
  fillAccounts();

  const finish = result => {
    if (!PANEL_ROLES.includes(result.actor.role)) {
      signOut('mobile');
      return;
    }
    start();
  };
  const attempt = async (button, run, focus) => {
    error.classList.add('hidden');
    button.setAttribute('aria-busy', 'true');
    button.disabled = true;
    try {
      await run();
    } catch (problem) {
      clear(error, icon('triangle-alert', { size: 18 }), h('span', problem.message));
      error.classList.remove('hidden');
      focus?.select?.();
    } finally {
      button.removeAttribute('aria-busy');
      button.disabled = false;
    }
  };

  const pinForm = h('form.stack', {
    onsubmit: event => {
      event.preventDefault();
      attempt(submit, async () => finish(await signIn(account.value, pin.value)), pin);
    },
  }, h('div.roles', tiles), h('div.card.stack', h('label.field', t('login.account'), account), h('label.field', t('login.pin'), pin), submit));

  const phone = h('input', { type: 'tel', inputmode: 'tel', autocomplete: 'tel', placeholder: '+993 6X XX XX XX' });
  const code = h('input.code-input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, placeholder: '••••••' });
  const ask = h('button.btn.primary.big.block', { type: 'submit' }, t('login.get_code'));
  const verify = h('button.btn.primary.big.block', { type: 'button' }, t('login.submit'), icon('arrow-right', { size: 20 }));
  const codeStep = h('div.stack.hidden',
    h('div.notice.brand', icon('smartphone', { size: 18 }), h('span', t('login.code_in_terminal'))),
    h('label.field', t('login.code'), code), verify);
  verify.addEventListener('click', () => attempt(verify, async () => finish(await signInWithCode(phone.value.trim(), code.value.trim())), code));
  code.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); verify.click(); } });
  const phoneForm = h('form.card.stack.hidden', {
    onsubmit: event => {
      event.preventDefault();
      attempt(ask, async () => {
        const sent = await requestCode(phone.value.trim());
        phone.value = sent.phone;
        codeStep.classList.remove('hidden');
        code.value = '';
        code.focus();
      }, phone);
    },
  }, h('label.field', t('login.phone'), phone), ask, codeStep, h('p.small.muted', t('login.phone_hint')));

  const switchMode = h('button.link-btn', {
    type: 'button',
    onclick: () => {
      mode = mode === 'pin' ? 'phone' : 'pin';
      pinForm.classList.toggle('hidden', mode !== 'pin');
      phoneForm.classList.toggle('hidden', mode !== 'phone');
      switchMode.textContent = mode === 'pin' ? t('login.use_phone') : t('login.use_pin');
      error.classList.add('hidden');
      (mode === 'pin' ? pin : phone).focus();
    },
  }, t('login.use_phone'));

  clear(root, h('div.login', h('div.login-box',
    h('div.login-top', logo(), h('div.title', h('strong', 'Altyn Minut'), h('span', t('login.tagline'))), langSwitch(() => renderLogin(notice))),
    h('div.hero', h('div.icon-circle', icon('siren', { size: 28 })), h('div', h('h2', t('login.title')), h('p', t('login.subtitle')))),
    notice ? h('div.notice.warn', icon('triangle-alert', { size: 18 }), h('span', notice)) : null,
    error,
    pinForm,
    phoneForm,
    h('div.row', { style: { justifyContent: 'center' } }, switchMode),
    h('p.fine', t('login.demo_hint')),
    h('p.fine', t('login.fine')))));
  pin.focus();
}

function accountLabel(id) {
  const [kind, n] = id.split('-');
  const names = { dispatcher: 'login.acc.dispatcher', driver: 'login.acc.driver', medic: 'login.acc.medic', hospital: 'login.acc.hospital', admin: 'login.acc.admin', superadmin: 'login.acc.superadmin' };
  return `${t(names[kind] ?? kind, { n })} · ${id}`;
}

// ---- Shell ---------------------------------------------------------------------------------------------------

function routes() {
  const role = session.actor.role;
  return [...(NAV[role] ?? []), ...(EXTRA_ROUTES[role] ?? [])];
}

function currentRoute() {
  if (CREW_ROLES.includes(session.actor.role)) return 'crew';
  const hash = location.hash.replace(/^#\/?/, '');
  return routes().includes(hash) ? hash : NAV[session.actor.role][0];
}

async function renderShell() {
  const route = currentRoute();
  unmount?.();
  unmount = null;
  if (route === 'crew') {
    const module = await VIEWS.crew();
    const dispose = module.mount(root, { scenario, rerender: renderShell });
    unmount = () => dispose?.();
    return;
  }
  const role = session.actor.role;
  const title = h('span');
  const conn = connPill();
  const strip = h('div.strip.hidden', icon('wifi-off', { size: 16 }), t('conn.offline_banner'));
  const offStrip = on('live-state', state => strip.classList.toggle('hidden', state !== 'offline'));
  const main = h('main.main');
  const bar = h('header.appbar',
    logo(),
    h('div.title', h('strong', t(`shell.title.${role}`)), title),
    h('div.spacer'),
    routes().includes('stage') && route !== 'stage'
      ? h('a.btn.small', { href: '#/stage', title: t('nav.stage') }, icon('monitor-play', { size: 17 }), h('span', t('nav.stage'))) : null,
    route === 'stage' ? h('a.btn.small', { href: `#/${NAV[role][0]}` }, icon('chevron-left', { size: 17 }), h('span', t('common.back'))) : null,
    conn.pill, langSwitch(renderShell));
  bar.append(userMenu(bar));
  const tabs = NAV[role].length > 1 ? h('nav.tabs', NAV[role].map(item => h('a', {
    href: `#/${item}`, 'aria-current': item === route ? 'page' : undefined,
  }, icon(ICONS[item], { size: 17 }), t(`nav.${item}`)))) : null;

  clear(root, h('div.shell', bar, tabs, strip, main));
  const module = await VIEWS[route]();
  const ctx = {
    scenario,
    setTitle: text => { title.textContent = text; document.title = `${text} · Altyn Minut`; },
    fullBleed: () => main.classList.add('full'),
  };
  const dispose = module.mount(main, ctx);
  unmount = () => {
    conn.off();
    offStrip();
    dispose?.();
  };
}

async function start() {
  scenario ??= await get('/api/demo/scenario').catch(() => null);
  live.start();
  await renderShell();
}

on('signout', reason => {
  unmount?.();
  unmount = null;
  const notices = { revoked: t('login.revoked'), expired: t('login.expired'), mobile: t('login.mobile_only') };
  renderLogin(notices[reason]);
});
addEventListener('hashchange', () => { if (session.token) renderShell(); });

document.documentElement.lang = session.lang;
startTickers();
if (restore() && PANEL_ROLES.includes(session.actor?.role)) {
  // Check the stored token: it may have been revoked while the tab was closed.
  get('/api/session').then(info => {
    session.displayName = info.displayName;
    start();
  }).catch(() => signOut());
} else {
  renderLogin();
}
addEventListener('error', event => toast(event.message, 'error'));
