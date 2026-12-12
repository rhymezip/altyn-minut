import { get, post, session } from '../api.js';
import { busy, clear, dateTime, dialog, h, toast } from '../dom.js';
import { t } from '../i18n.js';

/** Super admin: accounts, own PINs (scrypt, never shown), disable/enable. A PIN change or disable revokes the JWTs. */
export function mount(main, ctx) {
  ctx.setTitle(t('nav.accounts'));
  const tbody = h('tbody');
  const roleFilter = h('select', { onchange: () => render() }, h('option', { value: '' }, t('accounts.all_roles')));
  let data = null;

  const id = h('input', { type: 'text', required: true, pattern: '[a-z][a-z0-9-]{2,31}', placeholder: 'dispatcher-2', spellcheck: 'false' });
  const role = h('select');
  const name = h('input', { type: 'text', maxlength: 60, placeholder: t('accounts.name_placeholder') });
  const pin = h('input', { type: 'password', required: true, pattern: '[0-9]{4,12}', inputmode: 'numeric', placeholder: '••••••' });
  const create = h('button.btn.gold', { type: 'submit' }, t('accounts.create'));
  const form = h('form.stack', {
    onsubmit: event => {
      event.preventDefault();
      busy(create, async () => {
        await post('/api/admin/accounts', { id: id.value.trim(), role: role.value, pin: pin.value, ...(name.value.trim() ? { displayName: name.value.trim() } : {}) });
        toast(t('accounts.created', { id: id.value.trim() }), 'ok');
        form.reset();
        await load();
      });
    },
  },
  h('div.form-grid', h('label.field', t('accounts.id'), id), h('label.field', t('accounts.role'), role), h('label.field', t('accounts.name'), name), h('label.field', t('accounts.pin'), pin)),
  h('p.small.muted', t('accounts.pin_hint')),
  h('div.row', create));

  clear(main, h('div.stack',
    h('div.card', h('div.card-head', h('h3', t('accounts.new'))), form),
    h('div.card.flush',
      h('div.row.between', { style: { padding: '14px 16px' } }, h('div.stack.tight', h('h3', t('accounts.list')), h('p.small.muted', t('accounts.list_hint'))), roleFilter),
      h('div.table-wrap', h('table.data',
        h('thead', h('tr', [t('accounts.id'), t('accounts.name'), t('accounts.role'), t('accounts.phone'), t('accounts.pin'), t('accounts.connections'), t('accounts.status'), ''].map(text => h('th', text)))),
        tbody)))));

  async function changePin(account) {
    const input = h('input', { type: 'password', required: true, pattern: '[0-9]{4,12}', inputmode: 'numeric' });
    const value = await dialog({
      title: t('accounts.change_pin', { id: account.id }), confirm: t('common.save'), cancel: t('common.cancel'),
      body: h('div.stack', h('label.field', t('accounts.new_pin'), input), h('p.small.muted', t('accounts.revoke_note'))),
      read: () => (/^[0-9]{4,12}$/.test(input.value) ? input.value : (input.setAttribute('aria-invalid', 'true'), undefined)),
    });
    if (value) await busy(null, async () => {
      await post(`/api/admin/accounts/${account.id}`, { pin: value });
      toast(t('accounts.pin_changed'), 'ok');
      await load();
    });
  }

  async function setPhone(account) {
    const input = h('input', { type: 'tel', value: account.phone ?? '', placeholder: '+993 6X XX XX XX' });
    const value = await dialog({
      title: t('accounts.phone_title', { id: account.id }), confirm: t('common.save'), cancel: t('common.cancel'),
      body: h('div.stack', h('label.field', t('accounts.phone'), input), h('p.small.muted', t('accounts.phone_hint'))),
      read: () => input.value.trim(),
    });
    if (value !== null) await busy(null, async () => {
      await post(`/api/admin/accounts/${account.id}`, { phone: value || null });
      toast(t('accounts.phone_saved'), 'ok');
      await load();
    });
  }

  async function rename(account) {
    const input = h('input', { type: 'text', maxlength: 60, value: account.displayName ?? '' });
    const value = await dialog({
      title: t('accounts.rename'), confirm: t('common.save'), cancel: t('common.cancel'),
      body: h('label.field', t('accounts.name'), input), read: () => input.value.trim(),
    });
    if (value !== null) await busy(null, async () => {
      await post(`/api/admin/accounts/${account.id}`, { displayName: value || null });
      await load();
    });
  }

  async function toggle(account) {
    if (!account.disabled) {
      const ok = await dialog({
        title: t('accounts.disable_title', { id: account.id }), confirm: t('accounts.disable'), cancel: t('common.cancel'), danger: true,
        body: h('p', t('accounts.disable_text')),
      });
      if (!ok) return;
    }
    await busy(null, async () => {
      await post(`/api/admin/accounts/${account.id}`, { disabled: !account.disabled });
      toast(account.disabled ? t('accounts.enabled') : t('accounts.disabled_toast'), 'ok');
      await load();
    });
  }

  function render() {
    if (!data) return;
    const filterValue = roleFilter.value;
    clear(tbody, data.accounts.filter(account => !filterValue || account.role === filterValue).map(account => h('tr',
      h('td', h('strong', account.id), account.id === session.actor.id ? h('span.badge.gold', { style: { marginLeft: '6px' } }, t('accounts.you')) : null),
      h('td', account.displayName ?? h('span.faint', '—')),
      h('td', account.roleLabel),
      h('td.mono', account.phone ?? h('span.faint', '—')),
      h('td', account.ownPin ? h('span.badge.green', t('accounts.own_pin')) : h('span.badge.amber', t('accounts.demo_pin'))),
      h('td.num', String(account.liveConnections)),
      h('td', account.disabled ? h('span.badge.red', t('accounts.disabled')) : h('span.badge.green', t('accounts.active')),
        !account.fixture && account.createdAt ? h('div.small.faint', dateTime(account.createdAt)) : null),
      h('td', account.id === 'sms-inbox' ? h('span.small.faint', t('accounts.system')) : h('div.row.tight',
        h('button.btn.small', { type: 'button', onclick: () => changePin(account) }, t('accounts.pin_button')),
        h('button.btn.small', { type: 'button', onclick: () => rename(account) }, t('accounts.rename')),
        h('button.btn.small', { type: 'button', onclick: () => setPhone(account) }, t('accounts.phone_button')),
        account.id === session.actor.id ? null : h(`button.btn.small${account.disabled ? '.ok' : '.danger'}`, { type: 'button', onclick: () => toggle(account) },
          account.disabled ? t('accounts.enable') : t('accounts.disable')))))));
  }

  async function load() {
    try {
      data = await get('/api/admin/accounts');
      if (role.options.length === 0) {
        clear(role, data.creatableRoles.map(item => h('option', { value: item }, data.roles.find(entry => entry.role === item)?.label ?? item)));
        roleFilter.append(...data.roles.map(item => h('option', { value: item.role }, item.label)));
      }
      render();
    } catch (error) {
      clear(tbody, h('tr', h('td', { colspan: 8 }, h('div.notice.danger', error.message))));
    }
  }
  void load();
  return undefined;
}
