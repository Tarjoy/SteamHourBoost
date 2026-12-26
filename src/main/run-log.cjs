'use strict';
/**
 * Follows Steam's own record of running games (logs/gameprocess_log.txt), read-only.
 * Steam writes "AppID 440 adding PID 1 as a tracked process" and later "Remove 440 from running list".
 */
const fs = require('node:fs/promises');

const LINE = /AppID (\d+) adding PID \d+ as a tracked process|Remove (\d+) from running list/g;
const MAX_READ = 4 * 1024 * 1024;

class RunLog {
  /** `file` returns the path of the log, or null when there is no Steam here. */
  constructor(file) { this.file = file; this.offset = null; this.rest = ''; this.running = new Map(); }

  /** Forgets the past: only what Steam writes from now on counts. */
  async mark() {
    this.running.clear();
    this.rest = '';
    try { this.offset = (await fs.stat(await this.file())).size; } catch { this.offset = null; }
  }

  /** Map of AppID to true (running) or false (Steam dropped it). Games Steam has not mentioned are absent. */
  async read() {
    if (this.offset === null) return this.running;
    let handle;
    try {
      handle = await fs.open(await this.file());
      const { size } = await handle.stat();
      if (size < this.offset) { this.offset = 0; this.rest = ''; } // Steam started a new file
      const length = Math.min(size - this.offset, MAX_READ);
      if (length > 0) {
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, size - length);
        this.offset = size;
        const text = this.rest + buffer.toString('latin1', 0, bytesRead), end = text.lastIndexOf('\n') + 1;
        this.rest = text.slice(end);
        for (const [, added, removed] of text.slice(0, end).matchAll(LINE)) this.running.set(Number(added || removed), Boolean(added));
      }
    } catch { /* busy or gone: keep the last answer */ }
    finally { await handle?.close().catch(() => {}); }
    return this.running;
  }
}
module.exports = { RunLog };
