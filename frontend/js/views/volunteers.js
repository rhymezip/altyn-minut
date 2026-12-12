import { get, on, post } from '../api.js';
import { busy, clear, h, toast } from '../dom.js';
import { t } from '../i18n.js';

const STATE_TONE = { eligible: 'green', on_case: 'gold', unverified: 'amber', cert_expired: 'red', unavailable: 'outline', disabled: 'outline' };

/** Volunteer register: verification, CPR certificate expiry and availability decide who is alerted (800 m, max 4). */
export function mount(main, ctx) {
  ctx.setTitle(t('nav.volunteers'));
  const summary = h('div.grid.cols-4');
  const tbody = h('tbody');
  const search = h('input', { type: 'search', placeholder: t('volunteers.search'), oninput: () => render() });
  let data = null;
  clear(main, h('div.stack',
    h('div.notice', t('volunteers.rule')),
    summary,
    h('div.card.flush',
      h('div.row.between', { style: { padding: '14px 16px' } }, h('h3', t('volunteers.register')), search),
      h('div.table-wrap', h('table.data',
        h('thead', h('tr', [t('volunteers.col.id'), t('volunteers.col.state'), t('volunteers.col.verified'), t('volunteers.col.available'),
          t('volunteers.col.cert'), t('volunteers.col.calls'), t('volunteers.col.case')].map(text => h('th', text)))),
        tbody)))));

  async function update(id, patch, control) {
    await busy(control, async () => {
      await post(`/api/admin/volunteers/${id}`, patch);
      toast(t('volunteers.saved', { id }), 'ok');
      await load();
    });
  }

  function render() {
    if (!data) return;
    const s = data.summary;
    clear(summary,
      h('div.card.kpi', h('span.label', t('volunteers.total')), h('span.value', String(s.total))),
      h('div.card.kpi', h('span.label', t('volunteer.state.eligible')), h('span.value', { style: { color: 'var(--ok)' } }, String(s.eligible))),
      h('div.card.kpi.gold', h('span.label', t('volunteer.state.on_case')), h('span.value', String(s.onCase))),
      h('div.card.kpi.red', h('span.label', t('volunteers.needs_attention')), h('span.value', String(s.unverified + s.certExpired)),
        h('span.sub', `${s.unverified} ${t('volunteer.state.unverified')} · ${s.certExpired} ${t('volunteer.state.cert_expired')}`)));
    const query = search.value.trim().toLowerCase();
    clear(tbody, data.volunteers.filter(item => !query || item.id.includes(query)).map(item => {
      const cert = h('input', { type: 'date', value: item.certExpires, 'aria-invalid': String(!item.certValid), style: { width: '150px' } });
      return h('tr',
        h('td', h('strong', item.id)),
        h('td', h(`span.badge.${STATE_TONE[item.state] ?? 'outline'}`, item.stateLabel)),
        h('td', h('label.switch', h('input', { type: 'checkbox', checked: item.verified, 'aria-label': t('volunteers.col.verified'), onchange: e => update(item.id, { verified: e.target.checked }, null) }))),
        h('td', h('label.switch', h('input', { type: 'checkbox', checked: item.available, 'aria-label': t('volunteers.col.available'), onchange: e => update(item.id, { available: e.target.checked }, null) }))),
        h('td', h('div.row.tight', cert, h('button.btn.small', {
          type: 'button',
          onclick: e => (cert.value && cert.value !== item.certExpires ? update(item.id, { certExpires: cert.value }, e.currentTarget) : undefined),
        }, t('common.save')))),
        h('td.num', `${item.stats.completed}/${item.stats.accepted}`),
        h('td', item.caseId ? h('span.badge.gold', `${t(`assignment.${item.assignment}`)} · ${item.caseId.slice(0, 8)}`) : h('span.faint', '—')));
    }));
  }

  async function load() {
    try {
      data = await get('/api/admin/volunteers');
      render();
    } catch (error) {
      clear(summary, h('div.notice.danger', error.message));
    }
  }

  const off = on('cases', () => void load());
  void load();
  return off;
}
