import { get, on } from '../api.js';
import { clear, duration, h, svg } from '../dom.js';
import { t } from '../i18n.js';

/** Management analytics (concept "Management analytics"): response intervals, CPR before ambulance, demand. */
export function mount(main, ctx) {
  ctx.setTitle(t('nav.analytics'));
  const body = h('div.stack', h('p.muted', t('common.loading')));
  clear(main, body);

  function bars(map, keys, label, cls = () => '') {
    const max = Math.max(1, ...keys.map(key => map[key] ?? 0));
    return h('div.bars', keys.map(key => h('div.bar', h('span', label(key)),
      h('div.track', h(`div.fill${cls(key) ? `.${cls(key)}` : ''}`, { style: { width: `${((map[key] ?? 0) / max) * 100}%` } })),
      h('span.num', String(map[key] ?? 0)))));
  }

  function gauge(percent) {
    const r = 50;
    const c = 2 * Math.PI * r;
    const value = percent ?? 0;
    return h('div.gauge',
      svg('svg', { width: 120, height: 120, viewBox: '0 0 120 120' },
        svg('circle', { cx: 60, cy: 60, r, fill: 'none', stroke: '#edf0f4', 'stroke-width': 12 }),
        svg('circle', { cx: 60, cy: 60, r, fill: 'none', stroke: '#c8932a', 'stroke-width': 12, 'stroke-linecap': 'round', 'stroke-dasharray': `${(value / 100) * c} ${c}` })),
      h('div.center', h('strong', percent === null ? '—' : `${percent}%`)));
  }

  function hours(byHour) {
    const values = Array.from({ length: 24 }, (_, hour) => byHour[String(hour)] ?? 0);
    const max = Math.max(1, ...values);
    const now = new Date().getHours();
    return [h('div.hours', values.map((value, hour) => h(`div.h${hour === now ? '.now' : ''}`, { title: `${hour}:00 · ${value}`, style: { height: `${(value / max) * 100}%` } }))),
      h('div.hours-axis', values.map((_, hour) => h('span', hour % 3 === 0 ? String(hour) : '')))];
  }

  const interval = item => (item.medianSeconds === null ? '—' : duration(item.medianSeconds));

  async function refresh() {
    let data;
    try {
      data = await get('/api/analytics');
    } catch (error) {
      clear(body, h('div.notice.danger', error.message));
      return;
    }
    const cpr = data.cprBeforeAmbulance;
    clear(body,
      h('div.notice.gold', t('analytics.synthetic_note')),
      h('div.grid.cols-4',
        h('div.card.kpi', h('span.label', t('analytics.calls')), h('span.value', String(data.totals.cases)), h('span.sub', t('analytics.closed_cancelled', { closed: data.totals.closed, cancelled: data.totals.cancelled }))),
        h('div.card.kpi.red', h('span.label', t('analytics.arrests')), h('span.value', String(data.totals.suspectedArrests))),
        h('div.card.kpi', h('span.label', t('analytics.first_volunteer')), h('span.value', interval(data.volunteers.timeToFirstVolunteer)), h('span.sub', t('overview.median'))),
        h('div.card.kpi', h('span.label', t('analytics.time_to_aed')), h('span.value', interval(data.volunteers.timeToAed)), h('span.sub', t('overview.median')))),
      h('div.grid.cols-3',
        h('div.card', h('div.card-head', h('h3', t('analytics.cpr_before'))),
          h('div.row', gauge(cpr.percent), h('div.stack.tight', h('p', t('analytics.cpr_before_text', { n: cpr.withCprBeforeAmbulance, total: cpr.suspectedArrests })), h('p.small.muted', t('analytics.cpr_before_hint'))))),
        h('div.card', h('div.card-head', h('h3', t('analytics.intervals'))),
          h('table.data', h('tbody', ['callToDispatch', 'dispatchToArrival', 'arrivalToHandover', 'callToClose'].map(key => h('tr',
            h('td', t(`analytics.interval.${key}`)), h('td.num', interval(data.intervals[key])), h('td.num.faint', `n=${data.intervals[key].count}`)))))),
        h('div.card', h('div.card-head', h('h3', t('analytics.by_priority'))),
          bars(data.byPriority, ['P1', 'P2', 'P3'], key => t(`priority.${key}`), key => key))),
      h('div.grid.cols-2',
        h('div.card', h('div.card-head', h('h3', t('analytics.by_category'))), bars(data.byCategory, ['heart', 'trauma', 'child', 'pregnancy', 'other'], key => t(`category.${key}`))),
        h('div.card', h('div.card-head', h('h3', t('analytics.by_hour'))), hours(data.byHour))),
      h('div.card.flush', h('div.card-head', { style: { padding: '14px 16px 0' } }, h('h3', t('analytics.per_case'))),
        h('div.table-wrap', h('table.data',
          h('thead', h('tr', [t('analytics.col.case'), t('analytics.col.category'), t('analytics.col.priority'), t('analytics.col.status')].map(text => h('th', text)),
            [t('analytics.interval.callToDispatch'), t('analytics.first_volunteer'), t('analytics.time_to_aed')].map(text => h('th.num', text)),
            h('th', t('analytics.col.cpr')))),
          h('tbody', data.cases.length === 0 ? h('tr', h('td', { colspan: 8 }, h('span.muted', t('analytics.no_cases'))))
            : [...data.cases].reverse().map(item => h('tr',
              h('td.mono', item.caseId.slice(0, 8)), h('td', t(`category.${item.category}`)), h('td', h(`span.badge.${item.priority.toLowerCase()}`, item.priority)),
              h('td', item.cancelled ? t('badge.cancelled') : t(`status.${item.status}`)),
              h('td.num', duration(item.callToDispatchSeconds)), h('td.num', duration(item.timeToFirstVolunteerSeconds)), h('td.num', duration(item.timeToAedSeconds)),
              h('td', item.cprBeforeAmbulance === null ? '—' : item.cprBeforeAmbulance ? h('span.badge.green', '✓') : h('span.badge.red', '✗')))))))));
  }

  let pending = null;
  const off = on('cases', () => {
    clearTimeout(pending);
    pending = setTimeout(refresh, 600);
  });
  void refresh();
  return () => {
    off();
    clearTimeout(pending);
  };
}
