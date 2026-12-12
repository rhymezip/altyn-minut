import { get, live, on, post } from '../api.js';
import {
  callCard, emptyState, historyEntries, medicalIdCard, news2Block, priorityBadge, sortCases, statusSteps, vitalsGrid,
} from '../components.js';
import { busy, clear, h, keepScroll, toast } from '../dom.js';
import { t } from '../i18n.js';

const CAPABILITIES = ['cardiology', 'stroke', 'trauma', 'pediatrics', 'maternity', 'icu', 'general'];
const LOADS = ['normal', 'busy', 'full'];

/** Emergency department: pre-alerts for this hospital only (never the caller's location) and its capability board. */
export function mount(main, ctx) {
  ctx.setTitle(t('nav.hospital'));
  ctx.fullBleed();
  let cases = live.cases;
  let selectedId = null;
  // The first snapshot after opening the screen is the current state, not news.
  let primed = live.state === 'online';
  let me = null;

  const queueList = h('div.queue-list', { dataset: { scroll: 'queue' } });
  const detail = h('section', { style: { padding: '16px', overflow: 'auto' }, dataset: { scroll: 'detail' } });
  const board = h('div.stack');
  clear(main, h('div.ops',
    h('section.queue', h('div.queue-head', h('h3', t('hospital.prealerts')), h('p.small.muted', t('hospital.prealerts_hint'))), queueList),
    detail,
    h('section.detail', h('div.card', h('div.card-head', h('h3', t('hospital.capabilities'))), board))));

  const selected = () => cases.find(item => item.id === selectedId);

  function renderBoard() {
    if (!me) {
      clear(board, h('p.muted', t('common.loading')));
      return;
    }
    const enabled = new Set(me.capabilities);
    clear(board,
      h('h2', me.label),
      h('p.small.muted', t('hospital.capabilities_hint')),
      h('div.stack.tight', CAPABILITIES.map(capability => {
        const input = h('input', {
          type: 'checkbox', checked: enabled.has(capability),
          onchange: event => busy(null, async () => {
            me = await post('/api/hospitals/me/capabilities', { capabilities: { [capability]: event.target.checked } });
            toast(t('hospital.capability_saved'), 'ok');
            renderBoard();
          }).finally(() => renderBoard()),
        });
        return h('label.switch', input, t(`capability.${capability}`));
      })),
      h('label.field', t('hospital.load'), h('select', {
        onchange: event => busy(null, async () => {
          me = await post('/api/hospitals/me/capabilities', { load: event.target.value });
          toast(t('hospital.capability_saved'), 'ok');
        }).finally(() => renderBoard()),
      }, LOADS.map(load => h('option', { value: load, selected: me.load === load }, t(`load.${load}`))))),
      h('p.small.faint', t('hospital.routing_note')));
  }

  function renderQueue() {
    const shown = sortCases(cases);
    keepScroll(queueList, () => clear(queueList, shown.length === 0
      ? h('div.queue-empty', h('p', t('hospital.no_prealerts')), h('p.small.faint', t('hospital.no_prealerts_hint')))
      : shown.map(item => callCard(item, { selected: item.id === selectedId, onSelect: () => { selectedId = item.id; render(); } }))));
  }

  function renderDetail() {
    const item = selected();
    if (!item) {
      clear(detail, emptyState(t('hospital.select')));
      return;
    }
    const ready = item.status === 'ready' || item.status === 'closed';
    keepScroll(detail, () => clear(detail, h('div.stack',
      h('div.ready-hero',
        h('div.row', priorityBadge(item.priority), h('h2', { style: { color: '#fff' } }, t(`category.${item.category}`)), item.suspectedArrest ? h('span.badge.red', t('badge.arrest')) : null),
        h('div.row.between',
          h('div', h('div.small', { style: { color: '#9fb0c8' } }, t('hospital.eta')), h('div.eta', item.hospitalEtaMinutes ? `${item.hospitalEtaMinutes.minutes} min` : '—'),
            h('div.small', { style: { color: '#9fb0c8' } }, t('label.estimate'))),
          h('div', { style: { textAlign: 'right' } }, h('div.small', { style: { color: '#9fb0c8' } }, t('hospital.readiness')),
            h('div.row', { style: { justifyContent: 'flex-end' } }, (item.readinessLabels ?? []).map(label => h('span.badge.gold', label)))))),
      ready ? h('div.ready-done', `✓ ${t('hospital.ready_done')}`) : h('button.btn.ok.big.block', {
        type: 'button',
        onclick: e => busy(e.currentTarget, async () => {
          await post(`/api/cases/${item.id}/ready`);
          toast(t('hospital.ready_sent'), 'ok');
        }),
      }, t('hospital.ready_button')),
      statusSteps(item.status),
      h('div.card', h('div.card-head', h('h3', t('medic.vitals')), item.vitals ? h('span.small.muted', new Date(item.vitals.updatedAt).toLocaleTimeString()) : null),
        item.vitals ? [news2Block(item.vitals.news2), vitalsGrid(item.vitals)] : h('p.muted.small', t('hospital.no_vitals'))),
      item.medicalId ? medicalIdCard(item.medicalId) : null,
      item.history ? h('div.card', h('div.card-head', h('h3', t('history.title'))), historyEntries(item.history)) : null,
      h('p.decision-support', t('label.decision_support')),
      h('p.small.faint', t('hospital.privacy')))));
  }

  function render() {
    renderQueue();
    renderDetail();
  }

  const offCases = on('cases', next => {
    const before = new Set(cases.map(item => item.id));
    const announce = primed;
    primed = true;
    cases = next;
    const incoming = announce ? next.find(item => !before.has(item.id) && item.status !== 'closed') : undefined;
    if (incoming) {
      toast(`${t('hospital.incoming')} · ${t(`priority.${incoming.priority}`)}`, 'error');
      selectedId = incoming.id;
    }
    if (!selected()) selectedId = sortCases(cases).find(item => item.status !== 'closed')?.id ?? null;
    render();
  });
  get('/api/roster').then(result => {
    me = result.hospitals[0] ?? null;
    renderBoard();
  }).catch(error => clear(board, h('div.notice.danger', error.message)));
  renderBoard();
  if (!selected()) selectedId = sortCases(cases).find(item => item.status !== 'closed')?.id ?? null;
  render();
  return () => offCases();
}
