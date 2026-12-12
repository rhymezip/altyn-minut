import { get, on } from '../api.js';
import { clear, clock, h } from '../dom.js';
import { t } from '../i18n.js';
import { createMap } from '../map.js';

/** Admin dashboard: headline numbers, live operations map and recent activity. Refreshes on every live snapshot. */
export function mount(main, ctx) {
  ctx.setTitle(t('nav.overview'));
  const kpis = h('div.grid.cols-4');
  const activity = h('div.stack.tight');
  const mapEl = h('div.map');
  const statusBars = h('div.bars');
  const volunteerBox = h('div.stack.tight');
  clear(main, h('div.stack',
    kpis,
    h('div.grid', { style: { gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)' } },
      h('div.card.flush', h('div.map-wrap', { style: { height: '420px', borderRadius: 'var(--radius)', overflow: 'hidden' } }, mapEl)),
      h('div.stack',
        h('div.card', h('div.card-head', h('h3', t('overview.by_status'))), statusBars),
        h('div.card', h('div.card-head', h('h3', t('overview.volunteers'))), volunteerBox))),
    h('div.card', h('div.card-head', h('h3', t('overview.activity')), h('a.small', { href: '#/audit' }, t('overview.full_audit'))), activity)));

  const view = createMap(mapEl, ctx.scenario?.map ?? {});
  view.invalidate();

  function kpi(label, value, sub, tone = '') {
    return h(`div.card.kpi${tone ? `.${tone}` : ''}`, h('span.label', label), h('span.value', value), sub ? h('span.sub', sub) : null);
  }

  async function refresh() {
    let overview;
    let analytics;
    let layers;
    try {
      [overview, analytics, layers] = await Promise.all([get('/api/admin/overview'), get('/api/analytics'), get('/api/map/layers')]);
    } catch (error) {
      clear(kpis, h('div.notice.danger', error.message));
      return;
    }
    const cpr = analytics.cprBeforeAmbulance;
    const median = analytics.intervals.callToDispatch.medianSeconds;
    clear(kpis,
      kpi(t('overview.active_calls'), String(overview.cases.active), t('overview.p1_active', { n: overview.cases.activeByPriority.P1 ?? 0 }), overview.cases.activeByPriority.P1 ? 'red' : ''),
      kpi(t('overview.brigades_free'), `${overview.brigades.total - overview.brigades.busy}/${overview.brigades.total}`, t('overview.brigades_busy', { n: overview.brigades.busy })),
      kpi(t('overview.cpr_before'), cpr.percent === null ? '—' : `${cpr.percent}%`, t('overview.cpr_before_sub', { n: cpr.withCprBeforeAmbulance, total: cpr.suspectedArrests }), 'gold'),
      kpi(t('overview.call_to_dispatch'), median === null ? '—' : `${Math.round(median)} s`, t('overview.median')));
    const statuses = ['open', 'dispatched', 'pre_alerted', 'ready', 'closed'];
    const max = Math.max(1, ...statuses.map(item => overview.cases.byStatus[item] ?? 0));
    clear(statusBars, statuses.map(item => h('div.bar', h('span', t(`status.${item}`)),
      h('div.track', h('div.fill', { style: { width: `${((overview.cases.byStatus[item] ?? 0) / max) * 100}%` } })),
      h('span.num', String(overview.cases.byStatus[item] ?? 0)))));
    const v = overview.volunteers;
    clear(volunteerBox,
      h('div.row', h('span.badge.green', `${v.eligible} ${t('volunteer.state.eligible')}`), h('span.badge.gold', `${v.onCase} ${t('volunteer.state.on_case')}`)),
      h('div.row', h('span.badge.amber', `${v.unverified} ${t('volunteer.state.unverified')}`), h('span.badge.red', `${v.certExpired} ${t('volunteer.state.cert_expired')}`)),
      h('p.small.muted', t('overview.connections', { n: overview.liveConnections.total })),
      h('a.btn.small', { href: '#/volunteers' }, t('overview.manage_volunteers')));
    clear(activity, overview.recentActivity.length === 0 ? h('p.muted.small', t('audit.empty'))
      : overview.recentActivity.map(entry => h('div.row.small', h('span.mono.faint', clock(entry.at)), h('strong', t(`action.${entry.action}`, {}, entry.action)),
        h('span.muted', entry.actorId), entry.caseId ? h('span.mono.faint', entry.caseId.slice(0, 8)) : null)));
    for (const brigade of layers.brigades) {
      view.marker('brigades', brigade.id, brigade.position, { cls: `brigade ${brigade.availability}`, text: brigade.id.split('-')[1], size: 22, label: `${brigade.label} · ${brigade.availabilityLabel}` });
    }
    for (const hospital of layers.hospitals) view.marker('hospitals', hospital.id, hospital.position, { cls: 'hospital', text: 'H', size: 24, label: `${hospital.label} · ${hospital.loadLabel}` });
    for (const aed of layers.aeds) view.marker('aeds', aed.id, aed.position, { cls: `aed${aed.openNow ? '' : ' closed'}`, text: 'AED', size: 22, label: `${aed.label} · ${aed.openLabel}` });
    for (const volunteer of layers.volunteers) view.marker('volunteers', volunteer.markerId, volunteer.position, { cls: `vol ${volunteer.status}`, size: 14, label: `${volunteer.label} · ${volunteer.statusLabel}` });
    view.keepOnly('volunteers', layers.volunteers.map(item => item.markerId));
  }

  let pending = null;
  const off = on('cases', () => {
    clearTimeout(pending);
    pending = setTimeout(refresh, 400);
  });
  const timer = setInterval(refresh, 15_000);
  void refresh();
  return () => {
    off();
    clearInterval(timer);
    clearTimeout(pending);
    view.map.remove();
  };
}
