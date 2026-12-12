import { get, on } from '../api.js';
import { clear, dateTime, h } from '../dom.js';
import { t } from '../i18n.js';

/** Audit log: who did what and when. Details are shown as stored (never PINs, phone numbers or medical data). */
export function mount(main, ctx) {
  ctx.setTitle(t('nav.audit'));
  const filter = h('input', { type: 'search', placeholder: t('audit.filter'), oninput: () => render() });
  const tbody = h('tbody');
  const info = h('span.small.muted');
  let entries = [];
  let truncated = false;
  clear(main, h('div.card.flush',
    h('div.row.between', { style: { padding: '14px 16px' } }, h('div.stack.tight', h('h3', t('nav.audit')), info), filter),
    h('div.table-wrap', { style: { maxHeight: 'calc(100vh - 190px)' } }, h('table.data',
      h('thead', h('tr', ['#', t('audit.col.time'), t('audit.col.action'), t('audit.col.actor'), t('audit.col.case'), t('audit.col.detail')].map(text => h('th', text)))),
      tbody))));

  function render() {
    const query = filter.value.trim().toLowerCase();
    const shown = [...entries].reverse().filter(entry => !query
      || [entry.action, entry.actorId, entry.caseId ?? '', t(`action.${entry.action}`, {}, entry.action), JSON.stringify(entry.detail ?? '')]
        .some(value => value.toLowerCase().includes(query)));
    info.textContent = t('audit.count', { n: shown.length }) + (truncated ? ` · ${t('audit.truncated')}` : '');
    clear(tbody, shown.length === 0 ? h('tr', h('td', { colspan: 6 }, h('span.muted', t('audit.empty'))))
      : shown.map(entry => h('tr',
        h('td.num.faint', String(entry.seq)), h('td.nowrap', dateTime(entry.at)),
        h('td', h('strong', t(`action.${entry.action}`, {}, entry.action)), h('div.mono.faint', entry.action)),
        h('td', entry.actorId), h('td.mono', entry.caseId ? entry.caseId.slice(0, 8) : '—'),
        h('td.mono.small', { style: { maxWidth: '420px', wordBreak: 'break-word' } }, entry.detail ? JSON.stringify(entry.detail) : ''))));
  }

  async function load() {
    try {
      const data = await get('/api/audit');
      entries = data.entries;
      truncated = data.truncated;
      render();
    } catch (error) {
      clear(tbody, h('tr', h('td', { colspan: 6 }, h('div.notice.danger', error.message))));
    }
  }
  let pending;
  const off = on('cases', () => {
    clearTimeout(pending);
    pending = setTimeout(load, 500);
  });
  void load();
  return () => {
    off();
    clearTimeout(pending);
  };
}
