'use strict';
/** Connection through Steam's official QR sign-in. The token stays in memory unless the user opts in. */
const { EventEmitter } = require('node:events');
const { loadRemoteLibrary, within } = require('./library.cjs');
const { fetchBadges } = require('./cards.cjs');
const { toSteamId } = require('./steam-files.cjs');
const { AppError } = require('./errors.cjs');

const FRIEND = 3; // EFriendRelationship.Friend
const REFUND_DAYS = 14, REFUND_HOURS = 2;
const PERSONA = { online: 1, invisible: 7 };

class QrConnection extends EventEmitter {
  constructor({ makeSession, makeUser, toQr, installed = async () => new Map(), disk, fetchStore, status = async () => null, makePlayer = () => null, libraryTimeout = 90000, partTimeout = 15000, pollMs = 3000 } = {}) {
    super();
    Object.assign(this, { mode: 'qr', toQr, installed, disk, fetchStore, status, libraryTimeout, partTimeout, pollMs, known: { packages: new Map(), infos: new Map() }, line: 0, here: false, elsewhere: [false, 0], closed: false, cookies: null, cookieWaiters: [], playing: [], ready: false });
    this.player = makePlayer();
    this.player?.on('dropped', code => this.emit('dropped', code));
    this.makeSession = makeSession || (() => {
      const { LoginSession, EAuthTokenPlatformType } = require('steam-session');
      return new LoginSession(EAuthTokenPlatformType.SteamClient, { machineId: true, machineFriendlyName: 'SteamHourBoost' });
    });
    // Its own product cache stays off: it sends one more request for every package, and with a large library
    // Steam then stops answering. library.cjs asks in small parts instead.
    this.makeUser = makeUser || (() => new (require('steam-user'))({ enablePicsCache: false, autoRelogin: true, renewRefreshTokens: false }));
  }

  /** Signs in with a stored token, or shows a QR code. Resolves once the flow has started. */
  async connect(token) {
    if (token) return this.logOn(token);
    const session = this.session = this.makeSession();
    session.loginTimeout = 120000;
    const live = fn => (...args) => { if (!this.closed && this.session === session) fn(...args); };
    session.on('remoteInteraction', live(() => this.emit('scanned')));
    session.on('timeout', live(() => this.fail('qr_expired')));
    session.on('error', live(() => this.fail('qr_failed')));
    session.on('authenticated', live(() => { this.session = null; this.logOn(session.refreshToken); }));
    const show = async url => { const image = await this.toQr(url); live(() => { if (this.challenge === url) this.emit('qr', image); })(); };
    // Steam replaces the code about every 20 seconds and then only answers to the new one. steam-session follows
    // the new session but does not report the new address, so it is read from its poll responses.
    session.on('debug', live((name, reply) => {
      const url = name === 'poll response' ? reply?.newChallengeUrl : null;
      if (url && url !== this.challenge) { this.challenge = url; show(url).catch(() => this.fail('qr_failed')); }
    }));
    try {
      const { qrChallengeUrl } = await session.startWithQR();
      this.challenge = qrChallengeUrl;
      await show(qrChallengeUrl);
    } catch { live(() => this.fail('network'))(); }
  }

  logOn(token) {
    const user = this.user = this.makeUser();
    const live = fn => (...args) => { if (!this.closed && this.user === user) return fn(...args); };
    user.on('error', live(error => {
      const { eresult } = error || {};
      // 34 LogonSessionReplaced, 6 LoggedInElsewhere; 5/15/27/65/84… mean the saved sign-in is no longer accepted.
      const code = eresult === 6 || eresult === 34 ? 'logged_elsewhere' : eresult === 84 || eresult === 87 ? 'rate_limited' : 'login_rejected';
      if (code === 'login_rejected') this.emit('tokenInvalid');
      this.fail(code);
    }));
    user.on('disconnected', live(() => { this.cookies = null; this.line++; this.emit('offline'); }));
    user.on('loggedOn', live(() => {
      const steamId = user.steamID?.getSteamID64() || '';
      this.steamId = steamId;
      this.emit('signedIn', token);
      this.emit('account', { steamId, name: user.accountInfo?.name || null });
      if (this.visible !== undefined) this.setVisible(this.visible);
      user.getPersonas([user.steamID])?.catch?.(() => {});
      if (this.ready) { this.emit('online'); if (this.playing.length && !this.here) user.gamesPlayed(this.playing, false); }
      else this.patience();
    }));
    user.on('accountInfo', live(name => this.emit('account', { steamId: this.steamId, name })));
    user.on('user', live((sid, info) => {
      if (sid.getSteamID64() === this.steamId) this.emit('account', { steamId: this.steamId, name: info.player_name || undefined, avatarUrl: info.avatar_url_medium });
    }));
    user.on('playingState', live((blocked, app) => { this.elsewhere = [Boolean(blocked), blocked ? app : 0]; if (!this.here) this.emit('blocked', ...this.elsewhere); }));
    user.on('webSession', live((_id, cookies) => { this.cookies = cookies; for (const done of this.cookieWaiters.splice(0)) done(cookies); }));
    // Only who wrote is passed on. What they wrote is never read, stored or logged.
    const friendOf = message => message.steamid_friend.getSteamID64();
    user.chat?.on('friendMessage', live(message => this.emit('message', { id: friendOf(message), name: user.users?.[friendOf(message)]?.player_name || '', friend: user.myFriends?.[friendOf(message)] === FRIEND })));
    user.chat?.on('friendMessageEcho', live(message => this.emit('answered', friendOf(message))));
    user.on('newItems', live(count => { if (count > 0) this.emit('newItems'); }));
    // Steam sends the license list after every sign-in, and again when it changes.
    user.on('licenses', live(licenses => { this.licenses = licenses; if (!this.ready) this.firstLoad(); }));
    try { user.logOn({ refreshToken: token, machineName: 'SteamHourBoost' }); } catch { this.emit('tokenInvalid'); this.fail('login_rejected'); }
  }

