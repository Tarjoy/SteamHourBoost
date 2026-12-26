import { h, iconButton, searchKey, select, tabs, thumb } from '../dom.js';
import { icon } from '../icons.js';
import { errorText, hours, num, t, timeOf } from '../i18n.js';
import { act, store } from '../store.js';
import { startCards } from '../actions.js';

const ui = { query: '', filter: 'remaining', sort: 'priority', mode: 'one' };
let parts = null, painted = '';

export function render(root) {
  parts = null;
  const { connection } = store.state;
  if (connection.mode !== 'qr' || !connection.steamId) {
    root.replaceChildren(h('div.view', h('div.empty', icon('cards', 40), h('h2', t('cards_qr_title')), h('p', t('cards_qr_body')),
      h('button.btn.primary', { disabled: store.state.session.status !== 'idle', onclick: () => act('connect', 'qr', { saved: store.state.savedLogin }) }, icon('qr-code', 16), t('qr_action')))));
    return;
  }
  const input = h('input', { type: 'search', placeholder: t('search'), 'aria-label': t('search'), value: ui.query, oninput: event => { ui.query = event.target.value; update(true); } });
  parts = { bar: h('div'), sort: select([['priority', t('s_priority')], ['drops', t('s_drops')], ['hours', t('s_hours')], ['name', t('s_name')]], ui.sort, v => { ui.sort = v; update(true); }, t('sort')), actions: h('div.toolbar'), facts: h('div.facts'), table: h('div.table') };
  root.replaceChildren(h('div.view', h('div.toolbar', h('label.field', icon('magnifying-glass', 16), input), parts.bar, h('span.gap'), parts.sort), parts.facts, h('div.scroll', parts.table), parts.actions));
  painted = '';
  update();
}

const isActive = id => store.state.session.kind === 'cards' && store.state.cards.current.includes(id);
function rows() {
  const { cards } = store.state, query = searchKey(ui.query), rank = new Map(cards.priority.map((id, i) => [id, i]));
  const order = { drops: (a, b) => b.remaining - a.remaining, hours: (a, b) => b.hours - a.hours, name: () => 0, priority: (a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || b.hours - a.hours };
  return cards.games.filter(g => (ui.filter === 'remaining' ? g.remaining > 0 : ui.filter === 'done' ? !g.remaining : ui.filter === 'active' ? isActive(g.id) : true) && (!query || searchKey(g.name).includes(query) || String(g.id).startsWith(query)))
    .sort((a, b) => order[ui.sort](a, b) || a.name.localeCompare(b.name));
}

export function update(force = false) {
  if (!parts?.table.isConnected) return;
  const { cards, session, connection } = store.state, { games } = cards, left = games.filter(g => g.remaining > 0), loading = cards.status === 'loading';
  // The table is only rebuilt when something it shows has changed.
  const key = JSON.stringify([cards.updatedAt, cards.priority, cards.current, cards.queue.length, session.kind, session.status, loading, connection.status]);
  parts.facts.replaceChildren(
    h('span', h('strong', t('cards_left', { n: num(left.reduce((sum, g) => sum + g.remaining, 0)) }))), h('span', t('cards_games', { n: num(left.length) })),
    cards.status === 'error' ? h('span.bad', { role: 'alert' }, errorText(cards.error)) : h('span', loading ? (cards.progress ? t('cards_page', cards.progress) : t('cards_loading')) : cards.updatedAt ? t('cards_updated', { time: timeOf(cards.updatedAt) }) : ''),
    iconButton('arrows-clockwise', t('refresh'), () => act('cardsRefresh'), { disabled: loading, class: loading ? 'spin' : '' }));
  if (!force && key === painted) return;
  painted = key;
  parts.bar.replaceChildren(tabs('tabs', [['remaining', t('c_remaining'), num(left.length)], ['active', t('c_active'), num(cards.current.length)], ['done', t('c_done'), num(games.length - left.length)], ['all', t('f_all'), num(games.length)]], ui.filter, k => { ui.filter = k; update(true); }));
  const list = rows(), busy = session.status !== 'idle';
  parts.table.replaceChildren(...(list.length ? [
    h('div.tr.head', h('span'), h('span', t('c_game')), h('span', t('c_drops')), h('span', t('c_set')), h('span', t('c_hours')), h('span', t('c_status')), h('span')), ...list.map(g => row(g, busy))
  ] : cards.status === 'error' && !games.length ? [h('div.empty', h('button.btn.primary', { onclick: () => act('cardsRefresh') }, icon('arrows-clockwise', 14), t('retry')))] : [h('div.empty', h('p', games.length && !left.length && ui.filter === 'remaining' ? t('cards_none_left') : cards.updatedAt ? t('cards_none') : t('cards_loading')))]));
  actions(list, busy);
}

function row(game, busy) {
  const { cards, session } = store.state, first = cards.priority.includes(game.id), before = cards.start[game.id] ?? game.remaining, spent = Math.max(0, before - game.remaining);
  const [status, tone] = !game.remaining ? ['c_done', ''] : isActive(game.id) ? (session.status === 'paused' ? ['c_paused', 'wait'] : ['c_running', 'active']) : cards.queue.includes(game.id) ? ['c_queued', ''] : ['c_waiting', 'muted'];
  const pips = h('div.pips', { title: spent ? t('dropped_now', { n: spent }) : '' }, Array.from({ length: Math.min(10, game.remaining) }, () => h('i')), Array.from({ length: Math.min(4, spent) }, () => h('i.spent')), h('span', game.remaining));
  const star = iconButton(first ? 'star-fill' : 'star', t(first ? 'c_first_off' : 'c_first_on'), () => act('cardsPriority', game.id), { class: 'star' + (first ? ' on' : ''), 'aria-pressed': String(first) });
  return h('div.tr', star, h('div.row', thumb(game.id, game.name), h('b.grow', { title: game.name }, game.name)), pips, h('span.num', game.total ? t('set_of', { a: game.collected, b: game.total }) : '–'), h('span.num', hours(game.hours * 60)), h('span.status', { class: tone }, t(status)),
    game.remaining > 0 ? h('button.btn.small', { disabled: busy, onclick: () => startCards({ ids: [game.id] }) }, icon('play-fill', 12), t('start')) : h('span'));
}

function actions(list, busy) {
  const ids = list.filter(g => g.remaining > 0).map(g => g.id);
  parts.actions.replaceChildren(h('span.muted', t('cards_note')), h('span.gap'),
    tabs('seg', [['one', t('cards_one')], ['together', t('cards_together')]], ui.mode, m => { ui.mode = m; update(true); }),
    h('button.btn.primary', { disabled: busy || !ids.length, onclick: () => startCards({ ids, mode: ui.mode }) }, icon('play-fill', 14), t('cards_start')));
}
