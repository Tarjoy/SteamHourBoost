import { h, iconButton, tabs, thumb } from '../dom.js';
import { icon } from '../icons.js';
import { eventText, hours, t, timeOf } from '../i18n.js';
import { act, store } from '../store.js';
import { runState } from './home.js';
import { nameList, saveSelection, startBoost, toggleGame } from '../actions.js';
import { confirmModal, toast } from '../overlay.js';
import { go } from '../app.js';

export function render(root) {
  const previous = root.querySelectorAll('.split > *');
  const scroll = root.dataset.view === 'boost' ? [...previous].map(node => node.scrollTop) : [];
  const view = h('div.view', h('div.split', h('div', games()), h('div', timer(), lists(), activity())));
  if (scroll.length) view.style.animation = 'none';
  root.replaceChildren(view);
  view.querySelectorAll('.split > *').forEach((node, i) => { node.scrollTop = scroll[i] || 0; });
}
const section = (title, action, ...body) => h('section.section', h('header', h('h2', title), action), ...body);

function games() {
  const { session, selected } = store.state, busy = session.status !== 'idle', ids = session.kind === 'boost' ? session.active : selected;
  if (!ids.length) return h('div.empty', h('h2', t('boost_empty')), h('p', t('boost_empty_hint')), h('button.btn.primary', { onclick: () => go('library') }, t('to_library')));
  return section(t('selected_games'), h('div', h('button.btn.quiet.small', { disabled: busy, onclick: () => act('select', []) }, t('clear')), h('button.btn.small', { onclick: () => go('library') }, t('to_library'))),
    ids.map(id => {
      const item = store.byId.get(id), name = item?.name || 'App ' + id;
      return h('div.row', thumb(id, name), h('div.grow', h('b', name), h('small', t('steam_time') + ': ' + hours(item?.minutes))), session.status === 'running' && runState(id), !busy && iconButton('x', t('slot_remove', { name }), () => toggleGame(id)));
    }));
}

function timer() {
  const { settings, session } = store.state;
  return section(t('timer'), session.stopAt && h('span.muted', t('stops_at', { time: timeOf(session.stopAt) })),
    tabs('seg', [[0, t('t_off')], ...[60, 120, 240, 480, 720, 1440].map(m => [m, String(m / 60)])], settings.stopAfter, value => act('settings', { stopAfter: value })),
    h('p.muted.hint', t('timer_note')));
}

function lists() {
  const { lists: saved, selected, session } = store.state, busy = session.status !== 'idle';
  const card = list => {
    const ids = list.games.map(g => g.id).filter(id => store.byId.has(id)), missing = list.games.length - ids.length;
    return h('article.list',
      h('header', h('b', { title: list.name }, list.name),
        iconButton('pencil-simple', t('list_rename'), async () => { const name = await nameList(list.name); if (name) await act('saveList', { id: list.id, name }); }),
        iconButton('selection-slash', t('list_update'), async () => {
          if (await confirmModal(t('list_update_q', { name: list.name }), t('save')) && await act('saveList', { id: list.id, games: selected.map(id => ({ id, name: store.byId.get(id)?.name })) })) toast(t('list_saved'));
        }, { disabled: !selected.length }),
        iconButton('trash', t('list_delete'), async () => { if (await confirmModal(t('list_delete_q', { name: list.name }), t('list_delete'), true) && await act('deleteList', list.id)) toast(t('list_deleted')); })),
      h('div.minis', list.games.slice(0, 11).map(g => thumb(g.id, g.name))),
      h('footer', h('small', t('list_count', { n: list.games.length }) + (missing ? '. ' + t('list_missing', { n: missing }) : '')),
        h('button.btn.small', { disabled: busy || !ids.length, onclick: async () => { if (await act('select', ids)) toast(t('list_loaded')); } }, t('list_load')),
        h('button.btn.small.primary', { disabled: busy || !ids.length, onclick: async () => { if (await act('select', ids)) await startBoost(ids); } }, icon('play-fill', 13), t('start'))));
  };
  return section(t('lists'), h('span.muted', `${saved.length} / 3`), saved.map(card),
    Array.from({ length: 3 - saved.length }, (_, i) => h('button.newlist', { disabled: i > 0 || !selected.length || !store.state.connection.steamId, onclick: saveSelection }, i ? t('list_free') : [icon('plus', 15), t('list_new')])));
}

function activity() {
  const { events } = store.state;
  return section(t('activity'), null, events.length ? h('ul.log', events.slice(0, 40).map(e => h('li', { class: e.kind }, h('time', timeOf(e.at)), h('span', eventText(e))))) : h('p.muted', t('no_activity')));
}
