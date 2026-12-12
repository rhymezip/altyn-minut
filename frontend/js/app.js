import { get, LANGS, live, on, requestCode, restore, session, setLang, signIn, signInWithCode, signOut } from './api.js';
import { clear, h, startTickers, toast } from './dom.js';
import { t } from './i18n.js';

/** Roles that use this panel; patients, volunteers and drivers use the mobile app. */
const PANEL_ROLES = ['dispatcher', 'medic', 'hospital', 'admin', 'superadmin'];

const NAV = {
  dispatcher: ['calls', 'stage', 'prepositioning', 'analytics', 'audit'],
  medic: ['medic'],
  hospital: ['hospital'],
  admin: ['overview', 'calls', 'stage', 'analytics', 'volunteers', 'prepositioning', 'audit'],
  superadmin: ['overview', 'calls', 'stage', 'analytics', 'volunteers', 'prepositioning', 'audit', 'accounts', 'settings'],
};
const ICONS = {
  calls: '◉', stage: '▶', medic: '✚', hospital: 'H', overview: '▦', analytics: '▤', volunteers: '♥', prepositioning: '⌖',
  audit: '☰', accounts: '⚿', settings: '⚙',
};
const VIEWS = {
  calls: () => import('./views/dispatcher.js'),
  stage: () => import('./views/stage.js'),
  medic: () => import('./views/medic.js'),
  hospital: () => import('./views/hospital.js'),
  overview: () => import('./views/overview.js'),
  analytics: () => import('./views/analytics.js'),
  volunteers: () => import('./views/volunteers.js'),
  prepositioning: () => import('./views/prepositioning.js'),
  audit: () => import('./views/audit.js'),
  accounts: () => import('./views/accounts.js'),
  settings: () => import('./views/settings.js'),
};

const root = document.getElementById('app');
let unmount = null;
let scenario = null;

function langSwitch() {
  return h('div.lang-switch', { role: 'group', 'aria-label': t('common.language') },
    LANGS.map(lang => h('button', {
      type: 'button', 'aria-pressed': String(session.lang === lang),
      onclick: () => { setLang(lang); render(); },
    }, lang.toUpperCase())));
}

// ---- Login ---------------------------------------------------------------------------------------------------

const ACCOUNT_CHOICES = {
  dispatcher: ['dispatcher-1'],
  medic: ['medic-1', 'medic-2', 'medic-3', 'medic-4', 'medic-5'],
  hospital: ['hospital-1', 'hospital-2', 'hospital-3'],
  admin: ['admin-1'],
  superadmin: ['superadmin-1'],
};

function renderLogin(notice) {
  let role = 'dispatcher';
  const account = h('input', { type: 'text', value: 'dispatcher-1', autocomplete: 'username', spellcheck: 'false', required: true });
  const suggestions = h('datalist#account-ids');
  account.setAttribute('list', 'account-ids');
  const pin = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'current-password', required: true, placeholder: '••••' });
  const submit = h('button.btn.gold.big.block', { type: 'submit' }, t('login.submit'));
  const error = h('div.notice.danger.hidden');

  const pickers = PANEL_ROLES.map(item => h('button', {
    type: 'button', 'aria-pressed': String(item === role),
    onclick: () => {
      role = item;
      for (const btn of pickers) btn.setAttribute('aria-pressed', String(btn.dataset.role === role));
      account.value = ACCOUNT_CHOICES[role][0];
      clear(suggestions, ACCOUNT_CHOICES[role].map(id => h('option', { value: id })));
      pin.focus();
    },
    dataset: { role: item },
  }, h('strong', t(`role.${item}`)), h('span', t(`role.${item}.hint`))));
  clear(suggestions, ACCOUNT_CHOICES[role].map(id => h('option', { value: id })));

  async function finish(result) {
    if (!PANEL_ROLES.includes(result.actor.role)) {
      signOut('mobile');
      return;
    }
    start();
  }

  async function attempt(button, run, focusOnError) {
    error.classList.add('hidden');
    button.setAttribute('aria-busy', 'true');
    button.disabled = true;
    try {
      await run();
    } catch (problem) {
      clear(error, problem.message);
      error.classList.remove('hidden');
      focusOnError?.select();
    } finally {
      button.removeAttribute('aria-busy');
      button.disabled = false;
    }
  }

  const pinForm = h('form.stack', {
    onsubmit: event => {
      event.preventDefault();
      attempt(submit, async () => finish(await signIn(account.value.trim(), pin.value)), pin);
    },
  },
  h('div.role-picker', pickers),
  h('label.field', t('login.account'), account, suggestions),
  h('label.field', t('login.pin'), pin),
  submit,
  h('p.small.muted', t('login.demo_hint')));

  // Phone + one-time code. The code is printed in the backend's terminal, not sent by SMS (local demo).
  const phone = h('input', { type: 'tel', inputmode: 'tel', autocomplete: 'tel', placeholder: '+993 6X XX XX XX', required: true });
  const code = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9]{6}', maxlength: 6, placeholder: '••••••', style: { letterSpacing: '0.4em', fontSize: '20px', textAlign: 'center' } });
  const askButton = h('button.btn.primary.block', { type: 'submit' }, t('login.get_code'));
  const verifyButton = h('button.btn.gold.big.block', { type: 'button' }, t('login.submit'));
  const codeStep = h('div.stack.hidden',
    h('div.notice.gold', h('span.icon', '⌨'), h('span', t('login.code_in_terminal'))),
    h('label.field', t('login.code'), code),
    verifyButton,
    h('button.btn.ghost.small', { type: 'button', onclick: () => { codeStep.classList.add('hidden'); phone.focus(); } }, t('login.change_phone')));
  verifyButton.addEventListener('click', () => attempt(verifyButton, async () => finish(await signInWithCode(phone.value.trim(), code.value.trim())), code));
  code.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); verifyButton.click(); } });
  const phoneForm = h('form.stack.hidden', {
    onsubmit: event => {
      event.preventDefault();
      attempt(askButton, async () => {
        const sent = await requestCode(phone.value.trim());
        phone.value = sent.phone;
        codeStep.classList.remove('hidden');
        code.value = '';
        code.focus();
      }, phone);
    },
  },
  h('label.field', t('login.phone'), phone),
  askButton,
  codeStep,
  h('p.small.muted', t('login.phone_hint')));

  const modes = ['pin', 'phone'].map(mode => h('button', {
    type: 'button', role: 'tab', 'aria-selected': String(mode === 'pin'),
    onclick: () => {
      for (const tab of modes) tab.setAttribute('aria-selected', String(tab.dataset.mode === mode));
      pinForm.classList.toggle('hidden', mode !== 'pin');
      phoneForm.classList.toggle('hidden', mode !== 'phone');
      error.classList.add('hidden');
      (mode === 'pin' ? pin : phone).focus();
    },
    dataset: { mode },
  }, t(`login.mode.${mode}`)));
  const form = h('div.stack', h('div.tabs', { role: 'tablist', style: { marginBottom: 0 } }, modes), error, pinForm, phoneForm);

  const pulse = h('div');
  pulse.innerHTML = '<svg class="pulse-line" viewBox="0 0 420 64" aria-hidden="true"><path d="M0 34 H120 L138 34 L150 8 L166 58 L180 20 L192 34 H260 L272 30 L282 34 H420"/></svg>';

  clear(root, h('div.login',
    h('div.login-hero',
      h('div',
        h('div.brand', 'Altyn Minut'),
        h('h1', t('login.headline')),
        h('p.slogan', 'Ambulans gelýänçä hem kömek ýanyňda'),
        pulse.firstChild),
      h('p.fine', t('login.fine'))),
    h('div.login-panel',
      h('div.login-card',
        h('div.row.between', h('h2', t('login.title')), langSwitch()),
        h('p.muted.small', t('login.subtitle')),
        notice ? h('div.notice.gold', notice) : null,
        form))));
  pin.focus();
}

