import { get, on } from '../api.js';
import { clear, clock, h } from '../dom.js';
import { t } from '../i18n.js';
import { createMap } from '../map.js';
import { ic } from '../components.js';
import { stars } from './volunteers.js';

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
      h('div.map-card', { style: { height: '440px' } }, mapEl),
      h('div.stack',
        h('div.card', h('div.card-head', h('h3', ic('trophy', 18), t('rating.title')), h('a.small', { href: '#/volunteers' }, t('overview.manage_volunteers'))), statusBars),
        h('div.card', h('div.card-head', h('h3', t('overview.volunteers'))), volunteerBox))),
    h('div.card', h('div.card-head', h('h3', t('overview.activity'))), activity)));

  const view = createMap(mapEl, ctx.scenario?.map ?? {});
  view.invalidate();

  function kpi(label, value, sub, tone = '') {
    return h(`div.card.kpi${tone ? `.${tone}` : ''}`, h('span.label', label), h('span.value', value), sub ? h('span.sub', sub) : null);
  }

  async function refresh() {
    let overview;
    let analytics;
    let layers;
    let board;
    try {
      [overview, analytics, layers, board] = await Promise.all([get('/api/admin/overview'), get('/api/analytics'), get('/api/map/layers'), get('/api/volunteers/leaderboard')]);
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
    clear(statusBars, h('div.stack.tight', board.entries.slice(0, 5).map(entry => h('div.row.nowrap',
      h('strong.mono', { style: { width: '28px' } }, `#${entry.rank}`),
      h('div.grow', h('strong', entry.name), h('div', stars(entry.stars, 13))),
      h('div', { style: { textAlign: 'right' } }, h('strong', String(entry.points)), h('div.tiny.muted', t('rating.points')))))));
    const v = overview.volunteers;
    clear(volunteerBox,
      h('div.row', h('span.badge.green', `${v.eligible} ${t('volunteer.state.eligible')}`), h('span.badge.gold', `${v.onCase} ${t('volunteer.state.on_case')}`)),
      h('div.row', h('span.badge.amber', `${v.unverified} ${t('volunteer.state.unverified')}`), h('span.badge.red', `${v.certExpired} ${t('volunteer.state.cert_expired')}`)),
      h('p.small.muted', t('overview.connections', { n: overview.liveConnections.total })));
    clear(activity, overview.recentActivity.length === 0 ? h('p.muted.small', t('audit.empty'))
      : overview.recentActivity.map(entry => h('div.row.small', h('span.mono.faint', clock(entry.at)), h('strong', t(`action.${entry.action}`, {}, entry.action)),
        h('span.muted', entry.actorId), entry.caseId ? h('span.mono.faint', entry.caseId.slice(0, 8)) : null)));
    for (const brigade of layers.brigades) {
      view.marker('brigades', brigade.id, brigade.position, { kind: 'brigade', cls: `brigade ${brigade.availability}`, text: brigade.id.split('-')[1], label: `${brigade.label} · ${brigade.availabilityLabel}` });
    }
    for (const hospital of layers.hospitals) view.marker('hospitals', hospital.id, hospital.position, { kind: 'hospital', label: `${hospital.label} · ${hospital.loadLabel}` });
    for (const aed of layers.aeds) view.marker('aeds', aed.id, aed.position, { kind: 'aedPoint', cls: `aed${aed.openNow ? '' : ' closed'}`, label: `${aed.label} · ${aed.openLabel}` });
    for (const volunteer of layers.volunteers) view.marker('volunteers', volunteer.markerId, volunteer.position, { kind: 'volunteer', cls: `vol ${volunteer.status}`, label: `${volunteer.label} · ${volunteer.statusLabel}` });
    view.keepOnly('volunteers', layers.volunteers.map(item => item.markerId));
  }

  // A running simulation sends a snapshot every second: refresh at most every few seconds.
  let pending = null;
  const off = on('cases', () => {
    if (pending) return;
    pending = setTimeout(() => { pending = null; void refresh(); }, 2500);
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
