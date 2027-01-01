'use strict';
/**
 * What the normal cards of a game cost on Steam's own market, in US dollars. Asked without any sign-in,
 * slowly, and remembered for a day. A price is only a guide for the order: nothing is ever bought or sold.
 */
const fs = require('node:fs');
const MARKET = 'https://steamcommunity.com/market/actions?q=Search&qp=';
const DAY = 24 * 3600 * 1000, FORMAT = 2; // answers saved by older versions are asked again
const BATCH = 12, PAGE = 100, TRIES = 6; // one answer holds at most 100 cards

const dollars = text => { const m = /^\$\s?([\d,]+(?:\.\d+)?)/.exec(String(text || '').trim()); return m ? Number(m[1].replaceAll(',', '')) : 0; };

/** Average price of the cards of `id` in one answer, or null when there are none in it. */
function averagePrice(id, answer) {
  const results = (answer?.data ?? answer)?.results;
  if (!Array.isArray(results)) return null;
  const prices = results.filter(({ asset_description: item }) => String(item?.market_hash_name).startsWith(id + '-') && /(?<!Foil )Trading Card$/.test(item.type || '')).map(r => dollars(r.strMinSellSubtotal)).filter(p => p > 0);
  return prices.length ? Math.round(prices.reduce((sum, p) => sum + p, 0) / prices.length * 100) / 100 : null;
}

class PriceBook {
  constructor({ file, fetch, clock = Date.now, gap = 5000 }) {
    Object.assign(this, { file, fetch, clock, gap, known: {} });
    try { const saved = JSON.parse(fs.readFileSync(file, 'utf8')); if (saved && typeof saved === 'object' && !Array.isArray(saved)) this.known = saved; } catch { /* first run */ }
  }
  entry(id) { const entry = Object.hasOwn(this.known, id) ? this.known[id] : null; return entry && entry.v === FORMAT && (entry.price === null || entry.price > 0) ? entry : null; }
  /** null: Steam lists no card of this game. undefined: not asked yet. An old price stays until a new one is there. */
  get(id) { return this.entry(id)?.price; }
  fresh(id) { const entry = this.entry(id); return Boolean(entry) && this.clock() - entry.at < DAY; }

  /** Normal cards of several games at once, by AppID and always in English: otherwise Steam answers in the language of Windows, with other names and prices like $0,15. */
  async ask(ids) {
    const query = [{ appid: 753, filters: { Game: ids.map(id => 'app_' + id), item_class: ['item_class_2'], cardborder: ['cardborder_0'] }, price: { eCurrency: 1 }, accessoryFilters: {}, strQuery: '', count: PAGE }];
    const response = await this.fetch(MARKET + encodeURIComponent(JSON.stringify(query)), { headers: { 'x-valve-request-type': 'queryAction', 'accept-language': 'en-US,en' }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error('status ' + response.status);
    const answer = await response.json(), data = answer?.data ?? answer;
    if (!Array.isArray(data?.results)) throw Error('unreadable');
    return { whole: !(data.total_count > data.results.length), prices: new Map(ids.map(id => [id, averagePrice(id, answer)])) };
  }

  /** Looks up missing and old prices. They appear together at the end, so a list sorted by price moves once and not with every answer. */
  async load(games, { live = () => true, onDone = () => {} } = {}) {
    const ids = games.map(g => g.id).filter(id => !this.fresh(id)), found = new Map(), work = [];
    while (ids.length) work.push(ids.splice(0, BATCH));
    for (let failures = 0; work.length && failures < TRIES && live();) {
      const batch = work.shift();
      try {
        const { whole, prices } = await this.ask(batch);
        if (!whole && batch.length > 1) work.unshift(batch.slice(0, batch.length >> 1), batch.slice(batch.length >> 1));
        else for (const [id, price] of prices) found.set(id, { price, at: this.clock(), v: FORMAT });
        failures = 0;
      } catch { failures++; work.push(batch); }
      // Steam limits how often it may be asked; after a refusal the wait is 30 s, then 60 s each time.
      if (work.length && failures < TRIES) await new Promise(resolve => setTimeout(resolve, this.gap * (failures ? 6 * Math.min(2, failures) : 1)));
    }
    if (!found.size) return;
    Object.assign(this.known, Object.fromEntries(found));
    try { fs.writeFileSync(this.file, JSON.stringify(this.known)); } catch { /* asked again next time */ }
    if (live()) onDone();
  }
}
module.exports = { PriceBook, averagePrice };
