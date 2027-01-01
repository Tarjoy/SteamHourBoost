import { $, h, thumb } from './dom.js';
import { icon } from './icons.js';
import { clock, eventText, languages, num, setLanguage, t, timeOf } from './i18n.js';
import { act, connected, elapsed, setLibrary, setState, store } from './store.js';
import { closePopover, openPopover, refreshPopover, toast } from './overlay.js';
import { greenNote, startBoost, toggleGame } from './actions.js';
import { updateDeck } from './deck.js';
import * as home from './views/home.js';
import * as library from './views/library.js';
import * as connect from './views/connect.js';
import * as boost from './views/boost.js';
import * as cards from './views/cards.js';
import * as stats from './views/stats.js';
import * as guide from './views/guide.js';
import * as settings from './views/settings.js';

const NAV = ['home', 'library', 'boost', 'cards', 'stats', 'guide'];
const PAGES = { home, library, boost, cards, stats, guide, settings };
const QR_FLOW = ['connecting', 'qr_waiting', 'qr_confirm'];
let shown = '', drawn = '', locale = 'en', lastEvent = 0;

const page = () => {
  const { mode } = store.state.connection;
  if (['guide', 'settings'].includes(store.view)) return store.view;
  if (store.view === 'cards' && mode !== 'qr') return 'cards';
  return connected() ? store.view : 'connect';
};

export function go(view) { store.view = view; closePopover(); render(true); }

/** What each page depends on; a page is rebuilt only when this changes, so typing and scrolling survive updates. */
function signature(name) {
  const { state: s } = store, base = [name, document.documentElement.lang, document.documentElement.dataset.mode, s.revision];
  if (name === 'connect') return JSON.stringify([...base, s.connection.status, s.connection.error, s.connection.mode, Boolean(s.connection.qr), s.savedLogin]);
  if (name === 'home') return JSON.stringify([...base, s.session.status, s.session.active, s.session.status === 'idle' && [s.selected, s.lists, s.connection.status]]);
  if (name === 'boost') return JSON.stringify([...base, s.selected, s.session.status, s.session.active, s.session.seen, s.session.stopAt, s.lists, s.events[0]?.at, s.settings.stopAfter]);
  if (name === 'cards') return JSON.stringify([...base, s.connection.mode, s.connection.steamId, s.connection.mode === 'qr' ? '' : s.session.status]);
  if (name === 'stats') return JSON.stringify([name, document.documentElement.lang, s.connection.steamId]);
  if (name === 'settings') return JSON.stringify([...base, s.settings, s.savedLogin]);
  return JSON.stringify(base);
}

function render(force = false) {
  const name = page(), key = signature(name), main = $('main');
  if (force || key !== drawn) {
    drawn = key;
    if (shown !== name) main.dataset.view = '';
    (name === 'connect' ? connect : PAGES[name]).render(main);
    main.dataset.view = shown = name;
  } else (name === 'connect' ? connect : PAGES[name])?.update?.();
  $('nav').replaceChildren(...NAV.map(v => h('button', { type: 'button', 'aria-current': store.view === v ? 'page' : null, onclick: () => go(v) }, t(v))));
  $('settings-button').setAttribute('aria-pressed', String(store.view === 'settings'));
  account();
  dock();
  updateNotice();
  refreshPopover();
}

const tone = status => (status === 'ready' ? 'ok' : status === 'error' ? 'bad' : status === 'disconnected' ? '' : 'busy');
const avatar = c => h('span.avatar', { 'data-tone': tone(c.status) }, c.avatar ? h('img', { src: 'shb://avatar/' + c.steamId + '/' + c.avatar, alt: '' }) : icon(c.mode === 'qr' ? 'qr-code' : 'desktop', 15));
const modeName = c => t(c.mode === 'qr' ? 'qr' : 'local');

