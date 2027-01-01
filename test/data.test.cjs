'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { parseAppInfo, parsePackageInfo } = require('../src/main/appinfo.cjs');
const files = require('../src/main/steam-files.cjs');
const { loadLocalLibrary, loadRemoteLibrary, lookupApp } = require('../src/main/library.cjs');
const { ImageStore, coverUrls } = require('../src/main/images.cjs');
const { parseBadgePage, fetchBadges } = require('../src/main/cards.cjs');
const { Store } = require('../src/main/settings.cjs');
const { app, shard, legacy, packages, badgePage } = require('./helpers.cjs');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'shb-'));
const APPS = [app(10, 'Game', 'game'), app(20, 'Sound Tool', 'Application'), app(30, 'Extra', 'DLC')];

test('updates: only a real, newer version counts, and a failure is never "up to date"', async () => {
  const { isNewer, newerVersion } = require('../src/main/updates.cjs');
  for (const [a, b, want] of [['v1.2.0', '1.1.9', true], ['1.10.0', '1.9.9', true], ['2.0.0', '1.99.99', true], ['1.2.0', '1.2.0', false], ['1.1.9', '1.2.0', false], ['v1.3.0-beta', '1.2.0', false], ['', '1.2.0', false], [null, '1.2.0', false]]) assert.equal(isNewer(a, b), want, a + ' vs ' + b);
  const reply = (body, status = 200) => async () => Response.json(body, { status });
  assert.equal(await newerVersion('1.2.0', reply({ tag_name: 'v1.3.0' })), '1.3.0');
  assert.equal(await newerVersion('1.2.0', reply({ tag_name: 'v1.2.0' })), null);
  for (const bad of [reply({ message: 'rate limit' }, 403), reply({}), reply({ tag_name: '<img>' }), async () => { throw Error('offline'); }]) await assert.rejects(newerVersion('1.2.0', bad), { code: 'update_failed' });
});
test('appinfo: every known layout yields names and types', () => {
  for (const file of [shard(APPS), legacy(39, APPS), legacy(40, APPS), legacy(41, APPS)]) {
    const out = parseAppInfo(file);
    assert.deepEqual([...out].map(([id, i]) => [id, i.name, i.type]), [[10, 'Game', 'game'], [20, 'Sound Tool', 'application'], [30, 'Extra', 'dlc']]);
  }
});
test('appinfo: hashed image paths are kept', () => {
  const hash = 'a'.repeat(40), out = parseAppInfo(shard([app(5, 'New', 'game', { header_image: { english: hash + '/header.jpg' }, library_assets_full: { library_capsule: { image: { english: hash + '/library_capsule.jpg' } } } })]));
  assert.equal(out.get(5).assets.portrait, hash + '/library_capsule.jpg');
  assert.equal(out.get(5).assets.header, hash + '/header.jpg');
});
test('appinfo: damaged or unknown files never throw', () => {
  const good = shard(APPS);
  for (let cut = 0; cut < good.length; cut += 13) parseAppInfo(good.subarray(0, cut));
  for (let i = 0; i < good.length; i += 7) { const bad = Buffer.from(good); bad[i] ^= 0xff; parseAppInfo(bad); }
  assert.equal(parseAppInfo(Buffer.from('nonsense nonsense')).size, 0);
});
test('packageinfo: maps packages to apps', () => {
  assert.deepEqual([...parsePackageInfo(packages([[1, [10, 20]], [2, [30]]]))], [[1, [10, 20]], [2, [30]]]);
  assert.equal(parsePackageInfo(packages([[1, [10]]]).subarray(0, 40)).size, 0);
});
test('vdf text and licenses', () => {
  assert.equal(files.parseVdf('"Users"\n{\n "1" { "PersonaName" "a \\"b\\"" } // note\n}').users['1'].personaname, 'a "b"');
  const license = (pkg, owner) => { const body = Buffer.from([0x08, pkg, 0x60, owner]); return Buffer.concat([Buffer.from([0x12, body.length]), body]); };
  const plain = Buffer.concat([license(1, 9), license(2, 8), Buffer.alloc(4)]);
  const masked = files.unmaskLicenses(Buffer.concat([plain, Buffer.alloc(4)]), 12345); // XOR mask: applying it twice restores the input
  assert.equal(masked.length, plain.length);
  assert.deepEqual(files.unmaskLicenses(Buffer.concat([masked, Buffer.alloc(4)]), 12345), plain);
  assert.deepEqual(files.parseLicenses(plain.subarray(0, plain.length - 4)), [{ packageId: 1, ownerId: 9 }, { packageId: 2, ownerId: 8 }]);
});

