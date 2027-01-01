'use strict';
/** Application state: connection, library, the running session and trading card progress. */
const { EventEmitter } = require('node:events');
const { AppError, codeOf } = require('./errors.cjs');
const { countItems, isAppId } = require('./library.cjs');
const { MAX_GAMES } = require('./settings.cjs');

const HIDDEN_PERSONAS = new Set([0, 7]);
const idle = () => ({ kind: null, status: 'idle', reason: null, active: [], since: {}, seen: {}, startedAt: null, elapsed: 0, stopAt: null });
const noConnection = () => ({ mode: null, status: 'disconnected', error: null, steamId: '', name: '', avatar: 0, qr: null, counts: null, coverage: null, updatedAt: null, runningApp: 0 });
const noCards = () => ({ status: 'idle', error: null, games: [], updatedAt: null, progress: null, queue: [], current: [], start: {}, base: {}, phase: null, nextCheck: null });
/** One automatic answer per friend in this time, and none to someone the user is talking to. */
const REPLY_GAP = 30 * 60000;
/** Running time is written down this often. A longer gap means the PC was asleep, and sleep is not counted. */
const BOOK_EVERY = 60000;

function normalizeIds(ids) {
  if (!Array.isArray(ids)) throw new AppError('generic');
  const out = [...new Set(ids.map(Number))];
  if (!out.every(isAppId)) throw new AppError('invalid_appid');
  if (out.length > MAX_GAMES) throw new AppError('too_many');
  return out;
}

class Controller extends EventEmitter {
  constructor({ store, makeLocal, makeQr, client, steamRoot, setClientHidden, tokens, fetchAvatar, playtimes = async () => new Map(), runLog = null, prices = null, history = null, clock = Date.now, hideTimeout = 8000, creditWait = 3000, watchMs = 3000 }) {
    super();
    Object.assign(this, { store, makeLocal, makeQr, client, steamRoot, setClientHidden, tokens, fetchAvatar, playtimes, runLog, prices, history, clock, hideTimeout, creditWait, watchMs });
    this.connection = noConnection();
    this.library = [];
    this.byId = new Map();
    this.revision = 0;
    this.selected = [];
    this.session = idle();
    this.cards = noCards();
    this.visibility = 'unknown';
    this.events = [];
    this.eventId = 0;
    this.link = null;
    this.avatarData = null;
    this.talked = new Map();
    this.replies = 0;
  }

  /* ---------- state ---------- */
  snapshot() {
    const { settings } = this.store, { steamId } = this.connection;
    return {
      connection: { ...this.connection, blocked: this.blocked() }, revision: this.revision, selected: this.selected,
      session: { ...this.session, elapsed: this.elapsed(), now: this.clock() },
      cards: { ...this.cards, games: this.cards.games.map(g => ({ ...g, price: settings.cardPrices ? this.prices?.get(g.id) ?? null : null })), priority: this.store.priority(steamId), skipped: this.store.skipped(steamId) },
      replies: this.replies, history: this.history?.revision ?? 0,
      visibility: this.visibility, settings: { ...settings }, lists: this.store.lists(steamId), credited: this.store.credited(steamId),
      savedLogin: Boolean(this.tokens?.has()), events: this.events
    };
  }
  elapsed() { const { startedAt, elapsed } = this.session; return Math.floor(elapsed + (startedAt === null ? 0 : (this.clock() - startedAt) / 1000)); }
  changed() { this.emit('state', this.snapshot()); }
  patch(part, values) { Object.assign(this[part], values); this.changed(); }
  log(code, kind = 'info', data = null) {
    this.events = [{ id: ++this.eventId, code, kind, data, at: this.clock() }, ...this.events].slice(0, 80);
    this.changed();
  }
  names(ids) { return ids.map(id => this.byId.get(id)?.name || this.cards.games.find(g => g.id === id)?.name || 'App ' + id); }

