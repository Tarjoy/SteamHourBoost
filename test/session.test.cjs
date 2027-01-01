'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
const { Controller } = require('../src/main/controller.cjs');
const { QrConnection } = require('../src/main/qr.cjs');
const { LocalConnection } = require('../src/main/local.cjs');
const { Store } = require('../src/main/settings.cjs');
const { AppError } = require('../src/main/errors.cjs');
const ID = '76561198000000001', ACCOUNT = Number(BigInt(ID) - 76561197960265728n);
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));
const items = [1, 2, 3, 4].map(id => ({ id, name: 'G' + id, kind: id === 4 ? 'software' : 'game', access: id === 3 ? 'unverified' : 'owned', installed: false, minutes: 0 }));

class FakeLink extends EventEmitter {
  constructor(mode) { super(); this.mode = mode; this.calls = []; this.cards = []; }
  async connect() { if (this.reject) throw new AppError(this.reject); this.emit('account', { steamId: ID, name: 'Me' }); this.emit('library', { items, coverage: 'full' }); }
  async refresh() { this.emit('library', { items, coverage: 'full' }); }
  async play(ids) { this.calls.push(['play', ...ids]); if (this.playError) throw new AppError(this.playError); }
  async stopPlaying() { this.calls.push(['stop']); }
  setVisible(v) { this.visible = v; this.calls.push(['visible', v]); }
  async badges() { return this.cards.map(c => ({ ...c })); }
  close() { this.closed = true; }
}
async function setup(mode = 'local', { persona = 1, settings = {}, steam = true, prepare } = {}) {
  const store = new Store(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shb-')), 's.json'));
  store.set(settings);
  const link = new FakeLink(mode), world = { persona, steam, now: 1e6, hides: 0 };
  prepare?.(link);
  const c = new Controller({
    store, makeLocal: () => link, makeQr: () => link, steamRoot: async () => '', clock: () => world.now, hideTimeout: 60,
    client: { status: async () => (world.steam ? { alive: true, accountId: ACCOUNT, persona: world.persona, runningApp: 0 } : null) },
    setClientHidden: async () => { world.hides++; if (world.obeys !== false) world.persona = 7; }, tokens: { has: () => false, load() {}, save(t) { world.saved = t; }, clear() { world.cleared = true; } }, fetchAvatar: async () => null
  });
  await c.connect(mode);
  await tick();
  return { c, link, world, store, plays: () => link.calls.filter(x => x[0] === 'play').map(x => x.slice(1)) };
}

test('connection: failures end in an error state, never in "connected"', async () => {
  const { c } = await setup('local', { prepare: l => { l.reject = 'steam_not_running'; } });
  assert.deepEqual([c.connection.status, c.connection.error, c.connection.steamId, c.library.length], ['error', 'steam_not_running', '', 0]);
  await assert.rejects(c.start([1]), { code: 'not_ready' });
});
test('disconnect: signs out for good until the user connects again', async () => {
  const { c, world, store } = await setup('qr');
  assert.equal(store.data.signedOut, false);
  await c.disconnect();
  assert.deepEqual([world.cleared, new Store(store.file).data.signedOut, c.connection.status], [true, true, 'disconnected']);
  await c.connect('local'); assert.equal(store.data.signedOut, false);
});
test('session: start, pause, resume and stop keep the clock right', async () => {
  const { c, world, plays } = await setup();
  await c.start([1, 4]);
  world.now += 10000; await c.pause();
  world.now += 50000; assert.equal(c.elapsed(), 10);
  await c.resume(); world.now += 5000; assert.equal(c.elapsed(), 15);
  await assert.rejects(c.start([2]), { code: 'session_active' });
  await c.stop();
  assert.deepEqual([c.session.status, c.elapsed(), c.events[0].code, c.events[0].data.seconds], ['idle', 0, 'stopped', 15]);
  assert.deepEqual(plays(), [[1, 4], [1, 4]]);
});
test('session: limits and ownership are enforced in the main process', async () => {
  const { c } = await setup();
  await assert.rejects(c.start([]), { code: 'none_selected' });
  await assert.rejects(c.start([99]), { code: 'unknown_app' });
  await assert.rejects(c.start([3]), { code: 'not_owned' });
  await assert.rejects(c.start(Array.from({ length: 33 }, (_, i) => i + 1)), { code: 'too_many' });
  assert.throws(() => c.select([99]), { code: 'unknown_app' });
});
test('session: a refused start leaves nothing running', async () => {
  const { c } = await setup('local', { prepare: l => { l.playError = 'worker_refused'; } });
  await assert.rejects(c.start([1]), { code: 'worker_refused' });
  assert.equal(c.session.status, 'idle');
});
test('conflict: a real game pauses the session and it resumes afterwards only if allowed', async () => {
  for (const autoResume of [true, false]) {
    const { c, link, plays } = await setup('local', { settings: { autoResume, pauseInGame: true } });
    await c.start([1]);
    link.emit('blocked', true, 2); await tick();
    assert.deepEqual([c.session.status, c.session.reason, link.calls.at(-1)[0]], ['paused', 'game', 'stop']);
    await assert.rejects(c.resume(), { code: 'blocked' });
    link.emit('blocked', false, 0); await tick();
    assert.equal(c.session.status, autoResume ? 'running' : 'paused');
    assert.equal(plays().length, autoResume ? 2 : 1);
    await c.stop();
  }
});
test('playing: a local session runs next to a real game, a QR session steps aside', async () => {
  const { c, link, plays } = await setup('local');
  await c.start([1]);
  link.emit('blocked', true, 2); await tick();
  assert.deepEqual([c.session.status, plays().length], ['running', 1]);
  await c.updateSettings({ pauseInGame: true }); assert.equal(c.session.status, 'paused');
  await c.updateSettings({ pauseInGame: false }); await tick(); assert.equal(c.session.status, 'running');
  await c.stop();
  await c.start([1, 2]); assert.deepEqual(plays().at(-1), [1], 'the game being played is left alone');
  await c.stop();
  await assert.rejects(c.start([2]), { code: 'blocked' });
  const qr = await setup('qr'); await qr.c.start([1]);
  qr.link.emit('blocked', true, 2); await tick();
  assert.equal(qr.c.session.status, 'paused');
});
test('conflict: a pause made by the user is not undone when a game closes', async () => {
  const { c, link } = await setup();
  await c.start([1]); await c.pause();
  link.emit('blocked', true, 2); link.emit('blocked', false, 0); await tick();
  assert.deepEqual([c.session.status, c.session.reason], ['paused', 'user']);
});
test('connection loss pauses, reconnect resumes', async () => {
  const { c, link } = await setup('qr');
  await c.start([1]);
  link.emit('offline'); assert.deepEqual([c.connection.status, c.session.status], ['offline', 'paused']);
  link.emit('online'); await tick();
  assert.deepEqual([c.connection.status, c.session.status], ['ready', 'running']);
  await c.stop();
});
test('timer: changing it re-arms from the time already spent', async () => {
  const { c, world, store } = await setup();
  await c.start([1]);
  assert.equal(c.session.stopAt, null);
  world.now += 1800000; await c.updateSettings({ stopAfter: 60 });
  assert.equal(c.session.stopAt, world.now + 1800000);
  assert.equal(store.settings.stopAfter, 60);
  world.now += 3600000; await c.updateSettings({ stopAfter: 60 }); await tick(15);
  assert.deepEqual([c.session.status, c.events[0].code], ['idle', 'stopped_timer']);
});

test('hidden: a QR session never raises the account to Online on its own', async () => {
  for (const [persona, steam, expected] of [[7, true, false], [0, true, false], [1, true, null], [1, false, false]]) {
    const { c, link } = await setup('qr', { persona, steam });
    await c.start([1]);
    assert.equal(link.visible, expected, `persona ${persona}, steam ${steam}`);
    assert.ok(!link.calls.some(x => x[0] === 'visible' && x[1] === true));
    assert.equal(c.visibility, expected === null ? 'visible' : 'hidden');
    await c.stop();
  }
});
test('hidden: going invisible in Steam later is followed', async () => {
  const { c, link, world } = await setup('qr', { persona: 1 });
  world.persona = 7; await c.trackVisibility();
  assert.deepEqual([link.visible, c.visibility], [false, 'hidden']);
});
test('always hidden: Steam is hidden before anything starts, and a failure starts nothing', async () => {
  const ok = await setup('local', { persona: 1, settings: { visibility: 'hidden' } });
  await ok.c.start([1]);
  assert.deepEqual([ok.world.hides, ok.c.visibility, ok.plays().length], [1, 'hidden', 1]);
  await ok.c.stop();
  const bad = await setup('local', { persona: 1, settings: { visibility: 'hidden' } });
  bad.world.obeys = false;
  await assert.rejects(bad.c.start([1]), { code: 'hide_failed' });
  assert.deepEqual([bad.plays().length, bad.c.session.status], [0, 'idle']);
});
test('online is only sent when chosen', async () => {
  const { link } = await setup('qr', { settings: { visibility: 'online' } });
  assert.equal(link.visible, true);
});

const cards = (...left) => left.map((remaining, i) => ({ id: i + 1, name: 'G' + (i + 1), remaining, hours: 0, collected: 0, total: 5 }));
test('cards: need QR, use only real drops, and stop when a game is finished', async () => {
  const local = await setup('local');
  await assert.rejects(local.c.refreshCards(), { code: 'cards_need_qr' });
  const { c, link, plays } = await setup('qr', { settings: { cardAdvance: false }, prepare: l => { l.cards = cards(2, 1, 0); } });
  await assert.rejects(c.startCards({ ids: [3] }), { code: 'cards_none' });
  await c.startCards({ ids: [1, 3, 2] });
  assert.deepEqual([c.cards.queue, plays()], [[1, 2], [[1]]]);
  link.cards = cards(1, 1, 0); await c.refreshCards();
  assert.deepEqual([c.events[0].code, c.events[0].data.left, c.session.status], ['card_dropped', 1, 'running']);
  link.cards = cards(0, 1, 0); await c.refreshCards();
  assert.deepEqual([c.session.status, c.events[0].code, plays().length], ['idle', 'cards_waiting', 1]);
});
test('cards: the queue continues by itself only when that is switched on', async () => {
  const { c, link, plays } = await setup('qr', { settings: { cardAdvance: true }, prepare: l => { l.cards = cards(1, 1); } });
  await c.startCards({ ids: [1, 2] });
  link.cards = cards(0, 1); await c.refreshCards();
  assert.deepEqual([c.session.status, plays()], ['running', [[1], [2]]]);
  link.cards = cards(0, 0); await c.refreshCards();
  assert.deepEqual([c.session.status, c.events[0].code], ['idle', 'cards_finished']);
});
test('cards: the queue follows the chosen order, stars first, without skipped and refundable games', async () => {
  const list = () => [[1, 1, 5], [2, 4, 9], [4, 2, 1]].map(([id, remaining, hours]) => ({ id, name: 'G' + id, remaining, hours, collected: 0, total: 5, refundable: id === 4 }));
  const { c, store, link } = await setup('qr', { settings: { cardOrder: 'value' }, prepare: l => { l.cards = list(); } });
  const price = { 1: .5, 2: .1, 4: 2 }; c.prices = { get: id => price[id], load: async () => {} };
  const queue = async () => { await c.startCards({ ids: [2, 1, 4], mode: 'one' }); const q = [...c.cards.queue]; await c.stop(); return q; };
  assert.deepEqual(await queue(), [1, 2], 'expensive first, refundable left out');
  await c.updateSettings({ cardSkipNew: false }); assert.deepEqual(await queue(), [4, 1, 2]);
  await c.updateSettings({ cardOrder: 'drops' }); assert.deepEqual(await queue(), [2, 4, 1]);
  await c.updateSettings({ cardOrder: 'few' }); assert.deepEqual(await queue(), [1, 4, 2]);
  await c.updateSettings({ cardOrder: 'hours' }); assert.deepEqual(await queue(), [2, 1, 4]);
  store.toggleMark('priority', ID, 4); assert.deepEqual(await queue(), [4, 2, 1]);
  store.toggleMark('skipped', ID, 4); assert.deepEqual(await queue(), [2, 1]);
  await c.startCards({ ids: [4] }); assert.deepEqual(c.cards.current, [4], 'one game picked by hand always starts'); await c.stop(); void link;
});
test('cards: smart warms games up together, then collects one by one', async () => {
  const make = (a, b) => [{ id: 1, name: 'G1', remaining: a, hours: 0, collected: 0, total: 5 }, { id: 2, name: 'G2', remaining: b, hours: 1.5, collected: 0, total: 5 }];
  const { c, link, plays, world } = await setup('qr', { settings: { cardOrder: 'name', cardWarm: 2, cardMax: 0 }, prepare: l => { l.cards = make(1, 1); } });
  await c.startCards({ ids: [1, 2], mode: 'smart' }); assert.deepEqual([c.cards.phase, plays().at(-1)], ['warm', [1, 2]]);
  world.now += 1200e3; await c.refreshCards(); assert.equal(plays().length, 1, 'nothing restarts while warming up');
  world.now += 900e3; await c.refreshCards(); assert.deepEqual([c.cards.phase, plays().at(-1)], ['drop', [2]]);
  link.cards = make(1, 0); await c.refreshCards(); assert.deepEqual([c.cards.phase, plays().at(-1)], ['warm', [1]]);
  world.now += 7300e3; await c.refreshCards(); assert.equal(c.cards.phase, 'drop');
  link.cards = make(0, 0); await c.refreshCards(); assert.deepEqual([c.session.status, c.events[0].code], ['idle', 'cards_finished']);
});
test('cards: a game without drops is left after the chosen time', async () => {
  const { c, plays, world } = await setup('qr', { settings: { cardOrder: 'name', cardMax: 5, cardAdvance: true }, prepare: l => { l.cards = cards(1, 1); } });
  await c.startCards({ ids: [1, 2] }); world.now += 4 * 3600e3; await c.refreshCards(); assert.equal(plays().length, 1);
  world.now += 3700e3; await c.refreshCards(); assert.deepEqual(plays().at(-1), [2]); assert.ok(c.events.some(e => e.code === 'card_gave_up')); await c.stop();
});
test('auto reply: only friends, only during a session, once in half an hour, never over the user', async () => {
  const { c, link, world } = await setup('qr'), sent = []; link.reply = async (id, text) => { sent.push([id, text]); };
  const write = async (id, friend = true) => { link.emit('message', { id, name: 'F' + id, friend }); await tick(); };
  await c.updateSettings({ autoReply: true, autoReplyText: ' ' }); await c.start([1]); await write('a'); assert.equal(sent.length, 0, 'no text, no reply');
  await c.updateSettings({ autoReplyText: 'AFK' }); await write('a'); await write('a'); await write('stranger', false); assert.deepEqual(sent, [['a', 'AFK']]);
  world.now += 31 * 60e3; await write('a'); assert.equal(sent.length, 2);
  link.emit('answered', 'b'); await write('b'); assert.equal(sent.length, 2, 'the user is talking to them');
  assert.equal(c.snapshot().replies, 2);
  await c.updateSettings({ autoReply: false }); await write('c'); await c.updateSettings({ autoReply: true }); await c.stop(); await write('d'); assert.equal(sent.length, 2);
  await c.start([1]); link.reply = async () => { throw Error(); }; await write('e'); assert.equal(c.events[0].code, 'reply_failed'); await c.stop();
});
test('cards: a failed check keeps the last real numbers', async () => {
  const { c, link } = await setup('qr', { prepare: l => { l.cards = cards(2); } });
  link.badges = async () => { throw new AppError('network'); };
  await assert.rejects(c.refreshCards(), { code: 'network' });
  assert.deepEqual([c.cards.status, c.cards.error, c.cards.games[0].remaining], ['error', 'network', 2]);
});

/* ---- QR sign-in with stand-ins for steam-session and steam-user ---- */
class FakeUser extends EventEmitter {
  constructor() { super(); this.sent = []; }
  logOn(o) { this.token = o.refreshToken; } logOff() { this.off_ = true; }
  setPersona(p) { this.sent.push(['persona', p]); } gamesPlayed(ids, force) { this.sent.push(['games', ids, force]); }
  async getProductInfo(apps, packages) { return packages.length ? { packages: { 5: { packageinfo: { appids: [1] } } } } : { apps: { 1: { appinfo: { common: { name: 'G1', type: 'Game' } } } } }; } async getUserOwnedApps() { throw Error('private'); } async getPersonas() {}
  webLogOn() { setTimeout(() => this.emit('webSession', 's', ['a=b'])); }
}
test('qr: when Steam replaces the code, the new one is shown', async () => {
  const x = qr(); await x.link.connect();
  x.session.emit('debug', 'poll response', { newClientId: '2', newChallengeUrl: 'https://s.team/q/2' }); await tick(5);
  x.session.emit('debug', 'poll response', { hadRemoteInteraction: false }); await tick(5);
  assert.deepEqual(x.log.filter(e => e[0] === 'qr'), [['qr', 'png:https://s.team/q/1'], ['qr', 'png:https://s.team/q/2']]);
  x.link.close();
});
function qr({ start } = {}) {
  const session = new EventEmitter(), user = new FakeUser(), log = [];
  Object.assign(session, { startWithQR: start || (async () => ({ qrChallengeUrl: 'https://s.team/q/1' })), cancelLoginAttempt() { this.cancelled = true; }, refreshToken: 'SECRET-TOKEN' });
  const link = new QrConnection({ makeSession: () => session, makeUser: () => user, toQr: async u => 'png:' + u, fetchStore: async () => new Map(), libraryTimeout: 40 });
  for (const e of ['qr', 'scanned', 'signedIn', 'account', 'library', 'failed', 'offline', 'online', 'tokenInvalid', 'blocked']) link.on(e, (...a) => log.push([e, ...a]));
  return { session, user, link, log, names: () => log.map(l => l[0]) };
}
const signIn = async x => { await x.link.connect(); x.session.emit('remoteInteraction'); x.session.emit('authenticated'); x.user.steamID = { getSteamID64: () => ID }; x.user.emit('loggedOn'); };
test('QR: refundable games and incoming messages', async () => {
  const x = qr(), day = 86400, now = Date.now() / 1000, seen = []; x.user.chat = new EventEmitter(); x.user.chat.sendFriendMessage = async (...a) => { seen.push(a); };
  x.link.on('message', m => seen.push(m)); x.link.on('answered', id => seen.push(id));
  await signIn(x);
  x.link.licenses = [{ package_id: 1, time_created: now - 3 * day }, { package_id: 2, time_created: now - 20 * day }]; x.link.known.packages = new Map([[1, [7]], [2, [8]]]);
  assert.deepEqual([...x.link.recentApps()], [7]);
  x.user.users = { f1: { player_name: 'Ann' } }; x.user.myFriends = { f1: 3, f2: 2 };
  const from = id => ({ steamid_friend: { getSteamID64: () => id }, message: 'private words' });
  x.user.chat.emit('friendMessage', from('f1')); x.user.chat.emit('friendMessage', from('f2')); x.user.chat.emit('friendMessageEcho', from('f1')); await x.link.reply('f1', 'AFK');
  assert.deepEqual(seen, [{ id: 'f1', name: 'Ann', friend: true }, { id: 'f2', name: '', friend: false }, 'f1', ['f1', 'AFK']]);
  x.link.close();
});
test('QR: code, scan, approval, library', async () => {
  const x = qr();
  await signIn(x); x.user.emit('licenses', [{ package_id: 5, owner_id: 0 }]); await tick();
  assert.deepEqual(x.names(), ['qr', 'scanned', 'signedIn', 'account', 'library']);
  assert.equal(x.user.token, 'SECRET-TOKEN');
  assert.deepEqual(x.user.sent, [], 'signing in alone changes neither persona nor games');
  await x.link.play([1]); assert.deepEqual(x.user.sent.at(-1), ['games', [1], false]);
  x.link.close(); assert.ok(x.user.off_);
});
test('QR: a line that drops while the library loads continues instead of hanging', async () => {
  const x = qr(); await signIn(x); let asked = 0;
  const answer = x.user.getProductInfo; x.user.getProductInfo = function (...a) { return ++asked === 2 ? new Promise(() => {}) : answer.apply(this, a); };
  x.link.partTimeout = 20;
  x.user.emit('licenses', [{ package_id: 5, owner_id: 0 }]); await tick(5); x.user.emit('disconnected'); x.user.emit('loggedOn'); x.user.emit('licenses', [{ package_id: 5, owner_id: 0 }]); await tick(50);
  assert.equal(x.log.at(-1)[0], 'library'); assert.ok(!x.names().includes('failed')); x.link.close();
});
test('QR: expiry, refusal, no network and a silent server all report an error', async () => {
  for (const [event, code] of [['timeout', 'qr_expired'], ['error', 'qr_failed']]) { const x = qr(); await x.link.connect(); x.session.emit(event, Error()); assert.deepEqual(x.log.at(-1), ['failed', code]); }
  const offline = qr({ start: async () => { throw Error(); } }); await offline.link.connect(); assert.deepEqual(offline.log, [['failed', 'network']]);
  const silent = qr(); await signIn(silent); await tick(60); assert.deepEqual(silent.log.at(-1), ['failed', 'library_failed']);
});
test('QR: a rejected token is forgotten, a replaced session is not', async () => {
  const a = qr(); await signIn(a); a.user.emit('error', { eresult: 5 }); assert.deepEqual(a.names().slice(-2), ['tokenInvalid', 'failed']); a.link.close();
  const b = qr(); await signIn(b); b.user.emit('error', { eresult: 34 }); assert.deepEqual(b.log.at(-1), ['failed', 'logged_elsewhere']); assert.ok(!b.names().includes('tokenInvalid')); b.link.close();
});
test('QR: after a dropped line the running games are announced again', async () => {
  const x = qr(); await signIn(x); x.user.emit('licenses', [{ package_id: 5, owner_id: 0 }]); await tick(); await x.link.play([1]); x.link.setVisible(false);
  x.user.emit('disconnected'); x.user.sent = []; x.user.emit('loggedOn');
  assert.deepEqual(x.user.sent, [['persona', 7], ['games', [1], false]]); assert.equal(x.log.at(-1)[0], 'online'); x.link.close();
});
test('QR: closing during the code cancels it and later events are ignored', async () => {
  const x = qr(); await x.link.connect(); x.link.close(); x.session.emit('authenticated'); assert.ok(x.session.cancelled); assert.equal(x.user.token, undefined);
});
test('QR: the token is stored only with permission and never appears in the interface state', async () => {
  for (const rememberQr of [false, true]) {
    const { c, link, world } = await setup('qr', { settings: { rememberQr } });
    link.emit('signedIn', 'SECRET-TOKEN');
    assert.equal(world.saved, rememberQr ? 'SECRET-TOKEN' : undefined);
    assert.ok(!JSON.stringify(c.snapshot()).includes('SECRET'));
  }
});

test('local workers: one per app, stopped together, and a refusal stops the rest', async () => {
  const files = require('../src/main/steam-files.cjs'), real = files.steamRunning; files.steamRunning = async () => true;
  try {
    const made = [];
    const fork = id => { const w = new EventEmitter(); w.postMessage = () => { w.stopped = true; w.emit('exit'); }; w.kill = () => {}; made.push(w); setTimeout(() => w.emit('message', id === 9 ? { ok: false, code: 'not_owned' } : { ok: true })); return w; };
    const link = new LocalConnection({ client: {}, forkPlayer: fork }); link.account = { steamId: ID };
    await link.play([1, 2, 3, 4, 5, 6]); assert.equal(made.length, 6);
    await link.stopPlaying(); assert.ok(made.every(w => w.stopped));
    made.length = 0; await assert.rejects(link.play([1, 9, 2]), { code: 'not_owned' }); assert.ok(made.every(w => w.stopped)); assert.equal(link.workers.size, 0);
  } finally { files.steamRunning = real; }
});
test('no code path writes to the console, where secrets could end up', () => {
  const dir = path.join(__dirname, '../src/main');
  for (const f of fs.readdirSync(dir)) assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /console\./, f);
});

