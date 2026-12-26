import { h, thumb, toggle } from '../dom.js';
import { icon } from '../icons.js';
import { clock, hours, span, t, timeOf } from '../i18n.js';
import { act, elapsed, playedFor, store } from '../store.js';
import { startBoost } from '../actions.js';
import { go } from '../app.js';

const SVG = 'http://www.w3.org/2000/svg';
let parts = null;

/** Green while the game runs. Steam's own record has the last word: if it dropped the game, that is shown. */
export function runState(id) {
  const dropped = store.state.session.seen[id] === false;
  return h('span.status.live', { class: dropped ? 'wait' : 'active' }, h('i'), t(dropped ? 'now_dropped' : 'now_running'));
}
const nameOf = id => store.byId.get(id)?.name || store.state.cards.games.find(g => g.id === id)?.name || 'App ' + id;

/** One tick per second of the current minute. */
function ticks() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 200 200');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('ticks');
  for (let i = 0; i < 60; i++) {
    const line = document.createElementNS(SVG, 'line'), angle = i * Math.PI / 30, long = i % 5 === 0 ? 7 : 4.5;
    const at = r => [100 + r * Math.sin(angle), 100 - r * Math.cos(angle)].map(n => n.toFixed(2));
    const [x1, y1] = at(97), [x2, y2] = at(97 - long);
    for (const [key, value] of Object.entries({ x1, y1, x2, y2 })) line.setAttribute(key, value);
    svg.append(line);
  }
  return svg;
}

/** The running games stand on a turning dial around the clock: near ones pass in front, far ones behind. */
function wheel(ids, centre) {
  const size = ids.length <= 8 ? 'few' : ids.length <= 16 ? 'some' : ids.length <= 24 ? 'many' : 'full';
  const seats = ids.length ? ids.map((id, i) => {
    const seat = h('div.seat', thumb(id, nameOf(id)));
    seat.style.setProperty('--at', i / ids.length + 'turn');
    seat.title = nameOf(id);
    return seat;
  }) : Array.from({ length: 8 }, (_, i) => { const seat = h('div.seat', h('span.cover.vacant')); seat.style.setProperty('--at', i / 8 + 'turn'); return seat; });
  const ring = ticks();
  return { ring, node: h('div.wheel', { class: size }, h('div.aura'), h('div.floor', h('div.wave'), h('div.wave.late'), h('div.beam'), ring, h('div.orbit', seats)), h('div.hub', centre), h('div.pops', { 'aria-hidden': 'true' })) };
}

export function render(root) {
  const { session, selected, lists } = store.state, busy = session.status !== 'idle', ids = busy ? session.active : selected;
  const time = h('strong.time'), state = h('span'), facts = h('dl.figures'), note = h('p.muted.hint');
  const rows = new Map();
  let centre, side;
  if (busy) {
    centre = [time, state];
    side = [h('header', h('h1', t(session.status === 'running' ? 'now_running' : session.status === 'paused' ? 'ss_paused_' + session.reason : 'ss_starting')), note), facts,
      h('div.playing', ids.map(id => {
        const played = h('b.num'), total = h('small'), status = h('div'), bar = h('span.minute', h('i')), row = h('div.row.now', thumb(id, nameOf(id)), h('div.grow', h('b', { title: nameOf(id) }, nameOf(id)), status), h('div.sum', played, total), bar);
        rows.set(id, { played, total, status, bar, seen: null });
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
  const dial = wheel(ids, centre);
  parts = { reply: null, pops: dial.node.querySelector('.pops'), floor: dial.node.querySelector('.floor'), minute: Math.floor(elapsed() / 60), time, state, facts, note, rows, lines: [...dial.ring.children], lit: -1, facted: '' };
  root.replaceChildren(h('div.view', h('div.home', { class: session.status }, h('div.stage', dial.node), h('div.side', h('div.side-scroll', side), replyBox()))));
  update();
}

/** Answers friends while a session runs. The text is the user's own; without one nothing is ever sent. */
function replyBox() {
  const { settings } = store.state, input = h('input', { type: 'text', maxlength: '300', value: settings.autoReplyText, placeholder: t('reply_example'), 'aria-label': t('reply_text') }), hint = h('p');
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
  queueMicrotask(() => { if (parts) parts.reply = { input, hint, flip, box }; update(); });
  const box = h('section.reply', h('header', icon('chat-circle-dots', 20), h('h2', t('reply')), flip), h('div.field', input), hint);
  return box;
}
function updateReply(set) {
  const { settings, connection, session, replies } = store.state, { input, hint, flip, box } = parts.reply, qr = connection.mode === 'qr';
  flip.setAttribute('aria-checked', String(settings.autoReply && qr));
  flip.disabled = input.disabled = !qr;
  box.classList.toggle('on', settings.autoReply && qr);
  if (document.activeElement !== input && settings.autoReplyText && input.value !== settings.autoReplyText) input.value = settings.autoReplyText;
  set(hint, !qr ? t('reply_qr') : !settings.autoReply ? t('reply_hint') : session.status !== 'running' ? t('reply_ready') : t('reply_on', { n: replies }));
}

/** Every full minute each game has really earned one: the dial lights up and says so. */
function celebrate() {
  const pop = h('b', '+' + t('minutes', { n: 1 }));
  parts.pops.replaceChildren(pop);
  parts.floor.classList.remove('flash');
  void parts.floor.offsetWidth;
  parts.floor.classList.add('flash');
  setTimeout(() => pop.remove(), 2600);
}

/** Runs twice a second and only touches what moved. */
export function update() {
  if (!parts?.facts.isConnected) return;
  const { session, credited } = store.state, seconds = elapsed(), busy = session.status !== 'idle';
  const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const lit = busy ? Math.floor(seconds % 60) : -1;
  if (parts.reply) updateReply(set);
  const minute = Math.floor(seconds / 60);
  if (minute !== parts.minute) { if (session.status === 'running' && minute === parts.minute + 1) celebrate(); parts.minute = minute; }
  if (lit !== parts.lit) { parts.lit = lit; parts.lines.forEach((line, i) => line.classList.toggle('lit', i <= lit)); }
  set(parts.time, clock(seconds));
  set(parts.state, t('slots', { n: session.active.length }));
  for (const [id, row] of parts.rows) {
    const played = playedFor(id), known = store.byId.get(id)?.minutes;
    set(row.played, span(played));
    set(row.total, known === undefined ? '' : t('steam_total', { h: hours(known + Math.floor(played / 60)) }));
    row.bar.style.setProperty('--m', session.status === 'running' ? ((played % 60) / 60).toFixed(3) : 0);
    const seen = session.status + session.seen[id];
    if (seen !== row.seen) { row.seen = seen; row.status.replaceChildren(session.status === 'running' ? runState(id) : h('span.status.wait', t(session.status === 'paused' ? 'c_paused' : 'ss_starting'))); }
  }
  const live = Object.values(session.seen).filter(Boolean).length;
  set(parts.note, session.status === 'running' && live ? t('steam_sees', { a: live, b: session.active.length }) : '');
  const total = session.active.reduce((sum, id) => sum + playedFor(id), 0);
  const figures = [busy && [t('all_games'), span(total)], busy && session.stopAt && [t('auto_stop'), t('stops_at', { time: timeOf(session.stopAt) })], (credited > 0 || !busy) && [t('earned'), credited ? hours(credited) : t('minutes', { n: 0 })]].filter(Boolean);
  const key = JSON.stringify(figures);
  if (key !== parts.facted) { parts.facted = key; parts.facts.replaceChildren(...figures.flatMap(([name, value]) => [h('dt', name), h('dd', value)])); }
}
