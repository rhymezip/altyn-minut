import { get, on, post } from '../api.js';
import { ic } from '../components.js';
import { busy, clear, h, toast } from '../dom.js';
import { t } from '../i18n.js';

const STATE_TONE = { eligible: 'green', on_case: 'gold', unverified: 'amber', cert_expired: 'red', unavailable: 'outline', disabled: 'outline' };

/** Five stars, the first `n` filled. */
export function stars(n, size = 15) {
  return h('span.stars', { 'aria-label': `${n}/5` }, [1, 2, 3, 4, 5].map(i => {
    const star = ic('star', size);
    if (i <= n) star.classList.add('on');
    return star;
  }));
}

/** Volunteer register with the rating board: who helped, how often, and who may be alerted (verified, valid CPR certificate). */
export function mount(main, ctx) {
  ctx.setTitle(t('nav.volunteers'));
  const summary = h('div.grid.cols-4');
  const board = h('div.card.stack');
  const tbody = h('tbody');
  const search = h('input', { type: 'search', placeholder: t('volunteers.search'), oninput: () => render() });
  let data = null;
  clear(main, h('div.stack',
    summary,
    board,
    h('div.card.flush',
      h('div.row.between', { style: { padding: '14px 16px' } }, h('h3', t('volunteers.register')), search),
      h('div.table-wrap', h('table.data',
        h('thead', h('tr', [t('rating.rank'), t('rating.name'), t('rating.col'), t('volunteers.col.state'), t('volunteers.col.verified'),
          t('volunteers.col.available'), t('volunteers.col.cert'), t('volunteers.col.case')].map(text => h('th', text)))),
        tbody)),
      h('p.tiny.muted', { style: { padding: '10px 16px 14px' } }, t('volunteers.rule')))));

  async function update(id, patch, control) {
    await busy(control, async () => {
      await post(`/api/admin/volunteers/${id}`, patch);
      toast(t('volunteers.saved', { id }), 'ok');
      await load();
    });
  }

  function renderBoard() {
    const ranked = data.volunteers.filter(item => item.rating).sort((a, b) => a.rating.rank - b.rating.rank);
    const [first, second, third] = ranked;
    const podium = (item, place) => item ? h(`div.podium.p${place}`,
      h('div.medal', ic(place === 1 ? 'trophy' : 'medal', place === 1 ? 26 : 22)),
      h('strong', item.name),
      stars(item.rating.stars),
      h('div.pts', `${item.rating.points} ${t('rating.points')}`),
      h('div.tiny.muted', `${item.rating.missions} ${t('rating.missions')} · ${item.rating.level}`)) : null;
    clear(board,
      h('div.card-head', h('h3', ic('trophy', 18), t('rating.title')), h('span.tiny.muted', t('rating.rule'))),
      h('div.podiums', podium(second, 2), podium(first, 1), podium(third, 3)));
  }

  function render() {
    if (!data) return;
    const s = data.summary;
    clear(summary,
      h('div.card.kpi', h('span.label', t('volunteers.total')), h('span.value', String(s.total))),
      h('div.card.kpi', h('span.label', t('volunteer.state.eligible')), h('span.value', { style: { color: 'var(--ok)' } }, String(s.eligible))),
      h('div.card.kpi.gold', h('span.label', t('volunteer.state.on_case')), h('span.value', String(s.onCase))),
      h('div.card.kpi.red', h('span.label', t('volunteers.needs_attention')), h('span.value', String(s.unverified + s.certExpired)),
        h('span.sub', `${s.unverified} ${t('volunteer.state.unverified')} · ${s.certExpired} ${t('volunteer.state.cert_expired')}`)));
    renderBoard();
    const query = search.value.trim().toLowerCase();
    clear(tbody, data.volunteers
      .filter(item => !query || item.id.includes(query) || (item.name ?? '').toLowerCase().includes(query))
      .map(item => {
        const cert = h('input', { type: 'date', value: item.certExpires, 'aria-invalid': String(!item.certValid), style: { width: '150px' } });
        return h('tr',
          h('td.num', item.rating ? h('strong', `#${item.rating.rank}`) : '—'),
          h('td', h('strong', item.name ?? item.id), h('div.tiny.muted', item.id)),
          h('td', item.rating ? h('div', stars(item.rating.stars, 14), h('div.tiny.muted', `${item.rating.points} ${t('rating.points')} · ${item.rating.missions} ${t('rating.missions')}`)) : '—'),
          h('td', h(`span.badge.${STATE_TONE[item.state] ?? 'outline'}`, item.stateLabel)),
          h('td', h('label.switch', h('input', { type: 'checkbox', checked: item.verified, 'aria-label': t('volunteers.col.verified'), onchange: e => update(item.id, { verified: e.target.checked }, null) }))),
          h('td', h('label.switch', h('input', { type: 'checkbox', checked: item.available, 'aria-label': t('volunteers.col.available'), onchange: e => update(item.id, { available: e.target.checked }, null) }))),
          h('td', h('div.row.tight.nowrap', cert, h('button.btn.small', {
            type: 'button',
            onclick: e => (cert.value && cert.value !== item.certExpires ? update(item.id, { certExpires: cert.value }, e.currentTarget) : undefined),
          }, t('common.save')))),
          h('td', item.caseId ? h('span.badge.gold', t(`assignment.${item.assignment}`)) : h('span.faint', '—')));
      }));
  }

  async function load() {
    try {
      data = await get('/api/admin/volunteers');
      render();
    } catch (error) {
      clear(summary, h('div.notice.danger', error.message));
    }
  }

  // Live calls change who is on a case; refresh at most every few seconds (a simulation updates every second).
  let timer = null;
  const off = on('cases', () => {
    if (timer) return;
    timer = setTimeout(() => { timer = null; void load(); }, 3000);
  });
  void load();
  return () => {
    off();
    clearTimeout(timer);
  };
}