test('qr: games run through the Steam on this PC when it has the same account', async () => {
  const user = Object.assign(new EventEmitter(), { steamID: { getSteamID64: () => ID }, sent: [], gamesPlayed(ids) { this.sent.push(ids); }, logOff() {} });
  const player = Object.assign(new EventEmitter(), { calls: [], async play(ids) { this.calls.push(ids); }, async stopPlaying() { this.calls.push('stop'); }, close() {} });
  let status = { accountId: ACCOUNT, runningApp: 0 };
  const link = new QrConnection({ makeSession: () => ({}), makeUser: () => user, toQr: async u => u, status: async () => status, makePlayer: () => player });
  Object.assign(link, { user, steamId: ID });
  const seen = []; link.on('blocked', (b, app) => seen.push([b, app])); link.on('dropped', code => seen.push(code));
  await link.play([1, 2]);
  assert.deepEqual([link.here, player.calls, player.account.steamId, user.sent], [true, [[1, 2]], ID, []]);
  status.runningApp = 9; await link.route(); status.runningApp = 1; await link.route();
  assert.deepEqual(seen, [[false, 0], [true, 9], [false, 0]], 'our own games are not a real game');
  player.emit('dropped', 'steam_closed'); assert.equal(seen.at(-1), 'steam_closed');
  await link.stopPlaying(); assert.equal(player.calls.at(-1), 'stop');
  for (const other of [null, { accountId: ACCOUNT + 1, runningApp: 0 }]) { status = other; user.sent = []; await link.play([3]); assert.deepEqual([link.here, user.sent], [false, [[3]]]); await link.stopPlaying(); }
  link.close();
});
test('qr through local Steam: a real game does not stop the boost, a lost QR line does not either', async () => {
  const { c, link } = await setup('qr', { prepare: l => { l.here = true; } });
  await c.start([1, 2]);
  link.emit('blocked', true, 9); await tick(); assert.equal(c.session.status, 'running');
  link.emit('offline'); await tick(); assert.equal(c.session.status, 'running');
  await c.stop(); link.emit('online'); link.here = false; link.emit('route'); await tick();
  await assert.rejects(c.start([1]), { code: 'blocked' });
});

