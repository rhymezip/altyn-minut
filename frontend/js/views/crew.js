import { get, live, on, post, session } from '../api.js';
import { connPill, langSwitch, logo, userMenu } from '../app.js';
import {
  cardHead, caseBadges, decisionSupport, historyEntries, ic, medicalIdCard, news2Block, phaseOf, priorityBadge, responderRows,
  responderSignature, sortCases, vitalsGrid,
} from '../components.js';
import { busy, clear, duration, h, sections, since, toast } from '../dom.js';
import { t } from '../i18n.js';
import { createMap, drawCase } from '../map.js';

/**
 * Ambulance crew on a phone. Driver: the call, the route and live ETA, one big status button and navigation links;
 * never clinical data. Medic: the same call with tabs for vitals/NEWS2, hospital choice and the demo history.
 */
const STATUS_FLOW = ['en_route', 'arrived', 'transporting', 'handover'];
const NEXT_LABEL = { null: 'crew.btn.go', en_route: 'crew.btn.arrive', arrived: 'crew.btn.transport', transporting: 'crew.btn.handover' };
const NEXT_ICON = { null: 'navigation', en_route: 'map-pin', arrived: 'ambulance', transporting: 'hospital' };
/** Browsers allow sound and vibration only after a tap: the "start shift" button unlocks both once. */
let audio = null;

// NEWS2 preview while typing (Royal College of Physicians, SpO2 scale 1). The saved score always comes from the server.
const SCORERS = {
  respiratoryRate: v => (v <= 8 ? 3 : v <= 11 ? 1 : v <= 20 ? 0 : v <= 24 ? 2 : 3),
  spo2: v => (v <= 91 ? 3 : v <= 93 ? 2 : v <= 95 ? 1 : 0),
  oxygen: v => (v ? 2 : 0),
  systolicBp: v => (v <= 90 ? 3 : v <= 100 ? 2 : v <= 110 ? 1 : v <= 219 ? 0 : 3),
  pulse: v => (v <= 40 ? 3 : v <= 50 ? 1 : v <= 90 ? 0 : v <= 110 ? 1 : v <= 130 ? 2 : 3),
  consciousness: v => (v === 'A' ? 0 : 3),
  temperature: v => (v <= 35 ? 3 : v <= 36 ? 1 : v <= 38 ? 0 : v <= 39 ? 1 : 2),
};
const RANGES = { respiratoryRate: [0, 80], spo2: [50, 100], systolicBp: [30, 300], pulse: [20, 300], temperature: [25, 45] };
const CHECKLIST = ['airway', 'cpr', 'defibrillation', 'oxygen_given', 'iv_access', 'ecg_12_lead'];

function previewNews2(values, group) {
  if (group !== 'adult') return { applicable: false, reason: t('news2.na_reason') };
  const scores = {};
  for (const [key, scorer] of Object.entries(SCORERS)) if (values[key] !== undefined) scores[key] = scorer(values[key]);
  const list = Object.values(scores);
  const total = list.reduce((sum, value) => sum + value, 0);
  const risk = list.length === 0 ? null : total >= 7 ? 'high' : total >= 5 ? 'medium' : list.includes(3) ? 'low-medium' : 'low';
  return { applicable: true, total, risk, complete: list.length === 7, missing: Object.keys(SCORERS).filter(key => !(key in scores)) };
}

const navLinks = (point, label) => h('div.row',
  h('a.btn.small.soft', { href: `https://yandex.com/maps/?rtext=~${point.lat},${point.lng}&rtt=auto`, target: '_blank', rel: 'noopener' }, ic('navigation', 16), t('crew.nav_yandex')),
  h('a.btn.small.soft', { href: `https://www.google.com/maps/dir/?api=1&destination=${point.lat},${point.lng}`, target: '_blank', rel: 'noopener' }, ic('map', 16), t('crew.nav_google')),
  label ? h('span.tiny.muted', label) : null);

