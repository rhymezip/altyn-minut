import { get, live, on, post, session } from '../api.js';
import {
  callCard, cardHead, caseBadges, decisionSupport, emptyState, ic, news2Block, priorityBadge, responderRows, responderSignature,
  sortCases, statusSteps, timeline,
} from '../components.js';
import { busy, clear, debounce, dialog, h, sections, since, toast } from '../dom.js';
import { t } from '../i18n.js';
import { createMap, drawCase } from '../map.js';

/**
 * Dispatcher console (read-only "Calls" for administration): live queue, map with routes and live ETA, one clear
 * next action per call (dispatch the recommended brigade, run the simulation, close), messages and clinical summary.
 * Only the sections whose data changed are rebuilt on each live snapshot.
 */
export function mount(main, ctx) {
  const role = session.actor.role;
  const canAct = role === 'dispatcher';
  const canSimulate = role === 'dispatcher' || role === 'superadmin';
  ctx.setTitle(canAct ? t('shell.sub.dispatcher') : t('calls.readonly_title'));
  ctx.fullBleed();

  let cases = live.cases;
  let selectedId = null;
  let filter = 'active';
  let presets = [];
  let layers = null;
  let primed = live.state === 'online';
  const known = new Set(cases.map(item => item.id));
  const fresh = new Set();
  const recommendations = new Map();
  const audits = new Map();
  const speeds = new Map();
  const markerCounts = new Map();

  const count = h('span.chip.red');
  const filterTabs = h('div.tabs', { style: { padding: 0 } });
  const queueList = h('div.queue-list');
  const mapEl = h('div.map');
  const detail = h('section.detail');
  const renderQueueSections = sections(queueList);
  const renderDetailSections = sections(detail);

  const legend = h('div.map-legend',
    [['var(--danger)', 'map.patient'], ['var(--ink)', 'map.ambulance'], ['var(--brand)', 'map.cpr'], ['var(--amber)', 'map.aed_runner']]
      .map(([color, key]) => h('div.item', h('span.dot', { style: { background: color } }), t(key))),
    h('div.tiny.muted', t('label.route_estimate')));
  const fitButton = h('button.btn.small', { type: 'button', title: t('calls.fit') }, ic('locate-fixed', 17));

  clear(main, h('div.ops',
    h('section.queue', h('div.queue-head', h('div.row.between', h('h2', t('calls.queue')), count), filterTabs), queueList),
    h('section.map-card', mapEl, legend, h('div.map-tools', fitButton)),
    detail));

  const view = createMap(mapEl, ctx.scenario?.map ?? {});
  view.invalidate();
  fitButton.addEventListener('click', () => {
    const item = selected();
    if (item) drawCase(view, item, { focus: true });
  });

  const beep = () => {
    try {
      const audio = new AudioContext();
      for (const [at, freq] of [[0, 880], [0.22, 1175]]) {
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.18, audio.currentTime + at);
        gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + at + 0.2);
        osc.connect(gain).connect(audio.destination);
        osc.start(audio.currentTime + at);
        osc.stop(audio.currentTime + at + 0.2);
      }
    } catch { /* sound is optional */ }
  };

  const selected = () => cases.find(item => item.id === selectedId);
  const card = (title, iconName, ...body) => h('div.card', cardHead(title, iconName), ...body);

  // ---- Queue ---------------------------------------------------------------------------------------------------

  function renderQueue() {
    count.textContent = String(cases.filter(item => item.status !== 'closed').length);
    clear(filterTabs, ['active', 'closed', 'all'].map(key => h('button', {
      type: 'button', 'aria-selected': String(filter === key), onclick: () => { filter = key; renderQueue(); },
    }, t(`calls.filter.${key}`))));
    const shown = sortCases(cases).filter(item => (filter === 'all' ? true : filter === 'active' ? item.status !== 'closed' : item.status === 'closed'));
    if (shown.length === 0) {
      renderQueueSections([['empty', [filter, session.lang], () => h('div.queue-empty', h('div.icon-circle', ic('radio', 26)),
        h('strong', t(filter === 'active' ? 'calls.empty_active' : 'calls.empty')), h('span.small', t('calls.empty_hint')))]]);
      return;
    }
    renderQueueSections(shown.map(item => [item.id,
      [item.id === selectedId, fresh.has(item.id), item.status, item.priority, item.category, item.updatedAt, item.suspectedArrest, item.source,
        item.cantSpeak, item.worsened, item.simulation?.running, item.cancelled, (item.volunteers ?? []).map(v => v.status), session.lang],
      () => callCard(item, { selected: item.id === selectedId, fresh: fresh.has(item.id), onSelect: () => select(item.id) })]));
  }

  function renderLayers() {
    if (!layers) return;
    for (const brigade of layers.brigades) {
      view.marker('brigades', brigade.id, brigade.position, {
        kind: 'brigade', cls: `brigade ${brigade.availability}`, text: brigade.id.split('-')[1],
        label: `${brigade.label} · ${brigade.profileLabel} · ${brigade.availabilityLabel}`,
      });
    }
    const standby = layers.volunteers.filter(item => item.status !== 'on_case');
    for (const volunteer of standby) {
      view.marker('volunteers', volunteer.markerId, volunteer.position, { kind: 'volunteer', cls: `vol ${volunteer.status}`, label: `${volunteer.label} · ${volunteer.statusLabel}` });
    }
    view.keepOnly('volunteers', standby.map(item => item.markerId));
  }

  // ---- Data ----------------------------------------------------------------------------------------------------

  async function loadRecommendation(item) {
    if (!canAct || !['open', 'dispatched'].includes(item.status)) return;
    const key = `${item.id}:${item.status}:${(item.brigadeIds ?? []).join(',')}:${session.lang}`;
    if (recommendations.get(item.id)?.key === key) return;
    recommendations.set(item.id, { key, loading: true });
    try {
      recommendations.set(item.id, { key, data: await get(`/api/cases/${item.id}/recommendation`) });
    } catch (error) {
      recommendations.set(item.id, { key, error: error.message });
    }
    if (item.id === selectedId) renderDetail();
  }

  const loadAudit = debounce(async id => {
    try {
      audits.set(id, (await get(`/api/audit?caseId=${id}`)).entries);
      if (id === selectedId) renderDetail();
    } catch { /* optional */ }
  }, 600);

  function select(id, { focus = true } = {}) {
    selectedId = id;
    fresh.delete(id);
    renderQueue();
    const item = selected();
    if (item) {
      drawCase(view, item, { aeds: layers?.aeds ?? [], hospitals: layers?.hospitals ?? [], focus });
      void loadRecommendation(item);
      loadAudit(id);
    }
    renderDetail();
  }

  // ---- Detail sections -----------------------------------------------------------------------------------------

  function renderDetail() {
    const item = selected();
    if (!item) {
      renderDetailSections([['empty', [session.lang], () => emptyState(t('calls.select'), 'radio', t('calls.select_hint'))]]);
      return;
    }
    const rec = recommendations.get(item.id);
    renderDetailSections([
      ['head', [item.id, item.status, item.priority, item.category, item.createdAt, item.triageReason, item.triage, caseBadges(item).length, item.simulation?.running, item.worsened, session.lang],
        () => header(item)],
      (item.priorityReviewSuggested || item.worsened) && ['alerts', [item.priorityReviewSuggested, item.worsenedAt, session.lang], () => alerts(item)],
      canAct && ['action', [item.id, item.status, item.brigadeIds, item.crewStatus, rec?.key, Boolean(rec?.data), rec?.error, item.simulation, speeds.get(item.id), Boolean(layers), session.lang],
        () => nextAction(item, rec)],
      !canAct && canSimulate && item.brigadeId && item.status !== 'closed' && ['sim', [item.id, item.simulation, session.lang], () => simulationCard(item)],
      ['responders', [item.id, responderSignature(item), item.invitations, item.status, session.lang], () => respondersCard(item)],
      item.messages && ['messages', [item.id, item.messages, item.cantSpeak, item.status, presets, session.lang], () => messagesCard(item)],
      ['clinical', [item.id, item.vitals?.news2, item.hospitalId, item.hospitalEtaMinutes, item.readinessLabels, item.status, item.medicalIdAttached, Boolean(layers), session.lang],
        () => clinicalCard(item)],
      canAct && item.status !== 'closed' && ['more', [item.id, item.priority, item.status, session.lang], () => moreActions(item)],
      ['timeline', [item.id, audits.get(item.id)?.length, session.lang], () => timelineCard(item)],
    ]);
  }

  function header(item) {
    const answers = item.triage ?? {};
    return h('div.card.case-head',
      h('div.line', priorityBadge(item.priority), h('h2.grow', t(`category.${item.category}`)),
        item.status === 'closed' ? h('span.chip', t('status.closed')) : h('span.timer', { dataset: { since: item.createdAt } }, since(item.createdAt))),
      caseBadges(item).length ? h('div.line', ...caseBadges(item)) : null,
      statusSteps(item.status),
      item.triageReason ? h('p.small', item.triageReason) : null,
      item.triage ? h('div.row.tight',
        h('span.chip', `${t('triage.conscious')}: ${t(`answer.${answers.conscious ?? 'unknown'}`)}`),
        h('span.chip', `${t('triage.breathing')}: ${t(`breathing.${answers.breathing ?? 'unknown'}`)}`),
        h('span.chip', `${t('triage.red_flag')}: ${t(`answer.${answers.redFlag ?? 'unknown'}`)}`)) : null,
      item.createdOffline ? h('p.tiny.muted', t('calls.created_offline', { time: new Date(item.createdOffline).toLocaleTimeString() })) : null);
  }

  function alerts(item) {
    return h('div.stack.tight',
      item.worsened ? h('div.notice.danger', ic('triangle-alert', 18), h('span', t('calls.worsened_at', { time: new Date(item.worsenedAt).toLocaleTimeString() }))) : null,
      item.priorityReviewSuggested ? h('div.notice.warn', ic('activity', 18), h('span', t('calls.priority_review'))) : null);
  }

  /** The one thing to do next for this call. */
  function nextAction(item, rec) {
    if (item.status === 'ready') {
      return h('div.card.tone-ok.stack',
        h('div.row', h('div.icon-circle.ok', ic('circle-check', 22)), h('div.grow', h('strong', t('calls.ready_title')), h('p.small', t('calls.ready_text')))),
        h('button.btn.ok.big.block', {
          type: 'button',
          onclick: e => busy(e.currentTarget, async () => {
            await post(`/api/cases/${item.id}/close`);
            toast(t('calls.closed_toast'), 'ok');
          }),
        }, ic('check', 20), t('calls.close')));
    }
    if (item.status === 'closed') return null;
    const dispatched = item.brigadeIds ?? [];
    if (dispatched.length === 0) {
      if (!rec || rec.loading) return h('div.card', cardHead(t('calls.recommendation'), 'ambulance'), h('p.muted', t('common.loading')));
      if (rec.error) return h('div.card', cardHead(t('calls.recommendation'), 'ambulance'), h('div.notice.danger', rec.error));
      const [best, ...others] = rec.data.options;
      return h('div.card.stack',
        cardHead(t('calls.recommendation'), 'ambulance', h('span.chip.brand', t(`profile.${rec.data.neededProfile}`))),
        best ? [
          h('button.btn.primary.huge.block', {
            type: 'button',
            onclick: e => busy(e.currentTarget, async () => {
              await post(`/api/cases/${item.id}/dispatch`, { brigadeId: best.brigadeId });
              toast(t('calls.dispatched', { brigade: best.label }), 'ok');
            }),
          }, ic('send', 22), t('calls.send_best', { brigade: best.label, minutes: best.etaMinutes })),
          h('p.small', { style: { color: 'var(--brand-2)' } }, best.reason),
        ] : h('div.notice.danger', ic('ban', 18), h('span', t('calls.no_free_brigade'))),
        rec.data.dualDispatch?.suggested ? h('div.notice.warn', ic('ambulance', 18), h('span', rec.data.dualDispatch.reason)) : null,
        others.length ? h('details.more', h('summary', ic('chevron-right', 16), t('calls.other_brigades', { n: others.length })),
          h('div.stack.tight', { style: { marginTop: '10px' } }, others.map(option => brigadeOption(item, option, t('calls.send'))))) : null,
        decisionSupport(rec.data.decisionSupport));
    }
    const brigades = dispatched.map((id, index) => h('div.row.nowrap',
      h('div.icon-circle.ink', { style: { width: '36px', height: '36px', borderRadius: '12px' } }, ic('ambulance', 18)),
      h('div.grow', h('strong', brigadeLabel(id)), h('div.tiny.muted', index === 0 ? t('calls.primary_sent') : t('calls.second_sent'))),
      index === 0 && item.crewStatus ? h('span.chip.brand', t(`crew.${item.crewStatus}`)) : null));
    const second = rec?.data && dispatched.length < 2 && !item.crewStatus
      ? h('details.more', h('summary', ic('chevron-right', 16), rec.data.dualDispatch?.suggested ? t('calls.dual_suggested') : t('calls.add_second')),
        h('div.stack.tight', { style: { marginTop: '10px' } }, rec.data.options.map(option => brigadeOption(item, option, t('calls.send_second')))))
      : null;
    return h('div.card.stack', cardHead(t('calls.dispatch_done'), 'ambulance'), ...brigades,
      canSimulate ? simulationRow(item) : null, second);
  }

  function brigadeOption(item, option, label) {
    return h('div.option',
      h('strong', `${option.label} · ${option.profileLabel}`),
      h('button.btn.small.outline', {
        type: 'button',
        onclick: e => busy(e.currentTarget, async () => {
          await post(`/api/cases/${item.id}/dispatch`, { brigadeId: option.brigadeId });
          toast(t('calls.dispatched', { brigade: option.label }), 'ok');
        }),
      }, label),
      h('div.reason', option.reason));
  }

  function brigadeLabel(id) {
    const brigade = layers?.brigades.find(entry => entry.id === id);
    return brigade ? `${brigade.label} · ${brigade.profileLabel}` : id;
  }

  function simulationRow(item) {
    const running = item.simulation?.running;
    const recommended = ctx.scenario?.simulation?.recommendedSpeed ?? 3;
    const speed = speeds.get(item.id) ?? item.simulation?.speed ?? recommended;
    return h('div.notice.brand', { style: { alignItems: 'center' } },
      ic('route', 18),
      h('div.grow', h('strong', running ? t('calls.sim_running', { speed: item.simulation.speed }) : t('calls.simulation')), h('div.tiny', t('label.simulation'))),
      running
        ? h('button.btn.small', { type: 'button', onclick: e => busy(e.currentTarget, () => post('/api/demo/simulation', { caseId: item.id, action: 'stop' })) }, t('calls.sim_stop'))
        : h('div.row.tight.nowrap',
          h('select', { style: { width: '78px', minHeight: '34px', padding: '4px 8px' }, 'aria-label': t('calls.sim_speed'), onchange: e => speeds.set(item.id, Number(e.target.value)) },
            [1, 2, 3, 5, 10, 20].map(value => h('option', { value, selected: value === speed }, `×${value}`))),
          h('button.btn.small.primary', {
            type: 'button',
            onclick: e => busy(e.currentTarget, async () => {
              await post('/api/demo/simulation', { caseId: item.id, action: 'start', speed: speeds.get(item.id) ?? speed });
              toast(t('calls.sim_started'), 'ok');
            }),
          }, ic('monitor-play', 16), t('calls.sim_start'))));
  }

  function simulationCard(item) {
    return h('div.card', simulationRow(item));
  }

  function respondersCard(item) {
    const rows = responderRows(item);
    const invitations = item.invitations ?? [];
    const waiting = invitations.filter(inv => inv.status === 'invited').length;
    return card(t('calls.responders'), 'users',
      rows.length ? rows : h('p.muted.small', item.status === 'closed' ? t('calls.location_cleared') : t('calls.no_responders')),
      invitations.length ? h('p.tiny.muted', { style: { marginTop: '10px' } },
        t('calls.invited_summary', { n: invitations.length, accepted: invitations.filter(inv => inv.status === 'accepted').length, waiting })) : null,
      item.suspectedArrest && invitations.length === 0 && item.status !== 'closed' ? h('p.small.muted', t('calls.no_volunteers_in_range')) : null);
  }

  function messagesCard(item) {
    const chat = h('div.chat', item.messages.length === 0 ? h('p.small.muted', t('calls.no_messages'))
      : item.messages.map(msg => h(`div.bubble.${msg.from}`, msg.text, h('time', new Date(msg.at).toLocaleTimeString()))));
    requestAnimationFrame(() => { chat.scrollTop = chat.scrollHeight; });
    return card(t('calls.messages'), 'message-square',
      item.cantSpeak ? h('div.notice.warn', { style: { marginBottom: '10px' } }, ic('message-square', 18), h('span', t('calls.cant_speak_hint'))) : null,
      chat,
      canAct && item.status !== 'closed' ? h('div.presets', { style: { marginTop: '10px' } }, presets.map(preset => h('button', {
        type: 'button', onclick: e => busy(e.currentTarget, () => post(`/api/cases/${item.id}/messages`, { presetId: preset.id })),
      }, preset.text))) : null);
  }

  function clinicalCard(item) {
    const blocks = [];
    if (item.vitals) blocks.push(news2Block(item.vitals.news2));
    if (item.hospitalId) {
      const hospital = layers?.hospitals.find(entry => entry.id === item.hospitalId);
      const ready = item.status === 'ready' || item.status === 'closed';
      blocks.push(h('div.row.nowrap',
        h(`div.icon-circle.${ready ? 'ok' : 'blue'}`, ic('hospital', 20)),
        h('div.grow', h('strong', hospital?.label ?? item.hospitalId),
          h('div.tiny.muted', [item.hospitalEtaMinutes ? `${item.hospitalEtaMinutes.minutes} min · ${t('label.estimate')}` : null,
            item.readinessLabels?.length ? item.readinessLabels.join(', ') : null].filter(Boolean).join(' · '))),
        h(`span.chip.${ready ? 'green' : 'amber'}`, ready ? t('status.ready') : t('calls.waiting_ready'))));
    }
    if (item.medicalIdAttached) blocks.push(h('p.tiny.muted', t('calls.medical_id_attached')));
    if (blocks.length === 0) return null;
    return h('div.card.stack', cardHead(t('calls.clinical'), 'stethoscope'), ...blocks);
  }

  function moreActions(item) {
    return h('div.row', { style: { justifyContent: 'center' } },
      h('button.btn.small', { type: 'button', onclick: () => overridePriority(item) }, ic('square-pen', 16), t('calls.override')),
      h('button.btn.small', { type: 'button', style: { color: 'var(--danger)' }, onclick: () => cancelCase(item) }, ic('ban', 16), t('calls.cancel')));
  }

  function timelineCard(item) {
    return h('details.card.more', h('summary', ic('chevron-right', 16), ic('history', 16), t('calls.timeline')),
      h('div', { style: { marginTop: '12px' } }, timeline(audits.get(item.id))));
  }

  async function overridePriority(item) {
    const select = h('select', ['P1', 'P2', 'P3'].filter(p => p !== item.priority).map(p => h('option', { value: p }, t(`priority.${p}`))));
    const reason = h('textarea', { maxlength: 280, placeholder: t('calls.reason_placeholder') });
    const value = await dialog({
      title: t('calls.override'), confirm: t('common.save'), cancel: t('common.cancel'),
      body: h('div.stack', h('label.field', t('calls.new_priority'), select), h('label.field', t('calls.reason'), reason), h('p.small.muted', t('calls.audit_note'))),
      read: () => (reason.value.trim() ? { priority: select.value, reason: reason.value.trim() } : (reason.setAttribute('aria-invalid', 'true'), undefined)),
    });
    if (value) await busy(null, () => post(`/api/cases/${item.id}/priority`, value));
  }

  async function cancelCase(item) {
    const reason = h('textarea', { maxlength: 280, placeholder: t('calls.cancel_placeholder') });
    const value = await dialog({
      title: t('calls.cancel'), confirm: t('calls.cancel_confirm'), cancel: t('common.back'), danger: true,
      body: h('div.stack', h('p', t('calls.cancel_text')), h('label.field', t('calls.reason'), reason)),
      read: () => (reason.value.trim() ? { reason: reason.value.trim() } : (reason.setAttribute('aria-invalid', 'true'), undefined)),
    });
    if (value) await busy(null, async () => {
      await post(`/api/cases/${item.id}/cancel`, value);
      toast(t('calls.cancelled_toast'), 'ok');
    });
  }

  // ---- Live updates --------------------------------------------------------------------------------------------

  function onCases(next) {
    const previous = selectedId;
    const announce = primed;
    primed = true;
    for (const item of next) {
      if (known.has(item.id)) continue;
      known.add(item.id);
      if (item.status !== 'closed' && announce) {
        fresh.add(item.id);
        if (item.priority === 'P1') beep();
        toast(`${t(`priority.${item.priority}`)} · ${t(`category.${item.category}`)} — ${t('calls.new_call')}`, item.priority === 'P1' ? 'error' : 'info');
        if (!selectedId || selected()?.status === 'closed') selectedId = item.id;
      }
    }
    cases = next;
    if (selectedId && !selected()) selectedId = null;
    if (!selectedId) selectedId = sortCases(cases).find(item => item.status !== 'closed')?.id ?? null;
    renderQueue();
    const item = selected();
    // Re-frame the map when the call changes or a new responder (the ambulance) appears on it.
    const markerCount = item?.responders?.length ?? 0;
    const grew = item && markerCount > (markerCounts.get(item.id) ?? 0);
    if (item) markerCounts.set(item.id, markerCount);
    drawCase(view, item, { aeds: layers?.aeds ?? [], hospitals: layers?.hospitals ?? [], focus: selectedId !== previous || grew });
    if (item) {
      void loadRecommendation(item);
      loadAudit(item.id);
    }
    renderDetail();
  }

  const offCases = on('cases', onCases);
  const loadLayers = async () => {
    try {
      layers = await get('/api/map/layers');
      renderLayers();
      const item = selected();
      if (item) drawCase(view, item, { aeds: layers.aeds, hospitals: layers.hospitals });
      renderDetail();
    } catch { /* retried on the next interval */ }
  };
  const layerTimer = setInterval(loadLayers, 15_000);
  void loadLayers();
  if (canAct) get('/api/message-presets').then(result => { presets = result.presets; renderDetail(); }).catch(() => {});
  onCases(cases);
  if (selectedId) select(selectedId);

  return () => {
    offCases();
    clearInterval(layerTimer);
    view.map.remove();
  };
}