function account() {
  const { connection: c } = store.state, node = $('account');
  const key = JSON.stringify([c.status, c.name, c.avatar, c.mode, document.documentElement.lang]);
  if (node.dataset.key === key) return;
  node.dataset.key = key;
  node.replaceChildren(avatar(c), h('span.account-text', h('b', c.steamId ? c.name || 'Steam' : t(c.mode && c.status !== 'error' ? 'st_' + c.status : 'connect')), c.steamId && h('span', c.status === 'ready' ? modeName(c) : t('st_' + c.status))));
}

function accountPanel() {
  const { connection: c, session, visibility } = store.state, busy = session.status !== 'idle';
  return [
    h('div.who', avatar(c), h('div', h('b', c.name || 'Steam'), h('span.muted', t('st_' + c.status)))),
    h('dl.kv', h('dt', t('connection')), h('dd', modeName(c)), h('dt', t('games')), h('dd', c.counts ? num(c.counts.games) : '–'), h('dt', t('software')), h('dd', c.counts ? num(c.counts.software) : '–'), h('dt', t('updated')), h('dd', timeOf(c.updatedAt)), h('dt', 'SteamID'), h('dd', c.steamId)),
    h('p.muted', t('vis_' + visibility)),
    h('footer', h('button.btn', { disabled: c.status !== 'ready', onclick: () => act('refresh') }, t('refresh')), h('button.btn', { disabled: busy, title: busy ? t('ss_running', { n: session.active.length }) : '', onclick: async () => { closePopover(); await act('disconnect'); go('library'); } }, t('switch_method')), h('button.btn.danger', { onclick: () => { closePopover(); act('disconnect'); } }, t('disconnect')))
  ];
}

function visibilityPanel() {
  const { settings: s, visibility } = store.state;
  return [h('h2', t('visibility')), h('p.muted.hint', t('vis_' + visibility)), h('div', { role: 'radiogroup' }, ['follow', 'hidden', 'online'].map(v =>
    h('button.choice', { type: 'button', role: 'radio', 'aria-checked': String(s.visibility === v), onclick: () => act('settings', { visibility: v }) }, h('i'), h('span', h('b', t('v_' + v)), h('p', t('v_' + v + '_desc'))))))];
}

let slots = '';
function dock() {
  const { state: s } = store, { session } = s, busy = session.status !== 'idle', ids = busy ? session.active : s.selected;
  const key = JSON.stringify([ids, busy, s.revision, document.documentElement.lang]);
  if (key !== slots) {
    const before = new Map([...$('rack').children].filter(n => n.dataset.id).map(n => [Number(n.dataset.id), n]));
    slots = key;
    $('rack').replaceChildren(...ids.map(id => {
      const name = store.byId.get(id)?.name || s.cards.games.find(g => g.id === id)?.name || 'App ' + id, old = before.get(id);
      const label = busy ? name : t('slot_remove', { name });
      if (old) { old.disabled = busy; old.title = name; old.setAttribute('aria-label', label); return old; }
      const slot = h('button.slot.filled', { type: 'button', title: name, 'aria-label': label, disabled: busy, onclick: () => toggleGame(id) }, h('span.face', [...thumb(id, name).childNodes], h('span.off', icon('x', 14))));
      slot.dataset.id = id;
      return slot;
    }), ...(busy || ids.length >= 32 ? [] : [h('button.slot.add', { type: 'button', title: t('add_games'), 'aria-label': t('add_games'), onclick: () => go('library') }, icon('plus', 20), !ids.length && h('b', t('add_games')))]));
    $('rack').classList.toggle('bare', !ids.length);
  }
  document.querySelector('.dock').className = 'dock ' + session.status;
  $('dock-state').textContent = busy ? t(session.status === 'paused' ? 'ss_paused_' + session.reason : 'ss_' + session.status, { n: ids.length }) : ids.length ? t('slots', { n: ids.length }) : t('ss_empty');
  const hidden = s.visibility === 'hidden', eye = $('dock-eye');
  eye.replaceChildren(icon(hidden ? 'eye-slash' : 'eye'));
  eye.title = t('vis_' + s.visibility);
  eye.setAttribute('aria-label', t('visibility') + ': ' + eye.title);
  eye.classList.toggle('on', hidden);
  const button = (key, glyph, onclick, primary, disabled = false) => h('button.btn', { type: 'button', class: primary ? 'primary' : '', disabled, onclick }, icon(glyph, 14), t(key));
  const actions = session.status === 'running' ? [button('pause', 'pause-fill', () => act('pause')), button('stop', 'stop-fill', () => act('stop'), true)]
    : session.status === 'paused' ? [button('stop', 'stop-fill', () => act('stop')), button('resume', 'play-fill', () => act('resume'), true, s.connection.status !== 'ready' || s.connection.blocked)]
      : session.status === 'starting' ? [button('cancel', 'x', () => act('stop'))]
        : [button('start', 'play-fill', () => startBoost(), true, !ids.length || s.connection.status !== 'ready')];
  const signature = JSON.stringify([session.status, ids.length > 0, s.connection.status, s.connection.blocked, document.documentElement.lang]);
  if ($('dock-actions').dataset.key !== signature) { $('dock-actions').dataset.key = signature; $('dock-actions').replaceChildren(...actions); }
  const c = s.connection;
  $('status-text').textContent = t('st_' + c.status) + (c.counts && c.steamId ? '. ' + t('counts', { games: num(c.counts.games), software: num(c.counts.software) }) : '');
  tick();
}
function tick() { if (!store.state) return; $('dock-time').textContent = clock(elapsed()); if (shown === 'home') home.update(); else if (shown === 'cards' && store.state.session.kind === 'cards') updateDeck(); }

