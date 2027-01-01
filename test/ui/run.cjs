'use strict';
/**
 * Drives the real window against a stand-in Steam: no account, no Steam and no running games are needed.
 * Screenshots go to test/ui/shots. Run with: npm run test:ui
 */
const { app, dialog } = require('electron');
dialog.showErrorBox = (title, text) => { console.error('FAIL', title, text); process.exit(1); }; // report here, not in a window
const { EventEmitter } = require('node:events');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const QRCode = require('qrcode');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shb-ui-')), shots = path.join(__dirname, 'shots');
app.commandLine.appendSwitch('user-data-dir', profile);
app.setPath('userData', profile);
// Kept off screen, so a run does not get in the way of whoever is using the PC.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.on('browser-window-created', (_event, w) => { w.show = () => { w.setPosition(-4000, 0); w.showInactive(); }; });
fs.rmSync(shots, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });
const finish = code => { clearTimeout(limit); app.exit(code); };
const limit = setTimeout(() => { console.error('FAIL timed out'); finish(1); }, 130000);
process.on('unhandledRejection', error => { console.error('FAIL', error); finish(1); });

const { Store } = require('../../src/main/settings.cjs');
const { AppError } = require('../../src/main/errors.cjs');
const ID = '76561198000000001';
const wait = ms => new Promise(r => setTimeout(r, ms));
const real = [[400, 'Portal'], [620, 'Portal 2'], [440, 'Team Fortress 2'], [570, 'Dota 2'], [730, 'Counter-Strike 2'], [550, 'Left 4 Dead 2'], [220, 'Half-Life 2'], [105600, 'Terraria'], [413150, 'Stardew Valley'], [367520, 'Hollow Knight'], [292030, 'The Witcher 3: Wild Hunt'], [1145360, 'Hades'], [504230, 'Celeste'], [391540, 'Undertale'], [268910, 'Cuphead'], [252490, 'Rust'], [294100, 'RimWorld'], [427520, 'Factorio'], [588650, 'Dead Cells'], [646570, 'Slay the Spire'], [262060, 'Darkest Dungeon'], [236850, 'Europa Universalis IV'], [289070, 'Civilization VI'], [1086940, "Baldur's Gate 3"]];
const items = [...real.map(([id, name], i) => ({ id, name, kind: 'game', access: i === 5 ? 'shared' : 'owned', installed: i % 3 === 0, minutes: (i * 997) % 5000 })),
  { id: 629520, name: 'Soundpad', kind: 'software', access: 'owned', installed: false, minutes: 312 }, { id: 431960, name: 'Wallpaper Engine', kind: 'software', access: 'owned', installed: true, minutes: 90 },
  { id: 3999999001, name: 'Şöhretli İsimsiz Oyun', kind: 'game', access: 'unverified', installed: true, minutes: 0 },
  ...Array.from({ length: 2000 }, (_, i) => ({ id: 3900000000 + i, name: 'Library filler ' + (i + 1), kind: 'game', access: 'owned', installed: false, minutes: 0 }))];

class Link extends EventEmitter {
  constructor(mode) { super(); this.mode = mode; }
  async connect() {
    if (this.mode === 'local') { if (Link.localError) throw new AppError(Link.localError); this.ready(); return; }
    Link.last = this; this.emit('qr', await QRCode.toDataURL('https://s.team/q/1/example', { width: 480, margin: 1 }));
  }
  ready() { this.emit('account', { steamId: ID, name: 'Demo' }); this.emit('library', { items, coverage: 'full' }); }
  async refresh() { this.emit('library', { items, coverage: 'full' }); }
  async play() {} async stopPlaying() {} setVisible(v) { this.visible = v; } close() {}
  async badges() { return real.slice(0, 14).map(([id, name], i) => ({ id, name, remaining: Link.drops?.[id] ?? [3, 1, 0, 5, 2, 0, 4][i % 7], collected: i % 5, total: 5 + (i % 6), hours: i * 1.7 })); }
}
const store = new Store(path.join(profile, 'settings.json'));
const { History } = require('../../src/main/history.cjs'), history = new History(path.join(profile, 'history.json')), notices = [];
for (let ago = 75; ago >= 0; ago--) { if (ago % 6 === 4) continue; const time = Date.now() - ago * 864e5, games = real.slice(0, 2 + (ago * 7) % 9).map(([id, name]) => ({ id, name })); history.addTime(ID, games, 2400 + (ago * 3571) % 9000, time); if (ago % 3 === 0) history.addCards(ID, games[ago % games.length], 1 + ago % 4, .09, time); }
store.set({ autoConnect: false, language: 'en' });
let persona = 7;
const client = { status: async () => ({ alive: true, accountId: Number(BigInt(ID) - 76561197960265728n), persona, runningApp: 0 }), close() {} };