  /** Gives up only when nothing has moved for a while, however large the library is. */
  patience() { clearTimeout(this.timer); if (!this.closed && !this.ready) this.timer = setTimeout(() => { if (!this.ready) this.fail('library_failed'); }, this.libraryTimeout); }

  /** Runs until the library is there. A line that drops meanwhile brings a new license list, and loading goes on from there. */
  async firstLoad() {
    if (this.loading) { this.again = true; return; }
    try { await this.refresh(); }
    catch (error) { if (!this.again && error.code !== 'network') return this.fail(error.code || 'library_failed'); }
    if (this.again && !this.ready && !this.closed) { this.again = false; return this.firstLoad(); }
  }

  async refresh() {
    if (this.loading) return;
    this.loading = true;
    const { line } = this;
    try {
      const library = await loadRemoteLibrary({ user: this.user, licenses: this.licenses, known: this.known, disk: this.disk, fetchStore: this.fetchStore, wait: this.partTimeout, live: () => !this.closed && this.line === line, installed: await this.installed().catch(() => new Map()),
        onProgress: (step, done, total) => { if (this.ready) return; this.patience(); this.emit('progress', { step, done, total }); } });
      if (this.closed) return;
      await this.route();
      if (!this.routeTimer) { this.routeTimer = setInterval(() => this.route().catch(() => {}), this.pollMs); this.routeTimer.unref?.(); }
      this.ready = true;
      clearTimeout(this.timer);
      this.emit('library', library);
    } catch (error) { throw error instanceof AppError ? error : new AppError('library_failed'); }
    finally { this.loading = false; }
  }

  /** Persona is only ever raised to Online when the user chose that. */
  setVisible(visible) {
    this.visible = visible;
    if (visible !== null && this.user?.steamID) this.user.setPersona(visible ? PERSONA.online : PERSONA.invisible);
  }

  /**
   * When Steam is open on this PC with the same account, games run through it, exactly like a local connection:
   * they show as running there and a real game can be played next to them. Otherwise this sign-in plays them itself.
   */
  async route() {
    if (!this.player || !this.steamId) return;
    const status = await within(Promise.resolve(this.status()), 10000).catch(() => null);
    if (this.closed) return;
    if (!this.playing.length) {
      const here = Boolean(status?.accountId) && toSteamId(status.accountId) === this.steamId;
      if (here !== this.here) { this.here = here; this.emit('route'); if (!here) this.emit('blocked', ...this.elsewhere); }
    }
    if (!this.here || !status) return;
    const other = status.runningApp && !this.playing.includes(status.runningApp) ? status.runningApp : 0;
    this.emit('blocked', Boolean(other), other);
  }

  async play(ids) {
    if (!this.user?.steamID) throw new AppError('not_ready');
    if (!this.playing.length) await this.route();
    this.playing = [...ids];
    if (this.here) {
      this.player.account = { steamId: this.steamId };
      try { await this.player.play(ids); } catch (error) { this.playing = []; throw error; }
      return;
    }
    this.user.gamesPlayed(this.playing, false); // false: never kicks a real game off the account
  }

  async stopPlaying() { this.playing = []; if (this.here) return this.player.stopPlaying(); try { if (this.user?.steamID) this.user.gamesPlayed([], false); } catch { /* offline */ } }

  webCookies(renew = false) {
    if (renew) this.cookies = null;
    if (this.cookies) return Promise.resolve(this.cookies);
    if (!this.user?.steamID) return Promise.reject(new AppError('not_ready'));
    return new Promise((resolve, reject) => {
      const done = cookies => { clearTimeout(timer); resolve(cookies); };
      const timer = setTimeout(() => { this.cookieWaiters = this.cookieWaiters.filter(w => w !== done); reject(new AppError('cards_login')); }, 30000);
      this.cookieWaiters.push(done);
      try { this.user.webLogOn(); } catch { clearTimeout(timer); reject(new AppError('cards_login')); }
    });
  }

  async badges(onPage) {
    const load = async renew => {
      const games = await fetchBadges({ steamId: this.steamId, cookies: await this.webCookies(renew), onPage }), recent = this.recentApps();
      return games.map(game => ({ ...game, refundable: recent.has(game.id) && game.hours < REFUND_HOURS }));
    };
    try { return await load(false); } catch (error) { if (error.code !== 'cards_login') throw error; return load(true); }
  }

  /** Apps bought in the last two weeks: playing them for two hours would end the right to a refund. */
  recentApps(now = Date.now()) {
    const apps = new Set();
    for (const license of this.licenses || []) {
      if (now / 1000 - license.time_created > REFUND_DAYS * 86400) continue;
      for (const id of this.known.packages.get(license.package_id) || []) apps.add(id);
    }
    return apps;
  }

  async reply(id, text) { if (!this.user?.steamID) throw new AppError('not_ready'); await this.user.chat.sendFriendMessage(id, text); }

  fail(code) { if (this.closed) return; this.emit('failed', code); }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    clearInterval(this.routeTimer);
    this.player?.close();
    try { this.session?.cancelLoginAttempt(); } catch { /* finished */ }
    const user = this.user;
    this.session = this.user = null;
    this.removeAllListeners();
    if (user) {
      user.removeAllListeners('error');
      user.on('error', () => {});
      try { user.gamesPlayed([], false); user.logOff(); } catch { /* offline */ }
    }
  }
}
module.exports = { QrConnection };
