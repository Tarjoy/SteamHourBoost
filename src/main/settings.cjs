'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { AppError } = require('./errors.cjs');
const { isAppId } = require('./library.cjs');

const THEMES = require('./themes.cjs');
/** Themes up to 1.1.0 and what is closest to them now. */
const OLD_THEMES = { midnight: 'aurora', rose: 'candy', amoled: 'mono', amethyst: 'grape', light: 'cobalt', crimson: 'cherry', forest: 'lime', sunset: 'ember', arctic: 'ocean', carbon: 'ember', neon: 'nebula', mocha: 'honey', sakura: 'candy' };

const MAX_LISTS = 3, MAX_GAMES = 32, MAX_NAME = 40;
const oneOf = (...values) => value => values.includes(value);
const bool = value => typeof value === 'boolean';
const SCHEMA = {
  language: ['', value => typeof value === 'string' && /^([a-z]{2})?$/.test(value)],
  theme: ['aurora', oneOf(...Object.keys(THEMES))],
  mode: ['dark', oneOf('dark', 'light', 'auto')],
  riskAccepted: [false, bool],
  greenNote: [false, bool],
  visibility: ['follow', oneOf('follow', 'hidden', 'online')],
  autoConnect: [true, bool],
  rememberQr: [false, bool],
  pauseInGame: [false, bool],
  autoResume: [true, bool],
  showTools: [false, bool],
  closeToTray: [false, bool],
  keepAwake: [true, bool],
  checkUpdates: [true, bool],
  updateSeen: ['', value => typeof value === 'string' && /^(\d{1,6}\.\d{1,6}\.\d{1,6})?$/.test(value)],
  stopAfter: [0, oneOf(0, 60, 120, 240, 480, 720, 1440)],
  cardCheck: [10, oneOf(5, 10, 15, 30)],
  cardAdvance: [true, bool],
  cardMode: ['one', oneOf('one', 'together', 'smart')],
  cardOrder: ['value', oneOf('value', 'drops', 'few', 'hours', 'fresh', 'name')],
  cardWarm: [3, oneOf(1, 2, 3, 5)],
  cardMax: [10, oneOf(0, 5, 10, 20)],
  cardSkipNew: [true, bool],
  cardPrices: [true, bool],
  autoReply: [false, bool],
  autoReplyText: ['', value => typeof value === 'string' && value.length <= 300 && !/[^\P{Cc}\n]/u.test(value)]
};

function cleanName(value) {
  const name = String(value ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, MAX_NAME);
  if (!name) throw new AppError('list_name');
  return name;
}
function cleanGames(value) {
  if (!Array.isArray(value)) throw new AppError('list_empty');
  const games = [], seen = new Set();
  for (const game of value) {
    const id = Number(game?.id);
    if (!isAppId(id) || seen.has(id)) continue;
    seen.add(id);
    games.push({ id, name: String(game.name || 'App ' + id).slice(0, 200) });
  }
  if (!games.length) throw new AppError('list_empty');
  if (games.length > MAX_GAMES) throw new AppError('too_many');
  return games;
}

/** Preferences, saved lists and card priorities in one JSON file. Never holds credentials. */
class Store {
  constructor(file) {
    this.file = file;
    this.data = { settings: {}, lists: {}, priority: {}, skipped: {}, credited: {}, migrated: false, signedOut: false };
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (raw && typeof raw === 'object') for (const key of Object.keys(this.data)) if (typeof raw[key] === typeof this.data[key] && raw[key]) this.data[key] = raw[key];
    } catch { /* first run or damaged file */ }
    const saved = { ...this.data.settings };
    if (Object.hasOwn(OLD_THEMES, saved.theme)) { if (['light', 'sakura'].includes(saved.theme)) saved.mode = 'light'; saved.theme = OLD_THEMES[saved.theme]; }
    this.settings = Object.fromEntries(Object.entries(SCHEMA).map(([key, [fallback, valid]]) => [key, valid(saved[key]) ? saved[key] : fallback]));
  }

  write() {
    this.data.settings = this.settings;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = this.file + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(this.data, null, 2));
    fs.renameSync(temp, this.file);
  }

  setSignedOut(value) { if (this.data.signedOut !== value) { this.data.signedOut = value; this.write(); } }

  set(patch) {
    for (const [key, value] of Object.entries(patch || {})) {
      if (!Object.hasOwn(SCHEMA, key) || !SCHEMA[key][1](value)) throw new AppError('generic');
      this.settings[key] = value;
    }
    this.write();
  }

  /** Minutes Steam itself added during sessions of this app, per account. */
  credited(steamId) { const n = steamId && Object.hasOwn(this.data.credited, steamId) ? this.data.credited[steamId] : 0; return Number.isSafeInteger(n) && n > 0 ? n : 0; }
  addCredited(steamId, minutes) {
    if (!/^\d{17}$/.test(steamId || '') || !(minutes > 0)) return;
    this.data.credited[steamId] = this.credited(steamId) + Math.round(minutes);
    this.write();
  }

  lists(steamId) {
    const lists = steamId && Object.hasOwn(this.data.lists, steamId) ? this.data.lists[steamId] : [];
    return Array.isArray(lists) ? lists : [];
  }

  saveList(steamId, { id, name, games }) {
    if (!/^\d{17}$/.test(steamId || '')) throw new AppError('not_ready');
    const lists = [...this.lists(steamId)];
    const index = id ? lists.findIndex(list => list.id === id) : -1;
    if (id && index < 0) throw new AppError('generic');
    if (index < 0 && lists.length >= MAX_LISTS) throw new AppError('list_limit');
    const previous = lists[index];
    const next = {
      id: previous?.id || randomUUID(),
      name: name === undefined && previous ? previous.name : cleanName(name),
      games: games === undefined && previous ? previous.games : cleanGames(games)
    };
    if (index < 0) lists.push(next); else lists[index] = next;
    this.data.lists[steamId] = lists;
    this.write();
    return next;
  }

  deleteList(steamId, id) {
    this.data.lists[steamId] = this.lists(steamId).filter(list => list.id !== id);
    this.write();
  }

  priority(steamId) { return this.marked('priority', steamId); }
  skipped(steamId) { return this.marked('skipped', steamId); }
  marked(kind, steamId) {
    const list = steamId && Object.hasOwn(this.data[kind], steamId) ? this.data[kind][steamId] : [];
    return Array.isArray(list) ? list.filter(isAppId) : [];
  }

  /** A game is either first in line or left out, never both. */
  toggleMark(kind, steamId, id) {
    if (!['priority', 'skipped'].includes(kind) || !/^\d{17}$/.test(steamId || '') || !isAppId(id)) throw new AppError('generic');
    const list = this.marked(kind, steamId), other = kind === 'priority' ? 'skipped' : 'priority';
    this.data[kind][steamId] = list.includes(id) ? list.filter(x => x !== id) : [...list, id];
    this.data[other][steamId] = this.marked(other, steamId).filter(x => x !== id);
    this.write();
  }

  /** Lists saved by v0.4.0 and earlier; runs once and never overwrites newer lists. */
  importLegacy(entries) {
    for (const [steamId, lists] of Object.entries(entries || {})) {
      if (!/^\d{17}$/.test(steamId) || this.lists(steamId).length || !Array.isArray(lists)) continue;
      for (const list of lists.slice(0, MAX_LISTS)) try { this.saveList(steamId, { name: list.name, games: list.games }); } catch { /* skip a damaged list */ }
    }
    this.data.migrated = true;
    this.write();
  }
}
module.exports = { Store, MAX_LISTS, MAX_GAMES };
