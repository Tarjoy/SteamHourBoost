'use strict';
const { app, BrowserWindow, Menu, Notification, Tray, ipcMain, nativeImage, nativeTheme, net, powerSaveBlocker, protocol, safeStorage, session, shell, utilityProcess } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const QRCode = require('qrcode');
const { Controller } = require('./controller.cjs');
const { Store } = require('./settings.cjs');
const { SteamClient } = require('./client.cjs');
const { LocalConnection } = require('./local.cjs');
const { QrConnection } = require('./qr.cjs');
const { ImageStore, imageType } = require('./images.cjs');
const { lookupApp, isAppId } = require('./library.cjs');
const { AppError, codeOf } = require('./errors.cjs');
const files = require('./steam-files.cjs');
const appinfo = require('./appinfo.cjs');
const { RunLog } = require('./run-log.cjs');
const updates = require('./updates.cjs');
const { History } = require('./history.cjs');
const { PriceBook } = require('./prices.cjs');
const { version } = require('../../package.json');

const RENDERER = path.join(__dirname, '..', 'renderer');
const ASSETS = path.join(__dirname, '..', 'assets');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const BACKGROUNDS = require('./themes.cjs');
const unpacked = file => file.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');

/** The QR sign-in token, encrypted for this Windows user. Only used when "remember" is on. */
class TokenVault {
  constructor(file) { this.file = file; }
  has() { return fs.existsSync(this.file); }
  save(token) { if (!safeStorage.isEncryptionAvailable()) return; try { fs.writeFileSync(this.file, safeStorage.encryptString(token)); } catch { /* not remembered */ } }
  load() { try { return safeStorage.decryptString(fs.readFileSync(this.file)); } catch { this.clear(); return undefined; } }
  clear() { fs.rmSync(this.file, { force: true }); }
}

/** v0.4.0 kept lists in the localStorage of a file:// page. Reads a copy of it once. */
async function importLegacyLists(store, userData) {
  const copy = path.join(userData, 'legacy-import');
  // Still locked in the run that used it, so what is left is removed at the next start.
  try { fs.rmSync(copy, { recursive: true, force: true }); } catch { /* next time */ }
  if (store.data.migrated) return;
  const source = path.join(app.getPath('appData'), 'steam-hourboost', 'Local Storage');
  if (!fs.existsSync(source)) return store.importLegacy({});
  let win;
  try {
    fs.cpSync(source, path.join(copy, 'Local Storage'), { recursive: true, filter: file => path.basename(file) !== 'LOCK' });
    win = new BrowserWindow({ show: false, webPreferences: { session: session.fromPath(copy), contextIsolation: true, sandbox: true } });
    await win.loadFile(path.join(RENDERER, 'legacy.html'));
    const raw = await win.webContents.executeJavaScript(`Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.startsWith('shb-lists-account-')))`);
    const entries = {};
    for (const [key, value] of Object.entries(raw)) try { entries[key.slice('shb-lists-account-'.length)] = JSON.parse(value); } catch { /* damaged */ }
    store.importLegacy(entries);
  } catch { store.importLegacy({}); }
  finally { win?.destroy(); fs.rm(copy, { recursive: true, force: true }, () => {}); }
}

