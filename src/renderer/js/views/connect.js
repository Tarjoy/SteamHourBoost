import { h } from '../dom.js';
import { icon } from '../icons.js';
import { errorText, num, t } from '../i18n.js';
import { act, store } from '../store.js';
import { checkbox } from '../overlay.js';

export function render(root) {
  const { connection, savedLogin, settings } = store.state, { status } = connection;
  root.replaceChildren(h('div.view', connection.mode === 'qr' && ['connecting', 'qr_waiting', 'qr_confirm', 'loading'].includes(status) ? qr(connection, settings)
    : ['connecting', 'loading'].includes(status) ? h('div.connect', h('div.spin', icon('arrows-clockwise', 30)), h('h2', t('st_' + status)))
      : choose(connection, savedLogin)));
}

function choose({ status, error, mode }, saved) {
  const method = (key, glyph, primary, onclick, label) => h('div.method', icon(glyph, 28), h('h2', t(key)), h('p', t(key + '_desc')), h('button.btn', { class: primary ? 'primary' : '', onclick }, label));
  return h('div.connect', h('h1', t('connect')), h('p', t('connect_intro')),
    status === 'error' && h('div.failure', { role: 'alert' }, icon('warning', 20), errorText(error)),
    h('div.methods',
      method('local', 'desktop', mode !== 'qr', () => act('connect', 'local'), status === 'error' && mode === 'local' ? t('retry') : t('local_action')),
      method('qr', 'qr-code', mode === 'qr', () => act('connect', 'qr', { saved }), saved ? t('qr_saved') : t('qr_action'))),
    saved && h('button.btn.quiet.small', { onclick: () => act('disconnect', { forget: true }) }, t('forget')));
}

/** Two steps: which games the licenses hold, then the names of those games. */
const share = p => (p?.total ? Math.floor((p.step === 'apps' ? 25 : 0) + (p.step === 'apps' ? 75 : 25) * p.done / p.total) : 0);

const line = ({ status, progress }) => t({ connecting: 'qr_wait', qr_waiting: 'qr_scan', qr_confirm: 'qr_confirm', loading: 'qr_signed' }[status]) + (status === 'loading' && progress?.total ? ' ' + num(share(progress)) + '%' : '');

/** Steam replaces the code every few seconds and loading moves on: only the picture and the line below it change. */
export function update() {
  const { connection } = store.state, image = document.querySelector('.qrwrap .code img'), text = document.querySelector('.qrwrap [role="status"]');
  if (image && connection.qr && image.src !== connection.qr) image.src = connection.qr;
  if (text && text.textContent !== line(connection)) text.textContent = line(connection);
}

function qr(connection, settings) {
  const { status, qr: image } = connection;
  return h('div.connect', h('div.qrwrap', h('h1', t('qr')),
    h('div.code', image && status === 'qr_waiting' ? h('img', { src: image, alt: t('qr') }) : h('div', { class: status === 'qr_confirm' ? '' : 'spin' }, icon(status === 'qr_confirm' ? 'shield-check' : 'arrows-clockwise', 40))),
    h('p', { role: 'status' }, line(connection)),
    status !== 'loading' && checkbox(t('remember'), t('remember_desc'), settings.rememberQr, value => act('settings', { rememberQr: value })),
    h('button.btn', { onclick: () => act('disconnect') }, t('cancel'))));
}