const library = overrides => loadLocalLibrary({
  root: '', account: { accountId: 9 },
  files: { localLicenses: async () => [{ packageId: 1, ownerId: 9 }, { packageId: 2, ownerId: 8 }], installedApps: async () => new Map([[10, 'Game'], [77, 'Unknown']]), localPlaytimes: async () => new Map([[10, 90]]) },
  appinfo: { loadAppInfo: async () => parseAppInfo(shard([...APPS, app(40, 'Borrowed', 'game'), app(50, 'Not mine', 'game')])), loadPackageInfo: async () => new Map([[1, [10, 20, 30, 60]], [2, [40]]]) },
  client: { owned: async (_r, ids) => ids.filter(id => [10, 20, 30, 40, 60].includes(id)) },
  fetchStore: async ids => new Map(ids.filter(id => id === 60).map(id => [id, { name: 'Never opened', type: 'game', assets: {} }])), ...overrides
});
test('local library: games and software, installed or not, with honest ownership', async () => {
  const { items, coverage } = await library();
  const by = Object.fromEntries(items.map(i => [i.id, i]));
  assert.equal(coverage, 'full');
  assert.deepEqual([by[10].access, by[10].installed, by[10].minutes], ['owned', true, 90]);
  assert.equal(by[20].kind, 'software');
  assert.equal(by[30], undefined, 'DLC cannot run');
  assert.equal(by[40].access, 'shared');
  assert.equal(by[50], undefined, 'known to the client but not owned');
  assert.equal(by[60].name, 'Never opened');
  assert.equal(by[77].access, 'unverified');
});
test('local library: without proof only installed apps are listed, as unverified', async () => {
  const base = { installedApps: async () => new Map([[10, 'Game']]), localPlaytimes: async () => new Map(), localLicenses: async () => [] };
  const { items, coverage } = await library({ files: base, client: { owned: async () => null } });
  assert.equal(coverage, 'installed');
  assert.deepEqual(items.map(i => [i.id, i.access]), [[10, 'unverified']]);
});
test('local library: licenses alone are not proof of ownership', async () => {
  const { items, coverage } = await library({ client: { owned: async () => null } });
  assert.equal(coverage, 'installed');
  assert.ok(items.length > 2 && items.every(i => i.access === 'unverified'));
});
test('remote library: software is kept and tokens are requested for missing apps', async () => {
  let tokens;
  const user = { steamID: { accountid: 1 }, licenses: [{ package_id: 5, owner_id: 1 }, { package_id: 6, owner_id: 2 }, { package_id: 6, owner_id: 3 }], getProductInfo: async (_a, p, incl) => { tokens = incl; return p.length ? { packages: { 5: { packageinfo: { appids: [10] } }, 6: { packageinfo: { appids: [20] } } } } : { apps: { 10: APPS[0], 20: APPS[1] } }; }, getUserOwnedApps: async () => ({ apps: [{ appid: 10, playtime_forever: 5 }] }) };
  const { items } = await loadRemoteLibrary({ user, fetchStore: async () => new Map() });
  assert.equal(tokens, true);
  assert.deepEqual(items.map(i => [i.name, i.kind, i.access, i.minutes]), [['Game', 'game', 'owned', 5], ['Sound Tool', 'software', 'shared', 0]]);
});
test('lookup rejects bad ids and reports unknown apps as null', async () => {
  for (const bad of [0, -1, 1.5, 'x', 2 ** 40]) await assert.rejects(lookupApp(bad), { code: 'invalid_appid' });
  assert.equal(await lookupApp(5, { fetch: async () => Response.json({ response: { store_items: [{ appid: 5, success: 15 }] } }) }), null);
});

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
test('covers: falls through hosts and names, then store metadata, then caches', async () => {
  const seen = [], hash = 'b'.repeat(40);
  const store = new ImageStore({ dir: temp(), lookup: async () => ({ assets: { header: hash + '/header.jpg' } }), fetch: async url => { seen.push(url); return url.includes(hash) ? new Response(JPG) : new Response('no', { status: 404 }); } });
  assert.equal((await store.get(1)).type, 'image/jpeg');
  const count = seen.length;
  await store.get(1);
  assert.equal(seen.length, count, 'second read comes from disk');
});
test('covers: a missing image is asked for once, an outage is not remembered', async () => {
  let calls = 0;
  const gone = new ImageStore({ dir: temp(), fetch: async () => { calls++; return new Response('', { status: 404 }); } });
  assert.equal(await gone.get(1), null);
  const first = calls;
  assert.equal(await gone.get(1), null);
  assert.equal(calls, first);
  let online = false;
  const flaky = new ImageStore({ dir: temp(), fetch: async () => { if (!online) throw Error('offline'); return new Response(JPG); } });
  assert.equal(await flaky.get(2), null);
  online = true;
  assert.ok(await flaky.get(2));
});
test('covers: HTML served as an image and odd paths are refused', async () => {
  const store = new ImageStore({ dir: temp(), fetch: async () => new Response('<html>') });
  assert.equal(await store.get(3), null);
  assert.ok(coverUrls(1, { portrait: '../../x.jpg', header: 'http://evil/a.jpg' }).every(u => !u.includes('evil') && !u.includes('..')));
});
test('covers: at most six downloads run at once', async () => {
  let now = 0, peak = 0;
  const store = new ImageStore({ dir: temp(), fetch: async () => { peak = Math.max(peak, ++now); await new Promise(r => setTimeout(r, 2)); now--; return new Response(JPG); } });
  await Promise.all(Array.from({ length: 40 }, (_, i) => store.get(i + 1)));
  assert.equal(peak, 6);
});