function chrome() {
  for (const [id, glyph, key, method] of [['win-min', 'minus', 'minimize', 'minimize'], ['win-max', store.maximized ? 'corners-in' : 'square', store.maximized ? 'restore' : 'maximize', 'toggleMaximize'], ['win-close', 'x', 'close', 'close']]) {
    const node = $(id);
    node.replaceChildren(icon(glyph, 15));
    node.title = t(key);
    node.setAttribute('aria-label', t(key));
    node.onclick = () => window.shb[method]();
  }
  $('settings-button').replaceChildren(icon('gear-six'));
  $('settings-button').title = t('settings');
  $('settings-button').setAttribute('aria-label', t('settings'));
  window.shb.trayLabels([t('tray_open'), t('stop'), t('tray_quit')]);
}

/** A newer version: a bar until it is dismissed once, then only the small link next to the version number. */
function updateNotice() {
  const { update } = store, open = () => { act('settings', { updateSeen: update }); act('openLink', 'update'); };
  const bar = $('update'), show = Boolean(update) && store.state.settings.updateSeen !== update, key = [update, show, document.documentElement.lang].join('|');
  if (bar.dataset.key === key) return;
  bar.dataset.key = key;
  bar.hidden = !show;
  bar.replaceChildren(...(show ? [h('p', h('b', t('update_new', { v: update })), ' ', t('update_have', { v: store.version })),
    h('button.btn.small.quiet', { type: 'button', onclick: () => act('settings', { updateSeen: update }) }, t('later')),
    h('button.btn.small.primary', { type: 'button', onclick: open }, t('update_get'))] : []));
  const link = $('update-button');
  link.hidden = !update;
  link.textContent = update ? t('update_new', { v: update }) : '';
  link.onclick = open;
}

/** Windows notifications: cards that dropped, and sessions that ended by themselves. Never for the user's own Stop. */
const ENDS = { cards_finished: 'n_done', cards_waiting: 'n_end', stopped_timer: 'n_time', stopped_error: 'n_end' };
let drops = [], dropTimer = 0;
function announce(news) {
  if (!store.state.settings.notify) return;
  for (const event of news) {
    if (event.code === 'card_dropped') { drops.push(event.data); clearTimeout(dropTimer); dropTimer = setTimeout(tellDrops, 400); }
    else if (ENDS[event.code]) act('notify', { title: t(ENDS[event.code]), body: eventText(event) });
  }
}
/** Cards found in the same look at the badge pages come as one notification. */
function tellDrops() {
  const found = drops, n = found.reduce((sum, d) => sum + d.cards, 0);
  drops = [];
  act('notify', { id: found[0].id, title: n > 1 ? t('n_cards', { n: num(n) }) : t('n_card'), body: t('n_left', { names: found.slice(0, 3).map(d => d.names[0]).join(', ') + (found.length > 3 ? ' +' + (found.length - 3) : ''), left: num(found.reduce((sum, d) => sum + d.left, 0)) }) });
}

