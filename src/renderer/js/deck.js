import { cover, h, iconButton, markSvg } from './dom.js';
import { icon } from './icons.js';
import { errorText, money, num, t, timeOf } from './i18n.js';
import { act, store } from './store.js';
import { startCards } from './actions.js';

const MODES = ['one', 'together', 'smart'], HAND = 9;
let parts = null;

/** Cards that dropped since this card session began, and what Steam's market asks for them. */
export function harvest() {
  const { cards } = store.state;
  let count = 0, value = 0;
  for (const game of cards.games) { const n = Math.max(0, (cards.start[game.id] ?? game.remaining) - game.remaining); count += n; value += n * (game.price || 0); }
  return { count, value };
}

const isRunning = () => store.state.session.kind === 'cards' && store.state.session.status !== 'idle';
const firstOf = game => Math.max(store.state.cards.start[game.id] ?? game.remaining, game.remaining);

/**
 * The cards on the table. One running game: its own cards, face down until they really dropped.
 * Several games: one card for each. Nothing running: the first games of the queue.
 */
function hand(queue) {
  const { cards } = store.state, games = isRunning() ? cards.current.map(id => cards.games.find(g => g.id === id)).filter(Boolean) : queue;
  if (isRunning() && games.length === 1) {
    const [game] = games, first = firstOf(game), got = first - game.remaining, shown = Math.min(HAND, first), open = Math.min(got, got < first ? shown - 1 : shown);
    return Array.from({ length: shown }, (_, i) => ({ game, face: i < open, got: i < open, next: i === open }));
  }
  return games.slice(0, HAND).map(game => ({ game, face: true, left: game.remaining, gain: isRunning() ? firstOf(game) - game.remaining : 0 }));
}

function tcard({ game, face, got, next, left, gain }, i, all) {
  const node = h('div.tcard', { class: [face ? 'open' : 'back', got ? 'got' : '', next ? 'next' : ''].filter(Boolean).join(' '), title: game.name },
    face ? cover(h('span.cover'), game.id, game.name) : h('span.reverse', markSvg()), got && h('span.seal', icon('check', 14)), left > 0 && h('span.count', num(left)), gain > 0 && h('span.seal.plus', '+' + gain));
  node.style.setProperty('--i', (i - (all.length - 1) / 2).toFixed(2));
  node.style.setProperty('--n', all.length);
  return node;
}

export function deck(queue, ids) {
  const { cards, session, settings } = store.state, running = isRunning(), busy = session.status !== 'idle', loading = cards.status === 'loading', games = hand(queue);
  const names = cards.current.map(id => cards.games.find(g => g.id === id)?.name).filter(Boolean), total = queue.reduce((sum, g) => sum + g.remaining, 0), worth = queue.reduce((sum, g) => sum + g.remaining * (g.price || 0), 0);
  const detail = h('span'), gain = h('span'), bar = h('i');
  const more = (running ? names.length : queue.length) - (running && names.length === 1 ? names.length : games.length);
  const state = h('div.deck-state', cards.status === 'error' ? h('span.bad', { role: 'alert' }, errorText(cards.error)) : h('span', loading ? (cards.progress ? t('cards_page', cards.progress) : t('cards_loading')) : cards.updatedAt ? t('cards_updated', { time: timeOf(cards.updatedAt) }) : ''),
    iconButton('arrows-clockwise', t('refresh'), () => act('cardsRefresh'), { disabled: loading, class: loading ? 'spin' : '' }));
  const title = cards.phase === 'warm' ? t('farm_warm', { n: names.length, h: settings.cardWarm }) : names.length === 1 ? names[0] : t('ss_running', { n: names.length });
  const node = h('section.deck', { class: running ? session.status === 'running' ? 'working' : 'resting' : 'waiting' },
    h('div.deck-info',
      running ? [h('h1', { title }, title), h('div.deck-next', detail, h('span.track', bar)), h('div.deck-gain', gain)]
        : [h('div.deck-total', h('b', num(total)), h('span', t('c_drops'))), h('p', t('cards_games', { n: num(queue.length) }), worth > 0 && h('span', { title: t('price_note') }, t('cards_worth', { v: money(worth) })))],
      h('div.deck-go',
        running ? h('button.btn.primary.big', { type: 'button', onclick: () => act('stop') }, icon('stop-fill', 16), t('stop'))
          : h('button.btn.primary.big', { type: 'button', disabled: busy || !ids.length, onclick: () => startCards({ ids, mode: settings.cardMode }) }, icon('play-fill', 16), t('cards_start')),
        !running && h('div.seg', { role: 'group', 'aria-label': t('card_mode') }, MODES.map(m => h('button', { type: 'button', title: t('cards_' + m + '_desc'), disabled: busy, 'aria-pressed': String(settings.cardMode === m), onclick: () => act('settings', { cardMode: m }) }, t('cards_' + m))))),
      h('small', t('cards_note'))),
    h('div.hand', { 'aria-hidden': 'true' }, games.map(tcard), more > 0 && h('span.more', '+' + num(more))), state);
  parts = running ? { node, detail, gain, bar } : null;
  updateDeck();
  return node;
}

/** The bar fills once between two looks at the badge pages. */
export function updateDeck() {
  if (!parts) return;
  const { cards, session, settings } = store.state, left = Math.max(0, (cards.nextCheck || 0) - Date.now()), whole = settings.cardCheck * 60000;
  parts.bar.style.setProperty('--m', session.status === 'running' && cards.nextCheck ? Math.min(1, Math.max(0, 1 - left / whole)).toFixed(4) : 0);
  const text = session.status === 'running' ? t('farm_next', { n: Math.max(1, Math.ceil(left / 60000)) }) : t(session.status === 'paused' ? 'c_paused' : 'ss_starting');
  if (parts.detail.textContent !== text) parts.detail.textContent = text;
  const { count, value } = harvest(), got = t('farm_got', { n: num(count) }) + (value ? '  ' + money(value) : '');
  if (parts.gain.textContent !== got) parts.gain.textContent = got;
}
export const deckKey = (queue, ids) => { const { cards, session, settings } = store.state; return JSON.stringify([cards.current, cards.phase, cards.status, cards.progress, cards.error, cards.updatedAt, session.kind, session.status, settings.cardWarm, settings.cardMode, ids.length, queue.length, queue.reduce((sum, g) => sum + g.remaining * (1 + (g.price || 0)), 0), hand(queue).map(c => [c.game.id, c.got, c.left]), document.documentElement.lang]); };
