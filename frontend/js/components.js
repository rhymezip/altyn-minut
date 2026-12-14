import { session } from './api.js';
import { clock, duration, h, since } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';

export const STATUS_ORDER = ['open', 'dispatched', 'pre_alerted', 'ready', 'closed'];
/** The one progress line every screen shows (server field `phase`; derived for older servers). */
export const PHASES = ['received', 'en_route', 'on_scene', 'transporting', 'closed'];
export function phaseOf(item) {
  if (item.phase) return item.phase;
  if (item.status === 'closed') return item.cancelled ? 'cancelled' : 'closed';
  if (item.crewStatus === 'transporting' || item.crewStatus === 'handover') return 'transporting';
  if (item.crewStatus === 'arrived') return 'on_scene';
  return item.status === 'open' ? 'received' : 'en_route';
}
const PRIORITY_RANK = { P1: 0, P2: 1, P3: 2 };
const PRIORITY_ICON = { P1: 'triangle-alert', P2: 'circle-dot', P3: 'check' };
export const CATEGORY_ICON = { heart: 'heart-pulse', trauma: 'activity', child: 'baby', pregnancy: 'hand-heart', other: 'circle-help' };

export const ic = (name, size = 18, extra = {}) => icon(name, { size, ...extra });

export function priorityBadge(priority) {
  return h(`span.chip.${priority.toLowerCase()}`, ic(PRIORITY_ICON[priority], 14, { stroke: 2.6 }), t(`priority.${priority}`));
}

export function sortCases(cases) {
  return [...cases].sort((a, b) => {
    const closed = Number(a.status === 'closed') - Number(b.status === 'closed');
    if (closed) return closed;
    const rank = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (rank && a.status !== 'closed') return rank;
    return String(b.createdAt).localeCompare(String(a.createdAt));
  });
}

export const cprStarted = item => Boolean(item.volunteers?.some(v => v.status === 'cpr_started' || v.events?.some(e => e.status === 'cpr_started')));

/** Short badges of a call: suspected arrest, SMS/QR source, can't speak, worsened, CPR started, simulation. */
export function caseBadges(item) {
  const badges = [];
  if (item.suspectedArrest) badges.push(h('span.chip.red', ic('heart-pulse', 14), t('badge.arrest')));
  if (item.source === 'sms') badges.push(h('span.chip.dark', ic('message-square', 14), 'SMS'));
  if (item.source === 'qr') badges.push(h('span.chip.blue', ic('id-card', 14), 'QR'));
  if (item.cantSpeak) badges.push(h('span.chip.amber', ic('message-square', 14), t('badge.cant_speak')));
  if (item.worsened) badges.push(h('span.chip.red', ic('triangle-alert', 14), t('badge.worsened')));
  if (cprStarted(item)) badges.push(h('span.chip.green', ic('heart', 14), t('badge.cpr_started')));
  if (item.simulation?.running) badges.push(h('span.chip.violet', ic('route', 14), t('badge.simulation')));
  if (item.cancelled) badges.push(h('span.chip', ic('ban', 14), t('badge.cancelled')));
  return badges;
}

export function statusSteps(item) {
  const phase = phaseOf(item);
  const index = PHASES.indexOf(phase === 'cancelled' ? 'closed' : phase);
  return h('div.steps', PHASES.map((step, i) => h(`div.step${i <= index ? '.done' : ''}${i === index ? '.now' : ''}`,
    t(`phase.${phase === 'cancelled' && step === 'closed' ? 'cancelled' : step}`))));
}

export function callCard(item, { selected, onSelect, fresh }) {
  return h(`button.call.${item.priority}${item.status === 'closed' ? '.closed' : ''}${fresh ? '.flash' : ''}`, {
    type: 'button', 'aria-current': selected ? 'true' : undefined, onclick: onSelect,
  },
  h('div.title', priorityBadge(item.priority), h('span.grow', t(`category.${item.category ?? 'other'}`)),
    item.status === 'closed' ? h('span.faint.small', clock(item.updatedAt))
      : h('span.timer.small', { dataset: { since: item.createdAt } }, since(item.createdAt))),
  h('div.meta', h('span', t(`phase.${phaseOf(item)}`)), ...caseBadges(item)));
}

export function decisionSupport(text) {
  return h('p.decision-support', ic('shield-check', 15), h('span', text || t('label.decision_support')));
}

export function cardHead(title, iconName, ...right) {
  return h('div.card-head', h('h3', iconName ? ic(iconName, 18) : null, title), right.filter(Boolean).length ? h('div.row.tight', right) : null);
}

export function emptyState(text, iconName = 'radio', hint) {
  return h('div.detail-empty', h('div.icon-circle', ic(iconName, 30)), h('strong', text), hint ? h('p.small.muted', hint) : null);
}

// ---- Clinical ------------------------------------------------------------------------------------------------

const VITAL_FIELDS = [
  ['respiratoryRate', 'vital.rr', '/min'], ['spo2', 'vital.spo2', '%'], ['oxygen', 'vital.oxygen', ''],
  ['systolicBp', 'vital.sbp', 'mmHg'], ['pulse', 'vital.pulse', '/min'], ['consciousness', 'vital.acvpu', ''],
  ['temperature', 'vital.temp', '°C'],
];