// ---- Shell ---------------------------------------------------------------------------------------------------

function currentRoute() {
  const allowed = NAV[session.actor.role];
  const hash = location.hash.replace(/^#\/?/, '');
  return allowed.includes(hash) ? hash : allowed[0];
}

async function renderShell() {
  const route = currentRoute();
  unmount?.();
  unmount = null;
  const conn = h('span.conn', t('conn.online'));
  const updateConn = state => {
    conn.className = `conn ${state === 'online' ? '' : state}`;
    conn.textContent = t(`conn.${state}`);
    banner.classList.toggle('hidden', state !== 'offline');
  };
  const banner = h('div.offline-banner.hidden', h('span', '⚠'), t('conn.offline_banner'));
  const title = h('h1');
  const main = h('main.main');
  const nav = NAV[session.actor.role].map(item => h('a.nav-item', {
    href: `#/${item}`, 'aria-current': item === route ? 'page' : undefined,
  }, h('span', { 'aria-hidden': 'true' }, ICONS[item]), h('span.label', t(`nav.${item}`))));

  clear(root, h('div.shell',
    h('aside.sidebar',
      h('div.brand', h('div.brand-mark', 'A'), h('div', h('strong', 'Altyn Minut'), h('span', t('shell.panel')))),
      h('div.nav-section', t(`role.${session.actor.role}`)),
      nav,
      h('div.spacer'),
      h('div.who',
        h('div', h('strong', session.displayName || session.actor.id), h('div.faint', `${session.actor.id} · ${t(`role.${session.actor.role}`)}`)),
        h('button.btn.small', { type: 'button', onclick: () => signOut('manual') }, t('shell.signout')))),
    h('header.topbar', title, h('span.badge.gold', t('label.synthetic')), h('div.spacer'), conn, langSwitch()),
    h('div', { style: { display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' } }, banner, main)));

  const off = on('live-state', updateConn);
  updateConn(live.state);
  const module = await VIEWS[route]();
  const ctx = {
    scenario,
    setTitle: text => { title.textContent = text; document.title = `${text} · Altyn Minut`; },
    fullBleed: () => main.classList.add('full'),
  };
  const dispose = module.mount(main, ctx);
  unmount = () => {
    off();
    dispose?.();
  };
}

async function start() {
  scenario ??= await get('/api/demo/scenario').catch(() => null);
  live.start();
  await renderShell();
}

function render() {
  if (session.token && session.actor) renderShell();
  else renderLogin();
}

on('signout', reason => {
  unmount?.();
  unmount = null;
  const notices = { revoked: t('login.revoked'), expired: t('login.expired'), mobile: t('login.mobile_only') };
  renderLogin(notices[reason]);
});
on('lang', () => { document.documentElement.lang = session.lang; });
addEventListener('hashchange', () => { if (session.token) renderShell(); });

document.documentElement.lang = session.lang;
startTickers();
if (restore() && PANEL_ROLES.includes(session.actor?.role)) {
  // Verify the stored token (it may have been revoked while the tab was closed).
  get('/api/session').then(info => {
    session.displayName = info.displayName;
    start();
  }).catch(() => {
    signOut();
  });
} else {
  renderLogin();
}
addEventListener('error', event => toast(event.message, 'error'));
