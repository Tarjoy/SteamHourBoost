import { cover, h, thumb, toggle } from '../dom.js';
import { icon } from '../icons.js';
import { clock, hours, num, span, t, timeOf } from '../i18n.js';
import { act, elapsed, playedFor, store } from '../store.js';
import { startBoost } from '../actions.js';
import { go } from '../app.js';

const SVG = 'http://www.w3.org/2000/svg', TURN = 6000, still = matchMedia('(prefers-reduced-motion: reduce)');
let parts = null, front = null;

/** Green while the game runs. Steam's own record has the last word: if it dropped the game, that is shown. */
export function runState(id) {
  const dropped = store.state.session.seen[id] === false;
  return h('span.status.live', { class: dropped ? 'wait' : 'active' }, h('i'), t(dropped ? 'now_dropped' : 'now_running'));
}
const nameOf = id => store.byId.get(id)?.name || store.state.cards.games.find(g => g.id === id)?.name || 'App ' + id;

const draw = (name, attributes, ...children) => { const node = document.createElementNS(SVG, name); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); node.append(...children); return node; };
/** The current minute as a ring: it fills once every sixty seconds, with a mark every five. */
function minuteRing() {
  const marks = Array.from({ length: 60 }, (_, i) => draw('line', { x1: 100, x2: 100, y1: 17, y2: i % 5 ? 20 : 23, transform: `rotate(${i * 6} 100 100)`, class: i % 5 ? '' : 'five' }));
  const fill = draw('circle', { cx: 100, cy: 100, r: 92, pathLength: 60, class: 'fill', stroke: 'url(#minute)' });
  return { fill, marks, node: draw('svg', { viewBox: '0 0 200 200', class: 'ring', 'aria-hidden': 'true' },
    draw('defs', {}, draw('linearGradient', { id: 'minute' }, draw('stop', { offset: 0, class: 'from' }), draw('stop', { offset: 1, class: 'to' }))),
    draw('circle', { cx: 100, cy: 100, r: 92, class: 'track' }), ...marks, fill, draw('g', { class: 'head' }, draw('circle', { cx: 100, cy: 8, r: 4.2 }))) };
}

/** The games ride around the clock. The one at the top is shown larger, and they take turns. Free places stay visible. */
function showcase(ids, centre) {
  const title = h('b.title'), ring = minuteRing(), n = Math.max(8, ids.length), free = store.state.session.status === 'idle', crowd = n <= 8 ? 'few' : n <= 16 ? 'some' : n <= 24 ? 'many' : 'full';
  const seats = [...ids.map(id => h('button.seat', { type: 'button', 'aria-label': nameOf(id), title: nameOf(id), onclick: () => show(id) }, cover(h('span.cover'), id, nameOf(id), n > 12))),
    ...Array.from({ length: n - ids.length }, () => (free ? h('button.seat', { type: 'button', title: t('add_games'), 'aria-label': t('add_games'), onclick: () => go('library') }, h('span.cover.vacant', icon('plus', 20))) : h('div.seat', h('span.cover.vacant'))))];
  const wheel = h('div.wheel', { class: crowd }, h('div.orbit'), h('div.wave'), ring.node, seats, h('div.hub', centre));
  let turned = 0;
  function show(id) {
    const at = Math.max(0, ids.indexOf(id));
    turned += ((-at / n - turned) % 1 + 1.5) % 1 - .5; // the short way round
    seats.forEach((seat, i) => { seat.style.setProperty('--at', (i / n + turned).toFixed(5) + 'turn'); seat.classList.toggle('front', ids.length > 0 && i === at); });
    if (!ids.length) return;
    front = ids[at];
    title.textContent = nameOf(front);
    for (const [key, row] of parts?.rows || []) row.node.classList.toggle('front', key === front);
    if (parts) parts.turned = Date.now();
  }
  const next = () => { if (ids.length > 1 && !wheel.matches(':has(.seat:hover, .seat:focus-visible)')) show(ids[(ids.indexOf(front) + 1) % ids.length]); };
  return { title, wheel, ring, show, next };
}

