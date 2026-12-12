import { get } from '../api.js';
import { clear, h } from '../dom.js';
import { t } from '../i18n.js';
import { createMap } from '../map.js';

/** Pre-positioning suggestion: where free brigades could wait, from synthetic past demand by district and hour. */
export function mount(main, ctx) {
  ctx.setTitle(t('nav.prepositioning'));
  let hour = new Date().getHours();
  const slider = h('input', { type: 'range', min: 0, max: 23, value: String(hour), style: { width: '260px' } });
  const hourLabel = h('strong.timer');
  const list = h('div.stack.tight');
  const demand = h('div.bars');
  const note = h('div');
  const mapEl = h('div.map');
  clear(main, h('div.stack',
    h('div.card', h('div.row.between',
      h('div.stack.tight', h('h3', t('prepos.title')), h('p.small.muted', t('prepos.subtitle'))),
      h('div.row', h('span.muted', t('prepos.hour')), slider, hourLabel,
        ctx.scenario?.prepositioning ? h('button.btn.small', { type: 'button', onclick: () => { slider.value = String(ctx.scenario.prepositioning.suggestedHour); change(); } }, t('prepos.demo_hour')) : null))),
    h('div.grid', { style: { gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr)' } },
      h('div.card.flush', h('div.map-wrap', { style: { height: '480px', borderRadius: 'var(--radius)', overflow: 'hidden' } }, mapEl)),
      h('div.stack',
        h('div.card', h('div.card-head', h('h3', t('prepos.suggestions'))), list),
        h('div.card', h('div.card-head', h('h3', t('prepos.demand'))), demand),
        note))));
  const view = createMap(mapEl, ctx.scenario?.map ?? {});
  view.invalidate();

  async function load() {
    hourLabel.textContent = `${String(hour).padStart(2, '0')}:00`;
    let data;
    try {
      data = await get(`/api/prepositioning?hour=${hour}`);
    } catch (error) {
      clear(list, h('div.notice.danger', error.message));
      return;
    }
    view.clear('districts');
    view.clear('moves');
    const max = Math.max(0.01, ...data.demand.map(item => item.expectedCallsPerHour));
    for (const district of data.demand) {
      const at = [district.centroid.lat, district.centroid.lng];
      view.circle('districts', at, data.coverageKm * 1000, {
        color: district.covered ? '#23915a' : '#d32f3f', fillColor: district.covered ? '#23915a' : '#d32f3f',
        fillOpacity: 0.05 + 0.25 * (district.expectedCallsPerHour / max),
      }).bindTooltip(`${district.name} · ${district.expectedCallsPerHour.toLocaleString()} / h`);
    }
    for (const move of data.suggestions) {
      view.line('moves', [[move.from.lat, move.from.lng], [move.to.lat, move.to.lng]], { color: '#c8932a', dashArray: '8 6', weight: 4 });
      view.marker('moves-mk', move.brigadeId, [move.to.lat, move.to.lng], { cls: 'brigade', text: move.brigadeId.split('-')[1], size: 22, label: move.brigadeLabel });
    }
    view.keepOnly('moves-mk', data.suggestions.map(item => item.brigadeId));
    clear(list, data.suggestions.length === 0 ? h('p.muted', t('prepos.none'))
      : data.suggestions.map(move => h('div.option', h('strong', `${move.brigadeLabel} → ${move.districtName}`),
        h('span.badge.outline', `${move.estimatedMinutes ?? '—'} min`), h('div.reason', move.reason))));
    clear(demand, data.demand.map(item => h('div.bar', h('span', item.name),
      h('div.track', h('div.fill', { style: { width: `${(item.expectedCallsPerHour / max) * 100}%`, background: item.covered ? 'var(--p3)' : 'var(--p1)' } })),
      h('span.num', item.expectedCallsPerHour.toLocaleString()))));
    clear(note, h('div.notice.gold', data.label), h('p.decision-support', data.note));
  }

  function change() {
    hour = Number(slider.value);
    void load();
  }
  slider.addEventListener('input', change);
  void load();
  return () => view.map.remove();
}
