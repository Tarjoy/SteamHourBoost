import { cover, h, thumb, toggle } from '../dom.js';
import { icon } from '../icons.js';
import { clock, hours, span, t, timeOf } from '../i18n.js';
import { act, elapsed, playedFor, store } from '../store.js';
import { startBoost } from '../actions.js';
import { go } from '../app.js';

const TURN = 6000, still = matchMedia('(prefers-reduced-motion: reduce)');
let parts = null, front = null;

/** Green while the game runs. Steam's own record has the last word: if it dropped the game, that is shown. */
export function runState(id) {
  const dropped = store.state.session.seen[id] === false;
  return h('span.status.live', { class: dropped ? 'wait' : 'active' }, h('i'), t(dropped ? 'now_dropped' : 'now_running'));
}
const nameOf = id => store.byId.get(id)?.name || store.state.cards.games.find(g => g.id === id)?.name || 'App ' + id;

/** The games stand in a row: one in front, the others turned away on both sides, its artwork lighting the room. */
function showcase(ids) {
  const mood = h('div.mood', { 'aria-hidden': 'true' }), title = h('h2.title'), flow = h('div.flow', { class: ids.length ? '' : 'none' });
  const seats = ids.length ? ids.map(id => h('button.seat', { type: 'button', 'aria-label': nameOf(id), title: nameOf(id), onclick: () => show(id) }, cover(h('span.cover'), id, nameOf(id))))
    : Array.from({ length: 5 }, () => h('div.seat', h('span.cover.vacant')));
  flow.append(...seats);
  function show(id) {
    const at = ids.length ? Math.max(0, ids.indexOf(id)) : 2, n = seats.length;
    seats.forEach((seat, i) => {
      let d = ids.length ? (i - at + n) % n : i - at;
      if (d > n / 2) d -= n;
      const far = Math.min(3, Math.abs(d)), side = Math.sign(d);
      seat.style.setProperty('--x', side * (far && .52 + far * .4));
      seat.style.setProperty('--turn', -side * 42 + 'deg');
      seat.style.setProperty('--size', 1 - far * .1);
      seat.style.zIndex = String(10 - far);
      seat.classList.toggle('front', !d);
      seat.classList.toggle('away', far > 2);
    });
    if (!ids.length) return;
    front = ids[at];
    title.textContent = nameOf(front);
    for (const [key, row] of parts?.rows || []) row.node.classList.toggle('front', key === front);
    const light = h('img', { alt: '', src: 'shb://cover/' + front });
    light.addEventListener('load', () => { const old = [...mood.children]; mood.append(light); void light.offsetWidth; light.classList.add('on'); setTimeout(() => old.forEach(img => img.remove()), 1300); });
    if (parts) parts.turned = Date.now();
  }
  const next = () => { if (ids.length > 1 && !flow.matches(':hover, :focus-within')) show(ids[(ids.indexOf(front) + 1) % ids.length]); };
  return { mood, title, flow, show, next };
}

export function render(root) {
  const { session, selected, lists } = store.state, busy = session.status !== 'idle', ids = busy ? session.active : selected;
  const time = h('strong.time'), state = h('span'), minute = h('div.beat', h('i')), facts = h('dl.figures'), note = h('p.muted.hint');
  const rows = new Map(), scene = showcase(ids);
  let centre, side;
  if (busy) {
    centre = [h('div.clock', time, h('div.pops', { 'aria-hidden': 'true' })), minute, state];
    side = [h('header', h('h1', t(session.status === 'running' ? 'now_running' : session.status === 'paused' ? 'ss_paused_' + session.reason : 'ss_starting')), note), facts,
      h('div.playing', ids.map(id => {
        const played = h('b.num'), total = h('small'), status = h('div'), bar = h('span.minute', h('i')), row = h('div.row.now', { onclick: () => scene.show(id) }, thumb(id, nameOf(id)), h('div.grow', h('b', { title: nameOf(id) }, nameOf(id)), status), h('div.sum', played, total), bar);
        rows.set(id, { node: row, played, total, status, bar, seen: null });
        return row;
      }))];
  } else {
    const usable = list => list.games.map(g => g.id).filter(id => store.byId.has(id)), ready = store.state.connection.status === 'ready';
    centre = [ids.length ? h('button.btn.primary.go', { type: 'button', disabled: !ready, onclick: () => startBoost() }, icon('play-fill', 18), t('start'))
      : h('button.btn.primary.go', { type: 'button', onclick: () => go('library') }, t('to_library'))];
    side = [h('header', h('h1', t('home_idle')), h('p.muted', ids.length ? t('home_ready', { n: ids.length }) : t('home_pick'))), facts,
      lists.length > 0 && h('section.section', h('header', h('h2', t('lists'))), lists.map(list => h('div.quick', h('div.minis', list.games.slice(0, 5).map(g => thumb(g.id, g.name))), h('b.grow', { title: list.name }, list.name),
        h('button.btn.small', { disabled: !ready || !usable(list).length, onclick: async () => { if (await act('select', usable(list))) await startBoost(usable(list)); } }, icon('play-fill', 12), t('start')))))];
  }
  parts = { reply: null, scene, beat: minute, pops: centre[0].querySelector('.pops'), minute: Math.floor(elapsed() / 60), turned: Date.now(), time, state, facts, note, rows, facted: '' };
  root.replaceChildren(h('div.view', h('div.home', { class: session.status }, scene.mood, h('div.stage', scene.flow, ids.length > 0 && scene.title, h('div.hub', centre)), h('div.side', h('div.side-scroll', side), replyBox()))));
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

/** Every full minute each game has really earned one: light runs over the cover in front. */
function celebrate() {
  const pop = h('b', '+' + t('minutes', { n: 1 }));
  parts.pops.replaceChildren(pop);
  const { flow } = parts.scene;
  flow.classList.add('flash');
  setTimeout(() => { pop.remove(); flow.classList.remove('flash'); }, 2600);
}

/** Runs twice a second and only touches what moved. */
export function update() {
  if (!parts?.facts.isConnected) return;
  const { session, credited } = store.state, seconds = elapsed(), busy = session.status !== 'idle';
  const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  if (parts.reply) updateReply();
  const minute = Math.floor(seconds / 60);
  if (minute !== parts.minute) { if (session.status === 'running' && minute === parts.minute + 1) celebrate(); parts.minute = minute; }
  parts.beat.style.setProperty('--m', busy ? ((seconds % 60) / 60).toFixed(3) : 0);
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
  const figures = [busy && [t('all_games'), span(total)], busy && session.stopAt && [t('auto_stop'), t('stops_at', { time: timeOf(session.stopAt) })], (credited > 0 || !busy) && [t('earned'), credited ? hours(credited) : t('minutes', { n: 0 })]].filter(Boolean);
  const key = JSON.stringify(figures);
  if (key !== parts.facted) { parts.facted = key; parts.facts.replaceChildren(...figures.flatMap(([name, value]) => [h('dt', name), h('dd', value)])); }
}
