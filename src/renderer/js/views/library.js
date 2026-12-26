import { cover, h, iconButton, searchKey, select, tabs } from '../dom.js';
import { icon } from '../icons.js';
import { hours, num, t } from '../i18n.js';
import { act, store } from '../store.js';
import { toggleGame } from '../actions.js';

const ui = { query: '', filter: 'all', sort: 'name' };
const TESTS = {
  all: () => true, games: i => i.kind === 'game', software: i => i.kind === 'software',
  installed: i => i.installed, missing: i => !i.installed, selected: i => store.state.selected.includes(i.id)
};
const GAP = 16, MIN = 136, TEXT = 46;
let keys = new Map(), parts = null, frame = 0, lookupTimer = 0, lookupKey = '';

export const focusSearch = () => parts?.input.focus();
const pool = () => (store.state.settings.showTools ? store.library : store.library.filter(i => i.kind === 'game' || i.kind === 'software'));

function visible() {
  const query = searchKey(ui.query);
  const list = pool().filter(item => {
    if (!TESTS[ui.filter](item)) return false;
    if (!query) return true;
    if (!keys.has(item.id)) keys.set(item.id, searchKey(item.name));
    const key = keys.get(item.id);
    return key.includes(query) || key.replaceAll(' ', '').includes(query.replaceAll(' ', '')) || String(item.id).startsWith(query);
  });
  const exact = Number(query);
  if (ui.sort === 'most') list.sort((a, b) => b.minutes - a.minutes);
  else if (ui.sort === 'least') list.sort((a, b) => a.minutes - b.minutes);
  if (exact) list.sort((a, b) => (b.id === exact) - (a.id === exact));
  return list;
}

export function render(root) {
  keys = new Map();
  const input = h('input', { type: 'search', placeholder: t('search'), 'aria-label': t('search'), value: ui.query, oninput: event => { ui.query = event.target.value; parts.scroll.scrollTop = 0; update(); } });
  const bar = h('div.gap'), refresh = iconButton('arrows-clockwise', t('refresh'), () => act('refresh'));
  const sort = select([['name', t('s_name')], ['most', t('s_most')], ['least', t('s_least')]], ui.sort, value => { ui.sort = value; parts.scroll.scrollTop = 0; update(); }, t('sort'));
  const grid = h('div.grid', { role: 'group', 'aria-label': t('library') });
  const scroll = h('div.scroll', { onscroll: schedule }, grid);
  parts = { input, bar, refresh, grid, scroll, note: h('div'), tiles: new Map(), items: [] };
  root.replaceChildren(h('div.view', h('div.toolbar', h('label.field', icon('magnifying-glass', 16), input), bar, h('span.gap'), sort, refresh), parts.note, scroll));
  new ResizeObserver(schedule).observe(scroll);
  update();
}

export function update() {
  if (!parts?.scroll.isConnected) return;
  const all = pool(), count = key => num(all.filter(TESTS[key]).length);
  parts.bar.replaceChildren(tabs('tabs', [['all', t('f_all')], ['games', t('f_games')], ['software', t('f_software')], ['installed', t('f_installed')], ['missing', t('f_missing')], ['selected', t('f_selected')]]
    .map(([key, label]) => [key, label, count(key)]), ui.filter, key => { ui.filter = key; parts.scroll.scrollTop = 0; update(); }));
  parts.bar.className = '';
  const loading = store.state.connection.status === 'loading';
  parts.refresh.disabled = loading;
  parts.refresh.classList.toggle('spin', loading);
  parts.note.replaceChildren(...(store.state.connection.coverage === 'installed' ? [h('div.note', icon('warning', 16), t('partial'))] : []));
  parts.items = visible();
  if (parts.items.length) paint(); else empty();
}

function schedule() { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { if (parts.items.length) paint(); }); }

/** Only the rows on screen exist in the page, so thousands of apps scroll smoothly. */
function paint() {
  const { grid, scroll, tiles, items } = parts;
  if (scroll.firstChild !== grid) scroll.replaceChildren(grid);
  const width = scroll.clientWidth - 32;
  if (width <= 0) return;
  const columns = Math.max(1, Math.floor((width + GAP) / (MIN + GAP))), size = (width - GAP * (columns - 1)) / columns, row = Math.round(size * 1.5 + TEXT);
  grid.style.height = Math.ceil(items.length / columns) * row + 'px';
  const from = Math.max(0, Math.floor((scroll.scrollTop - row) / row)) * columns, to = Math.min(items.length, Math.ceil((scroll.scrollTop + scroll.clientHeight + row) / row) * columns);
  const keep = new Set();
  for (let i = from; i < to; i++) {
    const item = items[i];
    keep.add(item.id);
    let node = tiles.get(item.id);
    if (!node || node.item !== item) {
      node?.remove();
      node = tile(item);
      node.item = item;
      tiles.set(item.id, node);
    }
    node.style.width = size + 'px';
    node.style.transform = `translate(${(i % columns) * (size + GAP)}px, ${Math.floor(i / columns) * row + 4}px)`;
    node.setAttribute('aria-pressed', String(store.state.selected.includes(item.id)));
    if (grid.children[i - from] !== node) grid.insertBefore(node, grid.children[i - from] || null);
  }
  for (const [id, node] of tiles) if (!keep.has(id)) { node.remove(); tiles.delete(id); }
}

function tile(item) {
  const tag = item.access === 'shared' ? ['users-three', t('shared')] : item.access === 'unverified' ? ['warning', t('unverified')] : null;
  const box = cover(h('span.cover'), item.id, item.name);
  if (tag) box.append(h('span.tag', { title: tag[1] }, icon(tag[0], 14)));
  box.append(h('span.tick', icon('check', 14)));
  return h('button.tile', { type: 'button', title: item.name + (tag ? '\n' + tag[1] : ''), onclick: () => toggleGame(item.id), oncontextmenu: event => { event.preventDefault(); act('openStore', item.id); } },
    box, h('b', item.name), h('small', h('span', hours(item.minutes)), h('span', item.id)));
}

function empty() {
  const { scroll, tiles } = parts;
  tiles.clear();
  parts.grid.replaceChildren();
  const id = ui.query.trim();
  if (/^\d{1,10}$/.test(id) && !store.byId.has(Number(id))) return lookup(id);
  lookupKey = '';
  const none = ui.filter === 'selected' && !ui.query;
  scroll.replaceChildren(h('div.empty', h('h2', t(none ? 'none_selected_yet' : 'no_match')), h('p', t(none ? 'boost_empty_hint' : 'no_match_hint'))));
}

/** An AppID outside the library is looked up in the store and shown as not owned. */
function lookup(id) {
  if (lookupKey === id && !parts.scroll.contains(parts.grid)) return;
  lookupKey = id;
  clearTimeout(lookupTimer);
  parts.scroll.replaceChildren(h('div.empty', h('p', t('lookup_busy', { id }))));
  lookupTimer = setTimeout(async () => {
    const result = await window.shb.lookup(Number(id));
    if (lookupKey !== id || ui.query.trim() !== id || !parts.scroll.isConnected) return;
    if (!result.ok || !result.value) { parts.scroll.replaceChildren(h('div.empty', h('h2', t('lookup_none', { id })))); return; }
    parts.scroll.replaceChildren(h('div.lookup', cover(h('span.cover'), result.value.id, result.value.name),
      h('div', h('h2', result.value.name), h('p.muted', t('lookup_not_owned')), h('button.btn', { onclick: () => act('openStore', result.value.id) }, icon('arrow-square-out', 16), t('open_store')))));
  }, 350);
}
