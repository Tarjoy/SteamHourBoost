import { h } from '../dom.js';
import { icon } from '../icons.js';
import { guide, t } from '../i18n.js';
import { act } from '../store.js';

/** One icon per topic, in the order the translations use. */
const ICONS = ['plugs-connected', 'eye-slash', 'play-fill', 'cards', 'stack', 'magnifying-glass', 'squares-four', 'warning'];
export function render(root) {
  const { title, steps, tips, rules } = guide();
  root.replaceChildren(h('div.view', h('div.scroll', h('div.guide',
    h('h1', title),
    h('ol.steps', steps.map(([name, text], i) => h('li', h('b', h('i', i + 1), name), h('p', text)))),
    h('div.tips', tips.map(([name, text], i) => h('section', icon(ICONS[i], 22), h('h2', name), h('p', text)))),
    h('div.rules', icon('warning', 26), h('div', h('h2', rules[0]), h('p', rules[1])), h('button.btn', { onclick: () => act('openLink', 'rules') }, t('read_rules')))))));
}
