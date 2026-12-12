import { get, live, on, post, session } from '../api.js';
import {
  callCard, caseBadges, decisionSupport, emptyState, historyEntries, medicalIdCard, news2Block, priorityBadge, responderRows,
  sortCases, statusSteps, vitalsGrid,
} from '../components.js';
import { busy, clear, h, keepScroll, since, toast } from '../dom.js';
import { t } from '../i18n.js';
import { createMap, drawCase } from '../map.js';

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
const RANGES = {
  respiratoryRate: [0, 80], spo2: [50, 100], systolicBp: [30, 300], pulse: [20, 300], temperature: [25, 45],
};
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

export function mount(main, ctx) {
  ctx.setTitle(t('nav.medic'));
  ctx.fullBleed();
  let cases = live.cases;
  let selectedId = null;
  // The first snapshot after opening the screen is the current state, not news.
  let primed = live.state === 'online';
  let hospitals = [];
  const panels = new Map();
  const hospitalRecs = new Map();

  const queueList = h('div.queue-list', { dataset: { scroll: 'queue' } });
  const mapEl = h('div.map');
  const detail = h('section.detail', { dataset: { scroll: 'detail' } });
  clear(main, h('div.ops',
    h('section.queue', h('div.queue-head', h('h3', t('medic.my_calls')), h('p.small.muted', t('medic.brigade_hint'))), queueList),
    h('section.map-wrap', mapEl, h('div.map-tag', h('span.badge.gold', t('label.synthetic')))),
    detail));
  const view = createMap(mapEl, ctx.scenario?.map ?? {});
  view.invalidate();

  const selected = () => cases.find(item => item.id === selectedId);

  function panelsFor(id) {
    if (!panels.has(id)) panels.set(id, { vitals: vitalsForm(id), history: historyPanel(id), family: familyPanel(id) });
    return panels.get(id);
  }

  // ---- Vitals form (persistent per case) -------------------------------------------------------------------

  function vitalsForm(id) {
    const inputs = {};
    const numberField = (key, label, step = 1) => {
      inputs[key] = h('input', { type: 'number', inputmode: 'decimal', step, min: RANGES[key][0], max: RANGES[key][1], oninput: update });
      return h('label.field', t(label), inputs[key]);
    };
    inputs.consciousness = h('select', { onchange: update }, h('option', { value: '' }, '—'), ['A', 'C', 'V', 'P', 'U'].map(level => h('option', { value: level }, `${level} · ${t(`acvpu.${level}`)}`)));
    inputs.oxygen = h('input', { type: 'checkbox', onchange: update });
    inputs.group = h('select', { onchange: update }, ['adult', 'child', 'pregnant'].map(group => h('option', { value: group }, t(`group.${group}`))));
    const checklist = Object.fromEntries(CHECKLIST.map(key => [key, h('input', { type: 'checkbox' })]));
    const notes = h('textarea', { maxlength: 1000, rows: 2, placeholder: t('medic.notes_placeholder') });
    const preview = h('div');
    const save = h('button.btn.primary', { type: 'submit' }, t('medic.save_vitals'));
    const error = h('div.notice.danger.hidden');

    function values() {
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
    }
    function update() {
      clear(preview, h('div.row', news2Block(previewNews2({ oxygen: inputs.oxygen.checked, ...values() }, inputs.group.value)), h('span.badge.outline', t('medic.preview'))));
    }
    const form = h('form.stack', {
      onsubmit: event => {
        event.preventDefault();
        error.classList.add('hidden');
        const body = { ...values(), oxygen: inputs.oxygen.checked, patientGroup: inputs.group.value };
        const checked = Object.fromEntries(Object.entries(checklist).map(([key, box]) => [key, box.checked]));
        if (Object.values(checked).some(Boolean)) body.checklist = checked;
        if (notes.value.trim()) body.notes = notes.value.trim();
        busy(save, async () => {
          try {
            await post(`/api/cases/${id}/vitals`, body);
            toast(t('medic.vitals_saved'), 'ok');
          } catch (problem) {
            clear(error, problem.message);
            error.classList.remove('hidden');
          }
        });
      },
    },
    h('div.form-grid',
      numberField('respiratoryRate', 'vital.rr'), numberField('spo2', 'vital.spo2'), numberField('systolicBp', 'vital.sbp'),
      numberField('pulse', 'vital.pulse'), numberField('temperature', 'vital.temp', 0.1),
      h('label.field', t('vital.acvpu'), inputs.consciousness),
      h('label.field', t('medic.patient_group'), inputs.group)),
    h('label.check', inputs.oxygen, t('vital.oxygen_given')),
    preview,
    h('details', h('summary.small', t('medic.call_card')),
      h('div.stack.tight', { style: { marginTop: '8px' } },
        h('div.row', CHECKLIST.map(key => h('label.check.small', checklist[key], t(`checklist.${key}`)))),
        notes)),
    error,
    h('div.row', save, h('button.btn.ghost.small', {
      type: 'button',
      onclick: () => {
        const sample = ctx.scenario?.vitals;
        if (!sample) return;
        for (const key of Object.keys(RANGES)) if (sample[key] !== undefined) inputs[key].value = String(sample[key]);
        inputs.consciousness.value = sample.consciousness ?? '';
        inputs.oxygen.checked = Boolean(sample.oxygen);
        update();
      },
    }, t('medic.fill_sample'))));
    update();
    return form;
  }

  // ---- Demo hospital history (search → confirm with consent → share) ----------------------------------------

  function historyPanel(id) {
    const first = h('input', { type: 'text', maxlength: 64, placeholder: t('history.first_name') });
    const last = h('input', { type: 'text', maxlength: 64, placeholder: t('history.last_name') });
    const demoId = h('input', { type: 'text', maxlength: 64, placeholder: 'DEMO-001' });
    const consent = h('input', { type: 'checkbox' });
    const result = h('div.stack.tight');
    const searchButton = h('button.btn', { type: 'submit' }, t('history.search'));
    const confirmButton = h('button.btn.primary', { type: 'button' }, t('history.open'));
    const confirmRow = h('div.stack.tight.hidden', h('div.row', h('label.field.grow', t('history.demo_id'), demoId)),
      h('label.check.small', consent, t('history.consent')), h('div.row', confirmButton));
    const search = h('form.stack.tight', {
      onsubmit: event => {
        event.preventDefault();
        busy(searchButton, async () => {
          const found = await post(`/api/cases/${id}/history/search`, { firstName: first.value.trim(), lastName: last.value.trim() });
          clear(result, h(`div.notice${found.result === 'none' ? '.gold' : ''}`, found.message));
          if (found.result === 'single') demoId.value = found.candidates[0].demoId;
          if (found.result !== 'none') confirmRow.classList.remove('hidden');
        });
      },
    }, h('div.row', first, last, searchButton));
    confirmButton.addEventListener('click', () => busy(confirmButton, async () => {
      if (!consent.checked) throw new Error(t('history.consent_required'));
      await post(`/api/cases/${id}/history/confirm`, { demoId: demoId.value.trim(), consent: true });
      toast(t('history.opened'), 'ok');
    }));
    return { search, confirmRow, result };
  }

  function historyCard(item, panel) {
    const shared = new Set(item.history?.sharedEntryIds ?? []);
    const selection = new Set(shared);
    const body = item.history
      ? [historyEntries(item.history, { selectable: Boolean(item.hospitalId), selected: selection }),
        item.hospitalId ? h('div.row', h('button.btn.small.primary', {
          type: 'button',
          onclick: e => busy(e.currentTarget, async () => {
            await post(`/api/cases/${item.id}/history/share`, { entryIds: [...selection] });
            toast(t('history.shared'), 'ok');
          }),
        }, t('history.share')), h('span.small.muted', t('history.share_hint'))) : h('p.small.muted', t('history.share_after_prealert'))]
      : [panel.search, panel.result, panel.confirmRow,
        ctx.scenario?.history ? h('p.small.faint', t('history.demo_hint', { name: `${ctx.scenario.history.firstName} ${ctx.scenario.history.lastName}`, id: ctx.scenario.history.demoId })) : null];
    return h('div.card', h('div.card-head', h('h3', t('history.title')), h('span.badge.gold', t('label.fictional'))), ...body);
  }

  // ---- Family notification -----------------------------------------------------------------------------------

  function familyPanel(id) {
    const consent = h('input', { type: 'checkbox' });
    const output = h('div.stack.tight');
    const send = through => busy(null, async () => {
      if (!consent.checked) throw new Error(t('family.consent_required'));
      const result = await post(`/api/cases/${id}/family-notification`, { consent: true, ...(through ? { send: true } : {}) });
      const delivery = result.delivery;
      clear(output,
        h('div.notice', result.smsText),
        result.recipient ? h('p.small', `${t('family.to')}: ${result.recipient.name} · ${result.recipient.phone}`) : h('p.small.muted', t('family.no_contact')),
        delivery ? h(`div.notice${delivery.status === 'queued' ? '.ok' : '.danger'}`, t(`family.delivery.${delivery.status}`)) : null,
        !through && result.smsUri ? h('a.btn.small', { href: result.smsUri }, t('family.open_sms')) : null);
    });
    return { consent, output, send };
  }

  function familyCard(item, panel) {
    if (!item.hospitalId || item.status === 'closed') return null;
    return h('div.card',
      h('div.card-head', h('h3', t('family.title'))),
      h('label.check.small', panel.consent, t('family.consent')),
      h('div.row', { style: { margin: '8px 0' } },
        h('button.btn.small', { type: 'button', onclick: () => panel.send(false) }, t('family.prepare')),
        h('button.btn.small.primary', { type: 'button', onclick: () => panel.send(true) }, t('family.send_gateway'))),
      panel.output,
      h('p.small.faint', t('family.privacy')));
  }

  // ---- Hospital choice and pre-alert ---------------------------------------------------------------------------

  async function loadHospitalRec(item) {
    if (item.status === 'closed') return;
    try {
      hospitalRecs.set(item.id, await get(`/api/cases/${item.id}/hospital-recommendation`));
      if (item.id === selectedId) renderDetail();
    } catch (error) {
      hospitalRecs.set(item.id, { error: error.message });
    }
  }

  function hospitalCard(item) {
    if (item.status === 'closed') return null;
    const rec = hospitalRecs.get(item.id);
    const options = [rec?.recommended, rec?.runnerUp].filter(Boolean);
    const target = hospitals.find(entry => entry.id === item.hospitalId);
    return h('div.card',
      h('div.card-head', h('h3', t('medic.hospital')), h('button.btn.small.ghost', { type: 'button', onclick: () => loadHospitalRec(item) }, `↻ ${t('common.refresh')}`)),
      target ? h('div.notice.ok', `${t('medic.prealerted')}: ${target.label}${item.status === 'ready' ? ` — ✓ ${t('hospital.ready_done')}` : ` — ${t('calls.waiting_ready')}`}`) : null,
      rec?.error ? h('div.notice.danger', rec.error) : null,
      rec && !rec.error ? h('p.small.muted', t('medic.needed_capability', { capability: t(`capability.${rec.neededCapability}`) })) : null,
      h('div.stack.tight', options.map((option, index) => h(`div.option${index === 0 ? '.best' : ''}`,
        h('strong', option.label),
        option.hospitalId === item.hospitalId ? h('span.badge.green', t('medic.current'))
          : h('button.btn.small.primary', {
            type: 'button', disabled: !['dispatched', 'pre_alerted', 'ready'].includes(item.status),
            onclick: e => busy(e.currentTarget, async () => {
              await post(`/api/cases/${item.id}/pre-alert`, { hospitalId: option.hospitalId });
              toast(t('medic.prealert_sent', { hospital: option.label }), 'ok');
            }),
          }, item.hospitalId ? t('medic.retarget') : t('medic.prealert')),
        h('div.reason', option.reason)))),
      rec && !rec.error && options.length === 0 ? h('div.notice.danger', t('medic.no_hospital')) : null,
      decisionSupport(rec?.decisionSupport));
  }

  function crewCard(item) {
    if (item.status === 'closed') return null;
    const order = ['en_route', 'arrived', 'handover'];
    const current = order.indexOf(item.crewStatus ?? '');
    return h('div.card',
      h('div.card-head', h('h3', t('medic.crew_status')), item.crewStatus ? h('span.badge.blue', t(`crew.${item.crewStatus}`)) : null),
      h('div.row', order.map((status, index) => h('button.btn.small', {
        type: 'button', disabled: index <= current,
        onclick: e => busy(e.currentTarget, () => post(`/api/cases/${item.id}/crew-status`, { status })),
      }, t(`crew.${status}`)))));
  }

  function renderQueue() {
    const shown = sortCases(cases);
    keepScroll(queueList, () => clear(queueList, shown.length === 0
      ? h('div.queue-empty', h('p', t('medic.no_calls')), h('p.small.faint', t('medic.no_calls_hint')))
      : shown.map(item => callCard(item, { selected: item.id === selectedId, onSelect: () => select(item.id) }))));
  }

  function select(id) {
    selectedId = id;
    renderQueue();
    const item = selected();
    if (item) {
      drawCase(view, item, { hospitals, focus: true });
      void loadHospitalRec(item);
    }
    renderDetail();
  }

  function renderDetail() {
    const item = selected();
    if (!item) {
      clear(detail, emptyState(t('medic.select')));
      return;
    }
    const panel = panelsFor(item.id);
    keepScroll(detail, () => clear(detail,
      h('div.card.case-head',
        h('div.line', priorityBadge(item.priority), h('h2.grow', t(`category.${item.category}`)), h('span.timer', { dataset: { since: item.createdAt } }, since(item.createdAt))),
        h('div.line', ...caseBadges(item)), statusSteps(item.status),
        item.triageReason ? h('p.small', item.triageReason) : null),
      crewCard(item),
      h('div.card', h('div.card-head', h('h3', t('calls.responders'))), responderRows(item).length ? responderRows(item) : h('p.small.muted', t('calls.no_responders'))),
      item.medicalId ? medicalIdCard(item.medicalId) : h('p.small.muted', t('medic.no_medical_id')),
      h('div.card', h('div.card-head', h('h3', t('medic.vitals')), item.vitals ? h('span.small.muted', new Date(item.vitals.updatedAt).toLocaleTimeString()) : null),
        item.vitals ? [news2Block(item.vitals.news2), vitalsGrid(item.vitals), h('hr', { style: { border: 0, borderTop: '1px solid var(--line)', margin: '12px 0' } })] : null,
        item.status !== 'closed' ? panel.vitals : null),
      hospitalCard(item),
      historyCard(item, panel.history),
      familyCard(item, panel.family)));
  }

  function onCases(next) {
    const before = new Set(cases.map(item => item.id));
    const announce = primed;
    primed = true;
    cases = next;
    const arrived = announce ? next.find(item => !before.has(item.id) && item.status !== 'closed') : undefined;
    if (arrived) toast(t('medic.new_assignment'), 'error');
    if (!selected()) selectedId = sortCases(cases).find(item => item.status !== 'closed')?.id ?? cases[0]?.id ?? null;
    renderQueue();
    const item = selected();
    drawCase(view, item, { hospitals, focus: Boolean(arrived) });
    if (item && !hospitalRecs.has(item.id)) void loadHospitalRec(item);
    renderDetail();
  }

  const offCases = on('cases', onCases);
  get('/api/roster').then(result => {
    hospitals = result.hospitals;
    const item = selected();
    drawCase(view, item, { hospitals });
  }).catch(() => {});
  onCases(cases);
  if (selectedId) select(selectedId);
  return () => {
    offCases();
    view.map.remove();
  };
}