  /* ---------- connection ---------- */
  async connect(mode, { silent = false, saved = false } = {}) {
    if (this.session.status !== 'idle') throw new AppError('session_active');
    if (!silent) this.store.setSignedOut(false);
    this.drop();
    const link = this.link = mode === 'qr' ? this.makeQr() : this.makeLocal();
    this.connection = { ...noConnection(), mode, status: 'connecting' };
    this.changed();
    const live = fn => (...args) => { if (this.link === link) return fn(...args); };

    link.on('qr', live(qr => this.patch('connection', { status: 'qr_waiting', qr })));
    link.on('scanned', live(() => this.patch('connection', { status: 'qr_confirm' })));
    link.on('signedIn', live(token => { if (this.store.settings.rememberQr) this.tokens?.save(token); }));
    link.on('tokenInvalid', live(() => this.tokens?.clear()));
    link.on('account', live(account => this.onAccount(account)));
    link.on('library', live(library => this.onLibrary(library)));
    link.on('blocked', live((blocked, app) => this.onBlocked(blocked, app)));
    link.on('route', live(() => { this.changed(); this.yieldToGame(); }));
    link.on('offline', live(() => {
      this.patch('connection', { status: 'offline' });
      if (this.session.status === 'running' && !link.here) this.suspend('offline'); // games in the local client keep running
      this.log('connection_lost', 'error');
    }));
    link.on('online', live(() => {
      this.patch('connection', { status: 'ready', error: null });
      this.log('reconnected', 'success');
      if (this.session.status === 'paused' && this.session.reason === 'offline') this.resume().catch(() => {});
    }));
    link.on('dropped', live(code => { this.stop('stopped_error').then(() => this.log(code, 'error')); }));
    link.on('newItems', live(() => { clearTimeout(this.itemTimer); this.itemTimer = setTimeout(() => this.refreshCards().catch(() => {}), 5000); }));
    link.on('message', live(message => this.onMessage(message)));
    link.on('answered', live(id => this.talked.set(id, this.clock())));
    link.on('progress', live(progress => { if (this.connection.status !== 'ready') this.patch('connection', { progress }); }));
    link.on('failed', live(code => this.onFailed(code)));

    try {
      await link.connect(saved ? this.tokens?.load() : undefined);
    } catch (error) {
      if (this.link !== link) return;
      if (silent) { this.drop(); this.changed(); return; }
      this.onFailed(codeOf(error));
    }
  }

  onAccount({ steamId, name, avatarUrl }) {
    const patch = { steamId };
    if (name) patch.name = name;
    if (['connecting', 'qr_waiting', 'qr_confirm'].includes(this.connection.status)) Object.assign(patch, { status: 'loading', qr: null });
    this.patch('connection', patch);
    if (this.link.mode === 'qr') this.applyVisibility();
    const link = this.link;
    Promise.resolve(this.fetchAvatar?.({ mode: link.mode, steamId, url: avatarUrl })).then(data => {
      if (!data || this.link !== link) return;
      this.avatarData = data;
      this.patch('connection', { avatar: this.connection.avatar + 1 });
    }).catch(() => {});
  }

  onLibrary({ items, coverage }) {
    this.library = items;
    this.byId = new Map(items.map(item => [item.id, item]));
    this.revision++;
    this.selected = this.selected.filter(id => this.byId.has(id));
    const counts = countItems(items);
    this.patch('connection', { status: 'ready', error: null, progress: null, counts, coverage, updatedAt: this.clock() });
    this.emit('library');
    this.log('library_loaded', 'success', { games: counts.games, software: counts.software });
    this.trackVisibility().catch(() => {});
    if (this.link.mode === 'qr' && this.cards.status === 'idle') this.refreshCards().catch(() => {});
  }

  onFailed(code) {
    const { mode } = this.connection;
    this.halt();
    this.link?.close();
    this.link = null;
    this.clearAccount();
    this.connection = { ...noConnection(), mode, status: 'error', error: code };
    this.log(code, 'error');
  }

