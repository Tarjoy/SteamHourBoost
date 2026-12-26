import { icon } from './icons.js';

/** h('button.btn', {onclick}, child, ...) — text is always set as text, never as HTML. */
export function h(tag, props, ...children) {
  if (props === null || typeof props !== 'object' || props instanceof Node || Array.isArray(props)) { children.unshift(props); props = {}; }
  const [name, ...classes] = tag.split('.');
  const node = document.createElement(name || 'div');
  if (classes.length) node.className = classes.join(' ');
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') { if (value) node.className += ' ' + value; }
    else if (key in node && typeof value !== 'string') node[key] = value;
    else node.setAttribute(key, value);
  }
  add(node, children);
  return node;
}
function add(node, children) {
  for (const child of children) {
    if (Array.isArray(child)) add(node, child);
    else if (child !== null && child !== undefined && child !== false) node.append(child);
  }
}
export const $ = id => document.getElementById(id);

export function markSvg() { return document.querySelector('.titlebar .mark').cloneNode(true); }

/** Fills `box` with an app's cover. A titled plate stays underneath, so a missing image never shows as broken. */
export function cover(box, id, name, small = false) {
  const plate = h('span.plate', small ? h('span', [...(name || '?')][0]) : [h('span', name), markSvg()]);
  const img = h('img', { alt: '', decoding: 'async', draggable: false });
  img.hidden = true;
  img.addEventListener('load', () => { img.hidden = false; img.classList.toggle('wide', img.naturalWidth > img.naturalHeight); });
  img.addEventListener('error', () => img.remove());
  box.append(plate, img);
  img.src = 'shb://cover/' + id;
  return box;
}
export const thumb = (id, name) => cover(h('span.cover.thumb'), id, name, true);
export const iconButton = (name, label, onclick, props = {}) => h('button.iconbtn', { type: 'button', 'aria-label': label, title: label, onclick, ...props }, icon(name));
export const tabs = (kind, items, current, onpick) => h('div.' + kind, { role: 'group' }, items.map(([key, label, count]) =>
  h('button', { type: 'button', 'aria-pressed': String(key === current), onclick: () => onpick(key) }, label, count !== undefined && h('small', count))));
export function select(items, current, onpick, label) {
  const node = h('select', { 'aria-label': label, onchange: event => onpick(event.target.value) }, items.map(([value, text]) => h('option', { value }, text)));
  node.value = current;
  return h('span.select', node, icon('caret-down', 13));
}
export const toggle = (on, label, onchange) => h('button.switch', { type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-label': label, onclick: () => onchange(!on) });

export function searchKey(text) {
  return String(text || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ı/g, 'i').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