export function mount(root, ctx) {
  const role = session.actor.role;
  const isMedic = role === 'medic';
  let cases = live.cases;
  let tab = 'call';
  let hospitals = [];
  let primed = live.state === 'online';
  const known = new Set(cases.map(item => item.id));
  const forms = new Map();
  const hospitalRecs = new Map();

  const conn = connPill();
  const strip = h('div.strip.hidden', ic('wifi-off', 16), t('conn.offline_banner'));
  const offStrip = on('live-state', state => strip.classList.toggle('hidden', state !== 'offline'));
  const top = h('header.crew-top', logo(),
    h('div.title', h('strong', t('crew.title')), h('span', `${t(`role.${role}`)} · ${session.displayName || session.actor.id}`)),
    conn.pill, langSwitch(() => ctx.rerender?.()));
  top.append(userMenu(top));
  const body = h('main.crew-body');
  const nav = h('nav.bottom-nav', { role: 'tablist' });
  const mapWrap = h('div.crew-map', h('div.map'));
  clear(root, h('div.crew', top, strip, body, isMedic ? nav : null));
  const view = createMap(mapWrap.firstChild, ctx.scenario?.map ?? {});
  let lastFocus = null;
  const render = sections(body);

  const current = () => sortCases(cases).find(item => item.status !== 'closed');
  const lastClosed = () => sortCases(cases).find(item => item.status === 'closed');
  const own = item => item.responders?.find(r => r.responder === 'ambulance' || r.responder === 'ambulance2');

  function alertNew(item) {
    try { navigator.vibrate?.([400, 150, 400, 150, 400]); } catch { /* optional */ }
    try {
      audio ??= new AudioContext();
      for (const at of [0, 0.3, 0.6]) {
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.frequency.value = 988;
        gain.gain.setValueAtTime(0.2, audio.currentTime + at);
        gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + at + 0.22);
        osc.connect(gain).connect(audio.destination);
        osc.start(audio.currentTime + at);
        osc.stop(audio.currentTime + at + 0.22);
      }
    } catch { /* optional */ }
    toast(`${t('crew.new_call')} · ${t(`priority.${item.priority}`)}`, 'error', 6000);
  }

  // ---- Shared blocks -------------------------------------------------------------------------------------------

  function idle() {
    const closed = lastClosed();
    const recent = closed && !closed.cancelled && Date.now() - Date.parse(closed.updatedAt) < 15 * 60_000;
    const unlock = e => {
      audio ??= new AudioContext();
      void audio.resume();
      try { navigator.vibrate?.(60); } catch { /* optional */ }
      e.currentTarget.replaceWith(h('span.chip.brand', ic('bell', 14), t('crew.shift_on')));
    };
    return h('div.stack',
      recent ? h('div.card.tone-ok.stack',
        h('div.row.nowrap', h('div.icon-circle.ok', ic('circle-check', 24)),
          h('div.grow', h('strong', t('crew.call_done')), h('p.small', t('crew.call_done_hint'))))) : null,
      h('div.card.idle',
        h('div.icon-circle', ic('ambulance', 36)),
        h('h2', t('crew.waiting')),
        h('p.muted', t('crew.waiting_hint')),
        h('span.chip.green', ic('circle-check', 14), t('crew.free')),
        audio?.state === 'running' ? h('span.chip.brand', ic('bell', 14), t('crew.shift_on'))
          : h('div.stack.tight', h('button.btn.primary.big.block', { type: 'button', onclick: unlock }, ic('bell', 20), t('crew.start_shift')),
            h('p.tiny.muted', t('crew.start_shift_hint'))),
        closed ? h('p.tiny.muted', t('crew.last_call', { time: new Date(closed.updatedAt).toLocaleTimeString() })) : null));
  }

  function callHeader(item) {
    const fresh = !item.crewStatus;
    return h(fresh ? 'div.alert-card' : 'div.card.stack',
      h('div.row.between', priorityBadge(item.priority),
        h(fresh ? 'span.chip' : 'span.timer', { dataset: { since: item.createdAt } }, since(item.createdAt))),
      h('h2', fresh ? t('crew.new_call') : t(`phase.${phaseOf(item)}`)),
      isMedic && item.category ? h('p.small', h('strong', t(`category.${item.category}`)), item.triageReason ? ` · ${item.triageReason}` : '') : null,
      isMedic && caseBadges(item).length ? h('div.row.tight', ...caseBadges(item)) : null);
  }

  function etaBlock(item) {
    const marker = own(item);
    if (!marker) return h('div.card', h('p.muted', t('crew.no_position')));
    const toHospital = marker.heading === 'hospital';
    return h('div.card.stack',
      h('div.eta-card',
        h('div.icon-circle.ink', { style: { width: '52px', height: '52px', borderRadius: '16px' } }, ic('ambulance', 26)),
        h('div.grow',
          marker.arrived ? h('div.big', { style: { color: 'var(--ok)' } }, t('crew.on_scene'))
            : h('div.big', h('span', { dataset: { countdown: String(Date.now() + marker.etaSeconds * 1000) } }, duration(marker.etaSeconds))),
          h('div.sub', marker.arrived ? t('crew.on_scene_hint')
            : `${toHospital ? t('crew.to_hospital') : t('crew.to_patient')} · ${t('common.distance_m', { m: marker.remainingM })}`))),
      toHospital && item.destination ? navLinks(item.destination.location)
        : marker.arrived ? null : navLinks(item.location));
  }

  function statusBlock(item) {
    const index = STATUS_FLOW.indexOf(item.crewStatus ?? '');
    const next = STATUS_FLOW[index + 1];
    const key = String(item.crewStatus ?? null);
    return h('div.card.stack',
      h('div.status-track', STATUS_FLOW.map((status, i) => h(`div${i <= index ? '.done' : ''}`, t(`crew.${status}`)))),
      next ? h(`button.btn.huge.block.${next === 'en_route' ? 'danger' : 'primary'}`, {
        type: 'button',
        onclick: e => busy(e.currentTarget, async () => {
          await post(`/api/cases/${item.id}/crew-status`, { status: next });
          toast(t(`crew.done.${next}`), 'ok');
        }),
      }, ic(NEXT_ICON[key], 24), t(NEXT_LABEL[key])) : h('div.ready-done', ic('circle-check', 22), t('crew.handed_over')));
  }

  function destinationBlock(item) {
    if (!item.destination) return null;
    return h('div.card.stack',
      cardHead(t('crew.destination'), 'hospital', item.status === 'ready' ? h('span.chip.green', ic('check', 14), t('crew.hospital_ready')) : h('span.chip.amber', t('crew.hospital_waiting'))),
      h('div.row.nowrap', h('div.icon-circle.blue', ic('hospital', 22)),
        h('div.grow', h('strong', item.destination.label), item.destination.etaMinutes !== undefined
          ? h('div.tiny.muted', `${item.destination.etaMinutes} min · ${t('label.estimate')}`) : null)),
      navLinks(item.destination.location, t('crew.to_hospital')));
  }

  // ---- Medic tabs ----------------------------------------------------------------------------------------------

  function formsFor(id) {
    if (!forms.has(id)) forms.set(id, { vitals: vitalsForm(id), history: historyPanel(id), family: familyPanel(id) });
    return forms.get(id);
  }

  function vitalsForm(id) {
    const inputs = {};
    const numberField = (key, label, step = 1) => {
      inputs[key] = h('input', { type: 'number', inputmode: 'decimal', step, min: RANGES[key][0], max: RANGES[key][1], oninput: update });
      return h('label.field', t(label), inputs[key]);
    };
    inputs.consciousness = h('select', { onchange: update }, h('option', { value: '' }, '—'),
      ['A', 'C', 'V', 'P', 'U'].map(level => h('option', { value: level }, `${level} · ${t(`acvpu.${level}`)}`)));
    inputs.oxygen = h('input', { type: 'checkbox', onchange: update });
    inputs.group = h('select', { onchange: update }, ['adult', 'child', 'pregnant'].map(group => h('option', { value: group }, t(`group.${group}`))));
    const checklist = Object.fromEntries(CHECKLIST.map(key => [key, h('input', { type: 'checkbox' })]));
    const notes = h('textarea', { maxlength: 1000, rows: 2, placeholder: t('medic.notes_placeholder') });
    const preview = h('div');
    const save = h('button.btn.primary.big.block', { type: 'submit' }, ic('send', 20), t('medic.save_vitals'));
    const values = () => {
      const result = {};
      for (const key of Object.keys(RANGES)) {
        const raw = inputs[key].value.trim().replace(',', '.');
        if (raw === '') continue;
        const value = Number(raw);
        const [min, max] = RANGES[key];
        const ok = Number.isFinite(value) && value >= min && value <= max;
        inputs[key].setAttribute('aria-invalid', String(!ok));
        if (ok) result[key] = value;
      }
      if (inputs.consciousness.value) result.consciousness = inputs.consciousness.value;
      if (inputs.oxygen.checked) result.oxygen = true;
      return result;
    };
    function update() {
      clear(preview, h('div.row', news2Block(previewNews2({ oxygen: inputs.oxygen.checked, ...values() }, inputs.group.value)), h('span.chip', t('medic.preview'))));
    }
    const form = h('form.stack', {
      onsubmit: event => {
        event.preventDefault();
        const payload = { ...values(), oxygen: inputs.oxygen.checked, patientGroup: inputs.group.value };
        const checked = Object.fromEntries(Object.entries(checklist).map(([key, box]) => [key, box.checked]));
        if (Object.values(checked).some(Boolean)) payload.checklist = checked;
        if (notes.value.trim()) payload.notes = notes.value.trim();
        busy(save, async () => {
          await post(`/api/cases/${id}/vitals`, payload);
          toast(t('medic.vitals_saved'), 'ok');
        });
      },
    },
    h('div.form-grid',
      numberField('respiratoryRate', 'vital.rr'), numberField('spo2', 'vital.spo2'), numberField('systolicBp', 'vital.sbp'),
      numberField('pulse', 'vital.pulse'), numberField('temperature', 'vital.temp', 0.1),
      h('label.field', t('vital.acvpu'), inputs.consciousness), h('label.field', t('medic.patient_group'), inputs.group)),
    h('label.check', inputs.oxygen, t('vital.oxygen_given')),
    preview,
    h('details.more', h('summary', ic('chevron-right', 16), t('medic.call_card')),
      h('div.stack.tight', { style: { marginTop: '10px' } }, CHECKLIST.map(key => h('label.check', checklist[key], t(`checklist.${key}`))), notes)),
    save,
    ctx.scenario?.vitals ? h('button.btn.ghost.small', {
      type: 'button',
      onclick: () => {
        const sample = ctx.scenario.vitals;
        for (const key of Object.keys(RANGES)) if (sample[key] !== undefined) inputs[key].value = String(sample[key]);
        inputs.consciousness.value = sample.consciousness ?? '';
        inputs.oxygen.checked = Boolean(sample.oxygen);
        update();
      },
    }, ic('sparkles', 16), t('medic.fill_sample')) : null);
    update();
    return form;
  }

  function historyPanel(id) {
    const first = h('input', { type: 'text', maxlength: 64, placeholder: t('history.first_name'), autocomplete: 'off' });
    const last = h('input', { type: 'text', maxlength: 64, placeholder: t('history.last_name'), autocomplete: 'off' });
    const demoId = h('input', { type: 'text', maxlength: 64, placeholder: 'DEMO-001', autocomplete: 'off' });
    const consent = h('input', { type: 'checkbox' });
    const result = h('div.stack.tight');
    const searchButton = h('button.btn.primary.block', { type: 'submit' }, ic('search', 18), t('history.search'));
    const confirmButton = h('button.btn.primary.block', { type: 'button' }, ic('file-text', 18), t('history.open'));
    const confirmRow = h('div.stack.hidden', h('label.field', t('history.demo_id'), demoId), h('label.check', consent, t('history.consent')), confirmButton);
    const search = h('form.stack', {
      onsubmit: event => {
        event.preventDefault();
        busy(searchButton, async () => {
          const found = await post(`/api/cases/${id}/history/search`, { firstName: first.value.trim(), lastName: last.value.trim() });
          clear(result, h(`div.notice${found.result === 'none' ? '.warn' : '.brand'}`, ic(found.result === 'none' ? 'circle-help' : 'user-check', 18), h('span', found.message)));
          if (found.result === 'single') demoId.value = found.candidates[0].demoId;
          confirmRow.classList.toggle('hidden', found.result === 'none');
        });
      },
    }, first, last, searchButton);
    confirmButton.addEventListener('click', () => busy(confirmButton, async () => {
      if (!consent.checked) throw new Error(t('history.consent_required'));
      await post(`/api/cases/${id}/history/confirm`, { demoId: demoId.value.trim(), consent: true });
      toast(t('history.opened'), 'ok');
    }));
    return h('div.stack', search, result, confirmRow);
  }

  function familyPanel(id) {
    const consent = h('input', { type: 'checkbox' });
    const output = h('div.stack.tight');
    const send = (button, through) => busy(button, async () => {
      if (!consent.checked) throw new Error(t('family.consent_required'));
      const result = await post(`/api/cases/${id}/family-notification`, { consent: true, ...(through ? { send: true } : {}) });
      clear(output,
        h('div.notice.brand', ic('message-square', 16), h('span', result.smsText)),
        result.recipient ? h('p.small', `${t('family.to')}: ${result.recipient.name} · ${result.recipient.phone}`) : h('p.small.muted', t('family.no_contact')),
        result.delivery ? h(`div.notice.${result.delivery.status === 'queued' ? 'ok' : 'warn'}`, h('span', t(`family.delivery.${result.delivery.status}`))) : null,
        !through && result.smsUri ? h('a.btn.small.outline', { href: result.smsUri }, ic('send', 16), t('family.open_sms')) : null);
    });
    return h('div.stack',
      h('label.check', consent, t('family.consent')),
      h('div.row', h('button.btn.small.outline', { type: 'button', onclick: e => send(e.currentTarget, false) }, t('family.prepare')),
        h('button.btn.small.primary', { type: 'button', onclick: e => send(e.currentTarget, true) }, ic('send', 15), t('family.send_gateway'))),
      output, h('p.tiny.muted', t('family.privacy')));
  }

  async function loadHospitalRec(item) {
    try {
      hospitalRecs.set(item.id, await get(`/api/cases/${item.id}/hospital-recommendation`));
    } catch (error) {
      hospitalRecs.set(item.id, { error: error.message });
    }
    renderAll();
  }

  function hospitalTab(item) {
    const rec = hospitalRecs.get(item.id);
    const options = [rec?.recommended, rec?.runnerUp].filter(Boolean);
    const target = hospitals.find(entry => entry.id === item.hospitalId);
    return h('div.stack',
      target ? h(`div.card.${item.status === 'ready' ? 'tone-ok' : 'tone-brand'}`,
        h('div.row.nowrap', h(`div.icon-circle.${item.status === 'ready' ? 'ok' : 'blue'}`, ic('hospital', 22)),
          h('div.grow', h('strong', target.label), h('div.small', item.status === 'ready' ? t('crew.hospital_ready') : t('crew.hospital_waiting'))))) : null,
      h('div.card.stack',
        cardHead(t('medic.hospital'), 'hospital', h('button.btn.small.ghost', { type: 'button', onclick: () => loadHospitalRec(item) }, ic('refresh-cw', 15))),
        !rec ? h('p.muted', t('common.loading')) : rec.error ? h('div.notice.danger', h('span', rec.error)) : null,
        rec && !rec.error ? h('p.small.muted', t('medic.needed_capability', { capability: t(`capability.${rec.neededCapability}`) })) : null,
        options.map((option, index) => h(`div.option${index === 0 ? '.best' : ''}`,
          h('strong', option.label),
          option.hospitalId === item.hospitalId ? h('span.chip.green', t('medic.current'))
            : h(`button.btn.small.${index === 0 ? 'primary' : 'outline'}`, {
              type: 'button', disabled: !['dispatched', 'pre_alerted', 'ready'].includes(item.status),
              onclick: e => busy(e.currentTarget, async () => {
                await post(`/api/cases/${item.id}/pre-alert`, { hospitalId: option.hospitalId });
                toast(t('medic.prealert_sent', { hospital: option.label }), 'ok');
              }),
            }, item.hospitalId ? t('medic.retarget') : t('medic.prealert')),
          h('div.reason', option.reason))),
        rec && !rec.error && options.length === 0 ? h('div.notice.danger', h('span', t('medic.no_hospital'))) : null,
        decisionSupport(rec?.decisionSupport)),
      item.hospitalId ? h('div.card.stack', cardHead(t('family.title'), 'phone'), formsFor(item.id).family) : null);
  }

  function historyTab(item) {
    const selection = new Set(item.history?.sharedEntryIds ?? []);
    return h('div.card.stack',
      cardHead(t('history.title'), 'file-text', h('span.chip.brand', t('label.fictional'))),
      item.history
        ? [historyEntries(item.history, { selectable: Boolean(item.hospitalId), selected: selection }),
          item.hospitalId ? h('button.btn.primary.block', {
            type: 'button',
            onclick: e => busy(e.currentTarget, async () => {
              await post(`/api/cases/${item.id}/history/share`, { entryIds: [...selection] });
              toast(t('history.shared'), 'ok');
            }),
          }, ic('send', 18), t('history.share')) : h('p.small.muted', t('history.share_after_prealert'))]
        : [formsFor(item.id).history,
          ctx.scenario?.history ? h('p.tiny.muted', t('history.demo_hint', { name: `${ctx.scenario.history.firstName} ${ctx.scenario.history.lastName}`, id: ctx.scenario.history.demoId })) : null]);
  }

  function renderNav(item) {
    if (!isMedic) return;
    const tabs = [
      ['call', 'ambulance', t('crew.tab.call'), false],
      ['vitals', 'heart-pulse', t('crew.tab.vitals'), Boolean(item && !item.vitals)],
      ['hospital', 'hospital', t('crew.tab.hospital'), Boolean(item?.vitals && !item.hospitalId)],
    ];
    clear(nav, tabs.map(([key, iconName, label, dot]) => h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(tab === key), disabled: !item && key !== 'call',
      onclick: () => { tab = key; renderAll(); scrollTo(0, 0); },
    }, ic(iconName, 22), label, dot ? h('span.dot') : null)));
  }

  // ---- Render --------------------------------------------------------------------------------------------------

  function renderAll() {
    const item = current();
    renderNav(item);
    if (!item) {
      tab = 'call';
      render([['idle', [lastClosed()?.id, session.lang], idle]]);
      lastFocus = null;
      return;
    }
    if (!isMedic || tab === 'call') {
      const showMap = Boolean(item.location);
      render([
        ['head', [item.id, item.priority, item.category, phaseOf(item), Boolean(item.crewStatus), item.triageReason, caseBadges(item).length, session.lang], () => callHeader(item)],
        showMap && ['map', [item.id], () => mapWrap],
        ['eta', [item.id, own(item) && [own(item).etaSeconds, own(item).remainingM, own(item).arrived, own(item).heading], item.destination?.hospitalId, item.simulation?.running, session.lang], () => etaBlock(item)],
        ['status', [item.id, item.crewStatus, session.lang], () => statusBlock(item)],
        !isMedic && ['destination', [item.id, item.destination, item.status, session.lang], () => destinationBlock(item)],
        isMedic && ['responders', [item.id, responderSignature(item), session.lang], () => h('div.card', cardHead(t('calls.responders'), 'users'), ...responderRows(item))],
        isMedic && ['medid', [item.id, item.medicalId, session.lang], () => (item.medicalId ? medicalIdCard(item.medicalId) : h('p.small.muted', { style: { textAlign: 'center' } }, t('medic.no_medical_id')))],
      ]);
      if (showMap) {
        view.invalidate();
        // Re-frame when the call or the leg changes (to the patient, then to the hospital).
        const leg = `${item.id}:${own(item)?.heading ?? ''}:${Boolean(own(item)?.arrived)}`;
        drawCase(view, item, { hospitals: isMedic ? hospitals : [], focus: lastFocus !== leg });
        if (!isMedic && item.destination) {
          view.marker('dest', 'hospital', [item.destination.location.lat, item.destination.location.lng], { kind: 'hospital', label: item.destination.label });
        }
        lastFocus = leg;
      }
      return;
    }
    if (tab === 'vitals') {
      render([
        item.vitals && ['current', [item.id, item.vitals, session.lang], () => h('div.card.stack', cardHead(t('medic.vitals'), 'heart-pulse',
          h('span.tiny.muted', new Date(item.vitals.updatedAt).toLocaleTimeString())), news2Block(item.vitals.news2), vitalsGrid(item.vitals))],
        ['form', [item.id], () => h('div.card.stack', cardHead(item.vitals ? t('crew.new_reading') : t('medic.vitals'), 'activity'), formsFor(item.id).vitals)],
      ]);
      return;
    }
    if (tab === 'hospital') {
      if (!hospitalRecs.has(item.id)) void loadHospitalRec(item);
      render([['hospital', [item.id, item.hospitalId, item.status, hospitalRecs.get(item.id), hospitals.length, session.lang], () => hospitalTab(item)]]);
      return;
    }
    tab = 'call';
    renderAll();
  }

  function onCases(next) {
    const announce = primed;
    primed = true;
    for (const item of next) {
      if (known.has(item.id)) continue;
      known.add(item.id);
      if (announce && item.status !== 'closed') {
        alertNew(item);
        tab = 'call';
      }
    }
    cases = next;
    renderAll();
  }

  const offCases = on('cases', onCases);
  if (isMedic) get('/api/roster').then(result => { hospitals = result.hospitals; renderAll(); }).catch(() => {});
  renderAll();
  return () => {
    offCases();
    conn.off();
    offStrip();
    view.map.remove();
  };
}
