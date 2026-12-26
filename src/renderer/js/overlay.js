import { $, h } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

export function toast(text, error = false) {
  for (const old of [...$('toasts').children]) if (old.textContent === text) old.remove();
  const node = h('div.toast', { class: error ? 'error' : '' }, icon(error ? 'warning' : 'check-circle-fill'), text);
  $('toasts').append(node);
  while ($('toasts').children.length > 3) $('toasts').firstChild.remove();
  setTimeout(() => node.remove(), error ? 6500 : 2800);
}

/** Opens the one dialog. `build(close)` returns its content; resolves with the value passed to close(). */
export function modal(build, kind = '') {
  const dialog = $('modal');
  if (dialog.open) dialog.close();
  return new Promise(resolve => {
    let result;
    const close = value => { result = value; dialog.close(); };
    dialog.className = 'modal ' + kind;
    dialog.replaceChildren(...[build(close)].flat());
    dialog.onclose = () => { dialog.replaceChildren(); resolve(result); };
    dialog.onclick = event => { if (event.target === dialog && outside(dialog, event)) close(); };
    dialog.showModal();
  });
}
function outside(node, { clientX: x, clientY: y }) { const r = node.getBoundingClientRect(); return x < r.left || x > r.right || y < r.top || y > r.bottom; }

export const confirmModal = (title, action, danger = false) => modal(close => [
  h('h2', title),
  h('footer', h('button.btn', { onclick: () => close(false) }, t('cancel')), h('button.btn', { class: danger ? 'danger' : 'primary', onclick: () => close(true) }, action))
]);

export function checkbox(label, detail, checked, onchange) {
  const node = h('button.check', { type: 'button', role: 'checkbox', 'aria-checked': String(checked) }, h('i', icon('check', 13)), h('span', label, detail && h('small.muted', h('br'), detail)));
  node.addEventListener('click', () => { const next = node.getAttribute('aria-checked') !== 'true'; node.setAttribute('aria-checked', String(next)); onchange(next); });
  return node;
}

let popover = null;
export function closePopover() {
  if (!popover) return;
  popover.anchor.setAttribute('aria-expanded', 'false');
  $('popover').hidden = true;
  popover = null;
}
export function openPopover(anchor, build, up = false) {
  if (popover?.anchor === anchor) return closePopover();
  closePopover();
  popover = { anchor, build, up };
  anchor.setAttribute('aria-expanded', 'true');
  refreshPopover();
}
export function refreshPopover() {
  if (!popover) return;
  const node = $('popover'), rect = popover.anchor.getBoundingClientRect(), first = node.hidden;
  node.classList.toggle('up', popover.up);
  node.replaceChildren(...[popover.build()].flat().filter(Boolean));
  node.hidden = false;
  node.style.left = Math.max(12, Math.min(innerWidth - 332, rect.right - 320)) + 'px';
  node.style.top = popover.up ? 'auto' : rect.bottom + 8 + 'px';
  node.style.bottom = popover.up ? innerHeight - rect.top + 10 + 'px' : 'auto';
  if (first) node.querySelector('button')?.focus({ focusVisible: false });
}
document.addEventListener('pointerdown', event => { if (popover && !$('popover').contains(event.target) && !popover.anchor.contains(event.target)) closePopover(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && popover) { const { anchor } = popover; closePopover(); anchor.focus(); } });
addEventListener('resize', closePopover);
