'use strict';
/** Writes src/renderer/css/themes.css and src/main/themes.cjs from the palettes below. Run: node scripts/make-themes.cjs */
const fs = require('node:fs'), path = require('node:path');
// surface: hue and strength of the backgrounds. main / second: [lightness, chroma, hue] in dark mode, [..] in light mode.
const PALETTES = {
  aurora: { surface: [258, 1.15], main: [[.86, .16, 168], [.5, .12, 172]], second: [[.76, .16, 300], [.6, .22, 300]] },
  tropic: { surface: [205, 1.1], main: [[.78, .16, 38], [.55, .19, 35]], second: [[.85, .13, 190], [.66, .12, 200]] },
  cobalt: { surface: [262, 1.9], main: [[.79, .13, 245], [.5, .22, 262]], second: [[.88, .16, 92], [.76, .16, 80]] },
  nebula: { surface: [292, 1.6], main: [[.8, .16, 335], [.54, .24, 335]], second: [[.84, .12, 210], [.66, .14, 225]] },
  grape: { surface: [312, 1.35], main: [[.83, .12, 312], [.5, .22, 308]], second: [[.88, .17, 125], [.68, .17, 135]] },
  candy: { surface: [350, 1.2], main: [[.83, .12, 356], [.57, .22, 0]], second: [[.84, .11, 225], [.68, .14, 235]] },
  cherry: { surface: [14, 1.25], main: [[.77, .16, 20], [.54, .21, 22]], second: [[.9, .1, 88], [.76, .15, 75]] },
  ember: { surface: [42, .95], main: [[.81, .15, 58], [.55, .16, 45]], second: [[.76, .16, 8], [.63, .21, 12]] },
  honey: { surface: [252, .8], main: [[.88, .15, 90], [.53, .12, 78]], second: [[.8, .11, 180], [.62, .11, 185]] },
  lime: { surface: [142, .95], main: [[.89, .19, 126], [.51, .15, 136]], second: [[.9, .14, 98], [.76, .15, 90]] },
  ocean: { surface: [236, 1.4], main: [[.85, .12, 212], [.51, .14, 238]], second: [[.87, .14, 160], [.68, .14, 165]] },
  mono: { surface: [0, 0], main: [[.97, 0, 0], [.25, 0, 0]], second: [[.72, 0, 0], [.55, 0, 0]] },
  latte: { surface: [58, .6], main: [[.85, .08, 66], [.49, .08, 52]], second: [[.82, .09, 155], [.63, .1, 155]] },
  lavender: { surface: [286, .95], main: [[.83, .1, 288], [.53, .18, 285]], second: [[.84, .11, 350], [.7, .15, 355]] },
  mint: { surface: [176, .9], main: [[.9, .11, 172], [.5, .1, 178]], second: [[.8, .11, 258], [.6, .17, 260]] },
  sunset: { surface: [328, 1.3], main: [[.82, .15, 60], [.57, .18, 42]], second: [[.76, .18, 358], [.64, .22, 0]] },
  sakura: { surface: [350, .5], main: [[.87, .08, 0], [.56, .17, 2]], second: [[.84, .1, 145], [.64, .12, 148]] },
  nordic: { surface: [248, .6], main: [[.85, .07, 218], [.49, .09, 240]], second: [[.8, .1, 40], [.66, .14, 38]] },
  forest: { surface: [156, .65], main: [[.84, .12, 145], [.47, .11, 150]], second: [[.82, .13, 65], [.66, .15, 55]] },
  wine: { surface: [4, 1.1], main: [[.87, .12, 84], [.52, .12, 70]], second: [[.76, .15, 2], [.58, .2, 10]] },
  galaxy: { surface: [276, 2], main: [[.91, .15, 102], [.52, .2, 280]], second: [[.78, .17, 345], [.66, .2, 345]] },
  coral: { surface: [300, .75], main: [[.79, .14, 28], [.57, .19, 28]], second: [[.85, .11, 185], [.66, .11, 190]] },
  jade: { surface: [168, 1.2], main: [[.85, .15, 158], [.48, .11, 162]], second: [[.88, .14, 88], [.75, .15, 80]] },
  retro: { surface: [212, .6], main: [[.77, .15, 42], [.55, .18, 36]], second: [[.8, .09, 222], [.58, .11, 230]] }
};