test('badges: drops, set progress and playtime are read, plain badges are ignored', () => {
  const { games, pages, signedIn } = parseBadgePage(badgePage([{ id: 10, name: 'A &amp; B', text: '3 card drops remaining', hours: '1,204.5' }, { id: 20, name: 'Done', text: 'No card drops remaining' }, { id: 30, name: 'One', text: '1 card drop remaining' }, { id: 40, name: 'Event', text: '' }], { pages: 4 }));
  assert.deepEqual([signedIn, pages], [true, 4]);
  assert.deepEqual(games, [{ id: 10, name: 'A & B', remaining: 3, collected: 2, total: 6, hours: 1204.5 }, { id: 20, name: 'Done', remaining: 0, collected: 2, total: 6, hours: 1.5 }, { id: 30, name: 'One', remaining: 1, collected: 2, total: 6, hours: 1.5 }]);
});
test('badges: all pages are read; sign-in pages and limits are errors, not zero cards', async () => {
  const asked = [], opts = fetch => ({ steamId: '1', cookies: ['steamLoginSecure=x; Path=/'], wait: async () => {}, fetch });
  const games = await fetchBadges(opts(async (url, { headers }) => { asked.push(url); assert.match(headers.cookie, /^steamLoginSecure=x; Steam_Language=english$/); return new Response(badgePage([{ id: asked.length, name: 'G', text: '1 card drop remaining' }], { pages: 3 })); }));
  assert.equal(games.length, 3);
  assert.ok(asked.every(u => u.startsWith('https://steamcommunity.com/')));
  await assert.rejects(fetchBadges(opts(async () => new Response(badgePage([], { signedIn: false })))), { code: 'cards_login' });
  await assert.rejects(fetchBadges(opts(async () => new Response(badgePage([{ id: 7, name: 'G', text: '1 card drop remaining' }]).replace('class="badge_row is_link"', 'class="new badge_row"')))), { code: 'cards_fetch' }, 'an unreadable page is an error, not an empty list');
  const moved = to => async url => (url.includes('/profiles/') ? new Response(null, { status: 302, headers: { location: to(url) } }) : new Response(badgePage([{ id: 7, name: 'G', text: '1 card drop remaining' }])));
  // Real Steam answer for accounts with a custom URL.
  assert.equal((await fetchBadges(opts(moved(u => u.replace(/profiles\/\d+/, 'id/somebody'))))).length, 1);
  await assert.rejects(fetchBadges(opts(moved(() => 'https://steamcommunity.com/login/home/?goto=x'))), { code: 'cards_login' });
  await assert.rejects(fetchBadges(opts(moved(() => 'https://example.com/id/x'))), { code: 'cards_login' }, 'cookies never leave Steam');
  await assert.rejects(fetchBadges(opts(async () => new Response('', { status: 429 }))), { code: 'rate_limited' });
  await assert.rejects(fetchBadges(opts(async () => { throw Error(); })), { code: 'network' });
});

