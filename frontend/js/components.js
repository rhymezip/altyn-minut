import { session } from './api.js';
import { clock, duration, h, since } from './dom.js';
import { t } from './i18n.js';

export const STATUS_ORDER = ['open', 'dispatched', 'pre_alerted', 'ready', 'closed'];
const PRIORITY_RANK = { P1: 0, P2: 1, P3: 2 };

export function priorityBadge(priority) {
  return h(`span.badge.${priority.toLowerCase()}`, t(`priority.${priority}`));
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

/** Badges a call card carries (queue and detail): source, can't speak, worsened, CPR started, simulation. */
export function caseBadges(item) {
  const badges = [];
  if (item.suspectedArrest) badges.push(h('span.badge.red', t('badge.arrest')));
  if (item.source === 'sms') badges.push(h('span.badge.dark', 'SMS'));
  if (item.source === 'qr') badges.push(h('span.badge.blue', 'QR'));
  if (item.cantSpeak) badges.push(h('span.badge.amber', t('badge.cant_speak')));
  if (item.worsened) badges.push(h('span.badge.red', `⚠ ${t('badge.worsened')}`));
  if (item.volunteers?.some(v => v.status === 'cpr_started' || v.events?.some(e => e.status === 'cpr_started'))) {
    badges.push(h('span.badge.green', `♥ ${t('badge.cpr_started')}`));
  }
  if (item.simulation?.running) badges.push(h('span.badge.gold', t('badge.simulation')));
  if (item.cancelled) badges.push(h('span.badge.outline', t('badge.cancelled')));
  if (item.medicalIdAttached) badges.push(h('span.badge.blue', t('badge.medical_id')));
  return badges;
}

export function statusSteps(status) {
  const index = STATUS_ORDER.indexOf(status);
  return h('div.steps', STATUS_ORDER.map((item, i) => h(`div.step${i <= index ? '.done' : ''}${i === index ? '.now' : ''}`, t(`status.${item}`))));
}

export function callCard(item, { selected, onSelect, fresh }) {
  return h(`button.call.${item.priority}${item.status === 'closed' ? '.closed' : ''}${fresh ? '.flash' : ''}`, {
    type: 'button', 'aria-current': selected ? 'true' : undefined, onclick: onSelect,
  },
  h('div.title', priorityBadge(item.priority), h('span.grow', t(`category.${item.category ?? 'other'}`)),
    item.status === 'closed' ? h('span.faint.small', clock(item.updatedAt)) : h('span.timer.small', { dataset: { since: item.createdAt } }, since(item.createdAt))),
  h('div.meta', h('span', t(`status.${item.status}`)), ...caseBadges(item)));
}

export function decisionSupport(text) {
  return h('p.decision-support', text || t('label.decision_support'));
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
    const shown = value === undefined ? '—' : key === 'oxygen' ? (value ? t('common.yes') : t('common.no')) : `${String(value).replace('.', session.lang === 'en' ? '.' : ',')}`;
    const score = scores[key];
    return h(`div.vital${score ? `.s${score}` : ''}`, h('div.name', t(label)), h('div.val', shown, h('span.small.muted', value === undefined || !unit ? '' : ` ${unit}`)));
  }));
}

export function medicalIdCard(medicalId) {
  if (!medicalId) return null;
  const list = items => (items?.length ? items.join(', ') : '—');
  return h('div.card',
    h('div.card-head', h('h3', t('medid.title')), h('span.badge.gold', t('label.synthetic'))),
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
    h('div.row', h('span.badge.gold', history.label), history.demoId ? h('span.mono', history.demoId) : null),
    history.entries.map(entry => {
      const text = entry.kind === 'visit'
        ? `${entry.department} · ${entry.reason}`
        : `${t(`history.kind.${entry.kind}`)}: ${entry.text}`;
      const line = h('div', h('strong', entry.date), ' · ', text, h('div.small.muted', `${t('history.source')}: ${entry.source}`));
      if (!selectable) return h('div.notice', line);
      const box = h('input', { type: 'checkbox', checked: selected.has(entry.id), onchange: e => (e.target.checked ? selected.add(entry.id) : selected.delete(entry.id)) });
      return h('label.notice.check', box, line);
    }));
}

/** Responder rows with live ETA (seconds counted down locally between snapshots). */
export function responderRows(item) {
  const rows = [];
  for (const responder of item.responders ?? []) {
    const icon = responder.responder.startsWith('ambulance') ? '🚑' : responder.responder === 'aed' ? '⚡' : '♥';
    const volunteer = item.volunteers?.find(v => v.markerId === responder.markerId);
    const status = volunteer ? t(`vstatus.${volunteer.status}`) : item.crewStatus ? t(`crew.${item.crewStatus}`) : t('crew.en_route');
    rows.push(h('div.responder',
      h('span', { 'aria-hidden': 'true', style: { fontSize: '18px' } }, icon),
      h('div', h('strong', responder.label), h('div.small.muted', status, ' · ', t('common.distance_m', { m: responder.remainingM }))),
      h('div.eta', responder.arrived ? h('span.badge.green', t('common.arrived'))
        : [h('span', { dataset: { countdown: String(Date.now() + responder.etaSeconds * 1000) } }, duration(responder.etaSeconds)), h('small', t('label.estimate'))])));
  }
  return rows;
}

export function timeline(entries) {
  if (!entries?.length) return h('p.muted.small', t('audit.empty'));
  return h('div.stack.tight', entries.slice(-14).reverse().map(entry => h('div.row.small',
    h('span.mono.faint', clock(entry.at)), h('strong', t(`action.${entry.action}`, {}, entry.action)), h('span.muted', entry.actorId))));
}

export function emptyState(text) {
  return h('div.detail-empty', h('div', { style: { fontSize: '40px', opacity: 0.3 } }, '◎'), h('p', text));
}
