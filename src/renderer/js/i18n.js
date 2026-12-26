import en from './i18n/en.js';
import tr from './i18n/tr.js';
import de from './i18n/de.js';
import fr from './i18n/fr.js';
import es from './i18n/es.js';
import pt from './i18n/pt.js';
import ru from './i18n/ru.js';
import zh from './i18n/zh.js';
import ja from './i18n/ja.js';

export const languages = { tr, en, de, fr, es, pt, ru, zh, ja };
let current = en, code = 'en';

export function setLanguage(value) {
  code = Object.hasOwn(languages, value) ? value : 'en';
  current = languages[code];
  document.documentElement.lang = code;
}
export const language = () => code;
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values?.[key] ?? '');
export const t = (key, values) => fill(current.ui[key] ?? en.ui[key] ?? key, values);
export const errorText = value => current.errors[value] ?? en.errors[value] ?? current.errors.generic;
export const guide = () => current.guide;
export const num = value => Number(value || 0).toLocaleString(code);
/** Steam's market is asked in US dollars, so that is what is shown. */
export const money = value => '≈ ' + Number(value).toLocaleString(code, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol' });
export const hours = minutes => (minutes ? t('hours', { n: (minutes / 60).toLocaleString(code, { maximumFractionDigits: minutes < 6000 ? 1 : 0 }) }) : t('never'));
export const timeOf = value => (value ? new Date(value).toLocaleTimeString(code, { hour: '2-digit', minute: '2-digit' }) : '–');
/** 45 s, 24 min, 3 h 05 min: for reading at a glance. */
export const span = seconds => (seconds < 60 ? t('dur_s', { n: Math.floor(seconds) }) : seconds < 3600 ? t('minutes', { n: Math.floor(seconds / 60) }) : t('dur_hm', { h: num(Math.floor(seconds / 3600)), m: Math.floor((seconds % 3600) / 60) }));
export const clock = seconds => [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), Math.floor(seconds % 60)].map(n => String(n).padStart(2, '0')).join(':');
export function eventText({ code: key, data }) {
  const text = current.events[key] ?? en.events[key];
  if (!text) return errorText(key);
  const values = { ...data };
  if (data?.names) values.names = data.names.join(', ') + (data.count > data.names.length ? ' +' + (data.count - data.names.length) : '');
  if (data?.seconds !== undefined) values.time = clock(data.seconds);
  for (const key of ['games', 'software', 'left']) if (typeof values[key] === 'number') values[key] = num(values[key]);
  return fill(text, values).trim();
}