test('session: says once that games which are not installed do not turn green in Steam', async () => {
  const { c } = await setup();
  await c.start([1, 2]); await c.stop(); await c.start([1]);
  assert.deepEqual(c.events.filter(e => e.code === 'not_installed').map(e => e.data.names), [['G1', 'G2']]);
});

test('session: reports the minutes Steam wrote, and nothing when it wrote none', async () => {
  const { c, world } = await setup();
  let minutes = new Map([[1, 100]]); c.playtimes = async () => new Map(minutes); c.creditWait = 1;
  await c.start([1, 2]); world.now += 61000;
  await c.pause(); await c.resume(); world.now += 1000;
  await c.stop(); minutes = new Map([[1, 101], [2, 1]]); await tick(60);
  assert.deepEqual(c.events.find(e => e.code === 'credited').data.names, ['G1 +1', 'G2 +1']);
  assert.equal(c.byId.get(1).minutes, 101);
  await c.start([1]); world.now += 61000; await c.stop(); await tick(150);
  assert.equal(c.events.filter(e => e.code === 'credited').length, 1);
});
test('session: the note about grey games stays away once it was read', async () => {
  const { c } = await setup('local', { settings: { greenNote: true } });
  await c.start([1]); assert.equal(c.events.some(e => e.code === 'not_installed'), false); await c.stop();
});
test('run log: follows Steam from the mark on, across half lines and a new file', async () => {
  const { RunLog } = require('../src/main/run-log.cjs');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shb-')), 'gameprocess_log.txt'), log = new RunLog(async () => file);
  await log.mark(); assert.equal((await log.read()).size, 0, 'no file, no claims');
  fs.writeFileSync(file, '[t] AppID 9 adding PID 1 as a tracked process ""x""\n');
  await log.mark();
  fs.appendFileSync(file, '[t] AppID 440 adding PID 12 as a tracked process ""x""\r\n[t] AppID 620 adding PI');
  assert.deepEqual([...await log.read()], [[440, true]]);
  fs.appendFileSync(file, 'D 13 as a tracked process ""x""\n[t] Remove 440 from running list\n');
  assert.deepEqual([...await log.read()], [[440, false], [620, true]]);
  fs.writeFileSync(file, '[t] AppID 440 adding PID 14 as a tracked process\n');
  assert.deepEqual([...await log.read()], [[440, true], [620, true]]);
});
test('session: shows what Steam reports, and forgets it when paused', async () => {
  const { c } = await setup(), steam = new Map();
  c.runLog = { mark: async () => steam.clear(), read: async () => steam }; c.watchMs = 5;
  await c.start([1, 2]); assert.deepEqual(c.session.seen, {});
  steam.set(1, true); steam.set(99, true); await tick(30); assert.deepEqual(c.session.seen, { 1: true });
  steam.set(1, false); steam.set(2, true); await tick(30); assert.deepEqual(c.session.seen, { 1: false, 2: true });
  await c.pause(); assert.deepEqual(c.session.seen, {}); await c.stop();
});
test('session: every game has its own time when the queue moves on', async () => {
  const { c, world } = await setup();
  await c.run('cards', [1]); world.now += 60000; await c.run('cards', [1, 2]); world.now += 30000;
  assert.deepEqual([c.elapsed(), c.session.since], [90, { 1: 0, 2: 60 }]);
  await c.stop(); await c.start([2]); assert.deepEqual(c.session.since, { 2: 0 }); await c.stop();
});
test('credited minutes add up per account and survive a restart', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shb-')), 's.json'), store = new Store(file);
  store.addCredited(ID, 5); store.addCredited(ID, 7); store.addCredited('nope', 9); store.addCredited(ID, -3);
  assert.deepEqual([new Store(file).credited(ID), store.credited('76561198000000002')], [12, 0]);
});