  clearAccount() {
    this.talked = new Map(); this.replies = 0;
    clearTimeout(this.itemTimer);
    const had = this.library.length;
    this.library = []; this.byId = new Map(); this.selected = []; this.cards = noCards(); this.avatarData = null; this.visibility = 'unknown';
    if (had) { this.revision++; this.emit('library'); }
  }
  halt() { this.book(); clearInterval(this.bookTimer); clearInterval(this.cardTimer); clearInterval(this.watchTimer); clearTimeout(this.stopTimer); this.session = idle(); }
  drop() { this.halt(); this.link?.close(); this.link = null; this.clearAccount(); this.connection = noConnection(); }

  async disconnect({ forget = false } = {}) {
    const { mode, status } = this.connection;
    if (this.session.status !== 'idle') await this.stop();
    // Leaving means leaving: no saved sign-in and no automatic connection until the user connects again.
    if (forget || mode === 'qr') this.tokens?.clear();
    this.store.setSignedOut(true);
    this.drop();
    if (mode && status !== 'error') this.log('disconnected'); else this.changed();
  }

  async refresh() {
    if (!this.link || this.connection.status !== 'ready') throw new AppError('not_ready');
    this.patch('connection', { status: 'loading' });
    try { await this.link.refresh(); }
    catch (error) { if (this.connection.status === 'loading') this.patch('connection', { status: 'ready' }); throw error; }
  }

  /* ---------- who can see it ---------- */
  async clientStatus() {
    try {
      const status = await this.client.status(await this.steamRoot());
      return status && String(76561197960265728n + BigInt(status.accountId)) === this.connection.steamId ? status : null;
    } catch { return null; }
  }

  /** QR sessions carry their own persona; local sessions always use the client's. */
  applyVisibility(status = this.lastStatus) {
    const { visibility } = this.store.settings;
    if (this.link?.mode !== 'qr') return;
    const clientVisible = status ? !HIDDEN_PERSONAS.has(status.persona) : null;
    let next = false;                                              // hidden, or nothing to follow
    if (visibility === 'online') next = true;
    else if (visibility === 'follow' && clientVisible) next = null; // the client already shows the account
    if (this.link.visible !== next) this.link.setVisible(next);
    this.visibility = next === true || clientVisible ? 'visible' : 'hidden';
  }

  async trackVisibility() {
    const link = this.link;
    if (!link || !this.connection.steamId) return;
    const status = this.lastStatus = await this.clientStatus();
    if (this.link !== link) return;
    const before = this.visibility;
    if (link.mode === 'qr') this.applyVisibility(status);
    else this.visibility = status ? (HIDDEN_PERSONAS.has(status.persona) ? 'hidden' : 'visible') : 'unknown';
    if (before !== this.visibility) this.changed();
  }