function hex([L, C, H]) {
  const linear = c => { const a = c * Math.cos(H * Math.PI / 180), b = c * Math.sin(H * Math.PI / 180), l = (L + .3963377774 * a + .2158037573 * b) ** 3, m = (L - .1055613458 * a - .0638541728 * b) ** 3, s = (L - .0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s]; };
  let c = C, rgb = linear(c);
  while (c > 0 && rgb.some(v => v < -.0005 || v > 1.0005)) rgb = linear(c -= .004); // the most vivid colour a screen can show
  return '#' + rgb.map(v => Math.min(1, Math.max(0, v))).map(v => Math.round(255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055)).toString(16).padStart(2, '0')).join('');
}
const light = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
/** Moves a colour's lightness until it is readable on every given background. */
function readable([L, C, H], backgrounds, min, step) { let out; do { out = hex([L, C, H]); L += step; } while (backgrounds.some(b => ratio(out, b) < min) && L > 0 && L < 1); return out; }

function tokens({ surface: [h, k], main, second }, dark) {
  const mono = k === 0, s = (L, C) => hex([L, C * k, h]);
  const base = dark
    ? { frame: s(.29, .048), panel: s(.34, .052), raised: s(.42, .062), well: s(.255, .042), line: s(.52, .065) }
    : { frame: s(.925, .038), panel: s(.99, .006), raised: s(.955, .021), well: s(.91, .034), line: s(.86, .042) };
  const accent = readable(main[dark ? 0 : 1], [base.panel, base.raised], 4.5, dark ? .01 : -.01), [, mc, mh] = main[0], [, sc, sh] = second[0];
  const glow = (c, hue, a) => (mono ? (dark ? '#ffffff' : '#ffffff') : hex(dark ? [.58, c * .9, hue] : [.86, c * .6, hue])) + a;
  return {
    ...base,
    text: dark ? s(.97, .01) : s(.24, .045), muted: readable(dark ? [.8, .035 * k, h] : [.5, .055 * k, h], [base.panel, base.frame, base.raised], 4.6, dark ? .01 : -.01),
    accent, 'on-accent': dark ? hex([.2, mono ? 0 : .06, mh]) : '#ffffff', tint: accent + (dark ? '26' : '1f'), second: hex(second[dark ? 0 : 1]),
    ok: readable(dark ? [.84, .17, 155] : [.5, .14, 152], [base.panel, base.raised], 4.5, dark ? .01 : -.01), warn: readable(dark ? [.83, .15, 72] : [.52, .13, 62], [base.panel], 4.5, dark ? .01 : -.01), bad: readable(dark ? [.75, .16, 22] : [.53, .21, 27], [base.panel, base.raised], 4.5, dark ? .01 : -.01),
    shade: dark ? base.well + 'd9' : hex([.24, .045 * k, h]) + '40',
    sky: `radial-gradient(75% 130% at 8% -25%, ${glow(mc, mh, dark ? (mono ? '1c' : '85') : 'ff')}, transparent 70%), radial-gradient(70% 120% at 98% 122%, ${glow(sc, sh, dark ? (mono ? '14' : '70') : 'ff')}, transparent 70%)`
  };
}
let css = '/* Written by scripts/make-themes.cjs. Every colour in the app comes from these tokens; --sky is the light behind the window frame. */\n';
const frames = {};
for (const [name, palette] of Object.entries(PALETTES)) for (const mode of ['dark', 'light']) {
  const set = tokens(palette, mode === 'dark');
  (frames[name] ??= {})[mode] = set.frame;
  css += `[data-theme="${name}"][data-mode="${mode}"] {\n  color-scheme: ${mode};\n  ${Object.entries(set).map(([k, v]) => `--${k}: ${v};`).join(' ')}\n}\n`;
}
const root = path.join(__dirname, '..');
fs.writeFileSync(path.join(root, 'src/renderer/css/themes.css'), css);
fs.writeFileSync(path.join(root, 'src/main/themes.cjs'), `'use strict';\n/** Written by scripts/make-themes.cjs: window colour of every theme before the page is drawn. */\nmodule.exports = ${JSON.stringify(frames, null, 2).replace(/"(\w+)":/g, '$1:').replaceAll('"', "'")};\n`);
