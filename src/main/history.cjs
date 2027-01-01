'use strict';
/** What this app did, day by day and per account: seconds each game ran and cards that dropped. Kept on this PC only. */
const fs = require('node:fs');
const path = require('node:path');
const KEEP_DAYS = 800;
const pad = n => String(n).padStart(2, '0');
/** The day on the user's own calendar. */
const dayOf = time => { const d = new Date(time); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const amount = value => (Number.isFinite(value) && value > 0 ? value : 0);

class History {
  constructor(file) {
    Object.assign(this, { file, data: {}, revision: 0 });
    let raw;
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return; } // first run or damaged file
    for (const [id, days] of Object.entries(raw || {})) {
      if (!/^\d{17}$/.test(id) || !days || typeof days !== 'object') continue;
      this.data[id] = Object.fromEntries(Object.entries(days).filter(([day, entry]) => /^\d{4}-\d\d-\d\d$/.test(day) && entry?.games && typeof entry.games === 'object').map(([day, entry]) =>
        [day, { clock: amount(entry.clock), worth: amount(entry.worth), games: Object.fromEntries(Object.entries(entry.games).filter(([, g]) => g).map(([app, g]) => [app, { name: String(g.name || 'App ' + app), seconds: amount(g.seconds), cards: amount(g.cards) }])) }]));
    }
  }

  entry(steamId, time) {
    const days = this.data[steamId] ??= {}, day = dayOf(time);
    if (!days[day]) { days[day] = { clock: 0, worth: 0, games: {} }; for (const old of Object.keys(days).sort().slice(0, -KEEP_DAYS)) delete days[old]; }
    return days[day];
  }
  game(entry, { id, name }) { const game = entry.games[id] ??= { name, seconds: 0, cards: 0 }; game.name = name; return game; }

  addTime(steamId, games, seconds, time) {
    if (!/^\d{17}$/.test(steamId || '') || !games.length || !(seconds > 0)) return;
    const entry = this.entry(steamId, time);
    entry.clock += seconds;
    for (const game of games) this.game(entry, game).seconds += seconds;
    this.write();
  }
  addCards(steamId, game, count, price, time) {
    if (!/^\d{17}$/.test(steamId || '') || !(count > 0)) return;
    const entry = this.entry(steamId, time);
    this.game(entry, game).cards += count;
    entry.worth += count * amount(price);
    this.write();
  }
  days(steamId) { return Object.hasOwn(this.data, steamId) ? this.data[steamId] : {}; }

  write() {
    this.revision++;
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.data)); fs.renameSync(this.file + '.tmp', this.file); } catch { /* still shown until the app closes */ }
  }
}
module.exports = { History, dayOf };