const ID = '76561198000000001', game = n => ({ id: n, name: 'G' + n });
test('lists: three per account, 32 games each, kept across restarts', () => {
  const file = path.join(temp(), 's.json'), store = new Store(file);
  const a = store.saveList(ID, { name: ' First ', games: Array.from({ length: 32 }, (_, i) => game(i + 1)) });
  assert.throws(() => store.saveList(ID, { name: 'Big', games: Array.from({ length: 33 }, (_, i) => game(i + 1)) }), { code: 'too_many' });
  assert.throws(() => store.saveList(ID, { name: ' ', games: [game(1)] }), { code: 'list_name' });
  assert.throws(() => store.saveList(ID, { name: 'x', games: [] }), { code: 'list_empty' });
  store.saveList(ID, { name: 'B', games: [game(1)] }); store.saveList(ID, { name: 'C', games: [game(1)] });
  assert.throws(() => store.saveList(ID, { name: 'D', games: [game(1)] }), { code: 'list_limit' });
  store.saveList(ID, { id: a.id, name: 'Renamed' });
  const again = new Store(file).lists(ID);
  assert.deepEqual(again.map(l => [l.name, l.games.length]), [['Renamed', 32], ['B', 1], ['C', 1]]);
  store.deleteList(ID, a.id);
  assert.equal(new Store(file).lists(ID).length, 2);
  assert.deepEqual(store.lists('76561198000000002'), []);
});
test('settings: bad values are refused, damaged files fall back, old lists import once', () => {
  const file = path.join(temp(), 's.json');
  fs.writeFileSync(file, '{broken');
  const store = new Store(file);
  assert.equal(store.settings.theme, 'aurora');
  assert.throws(() => store.set({ theme: 'x' })); assert.throws(() => store.set({ constructor: 1 }));
  store.set({ riskAccepted: true });
  assert.equal(new Store(file).settings.riskAccepted, true);
  store.importLegacy({ [ID]: [{ name: 'Old', games: [game(1)] }, { name: '', games: [] }], bad: [] });
  assert.deepEqual(store.lists(ID).map(l => l.name), ['Old']);
  assert.equal(new Store(file).data.migrated, true);
});

