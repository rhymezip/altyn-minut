import { get, live, on, post, session } from '../api.js';
import {
  callCard, caseBadges, decisionSupport, emptyState, news2Block, priorityBadge, responderRows, sortCases, statusSteps, timeline,
} from '../components.js';
import { busy, clear, debounce, dialog, h, keepScroll, since, toast } from '../dom.js';
import { t } from '../i18n.js';
import { createMap, drawCase } from '../map.js';

/**
 * Dispatcher console (also the read-only "Calls" view for admin and super admin): live queue, map with routes and
 * ETAs, explainable brigade recommendation, dispatch, simulation, messages, priority override, cancel, close.
 */
export function mount(main, ctx) {
  const role = session.actor.role;
  const canAct = role === 'dispatcher';
  const canSimulate = role === 'dispatcher' || role === 'superadmin';
  ctx.setTitle(canAct ? t('nav.calls') : t('calls.readonly_title'));
  ctx.fullBleed();

  let cases = live.cases;
  let selectedId = null;
  let filter = 'active';
  let presets = [];
  let layers = null;
  const known = new Set(cases.map(item => item.id));
  // The first snapshot after opening the screen is the current state, not news: no toast or beep for it.
  let primed = live.state === 'online';
  const fresh = new Set();
  const recommendations = new Map();
  const audits = new Map();

  const queueList = h('div.queue-list', { dataset: { scroll: 'queue' } });
  const filterTabs = h('div.tabs', { style: { marginBottom: 0, borderBottom: 0 } });
  const counter = h('span.badge.red');
  const mapEl = h('div.map');
  const detail = h('section.detail', { dataset: { scroll: 'detail' } });
  const legend = h('div.map-legend',
    h('div.item', h('span.mk.patient', { style: { width: '12px', height: '12px', animation: 'none', borderWidth: '1.5px' } }), t('map.patient')),
    h('div.item', h('span', '🚑'), t('map.ambulance')),
    h('div.item', h('span', '♥'), t('map.cpr')),
    h('div.item', h('span', '⚡'), t('map.aed_runner')),
    h('div.small.muted', t('label.route_estimate')));

  clear(main, h('div.ops',
    h('section.queue',
      h('div.queue-head', h('div.row.between', h('h3', t('calls.queue')), counter), filterTabs),
      queueList),
    h('section.map-wrap', mapEl, legend, h('div.map-tag', h('span.badge.gold', t('label.synthetic')))),
    detail));

  const view = createMap(mapEl, ctx.scenario?.map ?? {});
  view.invalidate();

  const beep = () => {
    try {
      const audio = new AudioContext();
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.2, audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.5);
      osc.connect(gain).connect(audio.destination);
      osc.start();
      osc.stop(audio.currentTime + 0.5);
    } catch { /* audio is optional */ }
  };

  function selected() {
    return cases.find(item => item.id === selectedId);
  }

  function renderQueue() {
    const active = cases.filter(item => item.status !== 'closed');
    counter.textContent = String(active.length);
    clear(filterTabs, ['active', 'closed', 'all'].map(key => h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(filter === key), onclick: () => { filter = key; renderQueue(); },
    }, t(`calls.filter.${key}`))));
    const shown = sortCases(cases).filter(item => (filter === 'all' ? true : filter === 'active' ? item.status !== 'closed' : item.status === 'closed'));
    keepScroll(queueList, () => clear(queueList, shown.length === 0
      ? h('div.queue-empty', h('p', t(filter === 'active' ? 'calls.empty_active' : 'calls.empty')), h('p.small.faint', t('calls.empty_hint')))
      : shown.map(item => callCard(item, {
        selected: item.id === selectedId, fresh: fresh.has(item.id),
        onSelect: () => select(item.id),
      }))));
  }

  function renderLayers() {
    if (!layers) return;
    for (const brigade of layers.brigades) {
      view.marker('brigades', brigade.id, brigade.position, {
        cls: `brigade ${brigade.availability}`, text: brigade.id.split('-')[1], size: 22,
        label: `${brigade.label} · ${brigade.profileLabel} · ${brigade.availabilityLabel}`,
      });
    }
    for (const volunteer of layers.volunteers) {
      if (volunteer.status === 'on_case') continue;
      view.marker('volunteers', volunteer.markerId, volunteer.position, { cls: `vol ${volunteer.status}`, size: 14, label: `${volunteer.label} · ${volunteer.statusLabel}` });
    }
    view.keepOnly('volunteers', layers.volunteers.filter(item => item.status !== 'on_case').map(item => item.markerId));
  }

  async function loadRecommendation(item) {
    if (!canAct || !['open', 'dispatched'].includes(item.status)) return;
    const key = `${item.id}:${item.status}:${(item.brigadeIds ?? []).join(',')}`;
    if (recommendations.get(item.id)?.key === key) return;
    try {
      recommendations.set(item.id, { key, data: await get(`/api/cases/${item.id}/recommendation`) });
      if (item.id === selectedId) renderDetail();
    } catch (error) {
      recommendations.set(item.id, { key, error: error.message });
    }
  }

  const loadAudit = debounce(async id => {
    try {
      audits.set(id, (await get(`/api/audit?caseId=${id}`)).entries);
      if (id === selectedId) renderDetail();
    } catch { /* the timeline is optional */ }
  }, 300);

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

  function section(title, ...body) {
    return h('div.card', h('div.card-head', h('h3', title)), ...body);
  }

  function renderDetail() {
    const item = selected();
    if (!item) {
      clear(detail, emptyState(t('calls.select')));
      return;
    }
    keepScroll(detail, () => clear(detail,
      header(item),
      item.priorityReviewSuggested ? h('div.notice.danger', h('span.icon', '!'), t('calls.priority_review')) : null,
      item.worsened ? h('div.notice.danger', h('span.icon', '⚠'), t('calls.worsened_at', { time: new Date(item.worsenedAt).toLocaleTimeString() })) : null,
      triageCard(item),
      respondersCard(item),
      canAct ? recommendationCard(item) : null,
      canSimulate ? simulationCard(item) : null,
      messagesCard(item),
      clinicalCard(item),
      canAct ? actionsCard(item) : null,
      section(t('calls.timeline'), timeline(audits.get(item.id)))));
  }

  function header(item) {
    return h('div.card.case-head',
      h('div.line', priorityBadge(item.priority), h('h2.grow', t(`category.${item.category}`)),
        item.status === 'closed' ? h('span.badge', t('status.closed')) : h('span.timer', { dataset: { since: item.createdAt } }, since(item.createdAt))),
      h('div.line', ...caseBadges(item)),
      statusSteps(item.status),
      h('div.small.faint.mono', item.id));
  }

  function triageCard(item) {
    const answers = item.triage ?? {};
    return section(t('calls.triage'),
      h('p', item.triageReason ?? '—'),
      h('div.row.small.muted',
        h('span', `${t('triage.conscious')}: ${t(`answer.${answers.conscious ?? 'unknown'}`)}`), '·',
        h('span', `${t('triage.breathing')}: ${t(`breathing.${answers.breathing ?? 'unknown'}`)}`), '·',
        h('span', `${t('triage.red_flag')}: ${t(`answer.${answers.redFlag ?? 'unknown'}`)}`)),
      item.createdOffline ? h('p.small.muted', t('calls.created_offline', { time: new Date(item.createdOffline).toLocaleTimeString() })) : null);
  }

  function respondersCard(item) {
    const rows = responderRows(item);
    const invitations = item.invitations ?? [];
    return section(t('calls.responders'),
      rows.length ? rows : h('p.muted.small', item.status === 'closed' ? t('calls.location_cleared') : t('calls.no_responders')),
      invitations.length ? h('div.stack.tight', { style: { marginTop: '10px' } },
        h('h4', t('calls.invited')),
        h('div.row.small', invitations.map(inv => h(`span.badge.${inv.status === 'accepted' ? 'green' : inv.status === 'declined' ? 'outline' : inv.status === 'released' ? 'outline' : 'amber'}`,
          `${inv.actorId} · ${inv.distanceM} m · ${t(`invite.${inv.status}`)}`)))) : null,
      item.suspectedArrest && invitations.length === 0 ? h('p.small.muted', t('calls.no_volunteers_in_range')) : null);
  }

  function recommendationCard(item) {
    if (!['open', 'dispatched'].includes(item.status)) return null;
    const entry = recommendations.get(item.id);
    if (!entry) return section(t('calls.recommendation'), h('p.muted', t('common.loading')));
    if (entry.error) return section(t('calls.recommendation'), h('div.notice.danger', entry.error));
    const rec = entry.data;
    const dispatched = item.brigadeIds ?? [];
    const option = (choice, best) => h(`div.option${best ? '.best' : ''}`,
      h('div', h('strong', `${choice.label} · ${choice.profileLabel}`), ' ', best ? h('span.badge.gold', t('calls.best')) : null),
      h('button.btn.small.primary', {
        type: 'button', disabled: dispatched.length >= 2,
        onclick: e => busy(e.currentTarget, async () => {
          await post(`/api/cases/${item.id}/dispatch`, { brigadeId: choice.brigadeId });
          toast(t('calls.dispatched', { brigade: choice.label }), 'ok');
        }),
      }, dispatched.length ? t('calls.send_second') : t('calls.send')),
      h('div.reason', choice.reason));
    if (dispatched.length === 0) {
      return section(t('calls.recommendation'),
        h('p.small.muted', t('calls.needed_profile', { profile: t(`profile.${rec.neededProfile}`) })),
        h('div.stack.tight', rec.options.map((choice, index) => option(choice, index === 0))),
        rec.options.length === 0 ? h('div.notice.danger', t('calls.no_free_brigade')) : null,
        rec.dualDispatch?.suggested ? h('div.notice.gold', h('span.icon', '⇉'), rec.dualDispatch.reason) : null,
        decisionSupport(rec.decisionSupport));
    }
    // After dispatch: what was sent, and a second brigade only on request (or when dual dispatch is suggested).
    const sent = h('div.stack.tight', dispatched.map((id, index) => h('div.notice.ok',
      h('strong', index === 0 ? t('calls.primary_sent') : t('calls.second_sent')), ' ', brigadeLabel(id))));
    if (dispatched.length >= 2 || item.crewStatus) return section(t('calls.dispatch_done'), sent, decisionSupport(rec.decisionSupport));
    const extra = h('div.stack.tight', rec.options.map(choice => option(choice, false)));
    return section(t('calls.dispatch_done'), sent,
      rec.dualDispatch?.suggested
        ? [h('div.notice.gold', h('span.icon', '⇉'), rec.dualDispatch.reason), extra]
        : h('details', h('summary.small', t('calls.add_second')), extra),
      decisionSupport(rec.decisionSupport));
  }

  function brigadeLabel(id) {
    const brigade = layers?.brigades.find(entry => entry.id === id);
    return brigade ? `${brigade.label} · ${brigade.profileLabel}` : id;
  }

  function simulationCard(item) {
    if (item.status === 'closed' || !item.brigadeId) return null;
    const running = item.simulation?.running;
    const recommended = ctx.scenario?.simulation?.recommendedSpeed ?? 3;
    const speed = h('input', { type: 'number', min: 1, max: 20, value: String(item.simulation?.speed ?? recommended), style: { width: '72px' } });
    return section(t('calls.simulation'),
      h('p.small.muted', item.simulation?.label ?? t('label.simulation')),
      h('div.row',
        running
          ? h('button.btn', { type: 'button', onclick: e => busy(e.currentTarget, () => post('/api/demo/simulation', { caseId: item.id, action: 'stop' })) }, `■ ${t('calls.sim_stop')}`)
          : h('button.btn.gold', {
            type: 'button',
            onclick: e => busy(e.currentTarget, async () => {
              await post('/api/demo/simulation', { caseId: item.id, action: 'start', speed: Number(speed.value) });
              toast(t('calls.sim_started'), 'ok');
            }),
          }, `▶ ${t('calls.sim_start')}`),
        h('label.row.small.muted', t('calls.sim_speed'), speed, '×'),
        running ? h('span.badge.gold', `${t('badge.simulation')} ×${item.simulation.speed}`) : null),
      h('p.small.faint', t('calls.sim_hint', { speed: recommended })));
  }

  function messagesCard(item) {
    if (!item.messages) return null;
    return section(t('calls.messages'),
      item.cantSpeak ? h('div.notice.gold', t('calls.cant_speak_hint')) : null,
      h('div.chat', { dataset: { scroll: 'chat' } }, item.messages.length === 0 ? h('p.small.muted', t('calls.no_messages'))
        : item.messages.map(msg => h(`div.bubble.${msg.from}`, msg.text, h('time', new Date(msg.at).toLocaleTimeString())))),
      canAct && item.status !== 'closed' ? h('div.row', { style: { marginTop: '8px' } }, presets.map(preset => h('button.btn.small', {
        type: 'button', onclick: e => busy(e.currentTarget, () => post(`/api/cases/${item.id}/messages`, { presetId: preset.id })),
      }, preset.text))) : null);
  }

  function clinicalCard(item) {
    const blocks = [];
    if (item.vitals) blocks.push(news2Block(item.vitals.news2));
    if (item.hospitalId) {
      const hospital = layers?.hospitals.find(entry => entry.id === item.hospitalId);
      blocks.push(h('dl.kv',
        h('dt', t('calls.hospital')), h('dd', hospital?.label ?? item.hospitalId),
        item.hospitalEtaMinutes ? [h('dt', t('calls.hospital_eta')), h('dd', `${item.hospitalEtaMinutes.minutes} min · ${t('label.estimate')}`)] : null,
        item.readinessLabels?.length ? [h('dt', t('calls.readiness')), h('dd', item.readinessLabels.join(', '))] : null,
        h('dt', t('calls.hospital_state')), h('dd', item.status === 'ready' || item.status === 'closed' ? `✓ ${t('status.ready')}` : t('calls.waiting_ready'))));
    }
    if (item.medicalIdAttached) blocks.push(h('p.small.muted', t('calls.medical_id_attached')));
    if (blocks.length === 0) return null;
    return section(t('calls.clinical'), ...blocks);
  }

  function actionsCard(item) {
    if (item.status === 'closed') return null;
    return section(t('calls.actions'),
      h('div.row',
        item.status === 'ready' ? h('button.btn.ok', {
          type: 'button',
          onclick: e => busy(e.currentTarget, async () => {
            await post(`/api/cases/${item.id}/close`);
            toast(t('calls.closed_toast'), 'ok');
          }),
        }, `✓ ${t('calls.close')}`) : null,
        h('button.btn', { type: 'button', onclick: () => overridePriority(item) }, t('calls.override')),
        h('button.btn.danger', { type: 'button', onclick: () => cancelCase(item) }, t('calls.cancel'))),
      item.status !== 'ready' ? h('p.small.faint', t('calls.close_hint')) : null);
  }

  async function overridePriority(item) {
    const select = h('select', ['P1', 'P2', 'P3'].filter(p => p !== item.priority).map(p => h('option', { value: p }, t(`priority.${p}`))));
    const reason = h('textarea', { maxlength: 280, required: true, placeholder: t('calls.reason_placeholder') });
    const value = await dialog({
      title: t('calls.override'), confirm: t('common.save'), cancel: t('common.cancel'),
      body: h('div.stack', h('label.field', t('calls.new_priority'), select), h('label.field', t('calls.reason'), reason), h('p.small.muted', t('calls.audit_note'))),
      read: () => (reason.value.trim() ? { priority: select.value, reason: reason.value.trim() } : (reason.setAttribute('aria-invalid', 'true'), undefined)),
    });
    if (value) await busy(null, () => post(`/api/cases/${item.id}/priority`, value));
  }

  async function cancelCase(item) {
    const reason = h('textarea', { maxlength: 280, required: true, placeholder: t('calls.cancel_placeholder') });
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

  function onCases(next) {
    const previous = selectedId;
    const announce = primed;
    primed = true;
    for (const item of next) {
      if (!known.has(item.id)) {
        known.add(item.id);
        if (item.status !== 'closed' && announce) {
          fresh.add(item.id);
          if (item.priority === 'P1') beep();
          toast(`${t(`priority.${item.priority}`)} · ${t(`category.${item.category}`)} — ${t('calls.new_call')}`, item.priority === 'P1' ? 'error' : 'info');
          if (!selectedId || selected()?.status === 'closed') selectedId = item.id;
        }
      }
    }
    cases = next;
    if (selectedId && !selected()) selectedId = null;
    if (!selectedId) selectedId = sortCases(cases).find(item => item.status !== 'closed')?.id ?? null;
    renderQueue();
    const item = selected();
    drawCase(view, item, { aeds: layers?.aeds ?? [], hospitals: layers?.hospitals ?? [], focus: selectedId !== previous });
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
    } catch { /* retried on the next interval */ }
  };
  const layerTimer = setInterval(loadLayers, 10_000);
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
