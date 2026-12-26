import { h, select, toggle } from '../dom.js';
import { languages, language, t } from '../i18n.js';
import { act, store } from '../store.js';
import { toast } from '../overlay.js';

export const THEMES = [['midnight', 'Midnight'], ['rose', 'Rose'], ['amoled', 'AMOLED'], ['ocean', 'Ocean'], ['amethyst', 'Amethyst'], ['light', 'Light'],
  ['crimson', 'Crimson'], ['forest', 'Forest'], ['sunset', 'Sunset'], ['arctic', 'Arctic'], ['carbon', 'Carbon'], ['neon', 'Neon'], ['mocha', 'Mocha'], ['sakura', 'Sakura']];
export function render(root) {
  const { settings, savedLogin } = store.state, top = root.dataset.view === 'settings' ? root.querySelector('.scroll')?.scrollTop : 0;
  const set = (key, value) => act('settings', { [key]: value });
  const opt = (label, detail, control) => h('div.opt', h('div', h('b', label), detail && h('p', detail)), control);
  const flag = (key, label, detail) => opt(t(label), detail && t(detail), toggle(settings[key], t(label), value => set(key, value)));
  const scroll = h('div.scroll', h('div.settings',
    h('h2', t('appearance')),
    h('div.themes', { role: 'group', 'aria-label': t('theme') }, THEMES.map(([id, name]) => h('button.theme', { type: 'button', 'aria-pressed': String(settings.theme === id), onclick: () => set('theme', id) }, h('span', { 'data-theme': id }, h('i'), h('i'), h('i')), name))),
    opt(t('language'), null, select(Object.entries(languages).map(([id, l]) => [id, l.name]), language(), value => set('language', value), t('language'))),
    h('h2', t('connection')),
    opt(t('visibility'), t('v_' + settings.visibility + '_desc'), select(['follow', 'hidden', 'online'].map(v => [v, t('v_' + v)]), settings.visibility, value => set('visibility', value), t('visibility'))),
    flag('autoConnect', 'auto_connect', 'auto_connect_desc'),
    flag('rememberQr', 'remember', 'remember_desc'),
    savedLogin && opt(t('forget'), null, h('button.btn', { onclick: () => set('rememberQr', false) }, t('remove'))),
    h('h2', t('session')),
    opt(t('risk_setting'), null, toggle(!settings.riskAccepted, t('risk_setting'), value => set('riskAccepted', !value))),
    flag('pauseInGame', 'pause_in_game', 'pause_in_game_desc'),
    flag('autoResume', 'auto_resume', 'auto_resume_desc'),
    flag('keepAwake', 'keep_awake', 'keep_awake_desc'),
    flag('closeToTray', 'tray', 'tray_desc'),
    h('h2', t('cards')),
    opt(t('card_check'), null, select([5, 10, 15, 30].map(n => [String(n), t('minutes', { n })]), String(settings.cardCheck), value => set('cardCheck', Number(value)), t('card_check'))),
    flag('cardAdvance', 'card_advance', 'card_advance_desc'),
    h('h2', t('data')),
    flag('showTools', 'show_tools', 'show_tools_desc'),
    opt(t('clear_images'), null, h('button.btn', { onclick: async () => { if (await act('clearImages')) toast(t('images_cleared')); } }, t('clear_button')))));
  root.replaceChildren(h('div.view', scroll));
  if (top) { root.firstChild.style.animation = 'none'; scroll.scrollTop = top; }
}