test('settings: themes of older versions become their closest new one', () => {
  const file = path.join(temp(), 's.json');
  for (const [old, theme, mode] of [['midnight', 'aurora', 'dark'], ['light', 'cobalt', 'light'], ['mocha', 'latte', 'dark'], ['sunset', 'sunset', 'dark'], ['amoled', 'mono', 'dark'], ['ocean', 'ocean', 'dark'], ['nonsense', 'aurora', 'dark']]) {
    fs.writeFileSync(file, JSON.stringify({ settings: { theme: old } })); const { settings } = new Store(file); assert.deepEqual([settings.theme, settings.mode], [theme, mode], old);
  }
});
test('settings: a game is first in line or skipped, never both', () => {
  const store = new Store(path.join(temp(), 's.json')), id = '76561198000000001';
  store.toggleMark('priority', id, 5); store.toggleMark('skipped', id, 5); assert.deepEqual([store.priority(id), store.skipped(id)], [[], [5]]);
  store.toggleMark('priority', id, 5); assert.deepEqual([store.priority(id), store.skipped(id)], [[5], []]);
  assert.throws(() => store.toggleMark('lists', id, 5)); assert.throws(() => store.set({ autoReplyText: 'x'.repeat(301) })); store.set({ autoReplyText: 'AFK 🙂' });
});
test('library: a silent entry, a refused part and a large library do not hold up the rest', async () => {
  const licenses = Array.from({ length: 1500 }, (_, i) => ({ package_id: i + 1, owner_id: i % 5 ? 2 : 1, flags: i === 9 ? 8 : 0 })), sizes = [], steps = [];
  let running = 0, most = 0, refused = false;
  const user = { steamID: { accountid: 1 }, getUserOwnedApps: async () => { throw Error(); }, getProductInfo: async (apps, packages) => {
    most = Math.max(most, ++running); sizes.push(apps.length + packages.length); await new Promise(r => setImmediate(r)); running--;
    if (apps.includes(1777)) return new Promise(() => {});
    if (apps.length && !refused) { refused = true; throw Error('busy'); }
    return { apps: Object.fromEntries(apps.map(id => [id, { appinfo: { common: { name: 'G' + id, type: 'Game' } } }])), packages: Object.fromEntries(packages.map(id => [id, { packageinfo: { appids: { 0: 1000 + id } } }])) };
  } };
  const known = { packages: new Map(), infos: new Map() }, ask = () => loadRemoteLibrary({ user, licenses: [...licenses, ...licenses.slice(0, 50)], known, wait: 30, fetchStore: async () => { throw Error('offline'); }, onProgress: (...a) => steps.push(a) });
  const { items } = await ask();
  assert.ok(Math.max(...sizes) <= 250 && most === 1, 'small parts, one at a time'); assert.ok(items.length >= 1489 && items.length < 1499, String(items.length)); assert.ok(!items.some(i => i.id === 1010), 'expired');
  assert.equal(items.find(i => i.id === 1001).access, 'owned'); assert.equal(items.find(i => i.id === 1002).access, 'shared'); assert.deepEqual(steps.at(-1), ['apps', 1499, 1499]);
  sizes.length = 0; await ask(); assert.ok(sizes.every(n => n <= 10), 'only what is missing is asked again');
});
test('library: loads when Steam never answers about apps, from this PC and the store', async () => {
  let asked = 0;
  const user = { steamID: { accountid: 1 }, getUserOwnedApps: () => new Promise(() => {}), getProductInfo: async (apps, packages) => { if (apps.length) { asked++; return new Promise(() => {}); } return { packages: Object.fromEntries(packages.map(id => [id, { packageinfo: { appids: Array.from({ length: 900 }, (_, i) => i + 1) } }])) }; } };
  const disk = async () => ({ packages: new Map(), infos: new Map(Array.from({ length: 500 }, (_, i) => [i + 1, { name: 'D' + i, type: 'game', assets: {} }])) }), stored = [];
  const load = extra => loadRemoteLibrary({ user, licenses: [{ package_id: 1, owner_id: 1 }], wait: 20, fetchStore: async ids => { stored.push(...ids); return new Map(ids.filter(id => id <= 880).map(id => [id, { name: 'S' + id, type: 'game', assets: {} }])); }, ...extra });
  assert.equal((await load({ disk })).items.length, 880); assert.equal(Math.min(...stored), 501, 'the store is only asked for what this PC does not know'); assert.ok(asked <= 6, 'gives up asking');
  assert.equal((await load({ disk: () => new Promise(() => {}), fetchStore: async () => { throw Error(); } }).catch(error => error)).code, 'library_failed');
});
test('library: packages known on this PC are not asked again', async () => {
  const asked = [], user = { steamID: { accountid: 1 }, getUserOwnedApps: async () => ({ apps: [] }), getProductInfo: async (apps, packages) => { asked.push(...packages); return { apps: {}, packages: { 2: { packageinfo: { appids: [20] } } } }; } };
  const disk = async () => ({ packages: new Map([[1, [10]]]), infos: new Map([10, 20].map(id => [id, { name: 'G' + id, type: 'game', assets: {} }])) });
  const { items } = await loadRemoteLibrary({ user, licenses: [{ package_id: 1, owner_id: 1 }, { package_id: 2, owner_id: 1 }], disk, fetchStore: async () => new Map(), wait: 30 });
  assert.deepEqual(items.map(i => i.id), [10, 20]); assert.deepEqual(asked, [2]);
});
test('prices: only normal cards of that game count, answers are kept for a day, failures stop quietly', async () => {
  const { PriceBook, averagePrice } = require('../src/main/prices.cjs');
  const card = (hash, type, price) => ({ strMinSellSubtotal: price, asset_description: { market_hash_name: hash, type } });
  const answer = { data: { results: [card('10-A', 'G Trading Card', '$0.10'), card('10-B', 'G Trading Card', '$0.20'), card('10-A (Foil)', 'G Foil Trading Card', '$9.00'), card('10-C', 'G Emoticon', '$5.00'), card('100-A', 'Other Trading Card', '$7.00')] } };
  assert.equal(averagePrice(10, answer), .15); assert.equal(averagePrice(11, answer), null); assert.equal(averagePrice(10, {}), null);
  const file = path.join(temp(), 'p.json'), asked = []; let now = 1e12;
  const make = (fetch, at = file) => new PriceBook({ file: at, fetch, clock: () => now, gap: 0 }), wanted = url => JSON.parse(new URL(url).searchParams.get('qp'))[0].filters.Game.map(g => Number(g.slice(4)));
  const book = make(async (url, options) => { asked.push([url, options]); return Response.json(answer); });
  await book.load([{ id: 10 }, { id: 11 }]);
  assert.deepEqual([book.get(10), book.get(11), book.get(12)], [.15, null, undefined]); assert.equal(asked.length, 1, 'several games in one question');
  assert.ok(asked.every(([url, o]) => new URL(url).origin === 'https://steamcommunity.com' && !o.headers.cookie && /^en/.test(o.headers['accept-language'])), 'asked without the account and in English');
  await book.load([{ id: 10 }]); assert.equal(asked.length, 1); now += 25 * 3600e3; const again = make(async () => { throw Error(); }); await again.load([{ id: 10 }]); assert.equal(again.get(10), .15, 'an old price stays until there is a new one'); await book.load([{ id: 10 }]); assert.equal(asked.length, 2, 'asked again after a day');
  fs.writeFileSync(file + '2', JSON.stringify({ 10: { price: null, at: now } })); assert.equal(make(fetch, file + '2').get(10), undefined, 'empty answers of older versions are asked again');
  let tries = 0; const down = make(async () => { tries++; return Response.json({}, { status: 429 }); }, file + '3');
  await down.load(Array.from({ length: 60 }, (_, i) => ({ id: i + 1 }))); assert.equal(tries, 6); assert.equal(down.get(1), undefined);
  // 50 games: nothing shows until the end, one message, and an answer that was cut off is asked again in halves.
  let done = 0, cut = true, early = false; const many = make(async url => { const ids = wanted(url), full = ids.map(id => card(id + '-A', 'G Trading Card', '$0.10')); early ||= many.get(1) !== undefined; if (cut) { cut = false; return Response.json({ data: { total_count: 150, results: full.slice(0, 2) } }); } return Response.json({ data: { total_count: full.length, results: full } }); }, file + '4');
  await many.load(Array.from({ length: 50 }, (_, i) => ({ id: i + 1 })), { onDone: () => done++ }); assert.equal(done, 1); assert.equal(early, false); assert.ok(Array.from({ length: 50 }, (_, i) => many.get(i + 1)).every(p => p === .1));
});
test('themes: every one is complete and readable', () => {
  const css = fs.readFileSync(path.join(__dirname, '../src/renderer/css/themes.css'), 'utf8');
  const frames = require('../src/main/themes.cjs');
  const blocks = [...css.matchAll(/\[data-theme="(\w+)"\]\[data-mode="(\w+)"\] \{([^}]*)\}/g)];
  const light = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const store = new Store(path.join(temp(), 's.json'));
  assert.equal(blocks.length, 48);
  for (const [, name, mode, body] of blocks) {
    const c = Object.fromEntries([...body.matchAll(/--([\w-]+): (#\w{6});/g)].map(m => [m[1], m[2]]));
    store.set({ theme: name, mode });
    assert.equal(frames[name][mode], c.frame, name + ' window colour');
    for (const [a, b, min] of [['text', 'panel', 7], ['text', 'raised', 7], ['muted', 'panel', 4.5], ['muted', 'frame', 4.5], ['on-accent', 'accent', 4.5], ['accent', 'panel', 3], ['bad', 'panel', 4.5], ['ok', 'panel', 4.5], ['ok', 'raised', 4.5], ['muted', 'raised', 4.5]]) assert.ok(ratio(c[a], c[b]) >= min, `${name} ${a} on ${b}: ${ratio(c[a], c[b]).toFixed(2)}`);
  }
});
test('translations: nine languages, same keys, same placeholders, same guide', async () => {
  const dir = path.join(__dirname, '../src/renderer/js/i18n'), load = async l => (await import('file://' + path.join(dir, l).replaceAll('\\', '/'))).default;
  const names = fs.readdirSync(dir), en = await load('en.js'), holes = s => (s.match(/\{\w+\}/g) || []).sort().join();
  assert.equal(names.length, 9);
  for (const name of names) {
    const other = await load(name);
    for (const part of ['ui', 'events', 'errors']) {
      assert.deepEqual(Object.keys(other[part]).sort(), Object.keys(en[part]).sort(), name);
      for (const key of Object.keys(en[part])) assert.equal(holes(other[part][key]), holes(en[part][key]), name + ' ' + key);
    }
    for (const part of ['steps', 'tips', 'rules']) assert.equal(other.guide[part].flat().filter(Boolean).length, en.guide[part].flat().length, name + ' ' + part);
    assert.ok(other.guide.title);
  }
  // Every error code the main process can raise has a text.
  const main = path.join(__dirname, '../src/main'), source = fs.readdirSync(main).map(f => fs.readFileSync(path.join(main, f), 'utf8')).join('\n');
  for (const [, code] of source.matchAll(/(?:AppError|fail|settle|lost)\('(\w+)'/g)) assert.ok(en.errors[code], 'missing text for ' + code);
});
