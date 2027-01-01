import { h, iconButton, tabs, thumb } from '../dom.js';
import { icon } from '../icons.js';
import { hours, language, money, num, span, t } from '../i18n.js';
import { act, store } from '../store.js';

const ui = { period: 'week', back: 0 };
let parts = null, loaded = null, asking = '';

const key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const show = (date, options) => date.toLocaleDateString(language(), options);

/** The bars of a period: days of a week or month, or the last twelve months. Weeks start on Monday. */
function slots(period, back) {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  if (period === 'all') return Array.from({ length: 12 }, (_, i) => { const d = new Date(y, m - 11 + i, 1); return { id: key(d).slice(0, 7), label: show(d, { month: 'short' }), full: show(d, { month: 'long', year: 'numeric' }), now: i === 11 }; });
  const days = period === 'week' ? 7 : new Date(y, m - back + 1, 0).getDate(), first = period === 'week' ? new Date(y, m, now.getDate() - (now.getDay() + 6) % 7 - 7 * back) : new Date(y, m - back, 1);
  return Array.from({ length: days }, (_, i) => { const d = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i); return { id: key(d), label: period === 'week' ? show(d, { weekday: 'short' }) : (i % 5 === 0 ? String(i + 1) : ''), full: show(d, { weekday: 'long', day: 'numeric', month: 'long' }), now: key(d) === key(now), date: d }; });
}

function sum(days, list, whole = false) {
  const games = new Map(), out = { seconds: 0, cards: 0, worth: 0, active: 0, games, bars: list.map(slot => ({ ...slot, seconds: 0, cards: 0 })) }, at = new Map(out.bars.map(bar => [bar.id, bar]));
  for (const [day, entry] of Object.entries(days)) {
    const bar = at.get(day) || at.get(day.slice(0, 7));
    if (!bar && !whole) continue;
    out.active++; out.worth += entry.worth;
    for (const [id, game] of Object.entries(entry.games)) {
      const total = games.get(id) || { id: Number(id), name: game.name, seconds: 0, cards: 0 };
      for (const part of ['seconds', 'cards']) { total[part] += game[part]; out[part] += game[part]; if (bar) bar[part] += game[part]; }
      games.set(id, total);
    }
  }
  return out;
}

const time = seconds => (seconds >= 36000 ? hours(seconds / 60) : span(seconds));
/** One measure per chart. Scales end on a round number, so the line in the middle can be read. */
function chart(title, bars, part, format, unit) {
  const top = Math.max(...bars.map(b => b[part])) / unit, step = 10 ** Math.floor(Math.log10(top || 1)), end = top ? [1, 2, 4, 6, 8, 10].map(n => n * step).find(n => n >= top && (part === 'seconds' || n % 2 === 0)) ?? top : 0;
  const tip = h('div.tip', { hidden: true }), plot = h('div.plot');
  const cols = bars.map(bar => {
    const value = bar[part], node = h('div.col', { tabindex: '0', role: 'img', 'aria-label': `${bar.full}: ${format(value)}`, class: bar.now ? 'now' : '' }, h('span.bar', h('i')), h('small', bar.label));
    node.style.setProperty('--h', end ? value / unit / end : 0);
    if (!value) node.classList.add('zero');
    const open = () => { tip.replaceChildren(h('b', format(value)), h('span', bar.full)); tip.hidden = false; const box = plot.getBoundingClientRect(), mine = node.getBoundingClientRect(), half = tip.offsetWidth / 2; tip.style.left = Math.min(box.width - half, Math.max(half, mine.left + mine.width / 2 - box.left)) + 'px'; };
    const shut = () => { tip.hidden = true; };
    for (const [name, run] of [['pointerenter', open], ['focus', open], ['pointerleave', shut], ['blur', shut]]) node.addEventListener(name, run);
    return node;
  });
  const grid = n => h('span.grid-line', h('small', end ? part === 'seconds' ? t('hours', { n: num(end * n) }) : num(end * n) : ''));
  plot.append(h('div.lines', { 'aria-hidden': 'true' }, grid(1), grid(.5)), h('div.cols', { class: bars.length > 12 ? 'many' : '' }, cols), tip);
  return h('section.chart', h('h2', title), plot);
}

export function render(root) {
  parts = { bar: h('div.toolbar'), body: h('div.stats') };
  root.replaceChildren(h('div.view', parts.bar, h('div.scroll', parts.body)));
  if (loaded?.steamId === store.state.connection.steamId) draw();
  update();
}

/** The days are asked for only when something was written. */
export async function update() {
  const { steamId } = store.state.connection, want = steamId + store.state.history;
  if (!parts?.body.isConnected || asking === want && loaded) return;
  asking = want;
  const days = await act('stats');
  if (!days || asking !== want) return;
  loaded = { steamId, days };
  if (parts?.body.isConnected) draw();
}

function draw() {
  const { period, back } = ui, list = slots(period, back), now = sum(loaded.days, list, period === 'all'), before = period === 'all' ? null : sum(loaded.days, slots(period, back + 1));
  const move = by => { ui.back = Math.max(0, ui.back + by); draw(); }, older = Object.keys(loaded.days).some(day => day < list[0].id);
  const range = period === 'month' ? show(list[0].date, { month: 'long', year: 'numeric' }) : period === 'week' ? show(list[0].date, { day: 'numeric', month: 'long' }) + ' – ' + show(list[6].date, { day: 'numeric', month: 'long' }) : '';
  parts.bar.replaceChildren(tabs('seg', [['week', t('h_week')], ['month', t('h_month')], ['all', t('h_all')]], period, value => { Object.assign(ui, { period: value, back: 0 }); draw(); }),
    ...(period === 'all' ? [] : [h('div.pager', iconButton('caret-left', t('h_back'), () => move(1), { disabled: !older }), h('b', range), iconButton('caret-right', t('h_next'), () => move(-1), { disabled: !back }))]));
  const tile = (glyph, label, value, past) => h('div.stat', icon(glyph, 22), h('dt', label), h('dd', value), past !== undefined && h('small', t('h_prev', { v: past })));
  const top = [...now.games.values()].sort((a, b) => b.seconds - a.seconds || b.cards - a.cards), most = top[0]?.seconds || 1;
  parts.body.replaceChildren(
    h('dl.tiles', tile('timer', t('h_hours'), time(now.seconds), before ? time(before.seconds) : undefined), tile('cards', t('h_cards'), num(now.cards), before ? num(before.cards) : undefined),
      now.worth > 0 && tile('star', t('h_worth'), money(now.worth)), tile('check', t('h_days'), num(now.active), before ? num(before.active) : undefined)),
    ...(now.active ? [h('div.charts', chart(t('h_hours'), now.bars, 'seconds', time, 3600), chart(t('h_cards'), now.bars, 'cards', num, 1)),
      h('section.top', h('h2', t('h_top')), h('ol', top.slice(0, 10).map(game => { const bar = h('i'); bar.style.setProperty('--m', game.seconds / most); return h('li', thumb(game.id, game.name), h('div.grow', h('b', { title: game.name }, game.name), h('span.track', bar)), h('strong', time(game.seconds)), h('span.got-cards', { title: t('h_cards') }, game.cards > 0 && [icon('cards', 16), num(game.cards)])); })))]
      : [h('div.empty', icon('timer', 40), h('h2', t('h_empty')), h('p', t('h_start')))]),
    h('p.muted.small-note', t('h_note')));
}
