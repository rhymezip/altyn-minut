import { get, live, on } from '../api.js';
import { clear, duration, h, since } from '../dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { createMap, drawCase } from '../map.js';
import { phaseOf } from '../components.js';

/**
 * Projector view for the live demo: a full-screen map and a "race board" where the volunteers and the ambulance
 * count down to the patient. When CPR starts before the ambulance arrives, the golden-minute moment is announced
 * with the lead it gained. Read-only; it follows the newest active call by itself.
 */
export function mount(main, ctx) {
  ctx.setTitle(t('nav.stage'));
  ctx.fullBleed();

  const mapEl = h('div.map');
  const board = h('div.stage-board');
  const root = h('div.stage', h('div.stage-map', mapEl), board);
  clear(main, root);
  const view = createMap(mapEl, ctx.scenario?.map ?? {});
  view.invalidate();

  let cases = live.cases;
  let followId = null;
  let kpi = null;
  const longest = new Map();   // markerId → largest remaining distance seen (progress bars)
  const leads = new Map();     // caseId → seconds the ambulance was still away when CPR started
  let lastFocus = null;

  const pick = () => {
    const active = cases.filter(item => item.status !== 'closed').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    if (active.length) return active[0];
    return cases.find(item => item.id === followId) ?? [...cases].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
  };

  const cprAt = item => item.volunteers?.flatMap(v => v.events ?? []).find(e => e.status === 'cpr_started')?.at;
  const aedAt = item => item.volunteers?.flatMap(v => v.events ?? []).find(e => e.status === 'aed_arrived')?.at;

  function rememberLead(item) {
    if (leads.has(item.id) || !cprAt(item)) return;
    const ambulance = item.responders?.find(r => r.responder === 'ambulance');
    if (ambulance && !ambulance.arrived) leads.set(item.id, ambulance.etaSeconds);
    else if (!ambulance && item.status === 'open') leads.set(item.id, null);
  }

  function raceRow(marker, item) {
    const key = `${item.id}:${marker.markerId}:${marker.heading}`;
    const max = Math.max(longest.get(key) ?? 0, marker.remainingM, 1);
    longest.set(key, max);
    const progress = marker.arrived ? 100 : Math.max(2, Math.round((1 - marker.remainingM / max) * 100));
    const kind = marker.responder.startsWith('ambulance') ? 'ambulance' : marker.responder;
    const glyph = icon(kind === 'ambulance' ? 'ambulance' : kind === 'aed' ? 'zap' : 'heart', { size: 28, stroke: 2.4 });
    const volunteer = item.volunteers?.find(v => v.markerId === marker.markerId);
    const status = volunteer ? t(`vstatus.${volunteer.status}`) : t(`crew.${item.crewStatus ?? 'en_route'}`);
    return h(`div.race.${kind}${marker.arrived ? '.done' : ''}`,
      h('div.race-icon', glyph),
      h('div.race-body',
        h('div.race-head', h('strong', marker.label), h('span.race-status', status)),
        h('div.race-track', h('div.race-fill', { style: { width: `${progress}%` } }))),
      h('div.race-eta', marker.arrived ? '✓'
        : h('span', { dataset: { countdown: String(Date.now() + marker.etaSeconds * 1000) } }, duration(marker.etaSeconds))));
  }

  function steps(item) {
    const phase = phaseOf(item);
    const after = step => ['on_scene', 'transporting', 'closed'].indexOf(phase) >= ['on_scene', 'transporting', 'closed'].indexOf(step);
    const reached = [
      ['stage.step.call', true],
      ['stage.step.cpr', Boolean(cprAt(item))],
      ['stage.step.aed', Boolean(aedAt(item))],
      ['phase.on_scene', after('on_scene')],
      ['phase.transporting', after('transporting')],
      ['phase.closed', phase === 'closed'],
    ];
    return h('div.stage-steps', reached.map(([key, done]) => h(`div.stage-step${done ? '.done' : ''}`, h('span.dot'), t(key))));
  }

  function golden(item) {
    const started = cprAt(item);
    if (!started) return null;
    const lead = leads.get(item.id);
    const ambulance = item.responders?.find(r => r.responder === 'ambulance');
    const text = lead === undefined || lead === null
      ? t('stage.golden_plain')
      : ambulance && !ambulance.arrived && item.status !== 'closed'
        ? t('stage.golden_live', { time: duration(lead) })
        : t('stage.golden_done', { time: duration(lead) });
    return h('div.golden', h('div.golden-title', t('stage.golden_title')), h('div.golden-text', text));
  }

  function idle() {
    return h('div.stage-idle',
      h('div.stage-brand', 'Altyn Minut'),
      h('div.stage-slogan', 'Tiz kömek gelýänçä hem kömek ýanyňda'),
      kpi ? h('div.stage-kpis',
        h('div', h('strong', kpi.cprBeforeAmbulance.percent === null ? '—' : `${kpi.cprBeforeAmbulance.percent}%`), h('span', t('overview.cpr_before'))),
        h('div', h('strong', String(kpi.totals.cases)), h('span', t('analytics.calls'))),
        h('div', h('strong', kpi.volunteers.timeToFirstVolunteer.medianSeconds === null ? '—' : duration(kpi.volunteers.timeToFirstVolunteer.medianSeconds)), h('span', t('analytics.first_volunteer')))) : null,
      h('p.stage-wait', t('stage.waiting')));
  }

  function render() {
    const item = pick();
    if (!item) {
      clear(board, idle());
      drawCase(view, null);
      return;
    }
    followId = item.id;
    rememberLead(item);
    const focus = lastFocus !== item.id;
    lastFocus = item.id;
    drawCase(view, item, { focus });
    const markers = (item.responders ?? []).slice().sort((a, b) => Number(a.responder.startsWith('ambulance')) - Number(b.responder.startsWith('ambulance')));
    clear(board,
      h('div.stage-head',
        h(`span.stage-priority.${item.priority}`, t(`priority.${item.priority}`)),
        h('div.stage-title', t(`category.${item.category}`), item.suspectedArrest ? h('span.stage-tag', t('badge.arrest')) : null),
        item.status === 'closed' ? h('div.stage-timer.closed', t(`phase.${phaseOf(item)}`))
          : h('div.stage-timer', h('small', t('stage.since_call')), h('span', { dataset: { since: item.createdAt } }, since(item.createdAt)))),
      golden(item),
      markers.length ? h('div.race-list', markers.map(marker => raceRow(marker, item)))
        : h('div.stage-note', item.status === 'closed' ? t('calls.location_cleared') : t('stage.alerting', { n: item.invitations?.length ?? 0 })),
      h('div.stage-bottom',
        item.vitals?.news2?.applicable ? h(`div.stage-news2.${item.vitals.news2.risk}`, h('strong', `NEWS2 ${item.vitals.news2.total}`), h('span', item.vitals.news2.riskLabel)) : null,
        item.hospitalId ? h(`div.stage-hospital${item.status === 'ready' || item.status === 'closed' ? '.ready' : ''}`,
          icon(item.status === 'ready' || item.status === 'closed' ? 'circle-check' : 'hospital', { size: 20 }),
          phaseOf(item) === 'transporting' ? t('hospital.transport_title')
            : item.status === 'ready' || item.status === 'closed' ? t('hospital.ready_done') : t('stage.hospital_alerted')) : null),
      steps(item),
      h('div.stage-foot', t('label.simulation'), ' · ', t('label.decision_support')));
  }

  async function loadKpi() {
    try {
      kpi = await get('/api/analytics');
      if (!pick() || pick().status === 'closed') render();
    } catch { /* optional */ }
  }

  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen?.());
  const onKey = event => { if (event.key === 'f' || event.key === 'F') fullscreen(); };
  root.addEventListener('dblclick', fullscreen);
  addEventListener('keydown', onKey);
  const off = on('cases', next => {
    cases = next;
    render();
    if (next.some(item => item.status === 'closed')) void loadKpi();
  });
  void loadKpi();
  render();
  return () => {
    off();
    removeEventListener('keydown', onKey);
    view.map.remove();
  };
}