test('history: running time per game and day, no sleep, no pause, cards with their price, per account, survives a restart', async () => {
  const { History, dayOf } = require('../src/main/history.cjs'), file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shb-h-')), 'h.json'), at = new Date(2027, 0, 1, 12).getTime(), other = '76561198000000002';
  const history = new History(file); history.addTime(ID, [{ id: 1, name: 'A' }, { id: 2, name: 'B' }], 60, at); history.addCards(ID, { id: 1, name: 'A' }, 2, .1, at); history.addCards(ID, { id: 1, name: 'A' }, 0, .1, at); history.addTime('', [{ id: 1, name: 'A' }], 60, at);
  const day = new History(file).days(ID)[dayOf(at)]; assert.deepEqual(day, { clock: 60, worth: .2, games: { 1: { name: 'A', seconds: 60, cards: 2 }, 2: { name: 'B', seconds: 60, cards: 0 } } }); assert.deepEqual(history.days(other), {}); assert.equal(dayOf(at), '2027-01-01');
  fs.writeFileSync(file, '{"76561198000000001":{"2027-01-01":5,"x":{"games":{}}}}'); assert.deepEqual(new History(file).days(ID), {}, 'damaged entries are left out');
  let now = at; const booked = [], c = new Controller({ store: { settings: {} }, clock: () => now, history: { addTime: (_id, games, seconds) => booked.push([games.length, seconds]) } });
  c.connection.steamId = ID; c.session = { ...c.session, status: 'running', active: [1, 2] }; c.bookedAt = now; now += 60000; c.book(); now += 8 * 3600e3; c.book(); c.session.status = 'paused'; now += 60000; c.book(); assert.deepEqual(booked, [[2, 60], [2, 120]]);
});
