'use strict';
/** Reads the signed-in user's own badge pages. Read-only: no market, trade or inventory calls exist here. */
const { AppError } = require('./errors.cjs');

const decode = text => String(text || '').replace(/<[^>]*>/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => (Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : ''))
  .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();
const number = text => Number(String(text).replace(/,/g, ''));
const match = (html, re) => html.match(re)?.[1];

/** Parses one English badge page. `signedIn` is false when Steam answered with a sign-in page. */
function parseBadgePage(html) {
  html = String(html);
  const signedIn = /g_steamID\s*=\s*"\d{17}"/.test(html);
  const rows = html.split(/<div\b[^>]*\bclass="badge_row(?=[ "])/).slice(1);
  const games = [];
  for (const row of rows) {
    const id = Number(match(row, /\/gamecards\/(\d+)/) || match(row, /id="card_drop_info_gamebadge_(\d+)_/));
    const progress = decode(match(row, /class="progress_info_bold"[^>]*>([\s\S]*?)<\/span>/));
    if (!id || !/card drops? remaining/i.test(progress)) continue; // event badges and games without drops data
    const title = match(row, /class="badge_title"[^>]*>([\s\S]*?)(?:<span class="badge_view_details"|<\/div>)/);
    const collected = decode(row).match(/(\d+) of (\d+) cards collected/i);
    const stats = match(row, /class="badge_title_stats_playtime"[^>]*>([\s\S]*?)<\/div>/);
    games.push({
      id,
      name: decode(title) || 'App ' + id,
      remaining: /^no /i.test(progress) ? 0 : number(match(progress, /([\d,]+)/) || 0),
      collected: collected ? Number(collected[1]) : null,
      total: collected ? Number(collected[2]) : null,
      hours: number(match(decode(stats), /([\d,.]+) hrs?/i) || 0)
    });
  }
  const pages = [...html.matchAll(/class="pagelink"[^>]*>\s*(\d+)/g)].map(m => Number(m[1]));
  return { signedIn, readable: rows.length > 0 || !/badge_row|\/gamecards\//.test(html), badges: rows.length, games, pages: Math.max(1, ...pages) };
}

const HOST = 'https://steamcommunity.com';
/** Accounts with a custom URL are redirected from /profiles/<id> to /id/<name>. Cookies only ever go to steamcommunity.com. */
async function getPage(url, cookie, fetch) {
  for (let hop = 0; hop < 5; hop++) {
    let response;
    try { response = await fetch(url, { headers: { cookie }, redirect: 'manual', signal: AbortSignal.timeout(20000) }); } catch { throw new AppError('network'); }
    if (response.status < 300 || response.status >= 400) return response;
    const next = new URL(response.headers.get('location') || '/login', url);
    if (next.origin !== HOST || next.pathname.startsWith('/login')) throw new AppError('cards_login');
    url = next.href;
  }
  throw new AppError('cards_fetch');
}

async function fetchBadges({ steamId, cookies, fetch = globalThis.fetch, wait = ms => new Promise(r => setTimeout(r, ms)), onPage = () => {} }) {
  const cookie = [...cookies.filter(c => !/^Steam_Language=/i.test(c)).map(c => c.split(';')[0]), 'Steam_Language=english'].join('; ');
  const games = new Map();
  let pages = 1;
  for (let page = 1; page <= pages && page <= 200; page++) {
    const response = await getPage(`${HOST}/profiles/${steamId}/badges/?l=english&p=${page}`, cookie, fetch);
    if (response.status === 429) throw new AppError('rate_limited');
    if (!response.ok) throw new AppError('cards_fetch');
    const result = parseBadgePage(await response.text());
    if (!result.signedIn) throw new AppError('cards_login');
    if (!result.readable) throw new AppError('cards_fetch'); // Steam changed the page: never show that as "no games"
    pages = Math.max(pages, result.pages);
    for (const game of result.games) games.set(game.id, game);
    onPage(page, pages);
    if (page < pages) await wait(350);
  }
  return [...games.values()];
}
module.exports = { parseBadgePage, fetchBadges };