export function render(root) {
  const { session, selected, lists } = store.state, busy = session.status !== 'idle', ids = busy ? session.active : selected;
  const time = h('strong.time'), state = h('span'), pops = h('div.pops', { 'aria-hidden': 'true' }), facts = h('dl.figures'), note = h('p.muted.hint');
  const rows = new Map();
  let centre, side, scene;
  if (busy) {
    centre = [pops, time, state];
    side = [h('header', h('h1', t(session.status === 'running' ? 'now_running' : session.status === 'paused' ? 'ss_paused_' + session.reason : 'ss_starting')), note), facts,
      h('div.playing', ids.map(id => {
        const played = h('b.num'), total = h('small'), status = h('div'), bar = h('span.minute', h('i')), row = h('div.row.now', { onclick: () => scene.show(id) }, thumb(id, nameOf(id)), h('div.grow', h('b', { title: nameOf(id) }, nameOf(id)), status), h('div.sum', played, total), bar);
        rows.set(id, { node: row, played, total, status, bar, seen: null });
        return row;
      }))];
  } else {
    const usable = list => list.games.map(g => g.id).filter(id => store.byId.has(id)), ready = store.state.connection.status === 'ready';
    centre = [ids.length ? h('button.go', { type: 'button', disabled: !ready, onclick: () => startBoost() }, icon('play-fill', 30), t('start'))
      : h('button.btn.primary', { type: 'button', onclick: () => go('library') }, t('to_library'))];
    side = [h('header', h('h1', t('home_idle')), h('p.muted', ids.length ? t('home_ready', { n: ids.length }) : t('home_pick'))), facts,
      lists.length > 0 && h('section.section', h('header', h('h2', t('lists'))), lists.map(list => h('div.quick', h('div.minis', list.games.slice(0, 5).map(g => thumb(g.id, g.name))), h('b.grow', { title: list.name }, list.name),
        h('button.btn.small', { disabled: !ready || !usable(list).length, onclick: async () => { if (await act('select', usable(list))) await startBoost(usable(list)); } }, icon('play-fill', 12), t('start')))))];
  }
  scene = showcase(ids, centre);
  if (busy) time.after(scene.title);
  parts = { reply: null, scene, pops, lit: -1, minute: Math.floor(elapsed() / 60), turned: Date.now(), time, state, facts, note, rows, facted: '' };
  root.replaceChildren(h('div.view', h('div.home', { class: session.status }, h('div.stage', scene.wheel), h('div.side', h('div.side-scroll', side), replyBox()))));
  scene.show(ids.includes(front) ? front : ids[0]);
  update();
}

/** Answers friends while a session runs. The text is the user's own; without one nothing is ever sent. */
function replyBox() {
  const { settings } = store.state, input = h('input', { type: 'text', maxlength: '300', value: settings.autoReplyText, placeholder: t('reply_example'), 'aria-label': t('reply_text') });
  let timer = 0;
  const save = () => { clearTimeout(timer); const text = input.value.trim(); if (text !== store.state.settings.autoReplyText) return act('settings', { autoReplyText: text }); };
  const flip = toggle(settings.autoReply, t('reply'), async next => {
    if (next && !input.value.trim()) input.value = t('reply_example');
    await save();
    act('settings', { autoReply: next });
  }, true);
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(save, 700); });
  input.addEventListener('change', save);
  input.addEventListener('keydown', event => { if (event.key === 'Enter') input.blur(); });
  queueMicrotask(() => { if (parts) parts.reply = { input, flip, box }; update(); });
  const box = h('section.reply', icon('chat-circle-dots', 18), h('b', t('reply')), input, flip);
  return box;
}
function updateReply() {
  const { settings, connection, session, replies } = store.state, { input, flip, box } = parts.reply, qr = connection.mode === 'qr';
  flip.setAttribute('aria-checked', String(settings.autoReply && qr));
  flip.disabled = input.disabled = !qr;
  box.classList.toggle('on', settings.autoReply && qr);
  box.classList.toggle('shut', !qr);
  if (!qr) { input.value = ''; input.placeholder = t('reply_qr'); }
  else if (document.activeElement !== input && settings.autoReplyText && input.value !== settings.autoReplyText) input.value = settings.autoReplyText;
  const hint = !qr ? t('reply_qr') : !settings.autoReply ? t('reply_hint') : session.status !== 'running' ? t('reply_ready') : t('reply_on', { n: replies });
  if (box.title !== hint) box.title = hint;
}

