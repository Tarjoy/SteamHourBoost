'use strict';
/** Connection to the Steam client already running on this PC. */
const { EventEmitter } = require('node:events');
const files = require('./steam-files.cjs');
const appinfo = require('./appinfo.cjs');
const { loadLocalLibrary } = require('./library.cjs');
const { AppError } = require('./errors.cjs');

const PARALLEL_STARTS = 4;

class LocalConnection extends EventEmitter {
  constructor({ client, forkPlayer, startTimeout = 15000, pollMs = 3000 }) {
    super();
    Object.assign(this, { mode: 'local', client, forkPlayer, startTimeout, pollMs, workers: new Map(), playing: [], closed: false, timer: null });
  }

  async connect() {
    if (!await files.steamRunning()) throw new AppError('steam_not_running');
    this.root = await files.steamRoot();
    this.account = await files.activeAccount(this.root);
    if (!this.account) throw new AppError('no_account');
    this.emit('account', { steamId: this.account.steamId, name: this.account.name });
    await this.refresh();
    await this.poll().catch(() => {}); // a game may already be running
    if (this.closed) return;
    this.timer = setInterval(() => this.poll().catch(() => {}), this.pollMs);
    this.timer.unref?.();
  }

  async refresh() {
    let library;
    try { library = await loadLocalLibrary({ root: this.root, account: this.account, files, appinfo, client: this.client }); }
    catch { throw new AppError('library_failed'); }
    if (!this.closed) this.emit('library', library);
  }

  async poll() {
    const status = await this.client.status(this.root);
    if (this.closed) return;
    if (!status) { if (!await files.steamRunning() && !this.closed) this.emit('failed', 'steam_closed'); return; }
    if (status.accountId !== this.account.accountId) return this.emit('failed', status.accountId ? 'account_changed' : 'steam_closed');
    // RunningAppID is only set for games started from the Steam client.
    const other = status.runningApp && !this.playing.includes(status.runningApp) ? status.runningApp : 0;
    this.emit('blocked', Boolean(other), other);
  }

  async play(ids) {
    await this.stopPlaying();
    if (!await files.steamRunning()) throw new AppError('steam_not_running');
    const run = this.run = Symbol('run');
    this.playing = [...ids];
    const queue = [...ids];
    const next = async () => { while (queue.length && this.run === run) await this.startOne(queue.shift(), run); };
    try { await Promise.all(Array.from({ length: PARALLEL_STARTS }, next)); }
    catch (error) { if (this.run === run) await this.stopPlaying(); throw error; }
    if (this.run !== run) throw new AppError('cancelled');
  }

  startOne(id, run) {
    return new Promise((resolve, reject) => {
      const child = this.forkPlayer(id, this.account.steamId);
      this.workers.set(id, child);
      let settled = false;
      const settle = code => { if (settled) return; settled = true; clearTimeout(timer); code ? reject(new AppError(code, id)) : resolve(); };
      const timer = setTimeout(() => settle('worker_timeout'), this.startTimeout);
      const lost = code => { if (!settled) settle(code); else if (this.run === run) this.emit('dropped', code); };
      child.on('message', message => (message?.ok ? settle() : lost(message?.code || 'worker_refused')));
      child.on('exit', () => lost('worker_refused'));
    });
  }

  async stopPlaying() {
    this.run = null;
    this.playing = [];
    const workers = [...this.workers.values()];
    this.workers.clear();
    await Promise.all(workers.map(child => new Promise(resolve => {
      const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } resolve(); }, 800);
      child.on('exit', () => { clearTimeout(timer); resolve(); });
      try { child.postMessage('stop'); } catch { clearTimeout(timer); resolve(); }
    })));
  }

  close() { this.closed = true; clearInterval(this.timer); this.stopPlaying(); this.removeAllListeners(); }
}
module.exports = { LocalConnection };