export function news2Block(news2) {
  if (!news2) return h('p.muted', t('news2.none'));
  if (!news2.applicable) {
    return h('div.news2', h('div.score.na', 'N/A'), h('div', h('strong', t('news2.na')), h('div.small.muted', news2.reason ?? '')));
  }
  return h('div.news2',
    h(`div.score.${news2.risk ?? 'low'}`, String(news2.total)),
    h('div',
      h('strong', `NEWS2 · ${news2.riskLabel ?? t(`news2.risk.${news2.risk}`)}`),
      h('div.small.muted', news2.complete ? t('news2.complete') : t('news2.partial', { n: news2.missing.length }))));
}

export function vitalsGrid(vitals) {
  if (!vitals) return null;
  const scores = vitals.news2?.scores ?? {};
  return h('div.vitals-grid', VITAL_FIELDS.map(([key, label, unit]) => {
    const value = vitals.current[key];
    const shown = value === undefined ? '—' : key === 'oxygen' ? (value ? t('common.yes') : t('common.no'))
      : String(value).replace('.', session.lang === 'en' ? '.' : ',');
    const score = scores[key];
    return h(`div.vital${score ? `.s${score}` : ''}`, h('div.name', t(label)),
      h('div.val', shown, h('span.small.muted', value === undefined || !unit ? '' : ` ${unit}`)));
  }));
}

export function medicalIdCard(medicalId) {
  if (!medicalId) return null;
  const list = items => (items?.length ? items.join(', ') : '—');
  return h('div.card',
    cardHead(t('medid.title'), 'id-card'),
    h('dl.kv',
      h('dt', t('medid.blood')), h('dd', medicalId.bloodType ?? '—'),
      h('dt', t('medid.allergies')), h('dd', list(medicalId.allergies)),
      h('dt', t('medid.chronic')), h('dd', list(medicalId.chronicConditions)),
      h('dt', t('medid.medications')), h('dd', list(medicalId.medications)),
      medicalId.birthYear ? [h('dt', t('medid.birth_year')), h('dd', String(medicalId.birthYear))] : null,
      medicalId.emergencyContact ? [h('dt', t('medid.contact')), h('dd', `${medicalId.emergencyContact.name} · ${medicalId.emergencyContact.phone}`)] : null,
      medicalId.notes ? [h('dt', t('medid.notes')), h('dd', medicalId.notes)] : null));
}

export function historyEntries(history, { selectable = false, selected = new Set() } = {}) {
  if (!history) return null;
  return h('div.stack.tight',
    history.demoId ? h('div.row', h('span.chip.brand', ic('id-card', 14), history.demoId), h('span.small.muted', `${history.firstName ?? ''} ${history.lastName ?? ''}`)) : null,
    history.entries.map(entry => {
      const text = entry.kind === 'visit' ? `${entry.department} · ${entry.reason}` : `${t(`history.kind.${entry.kind}`)}: ${entry.text}`;
      const line = h('div.grow', h('strong', entry.date), ' · ', text, h('div.small.muted', `${t('history.source')}: ${entry.source}`));
      if (!selectable) return h('div.notice.brand', ic('file-text', 16), line);
      const box = h('input', { type: 'checkbox', checked: selected.has(entry.id), onchange: e => (e.target.checked ? selected.add(entry.id) : selected.delete(entry.id)) });
      return h('label.notice.brand.check', box, line);
    }));
}

const RESPONDER_ICON = { ambulance: 'ambulance', ambulance2: 'ambulance', cpr: 'heart', aed: 'zap' };
const RESPONDER_TONE = { ambulance: 'ink', ambulance2: 'ink', cpr: '', aed: 'amber' };

/** Responder rows with live ETA (counted down locally between snapshots). */
export function responderRows(item) {
  return (item.responders ?? []).map(responder => {
    const volunteer = item.volunteers?.find(v => v.markerId === responder.markerId);
    const status = volunteer ? t(`vstatus.${volunteer.status}`) : t(`crew.${item.crewStatus ?? 'en_route'}`);
    const tone = RESPONDER_TONE[responder.responder];
    return h('div.responder',
      h(`div.icon-circle${tone ? `.${tone}` : ''}`, { style: { width: '40px', height: '40px', borderRadius: '13px' } },
        ic(RESPONDER_ICON[responder.responder] ?? 'heart', 20)),
      h('div.who', h('strong', responder.label), h('span', status, ' · ', t('common.distance_m', { m: responder.remainingM }))),
      h('div.eta', responder.arrived ? h('span.chip.green', ic('check', 14), t('common.arrived'))
        : [h('span', { dataset: { countdown: String(Date.now() + responder.etaSeconds * 1000) } }, duration(responder.etaSeconds)), h('small', t('label.estimate'))]));
  });
}

/** What changes the responder rows (a section signature; the local countdown is not part of it). */
export const responderSignature = item => [
  (item.responders ?? []).map(r => [r.markerId, r.etaSeconds, r.remainingM, r.arrived, r.label]),
  item.crewStatus ?? null, (item.volunteers ?? []).map(v => [v.markerId, v.status]),
];

export function timeline(entries) {
  if (!entries?.length) return h('p.muted.small', t('audit.empty'));
  return h('div.stack.tight', entries.slice(-14).reverse().map(entry => h('div.row.small.nowrap',
    h('span.mono.faint', clock(entry.at)), h('strong.grow', t(`action.${entry.action}`, {}, entry.action)), h('span.muted.tiny', entry.actorId))));
}
