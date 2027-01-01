'use strict';
/**
 * What the normal cards of a game cost on Steam's own market, in US dollars. Asked without any sign-in,
 * slowly, and remembered for a day. A price is only a guide for the order: nothing is ever bought or sold.
 */
const fs = require('node:fs');
const MARKET = 'https://steamcommunity.com/market/actions?q=Search&qp=';
const DAY = 24 * 3600 * 1000, FORMAT = 2; // answers saved by older versions are asked again

const dollars = text => { const m = /^\$\s?([\d,]+(?:\.\d+)?)/.exec(String(text || '').trim()); return m ? Number(m[1].replaceAll(',', '')) : 0; };

/** Average price of the cards of `id` in one answer, or null when there are none in it. */
function averagePrice(id, answer) {
  const results = (answer?.data ?? answer)?.results;
  if (!Array.isArray(results)) return null;
  const prices = results.filter(({ asset_description: item }) => String(item?.market_hash_name).startsWith(id + '-') && /(?<!Foil )Trading Card$/.test(item.type || '')).map(r => dollars(r.strMinSellSubtotal)).filter(p => p > 0);
  return prices.length ? Math.round(prices.reduce((sum, p) => sum + p, 0) / prices.length * 100) / 100 : null;
}

class PriceBook {
  constructor({ file, fetch, clock = Date.now, gap = 1500 }) {
    Object.assign(this, { file, fetch, clock, gap, known: {} });
    try { const saved = JSON.parse(fs.readFileSync(file, 'utf8')); if (saved && typeof saved === 'object' && !Array.isArray(saved)) this.known = saved; } catch { /* first run */ }
  }
  /** null: Steam lists no card of this game right now. undefined: not asked yet. */
  get(id) { const entry = Object.hasOwn(this.known, id) ? this.known[id] : null; return entry && entry.v === FORMAT && this.clock() - entry.at < DAY && (entry.price === null || entry.price > 0) ? entry.price : undefined; }

  /** Asked by AppID, and always in English: otherwise Steam answers in the language of Windows, with other card names and prices like $0,15. */
  async ask({ id }) {
    const query = [{ appid: 753, filters: { Game: ['app_' + id] }, price: { eCurrency: 1 }, accessoryFilters: {}, strQuery: '', count: 100 }];
    const response = await this.fetch(MARKET + encodeURIComponent(JSON.stringify(query)), { headers: { 'x-valve-request-type': 'queryAction', 'accept-language': 'en-US,en' }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error('status ' + response.status);
    return averagePrice(id, await response.json());
  }

  /** Fills in missing prices one by one. Gives up quietly after a few failures: the order then uses playtime. */
  async load(games, { live = () => true, onPrice = () => {} } = {}) {
    let failures = 0;
    for (const game of games) {
      if (this.get(game.id) !== undefined) continue;
      if (!live() || failures >= 3) break;
      try { this.known[game.id] = { price: await this.ask(game), at: this.clock(), v: FORMAT }; failures = 0; if (live()) onPrice(game.id); } catch { failures++; }
      await new Promise(resolve => setTimeout(resolve, this.gap));
    }
    try { fs.writeFileSync(this.file, JSON.stringify(this.known)); } catch { /* asked again next time */ }
  }
}
module.exports = { PriceBook, averagePrice };
