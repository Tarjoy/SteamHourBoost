import { h, iconButton, searchField, searchKey, tabs, thumb, select, toggle } from '../dom.js';
import { icon } from '../icons.js';
import { errorText, hours, money, num, t, timeOf } from '../i18n.js';
import { act, store } from '../store.js';
import { startCards } from '../actions.js';
import { modal } from '../overlay.js';
import { farm, farmKey, updateFarm } from '../farm.js';

const ui = { query: '', filter: 'remaining' };
const MODES = ['one', 'together', 'smart'], ORDERS = ['value', 'drops', 'few', 'hours', 'fresh', 'name'];
let parts = null, painted = '', grown = '';

export function render(root) {
  parts = null;
  const { connection } = store.state;
  if (connection.mode !== 'qr' || !connection.steamId) {
    root.replaceChildren(h('div.view', h('div.empty', icon('cards', 40), h('h2', t('cards_qr_title')), h('p', t('cards_qr_body')),
      h('button.btn.primary', { disabled: store.state.session.status !== 'idle', onclick: () => act('connect', 'qr', { saved: store.state.savedLogin }) }, icon('qr-code', 16), t('qr_action')))));
    return;
  }
  const search = searchField(t('search'), ui.query, value => { ui.query = value; update(true); });
  parts = { bar: h('div'), actions: h('div.toolbar'), facts: h('div.facts'), field: h('div.field-slot'), table: h('div.table') };
  root.replaceChildren(h('div.view', h('div.toolbar', search, parts.bar, h('span.gap'), h('button.btn', { type: 'button', onclick: options }, icon('sliders-horizontal', 16), t('card_options'))), parts.facts, parts.field, h('div.scroll', parts.table), parts.actions));
  painted = grown = '';
  update();
}

const isActive = id => store.state.session.kind === 'cards' && store.state.cards.current.includes(id);
/** The table shows the same order the queue will use. */
function rows() {
  const { cards, settings } = store.state, query = searchKey(ui.query), rank = new Map(cards.priority.map((id, i) => [id, i]));
  const by = { value: (a, b) => (b.price || 0) - (a.price || 0) || b.hours - a.hours, drops: (a, b) => b.remaining - a.remaining, few: (a, b) => a.remaining - b.remaining, hours: (a, b) => b.hours - a.hours, fresh: (a, b) => a.hours - b.hours, name: () => 0 }[settings.cardOrder];
  const test = { remaining: g => g.remaining > 0 && !cards.skipped.includes(g.id), done: g => !g.remaining, active: g => isActive(g.id), skipped: g => cards.skipped.includes(g.id), all: () => true }[ui.filter];
  return cards.games.filter(g => test(g) && (!query || searchKey(g.name).includes(query) || String(g.id).startsWith(query)))
    .sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || by(a, b) || a.name.localeCompare(b.name));
}

export function update(force = false) {
  if (!parts?.table.isConnected) return;
  const { cards, session, connection, settings } = store.state, { games } = cards, left = games.filter(g => g.remaining > 0), loading = cards.status === 'loading';
  const worth = left.reduce((sum, g) => sum + g.remaining * (g.price || 0), 0), farming = session.kind === 'cards' && session.status !== 'idle';
  const crop = farming ? farmKey() : '';
  if (crop !== grown) { grown = crop; parts.field.replaceChildren(...(farming ? [farm()] : [])); } else if (farming) updateFarm();
  parts.facts.replaceChildren(
    h('span', h('strong', t('cards_left', { n: num(left.reduce((sum, g) => sum + g.remaining, 0)) }))), h('span', t('cards_games', { n: num(left.length) })), worth > 0 && h('span', { title: t('price_note') }, t('cards_worth', { v: money(worth) })),
    cards.status === 'error' ? h('span.bad', { role: 'alert' }, errorText(cards.error)) : h('span', loading ? (cards.progress ? t('cards_page', cards.progress) : t('cards_loading')) : cards.updatedAt ? t('cards_updated', { time: timeOf(cards.updatedAt) }) : ''),
    iconButton('arrows-clockwise', t('refresh'), () => act('cardsRefresh'), { disabled: loading, class: loading ? 'spin' : '' }));
  // The table is only rebuilt when something it shows has changed.
  const key = JSON.stringify([cards.updatedAt, cards.priority, cards.skipped, cards.current, cards.queue.length, session.kind, session.status, loading, connection.status, settings.cardOrder, settings.cardMode, settings.cardSkipNew, games.map(g => g.price)]);
  if (!force && key === painted) return;
  painted = key;
  parts.bar.replaceChildren(tabs('tabs', [['remaining', t('c_remaining'), num(left.filter(g => !cards.skipped.includes(g.id)).length)], ['active', t('c_active'), num(cards.current.length)], ['done', t('c_done'), num(games.length - left.length)], ...(cards.skipped.length ? [['skipped', t('c_skipped'), num(cards.skipped.length)]] : []), ['all', t('f_all'), num(games.length)]], ui.filter, k => { ui.filter = k; update(true); }));
  if (ui.filter === 'skipped' && !cards.skipped.length) ui.filter = 'remaining';
  const list = rows(), busy = session.status !== 'idle';
  parts.table.replaceChildren(...(list.length ? [
    h('div.tr.head', h('span'), h('span', t('c_game')), h('span', t('c_drops')), h('span', t('c_set')), h('span', { title: t('price_note') }, t('c_price')), h('span', t('c_status')), h('span')), ...list.map(g => row(g, busy))
  ] : cards.status === 'error' && !games.length ? [h('div.empty', h('button.btn.primary', { onclick: () => act('cardsRefresh') }, icon('arrows-clockwise', 14), t('retry')))] : [h('div.empty', h('p', games.length && !left.length && ui.filter === 'remaining' ? t('cards_none_left') : cards.updatedAt ? t('cards_none') : t('cards_loading')))]));
  actions(left, busy);
}

