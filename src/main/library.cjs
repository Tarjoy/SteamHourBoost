'use strict';
const { AppError } = require('./errors.cjs');
const { assetsFromCommon } = require('./appinfo.cjs');

const MAX_APP_ID = 4294967295;
const isAppId = id => Number.isSafeInteger(id) && id > 0 && id <= MAX_APP_ID;

/** Steam app types mapped to what the library shows. DLC, soundtracks, configs etc. cannot be run. */
const KINDS = { game: 'game', application: 'software', tool: 'tool', demo: 'demo', beta: 'demo' };
const kindOf = type => KINDS[String(type || '').toLowerCase()] || null;

/**
 * @typedef {{id:number,name:string,kind:'game'|'software'|'tool'|'demo',installed:boolean,
 *   minutes:number,access:'owned'|'shared'|'unverified',assets?:object}} LibraryItem
 */
function makeItem(id, info, extra) {
  const kind = kindOf(info.type);
  if (!isAppId(id) || !info.name || !kind) return null;
  return { id, name: info.name, kind, installed: false, minutes: 0, access: 'unverified', ...extra, assets: info.assets || {} };
}
const sortItems = items => items.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }));
const countItems = items => {
  const counts = { games: 0, software: 0, total: items.length };
  for (const item of items) if (item.kind === 'game') counts.games++; else if (item.kind === 'software') counts.software++;
  return counts;
};

/** Public store metadata in batches; no key, no account data. Names, types and image paths only. */
const STORE_TYPES = { 0: 'game', 1: 'demo', 4: 'dlc', 6: 'application', 11: 'music' };
async function storeItems(ids, { fetch = globalThis.fetch, signal } = {}) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const input = {
      ids: ids.slice(i, i + 50).map(appid => ({ appid })),
      context: { language: 'english', country_code: 'US' },
      data_request: { include_assets: true, include_basic_info: false }
    };
    const response = await fetch('https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=' + encodeURIComponent(JSON.stringify(input)), { signal: signal || AbortSignal.timeout(10000) });
    if (!response.ok) throw new AppError(response.status === 429 ? 'rate_limited' : 'network');
    for (const item of (await response.json())?.response?.store_items || []) {
      if (item.success !== 1 || !item.name || !isAppId(item.appid)) continue;
      out.set(item.appid, {
        name: String(item.name), type: STORE_TYPES[item.type] || (item.type === undefined ? 'game' : 'other'),
        assets: { portrait: item.assets?.library_capsule || null, header: item.assets?.header || null, capsule: item.assets?.small_capsule || null }
      });
    }
  }
  return out;
}

async function lookupApp(value, options) {
  const id = Number(value);
  if (!isAppId(id)) throw new AppError('invalid_appid');
  const info = (await storeItems([id], options)).get(id);
  return info ? { id, name: info.name, kind: kindOf(info.type), assets: info.assets } : null;
}

/**
 * Library of the account signed in to the local client.
 * Candidates come from the license cache; the running client confirms each one. Without either proof
 * an installed app is listed as unverified and never as owned.
 */
async function loadLocalLibrary({ root, account, files, appinfo, client, fetchStore = storeItems }) {
  const [infos, packages, licenses, installed, minutes] = await Promise.all([
    appinfo.loadAppInfo(root), appinfo.loadPackageInfo(root), files.localLicenses(root, account.accountId),
    files.installedApps(root), files.localPlaytimes(root, account.accountId)
  ]);
  const own = new Set(), shared = new Set();
  for (const { packageId, ownerId } of licenses) {
    const target = !ownerId || ownerId === account.accountId ? own : shared;
    for (const id of packages.get(packageId) || []) target.add(id);
  }
  const candidates = new Set([...own, ...shared, ...infos.keys(), ...installed.keys()]);
  const confirmed = await client.owned(root, [...candidates].filter(isAppId));
  const subscribed = confirmed ? new Set(confirmed) : null;

  const access = id => {
    if (subscribed && !subscribed.has(id)) return installed.has(id) ? 'unverified' : null;
    // The license cache also holds expired and unreleased entries, so on its own it proves nothing.
    if (!subscribed) return installed.has(id) || own.has(id) || shared.has(id) ? 'unverified' : null;
    return shared.has(id) && !own.has(id) ? 'shared' : 'owned';
  };
  const usable = [...candidates].filter(id => access(id));
  const nameless = usable.filter(id => !infos.has(id));
  let extra = new Map();
  if (nameless.length) try { extra = await fetchStore(nameless); } catch { /* names are optional */ }

  const items = [];
  for (const id of usable) {
    const info = infos.get(id) || extra.get(id) || (installed.has(id) ? { name: installed.get(id), type: 'game' } : null);
    const item = info && makeItem(id, info, { installed: installed.has(id), minutes: minutes.get(id) || 0, access: access(id) });
    if (item) items.push(item);
  }
  return { items: sortItems(items), coverage: subscribed ? 'full' : 'installed' };
}

