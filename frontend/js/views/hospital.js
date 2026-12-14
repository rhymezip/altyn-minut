import { get, live, on, post, session } from '../api.js';
import {
  callCard, cardHead, decisionSupport, emptyState, historyEntries, ic, medicalIdCard, news2Block, phaseOf, priorityBadge, sortCases,
  statusSteps, vitalsGrid,
} from '../components.js';
import { busy, clear, duration, h, sections, toast } from '../dom.js';
import { t } from '../i18n.js';

const CAPABILITIES = ['cardiology', 'stroke', 'trauma', 'pediatrics', 'maternity', 'icu', 'general'];
const CAPABILITY_ICON = { cardiology: 'heart-pulse', stroke: 'brain', trauma: 'activity', pediatrics: 'baby', maternity: 'hand-heart', icu: 'gauge', general: 'stethoscope' };
const LOADS = ['normal', 'busy', 'full'];

/** Emergency department: pre-alerts for this hospital only (never the caller's location) and its capability board. */
export function mount(main, ctx) {
  ctx.setTitle(t('shell.sub.hospital'));
  ctx.fullBleed();
  let cases = live.cases;
  let selectedId = null;
  let primed = live.state === 'online';
  let me = null;

  const queueList = h('div.queue-list');
  const detail = h('section.detail');
  const board = h('div.card.stack');
  const renderQueueSections = sections(queueList);
  const renderDetailSections = sections(detail);
  clear(main, h('div.ops', { style: { gridTemplateColumns: '320px minmax(0, 1fr) 360px' } },
    h('section.queue', h('div.queue-head', h('h2', t('hospital.prealerts')), h('p.small.muted', t('hospital.prealerts_hint'))), queueList),
    detail,
    h('section.detail', board)));

  const selected = () => cases.find(item => item.id === selectedId);

  function renderBoard() {
    if (!me) {
      clear(board, h('p.muted', t('common.loading')));
      return;
    }
    const enabled = new Set(me.capabilities);
    clear(board,
      cardHead(t('hospital.capabilities'), 'hospital'),
      h('div', h('strong', me.label), h('p.small.muted', t('hospital.capabilities_hint'))),
      h('div.stack.tight', CAPABILITIES.map(capability => h('label.switch',
        h('input', {
          type: 'checkbox', checked: enabled.has(capability),
          onchange: event => busy(null, async () => {
            me = await post('/api/hospitals/me/capabilities', { capabilities: { [capability]: event.target.checked } });
            toast(t('hospital.capability_saved'), 'ok');
          }).finally(renderBoard),
        }),
        h('span.icon-circle', { style: { width: '32px', height: '32px', borderRadius: '10px' } }, ic(CAPABILITY_ICON[capability], 16)),
        t(`capability.${capability}`)))),
      h('label.field', t('hospital.load'), h('select', {
        onchange: event => busy(null, async () => {
          me = await post('/api/hospitals/me/capabilities', { load: event.target.value });
          toast(t('hospital.capability_saved'), 'ok');
        }).finally(renderBoard),
      }, LOADS.map(load => h('option', { value: load, selected: me.load === load }, t(`load.${load}`))))),
      h('p.tiny.muted', t('hospital.routing_note')));
  }

  function renderQueue() {
    const shown = sortCases(cases);
    if (shown.length === 0) {
      renderQueueSections([['empty', [session.lang], () => h('div.queue-empty', h('div.icon-circle.blue', ic('hospital', 26)),
        h('strong', t('hospital.no_prealerts')), h('span.small', t('hospital.no_prealerts_hint')))]]);
      return;
    }
    renderQueueSections(shown.map(item => [item.id, [item.id === selectedId, item.status, item.priority, item.updatedAt, session.lang],
      () => callCard(item, { selected: item.id === selectedId, onSelect: () => { selectedId = item.id; render(); } })]));
  }

  function renderDetail() {
    const item = selected();
    if (!item) {
      renderDetailSections([['empty', [session.lang], () => emptyState(t('hospital.select'), 'hospital')]]);
      return;
    }
    const ready = item.status === 'ready' || item.status === 'closed';
    renderDetailSections([
      ['hero', [item.id, item.priority, item.category, item.suspectedArrest, item.hospitalEtaMinutes, item.readinessLabels, phaseOf(item), session.lang], () => h('div.ready-hero',
        h('div.row', priorityBadge(item.priority), h('h2', { style: { color: '#fff' } }, t(`category.${item.category}`)),
          item.suspectedArrest ? h('span.chip.red', ic('heart-pulse', 14), t('badge.arrest')) : null),
        h('div.row.between',
          h('div',
            h('div.lbl', phaseOf(item) === 'transporting' ? t('hospital.transport_title')
              : phaseOf(item) === 'on_scene' ? t('hospital.waiting_transport') : t('hospital.en_route_to_patient')),
            h('div.eta', item.hospitalEtaMinutes?.seconds !== undefined
              ? h('span', { dataset: { countdown: String(Date.now() + item.hospitalEtaMinutes.seconds * 1000) } }, duration(item.hospitalEtaMinutes.seconds))
              : item.hospitalEtaMinutes ? `${item.hospitalEtaMinutes.minutes} min` : '—'),
            h('div.lbl', t('label.estimate'))),
          h('div', { style: { textAlign: 'right' } }, h('div.lbl', t('hospital.readiness')),
            h('div.row', { style: { justifyContent: 'flex-end', marginTop: '6px' } }, (item.readinessLabels ?? []).map(label => h('span.chip.brand', label))))))],
      ['ready', [item.id, ready, session.lang], () => (ready ? h('div.ready-done', ic('circle-check', 22), t('hospital.ready_done')) : h('button.btn.ok.huge.block', {
        type: 'button',
        onclick: e => busy(e.currentTarget, async () => {
          await post(`/api/cases/${item.id}/ready`);
          toast(t('hospital.ready_sent'), 'ok');
        }),
      }, ic('check', 24), t('hospital.ready_button')))],
      ['steps', [item.status, item.phase, session.lang], () => h('div.card', statusSteps(item))],
      ['vitals', [item.id, item.vitals, session.lang], () => h('div.card.stack', cardHead(t('medic.vitals'), 'heart-pulse',
        item.vitals ? h('span.tiny.muted', new Date(item.vitals.updatedAt).toLocaleTimeString()) : null),
      item.vitals ? [news2Block(item.vitals.news2), vitalsGrid(item.vitals)] : h('p.muted.small', t('hospital.no_vitals')))],
      item.medicalId && ['medid', [item.id, item.medicalId, session.lang], () => medicalIdCard(item.medicalId)],
      item.history && ['history', [item.id, item.history, session.lang], () => h('div.card.stack', cardHead(t('history.title'), 'file-text'), historyEntries(item.history))],
      ['foot', [session.lang], () => h('div.stack.tight', decisionSupport(), h('p.tiny.muted', t('hospital.privacy')))],
    ]);
  }

  function render() {
    renderQueue();
    renderDetail();
  }

  const phases = new Map(cases.map(item => [item.id, phaseOf(item)]));
  const offCases = on('cases', next => {
    const before = new Set(cases.map(item => item.id));
    for (const item of next) {
      const phase = phaseOf(item);
      if (phase === 'transporting' && phases.get(item.id) !== 'transporting' && phases.has(item.id)) {
        toast(t('hospital.transport_toast', { min: item.hospitalEtaMinutes?.minutes ?? '—' }), 'error', 8000);
        try { navigator.vibrate?.([300, 120, 300]); } catch { /* optional */ }
        selectedId = item.id;
      }
      phases.set(item.id, phase);
    }
    const announce = primed;
    primed = true;
    cases = next;
    const incoming = announce ? next.find(item => !before.has(item.id) && item.status !== 'closed') : undefined;
    if (incoming) {
      toast(`${t('hospital.incoming')} · ${t(`priority.${incoming.priority}`)}`, 'error', 6000);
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