require('../../src/main/app.cjs').boot({
  store, client, updateFetch: async () => { if (!Link.latest) throw Error('offline'); return Response.json({ tag_name: Link.latest }); }, notify: notice => notices.push(notice), controller: { history, makeLocal: () => new Link('local'), makeQr: () => new Link('qr'), setClientHidden: async () => { persona = 7; }, fetchAvatar: async () => null, prices: { get: id => ({ 400: .12, 391540: .15, 1145360: .06, 105600: .07, 413150: .09, 730: .31 })[id] ?? .05, load: async () => {} }, runLog: { mark: async () => {}, read: async () => new Map(items.slice(0, 40).map(i => [i.id, i.id !== Link.dropped])) } },
  ready: async ({ controller, window: win }) => {
    const errors = [];
    win.webContents.on('console-message', e => { if (e.level === 'error' && !e.message.includes('404')) errors.push(e.message); });
    const js = code => win.webContents.executeJavaScript(`(async()=>{const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)],button=t=>$$('button').filter(b=>b.offsetParent&&b.textContent.trim().startsWith(t)).at(-1);${code}})()`);
    const until = async (code, what) => { for (let i = 0; i < 60; i++) { if (await js('return Boolean(' + code + ')')) return; await wait(50); } throw Error('Never happened: ' + what); };
    const shot = async name => { await wait(260); fs.writeFileSync(path.join(shots, name + '.png'), (await win.webContents.capturePage()).toPNG()); };
    const click = async (text, scope = '') => { assert.ok(await js(`const b=${scope ? `$$('${scope} button').find(b=>b.textContent.trim().startsWith(${JSON.stringify(text)}))` : `button(${JSON.stringify(text)})`};if(!b||b.disabled)return false;b.click();return true`), 'no button: ' + text); await wait(60); };
    const type = async text => { await js(`const i=$('.field input');i.value=${JSON.stringify(text)};i.dispatchEvent(new Event('input'))`); await wait(120); };
    const names = () => js(`return $$('.tile b').map(n=>n.textContent)`);
    let done = 0;
    const step = async (name, run) => { try { await run(); done++; console.log('ok   ' + name); } catch (error) { console.log('FAIL ' + name + '\n     ' + error.message); await shot('fail-' + name.replace(/\W+/g, '-')); process.exitCode = 1; } };

    await until(`$('.connect')`, 'connect page'); await until(`!$('#splash')`, 'splash leaves');
    await step('nothing claims to be connected before connecting', async () => { assert.equal(await js(`return $('#status-text').textContent`), 'Not connected'); assert.equal(await js(`return $$('.tile').length`), 0); await shot('01-connect'); });
    await step('a failed local connection explains itself and can be retried', async () => {
      Link.localError = 'steam_not_running'; await click('Use local Steam'); await until(`$('.failure')`, 'error');
      await shot('02-error'); Link.localError = null; await click('Try again'); await until(`$('.home.idle .vacant')`, 'home'); await shot('03-home-empty');
      await click('Library', '#nav'); await until(`$('.tile')`, 'library');
    });
    await step('library draws only visible rows and shows covers or named plates', async () => {
      await wait(2500); const count = await js(`return $$('.tile').length`); assert.ok(count > 5 && count < 80, String(count));
      assert.equal(await js(`return $$('img').filter(i=>!i.hidden&&!i.naturalWidth).length`), 0, 'broken image visible'); await shot('03-library');
    });
    await step('search: name, accents, AppID', async () => {
      await type('portal'); assert.deepEqual(await names(), ['Portal', 'Portal 2']);
      await type('sohretli isimsiz'); assert.deepEqual(await names(), ['Şöhretli İsimsiz Oyun']); await shot('04-missing-cover');
      await type('413150'); assert.deepEqual(await names(), ['Stardew Valley']);
      await type('soundpad'); assert.deepEqual(await names(), ['Soundpad']);
      await type('zzzz'); assert.ok(await js(`return Boolean($('.empty h2'))`)); await type(''); assert.ok((await names()).length > 5, 'library comes back');
    });
    await step('filters', async () => {
      await click('Software', '.tabs'); assert.deepEqual(await names(), ['Soundpad', 'Wallpaper Engine'].filter(Boolean));
      await click('Installed', '.tabs'); assert.equal((await names()).length, 10); await click('All', '.tabs');
    });
    await step('selection stops at 32', async () => {
      controller.select(items.slice(0, 24).map(i => i.id)); await wait(100);
      assert.equal(await js(`return $$('.slot.filled').length`), 24);
      assert.throws(() => controller.select(items.slice(30, 63).map(i => i.id)));
    });
    await step('lists: create, rename, three at most', async () => {
      await click('HourBoost', '#nav');
      for (const name of ['Evening', 'Weekend', 'Third']) { await js(`$('.newlist').click()`); await js(`const i=$('#modal input');i.value='${name}'`); await click('Save', '#modal'); await until(`$$('.list').some(l=>l.textContent.includes('${name}'))`, 'list ' + name); }
      assert.equal(await js(`return $$('.newlist').length`), 0);
      await js(`$('.list .iconbtn').click()`); await js(`$('#modal input').value='Late evening'`); await shot('05-dialog'); await click('Save', '#modal'); await until(`$('.list b').textContent==='Late evening'`, 'rename');
      await wait(1500); await shot('06-boost');
    });
    await step('risk notice: asks once, then never again', async () => {
      await click('Start', '#dock-actions'); await until(`$('#modal').open`, 'risk dialog'); await shot('07-risk');
      await js(`$('#modal .check').click();$('#modal .primary').click()`); await until(`$('.dock.running')`, 'running');
      await until("$('#modal').open&&$('#modal').textContent.includes('No green')", 'note about grey games'); await shot('08-green-note'); await click('Got it', '#modal'); await until("!$('#modal').open", 'note closes'); await wait(60); assert.equal(store.settings.greenNote, true); await shot('08-running');
      await click('Home', '#nav'); await until("$('.home.running .live.active')", 'home shows running games');
      assert.equal(await js("return $$('.playing .live.active').length"), 24); assert.equal(await js("return $$('.seat').length"), 24); assert.match(await js("return $('.home .hint').textContent"), /24 of 24/); await shot('16-home-running'); const first = await js("return $('.title').textContent"); await wait(6700); assert.notEqual(await js("return $('.title').textContent"), first, 'the covers take turns');
      Link.dropped = items[0].id; await until("$('.playing .live.wait')", 'a game Steam dropped is not shown as running'); Link.dropped = 0; await until("!$('.playing .live.wait')", 'and comes back');
      const node = await js("window.kept=$('.wheel');return true"); await controller.updateSettings({ stopAfter: 60 }); await wait(700); assert.ok(node && await js("return window.kept===$('.wheel')&&$('.figures').textContent.includes('Stops at')"), 'the covers are not rebuilt by unrelated changes'); await controller.updateSettings({ stopAfter: 0 });
      await click('Pause', '#dock-actions'); await until(`$('.dock.paused')`, 'paused'); await click('Stop', '#dock-actions'); await until(`$('.dock.idle')`, 'idle');
      await click('Start', '#dock-actions'); await until(`$('.dock.running')`, 'running'); await wait(200); assert.equal(await js(`return $('#modal').open`), false, 'neither notice comes back'); await click('Stop', '#dock-actions');
    });
    await step('visibility control', async () => { await js(`$('#dock-eye').click()`); await until(`!$('#popover').hidden`, 'popover'); await shot('09-visibility'); await js(`$$('#popover .choice')[1].click()`); await wait(100); assert.equal(store.settings.visibility, 'hidden'); await js(`$('#dock-eye').click()`); });
    await step('cards explain why QR is needed, then QR works end to end', async () => {
      await click('CardBoost', '#nav'); await shot('10-cards-local'); await js(`$('.empty .primary').click()`);
      await click('Library', '#nav'); await until(`$('.code img')`, 'QR code'); await shot('11-qr'); const old = await js("return $('.code img').src"), fresh = await QRCode.toDataURL('https://s.team/q/1/replaced', { width: 480, margin: 1 }); Link.last.emit('qr', fresh); await until(`$('.code img').src === ${JSON.stringify(fresh)}`, 'the replaced code is on screen'); assert.notEqual(old, fresh);
      Link.last.emit('scanned'); await until(`!$('.code img')`, 'confirm step'); await shot('12-qr-confirm'); Link.last.emit('account', { steamId: ID, name: 'Demo' }); Link.last.emit('progress', { step: 'apps', done: 1500, total: 3000 }); await until("$('.qrwrap p').textContent.includes('62%')", 'loading shows how far it is'); await shot('12-qr-loading');
      Link.last.emit('failed', 'qr_expired'); await until(`$('.failure')`, 'expired message'); await shot('13-qr-expired');
      await js(`$$('.method button')[1].click()`); await until(`$('.code img')`, 'new QR code');
      Link.last.emit('signedIn', 'SECRET'); Link.last.ready(); await until(`$('.tile')`, 'library');
      assert.ok(!(await js(`return document.documentElement.outerHTML`)).includes('SECRET'));
    });
    await step('card table: sort, priority, run, drop', async () => {
      await click('CardBoost', '#nav'); await until(`$$('.album .pack').length>5`, 'packs'); await js(`$$('.album .star')[2].click()`); await click('Card settings'); await until("$('#modal').open", 'card settings'); await shot('14-card-settings'); await click('Close', '#modal'); await js(`$('.pack .skip').click()`); await until("[...document.querySelectorAll('.tabs button')].some(b=>b.textContent.startsWith('Skipped'))", 'skipped tab'); controller.store.toggleMark('skipped', ID, controller.store.skipped(ID)[0]); controller.changed(); await wait(1200); await shot('14-cards');
      await js(`$('.deck .primary').click()`); await until(`$('.dock.running')`, 'running'); await until(`$('.deck.working .tcard')`, 'deck'); await wait(900); await shot('15-deck');
      await js("window.keep=$('.pack > .thumb');window.packs=$('.album').children[1];return 1"); for (let i = 0; i < 4; i++) { controller.changed(); await wait(40); } assert.ok(await js("return window.packs===$('.album').children[1]"), 'nothing is redrawn without news'); await controller.refreshCards(); await wait(80); assert.ok(await js("return window.keep.isConnected"), 'covers stay when the list is redrawn');
      const id = controller.cards.current[0]; await controller.stop();
      const many = controller.cards.games.filter(g => g.remaining).map(g => g.id); await controller.startCards({ ids: many, mode: 'together' }); await wait(900); await shot('15-deck-many'); await controller.stop(); const big = controller.cards.games.find(g => g.id === 730) ; await controller.startCards({ ids: [big.id] }); Link.drops = { 730: big.remaining - 1 }; await controller.refreshCards(); await until(`$('.tcard.got')`, 'a dropped card is turned over'); await wait(900); await shot('15-deck-ripe'); await controller.stop(); await controller.startCards({ ids: [id] }); Link.drops = { [id]: 0 }; await controller.refreshCards(); await until(`$('.dock.idle')`, 'stops after last drop'); await shot('15-cards-done');
    });
    await step('all themes', async () => {
      await js(`$('#settings-button').click()`);
      for (const theme of Object.keys(require('../../src/main/themes.cjs'))) for (const mode of ['light', 'dark']) { await controller.updateSettings({ theme, mode }); await shot('20-theme-' + theme + '-' + mode); }
      await click('Library', '#nav'); for (const theme of ['tropic', 'nebula']) { await controller.updateSettings({ theme }); await shot('22-library-' + theme); } await controller.updateSettings({ theme: 'cobalt', mode: 'light' }); await shot('21-light-library'); await click('CardBoost', '#nav'); await shot('21-light-cards'); await click('HourBoost', '#nav'); await shot('21-light-boost');
      await controller.updateSettings({ theme: 'aurora', mode: 'dark' });
    });
    await step('search can be emptied with one click, IDs are labelled', async () => {
      await click('Library', '#nav'); await type('portal'); assert.equal(await js("return $('.wipe').hidden"), false); assert.equal(await js("return $('.tile .idtag').textContent"), 'ID 400'); await shot('23-search'); await js("$('.wipe').click()"); await wait(100); assert.deepEqual(await js("return [$('.field input').value,$('.wipe').hidden,$$('.tile').length>5]"), ['', true, true]);
    });
    await step('auto reply: on, off, own text', async () => {
      await click('Home', '#nav'); await until("$('.reply .switch')&&!$('.reply .switch').disabled", 'reply box'); await js("$('.reply .switch').click()"); await until("$('.reply.on')", 'on'); assert.equal(store.settings.autoReplyText.length > 5, true, 'starts with an example');
      await js("const i=$('.reply input');i.value='Brb';i.dispatchEvent(new Event('change'))"); await wait(80); assert.equal(store.settings.autoReplyText, 'Brb'); await js("$('.reply .switch').click()"); await until("!$('.reply.on')", 'off'); await controller.updateSettings({ autoReplyText: '' });
    });
    await step('stats: week, month, all, past weeks; notifications only for what happens by itself', async () => {
      await click('Stats', '#nav'); await until("$('.chart')", 'charts'); assert.equal(await js("return $$('.chart')[0].querySelectorAll('.col').length"), 7); await js("$('.col.now').dispatchEvent(new Event('pointerenter'))"); assert.equal(await js("return $('.tip').hidden"), false); await shot('50-stats-week');
      const range = await js("return $('.pager b').textContent"); await js("$('.pager button').click()"); assert.notEqual(await js("return $('.pager b').textContent"), range); await click('This month', '.seg'); assert.ok(await js("return $$('.chart')[0].querySelectorAll('.col').length") >= 28); await shot('51-stats-month'); await click('All', '.seg'); assert.equal(await js("return $$('.chart')[1].querySelectorAll('.col').length"), 12); await shot('52-stats-all');
      await controller.updateSettings({ theme: 'candy', mode: 'light' }); await click('This week', '.seg'); await shot('53-stats-light'); await controller.updateSettings({ theme: 'aurora', mode: 'dark' });
      assert.ok(notices.some(n => /new card/.test(n.title) && /Counter-Strike 2/.test(n.body)), 'a dropped card is announced'); assert.ok(notices.some(n => /All cards/.test(n.title)));
      const before = notices.length; await controller.start([400]); await controller.stop(); await wait(500); assert.equal(notices.length, before, 'silent when the user stops'); await controller.start([400]); await controller.stop('stopped_timer'); await wait(200); assert.equal(notices.length, before + 1);
    });
    const owned = items.filter(i => i.access !== 'unverified');
    await step('home: covers with 1, 6, 12 and 32 games, idle and running, in dark and light', async () => {
      await click('Home', '#nav');
      for (const [n, theme, mode = 'dark'] of [[1, 'aurora'], [6, 'nebula'], [12, 'tropic'], [32, 'aurora'], [6, 'candy', 'light']]) {
        await controller.updateSettings({ theme, mode }); controller.select(owned.slice(0, n).map(i => i.id)); await wait(400); await shot(`17-home-idle-${n}-${theme}`);
        await controller.start(owned.slice(0, n).map(i => i.id)); controller.session.startedAt -= 5047000; controller.changed(); await wait(1300);
        const box = await js("const s=$('.stage').getBoundingClientRect();return $$('.seat .cover').every(c=>{const r=c.getBoundingClientRect();return r.left>=s.left-2&&r.right<=s.right+2&&r.top>=s.top-2&&r.bottom<=s.bottom+2})"); assert.ok(box, n + ' covers stay inside');
        await shot(`18-home-${n}-${theme}`); await controller.stop();
      }
      await controller.updateSettings({ theme: 'aurora', mode: 'dark' });
    });
    await step('pictures for the READMEs', async () => {
      const go = i => js(`$$('#nav button')[${i}].click()`);
      for (const language of ['en', 'tr']) {
        await controller.updateSettings({ language, theme: 'aurora', mode: 'dark' }); controller.select(items.slice(0, 8).map(i => i.id)); await wait(3000);
        await go(1); await wait(500); await shot('doc-' + language + '-library'); Link.drops = {}; await controller.refreshCards(); await controller.startCards({ ids: [413150, 105600, 1145360, 391540, 220, 400], mode: 'together' }); Link.drops = { 413150: 0 }; controller.cards.nextCheck -= 240000; await go(3); await wait(900); await shot('doc-' + language + '-cards'); await controller.stop();
        await controller.start(items.slice(0, 8).map(i => i.id)); controller.session.startedAt -= 5047000; controller.changed(); await go(0); await wait(300); await js("$$('.playing .row')[7].click()"); await wait(1600); assert.equal(await js("return $('.title').textContent"), 'Terraria', 'a click brings the game to the front'); await shot('doc-' + language + '-home');
        await go(2); await wait(400); await shot('doc-' + language + '-hourboost'); await go(4); await wait(300); await js("$$('.seg button')[1].click();$('.pager button').click()"); await shot('doc-' + language + '-stats'); await controller.stop(); await js(`$('#settings-button').click()`); await wait(300); await shot('doc-' + language + '-themes');
      }
      await controller.updateSettings({ language: 'en' }); await click('Home', '#nav');
    });
    await step('no language overflows the smallest window', async () => {
      win.setSize(980, 640); await wait(200);
      const bad = [];
      for (const language of ['tr', 'en', 'de', 'fr', 'es', 'pt', 'ru', 'zh', 'ja']) {
        await controller.updateSettings({ language });
        for (let i = 0; i < 7; i++) {
          await js(i < 6 ? `$$('#nav button')[${i}].click()` : `$('#settings-button').click()`); await wait(40);
          const odd = await js("const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT),out=[];while(w.nextNode())if(/\\b(false|undefined|null|NaN)\\b/.test(w.currentNode.data))out.push(w.currentNode.data);return out"); if (odd.length) bad.push(language + i + ' stray text ' + odd.join());
          const over = await js(`const out=[];if(document.documentElement.scrollWidth>innerWidth)out.push('page');for(const n of $$('button,.toolbar,.dock,.titlebar,.statusbar,.scroll,.tr,.opt,.list')){if(!n.offsetParent&&n.tagName!=='BUTTON')continue;const r=n.getBoundingClientRect();if(r.width&&(r.right>innerWidth+1||(n.matches('button:not(.tile,.choice,.theme,.account)')&&n.scrollWidth>n.clientWidth+2)||(n.matches('.toolbar,.scroll,.tr,.dock,.titlebar')&&n.scrollWidth>n.clientWidth+1)))out.push(n.className+':'+n.textContent.slice(0,30))}return out`);
          if (over.length) bad.push(language + i + ' ' + over.join(' | '));
          if (language === 'de' || language === 'ja' || language === 'tr') await shot(`30-${language}-${i}`);
        }
      }
      assert.deepEqual(bad, []);
    });
    await step('update notice: shown once per version, link stays, manual check answers', async () => {
      await controller.updateSettings({ language: 'en' }); await js("$('#settings-button').click()"); if (!(await js("return Boolean($('.settings'))"))) await js("$('#settings-button').click()"); await until("$('.settings')", 'settings');
      assert.equal(await js("return $('#update').hidden&&$('#update-button').hidden"), true);
      await click('Check now'); await until("$('#toasts').textContent.includes('GitHub could not')", 'failure is not shown as up to date');
      Link.latest = 'v' + require('../../package.json').version; await click('Check now'); await until("$('#toasts').textContent.includes('latest version')", 'up to date');
      Link.latest = 'v99.0.0'; await click('Check now'); await until("!$('#update').hidden", 'bar');
      const over = [];
      for (const language of ['tr', 'de', 'fr', 'es', 'pt', 'ru', 'zh', 'ja', 'en']) { await controller.updateSettings({ language }); await wait(60); if (await js("return $$('.update,.update .btn,.statusbar').some(n=>n.scrollWidth>n.clientWidth+1||n.getBoundingClientRect().right>innerWidth)")) over.push(language); if (language === 'tr') await shot('40-update-tr'); }
      assert.deepEqual(over, []);
      await controller.updateSettings({ mode: 'light' }); await click('Home', '#nav'); await shot('41-update-light'); await controller.updateSettings({ theme: 'aurora', mode: 'dark' });
      await click('Later', '#update'); await until("$('#update').hidden", 'bar closes'); assert.equal(store.settings.updateSeen, '99.0.0'); assert.equal(await js("return $('#update-button').hidden"), false); await shot('42-update-link');
    });
    await step('no script errors', async () => assert.deepEqual(errors, []));
    console.log(done + ' steps passed'); finish(process.exitCode || 0);
  }
});