/** Every full minute each game has really earned one: a wave runs out from the clock. */
function celebrate() {
  const pop = h('b', '+' + t('minutes', { n: 1 }));
  parts.pops.replaceChildren(pop);
  const { wheel } = parts.scene;
  wheel.classList.add('flash');
  setTimeout(() => { pop.remove(); wheel.classList.remove('flash'); }, 2600);
}

/** Runs twice a second and only touches what moved. */
export function update() {
  if (!parts?.facts.isConnected) return;
  const { session, credited } = store.state, seconds = elapsed(), busy = session.status !== 'idle';
  const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  if (parts.reply) updateReply();
  const minute = Math.floor(seconds / 60);
  if (minute !== parts.minute) { if (session.status === 'running' && minute === parts.minute + 1) celebrate(); parts.minute = minute; }
  if (seconds !== parts.lit) {
    const { ring } = parts.scene, now = busy ? seconds % 60 : 0;
    parts.lit = seconds;
    ring.node.style.setProperty('--s', now);
    ring.node.style.setProperty('--turned', busy ? seconds % 86400 * 6 + 'deg' : '0deg');
    ring.marks.forEach((mark, i) => mark.classList.toggle('lit', busy && i <= now));
  }
  if (session.status !== 'paused' && !still.matches && Date.now() - parts.turned > TURN) { parts.turned = Date.now(); parts.scene.next(); }
  set(parts.time, clock(seconds));
  set(parts.state, t('slots', { n: session.active.length }));
  for (const [id, row] of parts.rows) {
    const played = playedFor(id), known = store.byId.get(id)?.minutes;
    set(row.played, span(played));
    set(row.total, known === undefined || known + played < 60 ? '' : t('steam_total', { h: hours(known + Math.floor(played / 60)) }));
    row.bar.style.setProperty('--m', session.status === 'running' ? ((played % 60) / 60).toFixed(3) : 0);
    const seen = session.status + session.seen[id];
    if (seen !== row.seen) { row.seen = seen; row.status.replaceChildren(session.status === 'running' ? runState(id) : h('span.status.wait', t(session.status === 'paused' ? 'c_paused' : 'ss_starting'))); }
  }
  const live = Object.values(session.seen).filter(Boolean).length;
  set(parts.note, session.status === 'running' && live ? t('steam_sees', { a: live, b: session.active.length }) : '');
  const total = session.active.reduce((sum, id) => sum + playedFor(id), 0);
  const drops = store.state.cards.games.reduce((sum, g) => sum + g.remaining, 0), slots = n => t('slots', { n });
  const stop = [t('auto_stop'), session.stopAt ? t('stops_at', { time: timeOf(session.stopAt) }) : store.state.settings.stopAfter && !busy ? t('hours', { n: store.state.settings.stopAfter / 60 }) : t('t_off')], earned = [t('earned'), credited ? hours(credited) : t('minutes', { n: 0 })];
  const figures = busy ? [[t('all_games'), span(total)], [t('games'), slots(session.active.length)], earned, stop]
    : [[t('selected_games'), slots(store.state.selected.length)], [t('library'), num(store.library.length)], earned, drops ? [t('c_drops'), num(drops)] : stop];
  const key = JSON.stringify(figures);
  if (key !== parts.facted) { parts.facted = key; parts.facts.replaceChildren(...figures.map(([name, value]) => h('div', h('dt', name), h('dd', value)))); }
}
