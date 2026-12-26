'use strict';
/** Writes src/renderer/css/themes.css and src/main/themes.cjs from the palettes below. Run: node scripts/make-themes.cjs */
const fs = require('node:fs'), path = require('node:path');
// surface: hue and strength of the backgrounds. main / second: [lightness, chroma, hue] in dark mode, [..] in light mode.
const PALETTES = {
  aurora: { surface: [268, 1.1], main: [[.85, .17, 168], [.5, .12, 172]], second: [[.72, .2, 305], [.58, .23, 300]] },
  tropic: { surface: [215, 1.15], main: [[.84, .14, 195], [.5, .1, 210]], second: [[.76, .18, 45], [.68, .2, 42]] },
  cobalt: { surface: [264, 1.5], main: [[.72, .16, 255], [.5, .23, 262]], second: [[.76, .17, 20], [.66, .21, 18]] },
  nebula: { surface: [288, 1.5], main: [[.76, .2, 325], [.52, .25, 325]], second: [[.72, .17, 262], [.56, .22, 270]] },
  grape: { surface: [305, 1.45], main: [[.76, .17, 302], [.5, .25, 298]], second: [[.8, .16, 60], [.7, .18, 50]] },
  candy: { surface: [345, 1.25], main: [[.78, .17, 352], [.55, .23, 356]], second: [[.8, .13, 220], [.62, .15, 235]] },
  cherry: { surface: [12, 1.25], main: [[.72, .19, 15], [.53, .22, 20]], second: [[.8, .16, 70], [.7, .18, 60]] },
  ember: { surface: [35, 1.05], main: [[.77, .18, 50], [.54, .18, 40]], second: [[.68, .22, 18], [.6, .24, 15]] },
  honey: { surface: [262, 1.25], main: [[.87, .16, 88], [.52, .12, 75]], second: [[.74, .18, 35], [.68, .2, 38]] },
  lime: { surface: [155, 1.1], main: [[.88, .21, 128], [.5, .15, 138]], second: [[.82, .14, 185], [.6, .11, 190]] },
  ocean: { surface: [240, 1.35], main: [[.8, .14, 222], [.5, .16, 245]], second: [[.84, .16, 165], [.62, .14, 165]] },
  mono: { surface: [0, 0], main: [[1, 0, 0], [.2, 0, 0]], second: [[.72, 0, 0], [.5, 0, 0]] }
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
    ? mono ? { frame: '#000000', panel: '#0b0b0b', raised: '#202020', well: '#000000', line: '#343434' } : { frame: s(.17, .04), panel: s(.215, .045), raised: s(.31, .06), well: s(.125, .032), line: s(.4, .07) }
    : { frame: s(.915, .035), panel: s(.988, .006), raised: s(.95, .021), well: s(.895, .035), line: s(.86, .042) };
  const accent = readable(main[dark ? 0 : 1], [base.panel, base.raised], 4.5, dark ? .01 : -.01), [, mc, mh] = main[0], [, sc, sh] = second[0];
  const glow = (c, hue, a) => (mono ? (dark ? '#ffffff' : '#ffffff') : hex(dark ? [.5, c, hue] : [.86, c * .6, hue])) + a;
  return {
    ...base,
    text: dark ? s(.97, .01) : s(.24, .045), muted: readable(dark ? [.76, .05 * k, h] : [.5, .055 * k, h], [base.panel, base.frame, base.raised], 4.6, dark ? .01 : -.01),
    accent, 'on-accent': dark ? hex([.2, mono ? 0 : .06, mh]) : '#ffffff', tint: accent + (dark ? '26' : '1f'), second: hex(second[dark ? 0 : 1]),
    ok: readable(dark ? [.84, .17, 155] : [.5, .14, 152], [base.panel, base.raised], 4.5, dark ? .01 : -.01), warn: readable(dark ? [.83, .15, 72] : [.52, .13, 62], [base.panel], 4.5, dark ? .01 : -.01), bad: readable(dark ? [.75, .16, 22] : [.53, .21, 27], [base.panel, base.raised], 4.5, dark ? .01 : -.01),
    shade: dark ? base.well + 'd9' : hex([.24, .045 * k, h]) + '40',
    sky: `radial-gradient(75% 130% at 8% -25%, ${glow(mc, mh, dark ? (mono ? '14' : '8c') : 'ff')}, transparent 70%), radial-gradient(70% 120% at 98% 122%, ${glow(sc, sh, dark ? (mono ? '10' : '80') : 'ff')}, transparent 70%)`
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
