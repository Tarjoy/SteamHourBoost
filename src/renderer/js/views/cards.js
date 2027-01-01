import { h, iconButton, searchField, searchKey, tabs, thumb, select, toggle } from '../dom.js';
import { icon } from '../icons.js';
import { hours, money, num, t } from '../i18n.js';
import { act, store } from '../store.js';
import { startCards } from '../actions.js';
import { modal } from '../overlay.js';
import { deck, deckKey, updateDeck } from '../deck.js';

const ui = { query: '', filter: 'remaining' };
const MODES = ['one', 'together', 'smart'], ORDERS = ['value', 'drops', 'few', 'hours', 'fresh', 'name'];
let parts = null, painted = '', dealt = '', covers = new Map();

export function render(root) {
  parts = null;
  const { connection } = store.state;
  if (connection.mode !== 'qr' || !connection.steamId) {
    root.replaceChildren(h('div.view', h('div.empty', icon('cards', 40), h('h2', t('cards_qr_title')), h('p', t('cards_qr_body')),
      h('button.btn.primary', { disabled: store.state.session.status !== 'idle', onclick: () => act('connect', 'qr', { saved: store.state.savedLogin }) }, icon('qr-code', 16), t('qr_action')))));
    return;
  }
  const search = searchField(t('search'), ui.query, value => { ui.query = value; update(true); });
  parts = { bar: h('div'), deck: h('div'), album: h('div.album') };
  root.replaceChildren(h('div.view', h('div.scroll', parts.deck, h('div.toolbar.stuck', search, parts.bar, h('span.gap'), h('button.btn', { type: 'button', onclick: options }, icon('sliders-horizontal', 16), t('card_options'))), parts.album)));
  painted = dealt = '';
  update();
}

const isActive = id => store.state.session.kind === 'cards' && store.state.cards.current.includes(id);
/** The same order the queue will use. */
function ordered(games) {
  const { cards, settings } = store.state, rank = new Map(cards.priority.map((id, i) => [id, i]));
  const by = { value: (a, b) => (b.price || 0) - (a.price || 0) || b.hours - a.hours, drops: (a, b) => b.remaining - a.remaining, few: (a, b) => a.remaining - b.remaining, hours: (a, b) => b.hours - a.hours, fresh: (a, b) => a.hours - b.hours, name: () => 0 }[settings.cardOrder];
  return [...games].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || by(a, b) || a.name.localeCompare(b.name));
}
function shown() {
  const { cards } = store.state, query = searchKey(ui.query);
  const test = { remaining: g => g.remaining > 0 && !cards.skipped.includes(g.id), done: g => !g.remaining, active: g => isActive(g.id), skipped: g => cards.skipped.includes(g.id), all: () => true }[ui.filter];
  return ordered(cards.games.filter(g => test(g) && (!query || searchKey(g.name).includes(query) || String(g.id).startsWith(query))));
}

export function update(force = false) {
  if (!parts?.album.isConnected) return;
  const { cards, session, connection, settings } = store.state, { games } = cards, left = games.filter(g => g.remaining > 0), queue = ordered(left.filter(g => !cards.skipped.includes(g.id))), ids = queue.map(g => g.id);
  const hand = deckKey(queue, ids);
  if (hand !== dealt) { dealt = hand; parts.deck.replaceChildren(deck(queue, ids)); } else updateDeck();
  // The album is only rebuilt when something it shows has changed.
  const key = JSON.stringify([cards.updatedAt, cards.status === 'error', cards.priority, cards.skipped, cards.current, cards.queue.length, session.kind, session.status, connection.status, settings.cardOrder, settings.cardMode, settings.cardSkipNew, games.map(g => g.price)]);
  if (!force && key === painted) return;
  painted = key;
  if (ui.filter === 'skipped' && !cards.skipped.length) ui.filter = 'remaining';
  parts.bar.replaceChildren(tabs('tabs', [['remaining', t('c_remaining'), num(queue.length)], ['active', t('c_active'), num(cards.current.length)], ['done', t('c_done'), num(games.length - left.length)], ...(cards.skipped.length ? [['skipped', t('c_skipped'), num(cards.skipped.length)]] : []), ['all', t('f_all'), num(games.length)]], ui.filter, k => { ui.filter = k; update(true); }));
  // Covers that are already on screen are kept, so a new order or a new price does not make them blink.
  covers = new Map([...parts.album.querySelectorAll('.pack > .thumb')].map(node => [node.dataset.id, node]));
  const list = shown(), busy = session.status !== 'idle';
  parts.album.replaceChildren(...(list.length ? list.map(g => pack(g, busy))
    : cards.status === 'error' && !games.length ? [h('div.empty', h('button.btn.primary', { onclick: () => act('cardsRefresh') }, icon('arrows-clockwise', 14), t('retry')))]
      : [h('div.empty', h('p', games.length && !left.length && ui.filter === 'remaining' ? t('cards_none_left') : cards.updatedAt ? t('cards_none') : t('cards_loading')))]));
}

function picture(game) {
  const node = covers.get(String(game.id)) || thumb(game.id, game.name);
  node.dataset.id = game.id;
  return node;
}

/** One game: what is left to drop as a pile of cards, and the set as a row of places to fill. */
function pack(game, busy) {
  const { cards, session, settings } = store.state, first = cards.priority.includes(game.id), skipped = cards.skipped.includes(game.id), spent = Math.max(0, (cards.start[game.id] ?? game.remaining) - game.remaining);
  const [status, tone] = !game.remaining ? ['c_done', 'done'] : isActive(game.id) ? (session.status === 'paused' ? ['c_paused', 'wait'] : ['c_running', 'active']) : skipped ? ['c_skipped', 'muted'] : cards.queue.includes(game.id) ? ['c_queued', ''] : settings.cardSkipNew && game.refundable ? ['c_refund', 'wait'] : ['', ''];
  const star = iconButton(first ? 'star-fill' : 'star', t(first ? 'c_first_off' : 'c_first_on'), () => act('cardsMark', 'priority', game.id), { class: 'star' + (first ? ' on' : ''), 'aria-pressed': String(first) });
  const pile = h('div.pile', { class: game.remaining ? '' : 'none', title: spent ? t('dropped_now', { n: spent }) : '' }, Array.from({ length: Math.min(4, Math.max(0, game.remaining - 1)) }, () => h('i')), h('b', game.remaining ? num(game.remaining) : icon('check', 18)));
  return h('article.pack', { class: [skipped ? 'off' : '', isActive(game.id) ? 'on' : ''].filter(Boolean).join(' ') }, picture(game),
    h('div.pack-body',
      h('header', h('h3', { title: game.name }, game.name), star),
      h('p.pack-facts', h('span', hours(game.hours * 60)), game.price > 0 && h('span.price', { title: t('price_note') }, money(game.price)), status && h('span.chip', { class: tone }, t(status))),
      h('div.pack-nums', pile, h('span.label', t('c_drops')),
        game.total > 0 && h('div.set', h('span', t('c_set'), h('b', t('set_of', { a: game.collected, b: game.total }))), h('span.places', Array.from({ length: Math.min(20, game.total) }, (_, i) => h('i', { class: i < game.collected ? 'full' : '' }))))),
      game.remaining > 0 && h('footer', iconButton('prohibit', t(skipped ? 'c_skip_off' : 'c_skip_on'), () => act('cardsMark', 'skipped', game.id), { class: 'skip' + (skipped ? ' on' : ''), 'aria-pressed': String(skipped) }),
        h('button.btn.small', { type: 'button', disabled: busy, onclick: () => startCards({ ids: [game.id] }) }, icon('play-fill', 12), t('start')))));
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
