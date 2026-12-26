import { h, thumb } from './dom.js';
import { icon } from './icons.js';
import { money, num, t } from './i18n.js';
import { store } from './store.js';

const SVG = 'http://www.w3.org/2000/svg';
const shape = (box, paths) => {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', box);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  for (const [name, d] of paths) { const path = document.createElementNS(SVG, 'path'); path.setAttribute('d', d); path.setAttribute('class', name); svg.append(path); }
  return svg;
};
let parts = null;

/** Cards that dropped since this card session began, and what Steam's market asks for them. */
export function harvest() {
  const { cards } = store.state;
  let count = 0, value = 0;
  for (const game of cards.games) { const n = Math.max(0, (cards.start[game.id] ?? game.remaining) - game.remaining); count += n; value += n * (game.price || 0); }
  return { count, value };
}

/** With one game every plant is a card; with several games every plant is a game. Ripe plants are cards that really dropped. */
function crop() {
  const { cards } = store.state, games = cards.current.map(id => cards.games.find(g => g.id === id)).filter(Boolean);
  if (games.length === 1) {
    const [game] = games, first = cards.start[game.id] ?? game.remaining, got = Math.max(0, first - game.remaining);
    return Array.from({ length: Math.min(14, first) }, (_, i) => ({ id: game.id, name: game.name, ripe: i < got, growing: i === got, size: .72 }));
  }
  return games.slice(0, 16).map(game => { const first = cards.start[game.id] || 1, got = Math.max(0, first - game.remaining); return { id: game.id, name: game.name, ripe: false, growing: true, size: .68 + .32 * got / first }; });
}

function plant({ id, name, ripe, growing, size }, i) {
  const node = h('div.plant', { class: ripe ? 'ripe' : growing ? 'growing' : 'sprout', title: name }, h('div.bloom', ripe || growing ? thumb(id, name) : null, ripe && h('span.got', icon('check', 12))),
    shape('0 0 40 60', [['stem', 'M20 60C18 44 23 30 20 2'], ['leaf', 'M20 42C8 42 3 34 2 25C13 25 20 31 20 42'], ['leaf', 'M20 32C31 31 37 24 38 15C27 16 20 21 20 32']]));
  node.style.setProperty('--size', size);
  node.style.setProperty('--wait', -(i * .7) + 's');
  return node;
}

export function farm() {
  const { cards, session } = store.state, title = h('b'), detail = h('span'), gain = h('span.gain');
  const field = h('div.farm', { class: session.status === 'running' ? 'working' : '' },
    h('div.sunarm', h('i')), h('div.cloud.one', h('i'), h('i')), h('div.cloud.two', h('i'), h('i')),
    shape('0 0 1200 120', [['hill far', 'M0 70C180 10 380 20 620 58S1040 20 1200 48V120H0Z'], ['hill', 'M0 88C260 46 520 60 760 80S1080 66 1200 74V120H0Z']]),
    h('div.rows', crop().map(plant)), h('div.sign', title, detail), gain);
  parts = { field, title, detail, gain };
  const names = cards.current.map(id => cards.games.find(g => g.id === id)?.name).filter(Boolean);
  title.textContent = cards.phase === 'warm' ? t('farm_warm', { n: names.length, h: store.state.settings.cardWarm }) : names.length === 1 ? names[0] : t('ss_running', { n: names.length });
  updateFarm();
  return field;
}

/** The sun crosses the sky once between two looks at the badge pages. */
export function updateFarm() {
  if (!parts) return;
  const { cards, session, settings } = store.state, left = Math.max(0, (cards.nextCheck || 0) - Date.now()), whole = settings.cardCheck * 60000;
  parts.field.style.setProperty('--t', session.status === 'running' && cards.nextCheck ? Math.min(1, 1 - left / whole).toFixed(4) : '.5');
  const text = session.status === 'running' ? t('farm_next', { n: Math.max(1, Math.ceil(left / 60000)) }) : t(session.status === 'paused' ? 'c_paused' : 'ss_starting');
  if (parts.detail.textContent !== text) parts.detail.textContent = text;
  const { count, value } = harvest(), got = t('farm_got', { n: num(count) }) + (value ? '  ' + money(value) : '');
  if (parts.gain.textContent !== got) parts.gain.textContent = got;
}
export const farmKey = () => { const { cards, session, settings } = store.state; return JSON.stringify([cards.current, cards.phase, session.status, settings.cardWarm, crop().map(p => [p.id, p.ripe, p.size]), document.documentElement.lang]); };
