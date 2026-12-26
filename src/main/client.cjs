'use strict';
/** Main-process handle for client-bridge.cjs. Restarts the helper when Steam was restarted. */
class SteamClient {
  constructor({ fork }) { this.fork = fork; this.child = null; this.opening = null; this.pending = new Map(); this.seq = 0; this.retryAt = 0; }

  open(root) {
    if (this.child) return Promise.resolve(true);
    if (this.opening) return this.opening;
    if (Date.now() < this.retryAt) return Promise.resolve(false);
    this.opening = new Promise(resolve => {
      const child = this.fork(root);
      let settled = false;
      const settle = ok => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.opening = null;
        if (ok) this.child = child;
        else { this.retryAt = Date.now() + 5000; try { child.kill(); } catch { /* gone */ } }
        resolve(ok);
      };
      const timer = setTimeout(() => settle(false), 8000);
      child.on('message', message => {
        if ('ready' in message) return settle(message.ready);
        const call = this.pending.get(message.id);
        this.pending.delete(message.id);
        call?.(message.failed ? null : message.value);
      });
      child.on('exit', () => { settle(false); if (this.child === child) this.close(); });
    });
    return this.opening;
  }

  async call(method, arg) {
    if (!this.child) return null;
    const id = ++this.seq;
    return new Promise(resolve => {
      const timer = setTimeout(() => { this.pending.delete(id); resolve(null); }, 8000);
      this.pending.set(id, value => { clearTimeout(timer); resolve(value); });
      this.child.postMessage({ id, method, arg });
    });
  }

  /** {alive, accountId, persona, runningApp} or null when Steam cannot be asked. */
  async status(root) {
    if (!await this.open(root)) return null;
    const status = await this.call('status');
    if (status && !status.alive) { this.close(); return null; }
    return status;
  }

  async owned(root, ids) { return (await this.open(root)) ? this.call('owned', ids) : null; }

  close() {
    const child = this.child;
    this.child = null;
    for (const call of this.pending.values()) call(null);
    this.pending.clear();
    try { child?.kill(); } catch { /* gone */ }
  }
}
module.exports = { SteamClient };