const dark = matchMedia('(prefers-color-scheme: dark)');
dark.addEventListener('change', () => { if (store.state) { preferences(); render(); } });
let applied = '';
function preferences() {
  const { theme, language, mode: wanted } = store.state.settings, mode = wanted === 'auto' ? (dark.matches ? 'dark' : 'light') : wanted, next = [theme, mode, language || locale].join('|');
  if (next === applied) return;
  applied = next;
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.mode = mode;
  setLanguage(language || locale);
  chrome();
}

function receive(state) {
  const previous = store.state;
  setState(state);
  preferences();
  // Things that happen by themselves are announced; results of the user's own clicks are not.
  const news = state.events.filter(e => e.id > lastEvent).reverse();
  if (state.events[0]) lastEvent = state.events[0].id;
  if (previous) for (const e of news) if (['paused_game', 'card_dropped', 'cards_finished', 'cards_waiting', 'stopped_timer', 'stopped_error', 'connection_lost', 'reconnected', 'now_hidden', 'credited', 'auto_replied', 'reply_failed', 'card_gave_up', 'steam_closed', 'account_changed', 'logged_elsewhere'].includes(e.code)) toast(eventText(e), e.kind === 'error');
  if (previous) announce(news);
  const grey = previous && news.find(e => e.code === 'not_installed');
  if (grey) greenNote(grey.data.names.join(', ') + (grey.data.count > grey.data.names.length ? ' +' + (grey.data.count - grey.data.names.length) : ''));
  if (previous && previous.connection.status !== state.connection.status && QR_FLOW.includes(state.connection.status) && !QR_FLOW.includes(previous.connection.status) && store.view !== 'cards') store.view = store.view === 'settings' ? 'settings' : store.view;
  render();
}

$('account').onclick = () => (store.state.connection.steamId ? openPopover($('account'), accountPanel) : go('library'));
$('settings-button').onclick = () => go(store.view === 'settings' ? 'home' : 'settings');
$('dock-eye').onclick = () => openPopover($('dock-eye'), visibilityPanel, true);
document.addEventListener('keydown', event => {
  if (!event.ctrlKey || event.altKey) return;
  const n = Number(event.key);
  if (n >= 1 && n <= NAV.length) { event.preventDefault(); go(NAV[n - 1]); }
  else if (event.key === 'f') { event.preventDefault(); if (store.view !== 'library') go('library'); library.focusSearch(); }
  else if (event.key === ',') { event.preventDefault(); go('settings'); }
});

window.shb.onState(receive);
window.shb.onLibrary(value => { setLibrary(value); if (store.state) render(true); });
window.shb.onWindow(({ maximized }) => { store.maximized = maximized; chrome(); });
window.shb.onUpdate(value => { store.update = value; if (store.state) updateNotice(); });
const first = (await window.shb.snapshot()).value;
locale = Object.hasOwn(languages, first.locale.slice(0, 2)) ? first.locale.slice(0, 2) : 'en';
store.maximized = first.window.maximized;
$('version').textContent = store.version = first.version;
store.update = first.update;
setLibrary(first.library);
receive(first.state);
setInterval(tick, 500);

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const reveal = () => { if (!$('splash')) return; $('app').inert = false; $('splash').classList.add('leaving'); setTimeout(() => $('splash')?.remove(), calm ? 0 : 230); };
setTimeout(reveal, calm ? 150 : 1250);
addEventListener('keydown', reveal, { once: true });