const EXPIRED = 8; // ELicenseFlags.Expired
const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/**
 * Asks Steam for product data in small parts, one after the other. A part without an answer is asked again and then
 * split, so one silent entry can never hold up the rest. Returns how many entries stayed unanswered.
 */
async function askInParts(ids, ask, { size, wait = 15000, live = () => true, onDone = () => {} }) {
  let lost = 0;
  const parts = chunk(ids, size).map(part => ({ part, tries: 0 }));
  while (parts.length) {
    if (!live()) throw new AppError('network');
    const { part, tries } = parts.shift();
    let timer;
    try {
      await Promise.race([ask(part), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('silent')), tries ? wait / 2 : wait); })]);
      onDone(part.length);
    } catch {
      if (!live()) throw new AppError('network');
      if (tries < 1) parts.unshift({ part, tries: 1 });
      else if (part.length > 10) parts.unshift(...chunk(part, Math.ceil(part.length / 4)).map(p => ({ part: p, tries: 1 })));
      else { lost += part.length; onDone(part.length); }
    } finally { clearTimeout(timer); }
  }
  return lost;
}

/**
 * Library of a QR session: the license list Steam sent, resolved through Steam's product data.
 * `known` keeps what was already answered, so a dropped line or a refresh does not start over.
 */
async function loadRemoteLibrary({ user, licenses = user.licenses || [], installed = new Map(), known = { packages: new Map(), infos: new Map() }, live, onProgress = () => {}, wait }) {
  const { packages, infos } = known, me = user.steamID?.accountid;
  const valid = licenses.filter(license => !(license.flags & EXPIRED));
  const newPackages = [...new Set(valid.map(l => l.package_id))].filter(id => !packages.has(id));
  let done = 0;
  const step = (name, total) => { done = 0; onProgress(name, 0, total); return { wait, live, onDone: n => { done += n; onProgress(name, done, total); } }; };
  const tokens = new Map(valid.filter(l => l.access_token && String(l.access_token) !== '0').map(l => [l.package_id, l.access_token]));
  let lost = await askInParts(newPackages, async part => {
    const answer = await user.getProductInfo([], part.map(id => (tokens.has(id) ? { packageid: id, access_token: tokens.get(id) } : id)), true);
    for (const id of part) packages.set(id, Object.values(answer.packages[id]?.packageinfo?.appids || {}));
  }, { size: 200, ...step('packages', newPackages.length) });

  const own = new Set(), all = new Set();
  for (const { package_id: id, owner_id: owner } of valid) for (const app of packages.get(id) || []) { all.add(app); if (!owner || owner === me) own.add(app); }
  const newApps = [...all].filter(id => !infos.has(id));
  lost += await askInParts(newApps, async part => {
    const { apps } = await user.getProductInfo(part, [], true); // true: also fetch access tokens
    for (const id of part) { const common = apps[id]?.appinfo?.common; infos.set(id, common?.name ? { name: String(common.name), type: common.type, assets: assetsFromCommon(common) } : null); }
  }, { size: 250, ...step('apps', newApps.length) });

  const minutes = new Map();
  try {
    const { apps } = await user.getUserOwnedApps(user.steamID, { includePlayedFreeGames: true, includeFreeSub: true, skipUnvettedApps: false });
    for (const app of apps) minutes.set(app.appid, app.playtime_forever || 0);
  } catch { /* playtime is optional */ }
  const items = [];
  for (const id of all) {
    const item = infos.get(id) && makeItem(id, infos.get(id), { installed: installed.has(id), minutes: minutes.get(id) || 0, access: own.has(id) ? 'owned' : 'shared' });
    if (item) items.push(item);
  }
  if (!items.length && lost) throw new AppError('library_failed');
  return { items: sortItems(items), coverage: 'full' };
}

module.exports = { isAppId, kindOf, makeItem, countItems, storeItems, lookupApp, loadLocalLibrary, loadRemoteLibrary };
