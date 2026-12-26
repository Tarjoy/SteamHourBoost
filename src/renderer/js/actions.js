import { h } from './dom.js';
import { t } from './i18n.js';
import { act, store } from './store.js';
import { checkbox, modal, toast } from './overlay.js';

/** Shown until the user ticks "don't show again"; Settings can bring it back. */
async function acceptRisk() {
  if (store.state.settings.riskAccepted) return true;
  let never = false;
  const go = await modal(close => [
    h('h2', t('risk_title')), h('p', t('risk_body')),
    checkbox(t('risk_check'), null, false, value => { never = value; }),
    h('footer',
      h('button.btn.quiet', { onclick: () => act('openLink', 'rules') }, t('read_rules')),
      h('button.btn', { onclick: () => close(false) }, t('cancel')),
      h('button.btn.primary', { onclick: () => close(true), autofocus: true }, t('risk_go')))
  ]);
  if (go && never) await act('settings', { riskAccepted: true });
  return Boolean(go);
}

/** Explains once, ever, why a game that is not installed stays grey in Steam's own list. */
export async function greenNote(names) {
  await modal(close => [h('h2', t('green_title')), h('p', t('green_body', { names })), h('p', t('green_when')), h('footer', h('button.btn.primary', { onclick: () => close(), autofocus: true }, t('got_it')))]);
  await act('settings', { greenNote: true });
}

export async function startBoost(ids = store.state.selected) { if (await acceptRisk()) await act('start', ids); }
export async function startCards(options) { if (await acceptRisk()) await act('cardsStart', options); }

export function toggleGame(id) {
  const { selected } = store.state;
  return act('select', selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id]);
}

export async function nameList(initial = '') {
  const input = h('input', { type: 'text', maxlength: '40', value: initial, 'aria-label': t('list_name'), placeholder: t('list_name') });
  return modal(close => {
    const done = () => { const name = input.value.trim(); if (name) close(name); else input.focus(); };
    input.addEventListener('keydown', event => { if (event.key === 'Enter') done(); });
    setTimeout(() => { input.focus(); input.select(); });
    return [h('h2', initial ? t('list_rename') : t('list_new')), h('div.field', input),
      h('footer', h('button.btn', { onclick: () => close() }, t('cancel')), h('button.btn.primary', { onclick: done }, t('save')))];
  });
}
export async function saveSelection() {
  const name = await nameList();
  if (!name) return;
  const games = store.state.selected.map(id => ({ id, name: store.byId.get(id)?.name }));
  if (await act('saveList', { name, games })) toast(t('list_saved'));
}