function row(game, busy) {
  const { cards, session, settings } = store.state, first = cards.priority.includes(game.id), skipped = cards.skipped.includes(game.id), before = cards.start[game.id] ?? game.remaining, spent = Math.max(0, before - game.remaining);
  const [status, tone] = !game.remaining ? ['c_done', ''] : isActive(game.id) ? (session.status === 'paused' ? ['c_paused', 'wait'] : ['c_running', 'active']) : skipped ? ['c_skipped', 'muted'] : cards.queue.includes(game.id) ? ['c_queued', ''] : settings.cardSkipNew && game.refundable ? ['c_refund', 'wait'] : ['c_waiting', 'muted'];
  const pips = h('div.pips', { title: spent ? t('dropped_now', { n: spent }) : '' }, Array.from({ length: Math.min(10, game.remaining) }, () => h('i')), Array.from({ length: Math.min(4, spent) }, () => h('i.spent')), h('span', game.remaining));
  const star = iconButton(first ? 'star-fill' : 'star', t(first ? 'c_first_off' : 'c_first_on'), () => act('cardsMark', 'priority', game.id), { class: 'star' + (first ? ' on' : ''), 'aria-pressed': String(first) });
  return h('div.tr', { class: skipped ? 'off' : '' }, star, h('div.row', thumb(game.id, game.name), h('div.grow', h('b', { title: game.name }, game.name), h('small', hours(game.hours * 60)))), pips, h('span.num', game.total ? t('set_of', { a: game.collected, b: game.total }) : '–'),
    h('span.num', game.price ? money(game.price) : '–'), h('span.status', { class: tone, title: t(status) }, t(status)),
    h('div.tr-end', game.remaining > 0 && [iconButton('prohibit', t(skipped ? 'c_skip_off' : 'c_skip_on'), () => act('cardsMark', 'skipped', game.id), { class: skipped ? 'on' : '', 'aria-pressed': String(skipped) }),
      h('button.btn.small', { disabled: busy, onclick: () => startCards({ ids: [game.id] }) }, icon('play-fill', 12), t('start'))]));
}

function actions(left, busy) {
  const { settings, cards, session } = store.state, ids = left.filter(g => !cards.skipped.includes(g.id)).map(g => g.id);
  parts.actions.replaceChildren(h('span.muted', t('cards_note')), h('span.gap'),
    h('div.seg', { role: 'group', 'aria-label': t('card_mode') }, MODES.map(m => h('button', { type: 'button', title: t('cards_' + m + '_desc'), disabled: busy, 'aria-pressed': String(settings.cardMode === m), onclick: () => act('settings', { cardMode: m }) }, t('cards_' + m)))),
    busy && session.kind === 'cards' ? h('button.btn.primary', { onclick: () => act('stop') }, icon('stop-fill', 14), t('stop'))
      : h('button.btn.primary', { disabled: busy || !ids.length, onclick: () => startCards({ ids, mode: settings.cardMode }) }, icon('play-fill', 14), t('cards_start')));
}

/** Every rule of the queue in one place. */
function options() {
  const set = (key, value) => act('settings', { [key]: value }), { settings: s } = store.state;
  const line = (label, detail, control) => h('div.opt', h('div', h('b', label), detail && h('p', detail)), control);
  const pick = (key, values, label, detail) => line(t(label), detail && t(detail), select(values, String(s[key]), v => set(key, typeof s[key] === 'number' ? Number(v) : v), t(label)));
  const flag = (key, label) => { const button = toggle(s[key], t(label), next => { button.setAttribute('aria-checked', String(next)); set(key, next); }, true); return line(t(label), t(label + '_desc'), button); };
  modal(close => [h('h2', t('card_options')), h('div.opts',
    pick('cardMode', MODES.map(m => [m, t('cards_' + m)]), 'card_mode', 'card_mode_desc'),
    pick('cardOrder', ORDERS.map(o => [o, t('o_' + o)]), 'card_order', 'card_order_desc'),
    pick('cardWarm', [1, 2, 3, 5].map(n => [String(n), t('hours', { n })]), 'card_warm', 'card_warm_desc'),
    flag('cardAdvance', 'card_advance'),
    pick('cardCheck', [5, 10, 15, 30].map(n => [String(n), t('minutes', { n })]), 'card_check'),
    pick('cardMax', [[0, t('t_off')], ...[5, 10, 20].map(n => [n, t('hours', { n })])].map(([a, b]) => [String(a), b]), 'card_max', 'card_max_desc'),
    flag('cardSkipNew', 'card_skip_new'),
    flag('cardPrices', 'card_prices')),
  h('footer', h('button.btn.primary', { onclick: () => close(), autofocus: true }, t('close')))], 'wide');
}