  /** With "always hidden", nothing starts until the running client is confirmed hidden. */
  async ensureHidden() {
    await this.trackVisibility();
    if (this.store.settings.visibility !== 'hidden') return;
    const link = this.link;
    if (link?.mode === 'qr' && !this.lastStatus) return; // no client here; our own persona is Invisible
    if (this.visibility === 'hidden') return;
    await this.setClientHidden();
    const until = Date.now() + this.hideTimeout;
    while (Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, Math.min(400, this.hideTimeout / 4)));
      await this.trackVisibility();
      if (this.visibility === 'hidden') { this.log('now_hidden'); return; }
    }
    throw new AppError('hide_failed');
  }

  async updateSettings(patch) {
    this.store.set(patch);
    if (patch.rememberQr === false) this.tokens?.clear();
    if ('stopAfter' in patch) this.armStop();
    if ('cardCheck' in patch) this.armCards();
    if ('pauseInGame' in patch) this.yieldToGame();
    if ('cardPrices' in patch) this.loadPrices();
    if ('visibility' in patch) await this.trackVisibility();
    this.changed();
  }

  /* ---------- day by day ---------- */
  book() {
    const { session } = this, now = this.clock(), from = this.bookedAt;
    if (session.status !== 'running' || !from) return;
    this.bookedAt = now;
    const seconds = Math.min(2 * BOOK_EVERY, now - from) / 1000, names = this.names(session.active);
    this.history?.addTime(this.connection.steamId, session.active.map((id, i) => ({ id, name: names[i] })), seconds, now);
  }
  armBook() {
    clearInterval(this.bookTimer);
    this.bookedAt = this.clock();
    if (this.history) this.bookTimer = setInterval(() => { this.book(); this.changed(); }, BOOK_EVERY);
  }

  /* ---------- session ---------- */
  select(ids) {
    const next = normalizeIds(ids);
    if (next.some(id => !this.byId.has(id))) throw new AppError('unknown_app');
    this.selected = next;
    this.changed();
  }

  /**
   * Local Steam runs several apps side by side, so a session may continue next to a real game.
   * A QR session does the same through the client on this PC (`here`). Without one it is a second sign-in:
   * Steam lets only one of them play, and the real game always wins.
   */
  blocked() { return Boolean(this.connection.runningApp) && (!(this.link?.mode === 'local' || this.link?.here) || this.store.settings.pauseInGame); }

  assertReady() {
    if (!this.link || this.connection.status !== 'ready') throw new AppError('not_ready');
    if (this.blocked()) throw new AppError('blocked');
  }

  async start(ids) {
    if (this.session.status !== 'idle') throw new AppError('session_active');
    this.assertReady();
    const active = normalizeIds(ids);
    if (!active.length) throw new AppError('none_selected');
    for (const id of active) {
      const item = this.byId.get(id);
      if (!item) throw new AppError('unknown_app');
      if (item.access === 'unverified') throw new AppError('not_owned');
    }
    await this.run('boost', active);
  }

  /** Starts, or restarts with different games, without losing elapsed time. */
  async run(kind, active) {
    // The game being played counts by itself; a second process for it would only get in its way.
    active = active.filter(id => id !== this.connection.runningApp);
    if (!active.length) throw new AppError('blocked');
    const link = this.link, old = this.session, elapsed = old.kind === kind ? this.elapsed() : 0;
    const before = this.credit?.link === link && elapsed ? this.credit.before : await this.playtimes(this.connection.steamId).catch(() => null);
    if (this.link !== link || this.session !== old) return;
    this.credit = { link, before };
    // Seconds on the session clock when each game joined, so a game added later shows its own time.
    const since = Object.fromEntries(active.map(id => [id, old.kind === kind ? old.since[id] ?? elapsed : 0]));
    this.book();
    const session = this.session = { ...idle(), kind, status: 'starting', active, since, elapsed };
    this.changed();
    try {
      await this.ensureHidden();
      if (this.session !== session) return;
      await this.runLog?.mark();
      if (this.session !== session) return;
      await link.play(active);
    } catch (error) {
      if (this.session === session) { this.halt(); if (kind === 'cards') this.clearQueue(); this.log(codeOf(error), 'error'); throw error; }
      return;
    }
    if (this.session !== session) return;
    Object.assign(session, { status: 'running', startedAt: this.clock() });
    this.armBook();
    this.armStop();
    this.armCards();
    this.watch(link);
    this.log(kind === 'cards' ? 'cards_started' : 'session_started', 'success', { count: active.length, names: this.names(active).slice(0, 3) });
    // Steam's own list only turns installed games green. Said once, until the note is read, or the rest looks broken.
    const missing = active.filter(id => this.byId.get(id)?.installed === false);
    if (missing.length && !this.toldMissing && !this.store.settings.greenNote && (link.mode === 'local' || link.here)) { this.toldMissing = true; this.log('not_installed', 'info', { count: missing.length, names: this.names(missing).slice(0, 3) }); }
  }

  /** Compares the session with what Steam on this PC reports, so the interface can show Steam's own answer. */
  watch(link) {
    clearInterval(this.watchTimer);
    if (!this.runLog || !(link.mode === 'local' || link.here)) return;
    const { session } = this;
    const look = async () => {
      const running = await this.runLog.read();
      if (this.session !== session || session.status !== 'running') return;
      const seen = Object.fromEntries(session.active.filter(id => running.has(id)).map(id => [id, running.get(id)]));
      if (JSON.stringify(seen) !== JSON.stringify(session.seen)) { session.seen = seen; this.changed(); }
    };
    this.watchTimer = setInterval(() => look().catch(() => {}), this.watchMs);
    look().catch(() => {});
  }

  armStop() {
    clearTimeout(this.stopTimer);
    const { session } = this, minutes = this.store.settings.stopAfter;
    session.stopAt = null;
    if (session.status !== 'running' || !minutes) return;
    const left = Math.max(0, minutes * 60 - this.elapsed()) * 1000;
    session.stopAt = this.clock() + left;
    this.stopTimer = setTimeout(() => this.stop('stopped_timer').catch(() => {}), left);
  }

  suspend(reason) {
    this.book();
    clearInterval(this.bookTimer);
    clearTimeout(this.stopTimer);
    clearInterval(this.cardTimer);
    clearInterval(this.watchTimer);
    Object.assign(this.session, { seen: {}, elapsed: this.elapsed(), startedAt: null, status: 'paused', reason, stopAt: null });
    this.changed();
  }

  async pause() {
    if (this.session.status !== 'running') throw new AppError('no_session');
    this.suspend('user');
    await this.link.stopPlaying();
    this.log('paused');
  }

  async resume() {
    if (this.session.status !== 'paused') throw new AppError('no_session');
    this.assertReady();
    await this.run(this.session.kind, this.session.active);
  }

  async stop(event = 'stopped') {
    if (this.session.status === 'idle') return;
    const seconds = this.elapsed(), { kind, active } = this.session, link = this.link;
    this.halt();
    if (kind === 'cards') this.clearQueue();
    this.changed();
    await link?.stopPlaying();
    this.log(event, 'info', { seconds });
    if (seconds >= 60) this.reportCredit(active).catch(() => {});
  }

  /** Reports the minutes Steam itself has written for these games. Says nothing when Steam wrote none. */
  async reportCredit(ids) {
    const { credit } = this;
    if (!credit?.before) return;
    let gained = [];
    for (let i = 0; i < 8 && gained.length < ids.length; i++) {
      await new Promise(resolve => setTimeout(resolve, this.creditWait));
      if (this.link !== credit.link || this.credit !== credit) return;
      const now = await this.playtimes(this.connection.steamId);
      gained = ids.map(id => [id, (now.get(id) || 0) - (credit.before.get(id) || 0), now.get(id)]).filter(([, plus]) => plus > 0);
    }
    if (!gained.length || this.link !== credit.link) return;
    for (const [id, , total] of gained) { const item = this.byId.get(id); if (item && total > item.minutes) item.minutes = total; }
    this.store.addCredited(this.connection.steamId, gained.reduce((sum, [, plus]) => sum + plus, 0));
    this.revision++;
    this.emit('library');
    this.log('credited', 'success', { count: gained.length, names: gained.slice(0, 3).map(([id, plus]) => this.names([id])[0] + ' +' + plus) });
  }

  onBlocked(blocked, app = 0) {
    const runningApp = blocked ? app || 1 : 0;
    if (runningApp === this.connection.runningApp) return;
    this.patch('connection', { runningApp });
    this.yieldToGame();
  }

  yieldToGame() {
    const { runningApp } = this.connection, blocked = this.blocked();
    if (blocked && ['running', 'starting'].includes(this.session.status)) {
      this.suspend('game');
      this.link.stopPlaying().catch(() => {});
      this.log('paused_game', 'info', { names: runningApp > 1 ? this.names([runningApp]) : [] });
    } else if (!blocked && this.session.status === 'paused' && this.session.reason === 'game' && this.store.settings.autoResume) {
      this.resume().catch(() => {});
    }
  }

  /* ---------- automatic answer ---------- */
  async onMessage({ id, name, friend }) {
    const { autoReply, autoReplyText } = this.store.settings, text = autoReplyText.trim(), now = this.clock(), before = this.talked.get(id);
    if (!friend || !autoReply || !text || this.session.status !== 'running') return;
    this.talked.set(id, now);
    if (before !== undefined && now - before < REPLY_GAP) return;
    try { await this.link.reply(id, text); this.replies++; this.log('auto_replied', 'success', { names: [name || 'Steam'] }); }
    catch { this.talked.delete(id); this.log('reply_failed', 'error', { names: [name || 'Steam'] }); }
  }

  /* ---------- trading cards ---------- */
  assertCards() {
    if (this.link?.mode !== 'qr') throw new AppError('cards_need_qr');
    if (!['ready', 'loading'].includes(this.connection.status)) throw new AppError('not_ready');
  }
  clearQueue() { Object.assign(this.cards, { queue: [], current: [], start: {}, phase: null, nextCheck: null }); }

  loadPrices() {
    if (!this.prices || !this.store.settings.cardPrices || this.pricing === this.cards) return;
    const cards = this.pricing = this.cards;
    this.prices.load(cards.games.filter(g => g.remaining > 0), { live: () => this.cards === cards && this.store.settings.cardPrices, onPrice: () => this.changed() })
      .finally(() => { if (this.pricing === cards) this.pricing = null; });
  }

  /** Starred games first, then the order from the settings. Ties keep the order they came in. */
  sortCards(ids) {
    const games = new Map(this.cards.games.map(g => [g.id, g])), stars = this.store.priority(this.connection.steamId), { cardOrder } = this.store.settings;
    const star = id => { const i = stars.indexOf(id); return i < 0 ? stars.length : i; }, of = id => games.get(id), price = id => this.prices?.get(id) ?? 0;
    const by = { value: (a, b) => price(b) - price(a) || of(b).hours - of(a).hours, drops: (a, b) => of(b).remaining - of(a).remaining, few: (a, b) => of(a).remaining - of(b).remaining, hours: (a, b) => of(b).hours - of(a).hours, fresh: (a, b) => of(a).hours - of(b).hours, name: (a, b) => of(a).name.localeCompare(of(b).name) };
    return [...ids].sort((a, b) => star(a) - star(b) || by[cardOrder](a, b));
  }

  /** Remembers the playtime of games that join the session. */
  joinCards(next, current) { for (const id of next) if (!current.includes(id)) this.cards.base[id] = this.cards.games.find(g => g.id === id)?.hours ?? 0; }

  /**
   * Which games of the queue run now. 'smart' follows the way many accounts get drops: Steam only starts dropping
   * after a few hours in a game, so games below that run together first and then each one drops its cards alone.
   */
  pickCards(queue, mode) {
    if (mode === 'together') return { phase: 'drop', next: queue.slice(0, MAX_GAMES) };
    if (mode !== 'smart') return { phase: 'drop', next: queue.slice(0, 1) };
    // Steam writes playtime late, so time played in this session is added to what a game had when it joined.
    const { session } = this, cards = session.kind === 'cards', games = new Map(this.cards.games.map(g => [g.id, g.hours]));
    const hours = id => Math.max(games.get(id), cards && session.active.includes(id) ? (this.cards.base[id] ?? 0) + (this.elapsed() - (session.since[id] || 0)) / 3600 : 0);
    const warm = queue.filter(id => hours(id) >= this.store.settings.cardWarm);
    if (!warm.length) return { phase: 'warm', next: queue.slice(0, MAX_GAMES) };
    const stay = this.cards.phase === 'drop' && warm.find(id => this.cards.current.includes(id));
    return { phase: 'drop', next: [stay || warm[0]] };
  }

  async refreshCards() {
    this.assertCards();
    if (this.cards.status === 'loading') return;
    const link = this.link, cards = this.cards;
    this.patch('cards', { status: 'loading', progress: null });
    try {
      const found = await link.badges((page, pages) => { if (this.cards === cards) this.patch('cards', { progress: { page, pages } }); });
      if (this.cards !== cards) return;
      const games = found.map(g => ({ ...g, name: this.byId.get(g.id)?.name || g.name }));
      const before = new Map(cards.games.map(g => [g.id, g.remaining]));
      const dropped = games.filter(g => { const old = cards.games.find(o => o.id === g.id); return old && old.remaining > g.remaining; });
      this.patch('cards', { status: 'ready', error: null, games, updatedAt: this.clock(), progress: null });
      for (const game of dropped) {
        const count = cards.games.length ? before.get(game.id) - game.remaining : 0;
        this.history?.addCards(this.connection.steamId, game, count, this.prices?.get(game.id), this.clock());
        this.log('card_dropped', 'success', { id: game.id, names: [game.name], left: game.remaining, cards: count });
      }
      this.loadPrices();
      await this.advanceCards();
    } catch (error) {
      if (this.cards !== cards) return;
      this.patch('cards', { status: 'error', error: codeOf(error), progress: null });
      throw error;
    }
  }

  /** Starting one game by name always works; a queue leaves out skipped and still refundable games. */
  async startCards({ ids, mode = 'one' } = {}) {
    this.assertCards();
    if (this.session.status !== 'idle') throw new AppError('session_active');
    this.assertReady();
    if (!Array.isArray(ids) || ids.length > 5000) throw new AppError('generic');
    const games = new Map(this.cards.games.map(g => [g.id, g]));
    const skipped = this.store.skipped(this.connection.steamId), alone = ids.length === 1, held = id => !alone && (skipped.includes(id) || (this.store.settings.cardSkipNew && games.get(id).refundable));
    const queue = this.sortCards([...new Set(ids.map(Number))].filter(id => games.get(id)?.remaining > 0 && !held(id)));
    if (!queue.length) throw new AppError('cards_none');
    const { phase, next: current } = this.pickCards(queue, mode);
    this.cards.base = {};
    this.joinCards(current, []);
    Object.assign(this.cards, { queue, current, mode, phase, start: Object.fromEntries(queue.map(id => [id, games.get(id).remaining])) });
    await this.run('cards', current);
  }

  armCards() {
    clearInterval(this.cardTimer);
    if (this.session.kind !== 'cards' || this.session.status !== 'running') return;
    const every = this.store.settings.cardCheck * 60000, plan = () => { this.cards.nextCheck = this.clock() + every; };
    plan();
    this.cardTimer = setInterval(() => { plan(); this.refreshCards().catch(() => {}); }, every);
  }

  /** Finished games leave the session. Moving on to the next game needs the user's opt-in. */
  async advanceCards() {
    const { cards, session } = this;
    if (session.kind !== 'cards' || session.status !== 'running') return;
    const left = new Map(cards.games.map(g => [g.id, g.remaining]));
    const { cardMax, cardAdvance } = this.store.settings, played = id => this.elapsed() - (session.since[id] || 0);
    const done = cards.current.filter(id => !(left.get(id) > 0)), stuck = cards.current.filter(id => cardMax && !done.includes(id) && played(id) >= (cardMax + (cards.mode === 'smart' ? this.store.settings.cardWarm : 0)) * 3600);
    for (const id of done) this.log('card_game_done', 'success', { names: this.names([id]) });
    for (const id of stuck) this.log('card_gave_up', 'info', { names: this.names([id]), hours: cardMax });
    cards.queue = cards.queue.filter(id => left.get(id) > 0 && !stuck.includes(id));
    done.push(...stuck);
    if (cards.mode === 'smart' && cards.queue.length) {
      const { phase, next } = this.pickCards(cards.queue, 'smart');
      if (next.join() === cards.current.join()) { if (cards.phase !== phase) this.patch('cards', { phase }); return; }
      this.joinCards(next, cards.current);
      Object.assign(cards, { phase, current: next });
      return this.run('cards', next);
    }
    if (!done.length) return;
    const staying = cards.current.filter(id => !done.includes(id));
    const next = cardAdvance ? cards.queue.slice(0, cards.mode === 'together' ? MAX_GAMES : 1) : staying;
    if (!next.length) return this.stop(cards.queue.length ? 'cards_waiting' : 'cards_finished');
    cards.current = next;
    await this.run('cards', next);
  }
}
module.exports = { Controller, normalizeIds };
