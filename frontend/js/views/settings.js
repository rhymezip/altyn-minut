import { get, live, post } from '../api.js';
import { busy, clear, dialog, h, toast } from '../dom.js';
import { t } from '../i18n.js';

/** Super admin: runtime settings, Android SMS gateway status, demo controls (reset between rehearsals). */
export function mount(main, ctx) {
  ctx.setTitle(t('nav.settings'));
  const settingsBox = h('div.stack');
  const gatewayBox = h('div.stack');
  const demoBox = h('div.stack');
  clear(main, h('div.grid.cols-2',
    h('div.stack', h('div.card', h('div.card-head', h('h3', t('settings.runtime'))), settingsBox),
      h('div.card', h('div.card-head', h('h3', t('settings.demo'))), demoBox)),
    h('div.card', h('div.card-head', h('h3', t('settings.gateway'))), gatewayBox)));

  async function loadSettings() {
    let settings;
    try {
      settings = await get('/api/admin/settings');
    } catch (error) {
      clear(settingsBox, h('div.notice.danger', error.message));
      return;
    }
    const toggle = key => h('label.switch', h('input', {
      type: 'checkbox', checked: settings[key], disabled: settings.locked[key],
      onchange: e => busy(null, async () => {
        await post('/api/admin/settings', { [key]: e.target.checked });
        toast(t('settings.saved'), 'ok');
      }).finally(loadSettings),
    }), h('span', t(`settings.${key}`)), settings.locked[key] ? h('span.badge.outline', t('settings.locked')) : null);
    const number = h('input', { type: 'text', value: settings.smsNumber, pattern: '\\+?[0-9]{2,15}', style: { width: '160px' } });
    clear(settingsBox,
      toggle('simulationEnabled'),
      toggle('demoResetEnabled'),
      h('label.field', t('settings.sms_number'), h('div.row', number, h('button.btn.small', {
        type: 'button',
        onclick: e => busy(e.currentTarget, async () => {
          await post('/api/admin/settings', { smsNumber: number.value.trim() });
          toast(t('settings.saved'), 'ok');
        }),
      }, t('common.save')))),
      h('p.small.muted', t('settings.sms_number_hint')));
  }

  async function loadGateway() {
    clear(gatewayBox, h('p.muted', t('common.loading')));
    let status;
    try {
      status = await get('/api/admin/sms-gateway');
    } catch (error) {
      clear(gatewayBox, h('div.notice.danger', error.message));
      return;
    }
    const url = `${location.protocol}//${location.host}${status.webhookPath}?secret=…`;
    clear(gatewayBox,
      h('p.small.muted', t('settings.gateway_intro')),
      status.configured
        ? h(`div.notice${status.reachable ? '.ok' : '.danger'}`, status.reachable ? t('settings.gateway_ok', { ms: status.latencyMs }) : t('settings.gateway_down'))
        : h('div.notice.gold', t('settings.gateway_off')),
      h('dl.kv',
        h('dt', t('settings.webhook')), h('dd.mono', url),
        h('dt', t('settings.webhook_secret')), h('dd', status.webhookSecretSet ? h('span.badge.green', t('settings.set')) : h('span.badge.red', t('settings.not_set')))),
      h('details', h('summary', t('settings.gateway_steps')), h('ol.small', ['1', '2', '3', '4', '5'].map(step => h('li', t(`settings.gateway_step${step}`))))),
      h('button.btn.small', { type: 'button', onclick: loadGateway }, `↻ ${t('common.refresh')}`));
  }

  function renderDemo() {
    clear(demoBox,
      h('p.small.muted', t('settings.reset_text')),
      h('button.btn.danger', {
        type: 'button',
        onclick: async () => {
          const ok = await dialog({ title: t('settings.reset_title'), body: h('p', t('settings.reset_confirm', { n: live.cases.length })), confirm: t('settings.reset'), cancel: t('common.cancel'), danger: true });
          if (ok) await busy(null, async () => {
            await post('/api/demo/reset');
            toast(t('settings.reset_done'), 'ok');
          });
        },
      }, t('settings.reset')),
      h('p.small.faint', t('settings.scenario_hint', { speed: ctx.scenario?.simulation?.recommendedSpeed ?? 3 })));
  }

  void loadSettings();
  void loadGateway();
  renderDemo();
  return undefined;
}