/** `overrides` lets the UI tests supply a fake Steam; the shipped app never passes any. */
function boot(overrides = {}) {
  protocol.registerSchemesAsPrivileged([{ scheme: 'shb', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
  if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'SteamHourBoost'));
  app.setAppUserModelId('com.tarjoy.steamhourboost');
  if (!app.requestSingleInstanceLock()) return app.quit();

  let win = null, tray = null, quitting = false, opened = false;
  const userData = app.getPath('userData');
  const store = overrides.store || new Store(path.join(userData, 'settings.json'));
  const child = (file, args, name) => utilityProcess.fork(path.join(__dirname, file), args, { serviceName: name, stdio: 'ignore' });
  const client = overrides.client || new SteamClient({
    fork: root => child('client-bridge.cjs', [root, unpacked(path.join(path.dirname(require.resolve('steamworks.js')), 'dist', 'win64', 'steam_api64.dll'))], 'SteamHourBoost client')
  });
  const fetch = (url, options) => net.fetch(url, { ...options, credentials: 'omit' });
  const images = new ImageStore({ dir: path.join(userData, 'covers'), fetch, lookup: id => lookupApp(id, { fetch }) });
  const tokens = new TokenVault(path.join(userData, 'signin.bin'));
  const installed = async () => files.installedApps(await files.steamRoot());

  const fetchAvatar = async ({ mode, steamId, url }) => {
    if (mode === 'local') {
      const data = await fs.promises.readFile(path.join(await files.steamRoot(), 'config', 'avatarcache', steamId + '.png')).catch(() => null);
      return data && imageType(data) ? data : null;
    }
    if (!url) return null;
    const { protocol: scheme, hostname } = new URL(url);
    if (scheme !== 'https:' || !/(^|\.)(steamstatic\.com|akamaihd\.net)$/.test(hostname)) return null;
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    const data = response.ok ? Buffer.from(await response.arrayBuffer()) : null;
    return data && imageType(data) ? data : null;
  };
  const makeLocal = () => new LocalConnection({ client, forkPlayer: (id, steamId) => child('play-worker.cjs', [String(id), steamId], 'SteamHourBoost session') });
  const controller = new Controller({
    store, client, tokens, fetchAvatar, steamRoot: files.steamRoot,
    makeLocal,
    history: new History(path.join(userData, 'history.json')),
    prices: new PriceBook({ file: path.join(userData, 'prices.json'), fetch }),
    runLog: new RunLog(async () => path.join(await files.steamRoot(), 'logs', 'gameprocess_log.txt')),
    playtimes: async steamId => files.localPlaytimes(await files.steamRoot(), files.toAccountId(steamId)),
    makeQr: () => new QrConnection({ toQr: text => QRCode.toDataURL(text, { width: 480, margin: 1, errorCorrectionLevel: 'M' }), installed, disk: async () => { const root = await files.steamRoot(), [infos, packages] = await Promise.all([appinfo.loadAppInfo(root), appinfo.loadPackageInfo(root)]); return { infos, packages }; }, makePlayer: makeLocal, status: async () => client.status(await files.steamRoot()) }),
    setClientHidden: () => shell.openExternal('steam://friends/status/invisible'),
    ...overrides.controller
  });

  const sendWindow = (channel, value) => { if (win && !win.isDestroyed()) win.webContents.send(channel, value); };
  const show = () => { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); };
  controller.on('state', state => { sendWindow('shb:state', state); updateTray(state); stayAwake(state); });
  controller.on('library', async () => {
    images.setLibrary(await files.steamRoot().catch(() => null), controller.library);
    sendWindow('shb:library', { revision: controller.revision, items: publicLibrary() });
  });
  const publicLibrary = () => controller.library.map(({ assets, ...item }) => item);

  /** A sleeping PC earns no hours. The screen may still turn off. */
  let awake = null;
  function stayAwake({ session: { status }, settings }) {
    const want = status === 'running' && settings.keepAwake;
    if (want && awake === null) awake = powerSaveBlocker.start('prevent-app-suspension');
    else if (!want && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
  }

  function updateTray(state) {
    if (!store.settings.closeToTray) { tray?.destroy(); tray = null; return; }
    if (!tray) {
      tray = new Tray(nativeImage.createFromPath(path.join(ASSETS, 'tray.png')));
      tray.on('click', show);
    }
    const count = state.session.status === 'running' ? state.session.active.length : 0;
    const key = count + '|' + trayLabels.join('|');
    if (tray.key === key) return;
    tray.key = key;
    tray.setToolTip('SteamHourBoost' + (count ? ` (${count})` : ''));
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: trayLabels[0], click: show },
      { label: trayLabels[1], enabled: count > 0, click: () => controller.stop().catch(() => {}) },
      { type: 'separator' },
      { label: trayLabels[2], click: () => { quitting = true; app.quit(); } }
    ]));
  }
  let trayLabels = ['Open', 'Stop', 'Quit'];

  async function serve(request) {
    const url = new URL(request.url);
    const notFound = () => new Response(null, { status: 404 });
    if (url.host === 'cover') {
      const id = Number(url.pathname.slice(1));
      const image = isAppId(id) ? await images.get(id) : null;
      return image ? new Response(image.data, { headers: { 'content-type': image.type, 'cache-control': 'max-age=86400' } }) : notFound();
    }
    if (url.host === 'avatar') {
      const data = controller.avatarData;
      return data ? new Response(data, { headers: { 'content-type': imageType(data) } }) : notFound();
    }
    if (url.host !== 'app') return notFound();
    const file = path.normalize(path.join(RENDERER, decodeURIComponent(url.pathname)));
    if (!file.startsWith(RENDERER + path.sep) || !MIME[path.extname(file)]) return notFound();
    try { return new Response(await fs.promises.readFile(file), { headers: { 'content-type': MIME[path.extname(file)], 'x-content-type-options': 'nosniff' } }); } catch { return notFound(); }
  }

  /** Newer version on GitHub, or null. Looked up at start and twice a day while the setting is on. */
  let update = null;
  async function checkUpdate() {
    update = await updates.newerVersion(version, overrides.updateFetch || fetch);
    sendWindow('shb:update', update);
    return { version: update };
  }
  const autoUpdateCheck = () => { if (store.settings.checkUpdates) checkUpdate().catch(() => {}); };

  /** A Windows notification, only while the window is not the one in use: then the page itself says it. */
  const notices = new Set();
  const inUse = () => Boolean(win) && win.isVisible() && !win.isMinimized() && win.isFocused(); // a minimized window can still count as focused
  async function notify({ title, body, id } = {}) {
    if (!store.settings.notify || inUse() && !overrides.notify) return;
    const text = { title: String(title).slice(0, 100), body: String(body).slice(0, 300) };
    if (overrides.notify) return overrides.notify(text);
    if (!Notification.isSupported()) return;
    const cover = isAppId(id) ? await images.get(id).catch(() => null) : null, picture = cover && nativeImage.createFromBuffer(cover.data);
    const notice = new Notification({ ...text, icon: picture && !picture.isEmpty() ? picture : path.join(ASSETS, 'icon.ico') }), done = () => notices.delete(notice);
    notices.add(notice); // kept, or a click on it could get lost
    notice.on('click', () => { show(); done(); });
    notice.on('close', done);
    notice.on('failed', done);
    notice.show();
  }

  const windowState = () => ({ maximized: Boolean(win?.isMaximized()) });
  const steamId = () => controller.connection.steamId;
  const api = {
    snapshot: () => ({ state: controller.snapshot(), library: { revision: controller.revision, items: publicLibrary() }, window: windowState(), version, update, locale: app.getLocale() }),
    connect: (mode, options) => controller.connect(mode === 'qr' ? 'qr' : 'local', { saved: Boolean(options?.saved) }),
    disconnect: options => controller.disconnect({ forget: Boolean(options?.forget) }),
    refresh: () => controller.refresh(),
    select: ids => controller.select(ids),
    start: ids => controller.start(ids),
    pause: () => controller.pause(),
    resume: () => controller.resume(),
    stop: () => controller.stop(),
    settings: patch => controller.updateSettings(patch),
    lookup: id => lookupApp(id, { fetch }),
    saveList: list => { const saved = store.saveList(steamId(), list || {}); controller.changed(); return saved; },
    deleteList: id => { store.deleteList(steamId(), id); controller.changed(); },
    cardsRefresh: () => controller.refreshCards(),
    cardsStart: options => controller.startCards(options),
    cardsMark: (kind, id) => { store.toggleMark(kind, steamId(), id); controller.changed(); },
    stats: () => controller.history?.days(steamId()) ?? {},
    notify,
    clearImages: () => images.clear(),
    openStore: id => { if (!isAppId(id)) throw new AppError('invalid_appid'); return shell.openExternal('https://store.steampowered.com/app/' + id); },
    openLink: name => {
      const link = { privacy: 'https://steamcommunity.com/my/edit/settings', rules: 'https://store.steampowered.com/subscriber_agreement/', badges: 'https://steamcommunity.com/my/badges/', update: updates.PAGE }[name];
      if (!link) throw new AppError('generic');
      return shell.openExternal(link);
    },
    checkUpdate,
    trayLabels: labels => { if (Array.isArray(labels) && labels.length === 3) { trayLabels = labels.map(l => String(l).slice(0, 60)); updateTray(controller.snapshot()); } },
    minimize: () => win.minimize(),
    toggleMaximize: () => { if (win.isMaximized()) win.unmaximize(); else win.maximize(); },
    close: () => win.close()
  };

  ipcMain.handle('shb', async (event, name, ...args) => {
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) return { ok: false, code: 'generic' };
    if (!Object.hasOwn(api, name)) return { ok: false, code: 'generic' };
    try { return { ok: true, value: await api[name](...args) }; } catch (error) { return { ok: false, code: codeOf(error) }; }
  });

  function createWindow() {
    opened = true;
    win = new BrowserWindow({
      width: 1200, height: 780, minWidth: 980, minHeight: 640, frame: false, show: false, title: 'SteamHourBoost',
      backgroundColor: BACKGROUNDS[store.settings.theme][store.settings.mode === 'auto' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : store.settings.mode], icon: path.join(ASSETS, 'icon.ico'),
      webPreferences: { preload: path.join(__dirname, '..', 'preload', 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: true }
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.once('ready-to-show', () => win?.show());
    win.on('maximize', () => sendWindow('shb:window', windowState()));
    win.on('unmaximize', () => sendWindow('shb:window', windowState()));
    win.on('close', event => { if (store.settings.closeToTray && !quitting) { event.preventDefault(); win.hide(); } });
    win.on('closed', () => { win = null; });
    win.loadURL('shb://app/index.html');
  }

  app.on('second-instance', show);
  app.whenReady().then(async () => {
    protocol.handle('shb', serve);
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    if (!overrides.store) await importLegacyLists(store, userData);
    createWindow();
    updateTray(controller.snapshot());
    autoUpdateCheck();
    if (overrides.ready) return overrides.ready({ controller, window: win });
    if (!store.settings.autoConnect || store.data.signedOut) return;
    if (store.settings.rememberQr && tokens.has()) controller.connect('qr', { saved: true }).catch(() => {});
    else if (await files.steamRunning()) controller.connect('local', { silent: true }).catch(() => {});
  });
  const visibilityTimer = setInterval(() => controller.trackVisibility().catch(() => {}), 5000);
  const updateTimer = setInterval(autoUpdateCheck, 12 * 3600 * 1000);
  app.on('before-quit', () => { quitting = true; clearInterval(updateTimer); clearInterval(visibilityTimer); controller.drop(); client.close(); });
  // The hidden import window closes before the real one exists; that must not end the app.
  app.on('window-all-closed', () => { if (opened) app.quit(); });
}
module.exports = { boot };
